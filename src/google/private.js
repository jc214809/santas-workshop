'use strict';
// People only you can see: hidden recipients and their gifts live in a second, never-shared workbook in your Drive.
//
// The shared workbook can't hide rows from its editors (they can open the Sheet itself), so a person marked hidden,
// and every gift that includes them, is written to "Santa’s Workshop – private" instead. Drive tags that file with the
// shared workbook's ID (appProperties), so it's found again on any device. The list in memory is the merge of both.

const PRIVATE_TITLE = 'Santa’s Workshop – private (only you)';
const PRIVATE_LINK = 'santasWorkshopPrivateFor';
const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';

// Splits the merged list: hidden people and any gift that includes one go private; everything else stays shared.
function splitList(list) {
  const hiddenIds = new Set(list.recipients.filter(person => person.hidden).map(person => person.id));
  const isPrivate = gift => gift.recipientIds.some(id => hiddenIds.has(id));
  return {
    shared: {
      version: 1,
      recipients: list.recipients.filter(person => !person.hidden),
      gifts: list.gifts.filter(gift => !isPrivate(gift)),
      watchlist: list.watchlist,
    },
    mine: {
      version: 1,
      recipients: list.recipients.filter(person => person.hidden),
      gifts: list.gifts.filter(isPrivate),
      watchlist: [],
    },
  };
}

// Joins the shared list with the private records. A record in both (a save that stopped between the two writes)
// counts as private, so nothing hidden leaks back into view. A private gift's link to a shared person who has since
// been deleted is dropped, as deleting a person does.
function mergeLists(shared, mine) {
  const privateIds = new Set([...mine.recipients, ...mine.gifts].map(record => record.id));
  const recipients = [
    ...shared.recipients.filter(person => !privateIds.has(person.id)),
    ...mine.recipients.map(person => ({ ...person, hidden: true })),
  ];
  const known = new Set(recipients.map(person => person.id));
  const gifts = [
    ...shared.gifts.filter(gift => !privateIds.has(gift.id)),
    ...mine.gifts.map(gift => ({ ...gift, recipientIds: (gift.recipientIds || []).filter(id => known.has(id)) })),
  ];
  return validate({ version: 1, recipients, gifts, watchlist: shared.watchlist });
}

// The private rows without validation: their gifts may point at shared people, so only the merged list is checked.
function readPrivateRows(rows) {
  if (rows[0]?.[0] !== WORKBOOK_FORMAT) throw Error('Your private workbook contains another format.');
  const result = emptyList();
  for (const [listName, json] of rows.slice(2)) {
    if (!listName) continue;
    if (!['recipients', 'gifts'].includes(listName)) throw Error('Unknown record type in your private workbook.');
    result[listName].push(JSON.parse(json));
  }
  return result;
}

// The rows after the revision cell, to tell whether the private half changed.
const rowsBody = list => JSON.stringify(encodeRows(list).slice(1));
const recordIds = list => new Set([...list.recipients, ...list.gifts].map(record => record.id));

// Finds this account's private workbook for the open shared one and reads it. Sets current.private:
// { ready, id, signature, ids, body, tab } when known (id '' = none yet), or { ready: false, reason } when it couldn't be checked.
// Never throws for a Drive problem: the shared list still opens, with hiding turned off.
async function loadPrivate(current) {
  if (!current.drive) {
    current.private = { ready: false, reason: 'Google Drive access wasn’t granted at sign-in.' };
    return emptyList();
  }
  try {
    const query =
      `mimeType='${SPREADSHEET_MIME}' and trashed=false and 'me' in owners and ` +
      `appProperties has { key='${PRIVATE_LINK}' and value='${current.sheetId}' }`;
    const params = new URLSearchParams({ q: query, orderBy: 'modifiedTime desc', pageSize: '5', fields: 'files(id)' });
    const found = await googleRequest(current, 'https://www.googleapis.com/drive/v3/files?' + params);
    const id = (found.files || []).map(file => file?.id).find(fileId => WORKBOOK_ID.test(fileId || '')) || '';
    if (!id) {
      current.private = { ready: true, id: '', signature: '', ids: new Set(), body: rowsBody(emptyList()) };
      return emptyList();
    }
    const remote = await readRemote(current, id);
    const mine = remote.rows.length ? readPrivateRows(remote.rows) : emptyList();
    const body = remote.rows.length ? JSON.stringify(remote.rows.slice(1)) : rowsBody(emptyList());
    current.private = { ready: true, id, signature: remote.signature, ids: recordIds(mine), body, tab: remote.tab };
    return mine;
  } catch (error) {
    if (current !== session) throw error;
    console.warn(`Couldn’t read the private workbook: ${error.message}`);
    current.private = { ready: false, reason: 'The app couldn’t open your private workbook.' };
    return emptyList();
  }
}

// The shared rows plus your private ones, as one list. Used at sign-in and by Sync.
async function loadLists(current, remote) {
  const shared = remote.rows.length ? decodeRows(remote.rows) : emptyList();
  return mergeLists(shared, await loadPrivate(current));
}

// Said after sign-in or Sync when the private workbook couldn't be read. Not said when Drive simply wasn't
// granted: the person editor explains that where hiding is offered.
function privateWarning(current) {
  const status = current.private;
  if (status?.ready !== false || !current.drive) return '';
  return `${status.reason} People you’ve hidden aren’t shown, and hiding is off until you sign in again.`;
}

// A new spreadsheet in your Drive, never shared, tagged with the shared workbook it belongs to.
async function createPrivateWorkbook(current) {
  const created = await googleRequest(current, 'https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    body: JSON.stringify({
      name: PRIVATE_TITLE,
      mimeType: SPREADSHEET_MIME,
      appProperties: { [PRIVATE_LINK]: current.sheetId },
    }),
  });
  if (!WORKBOOK_ID.test(created.id || '')) throw Error('Google Drive didn’t create your private workbook.');
  return created.id;
}

// Writes the private half when it changed. Refuses rather than leaking: with no private workbook available,
// hidden records are never written to the shared one.
async function savePrivate(current, mine) {
  const status = current.private;
  const rows = encodeRows(mine);
  const ids = recordIds(mine);
  const body = rowsBody(mine);
  if (status?.ready && body === status.body) return;
  if (!status?.ready) {
    if (!ids.size) return;
    throw Error(`${status?.reason || 'Your private workbook isn’t available.'} Hidden people can’t be saved.`);
  }
  if (!status.id && !ids.size) return;
  let remote = { tab: null, rows: [], signature: '' };
  if (status.id) {
    remote = await readRemote(current, status.id, status.tab);
    if (remote.signature !== status.signature) {
      remoteChanged = true;
      throw Error('Your private workbook changed elsewhere. Sync, then reapply your changes.');
    }
  } else {
    status.id = await createPrivateWorkbook(current);
    status.signature = '';
  }
  status.tab = null; // re-read the tab's properties next time if this write fails
  const tab = await writeWorkbook(current, status.id, rows, remote, () => {
    status.signature = '[]';
  });
  if (current !== session) return;
  Object.assign(status, { signature: JSON.stringify(rows), ids, body, tab });
}
