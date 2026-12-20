'use strict';
// Google API requests and reading/writing the SantaWorkshop tab.
//
// Workbook format (SantaWorkshop!A:B): row 1 is "SantaWorkshop-v1" + a revision UUID, row 2 is the header
// "recordType, json", and every later row is one record: its list name and its JSON.

const WORKBOOK_FORMAT = 'SantaWorkshop-v1';
const RECORD_LISTS = ['recipients', 'gifts', 'watchlist'];
const MIN_TAB_ROWS = 1000;

const authHeaders = (token, hasBody) => ({
  Authorization: `Bearer ${token}`,
  ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
});

// Every Google call for the signed-in session. A 401 or an expired token signs out; a request from a session
// that has since ended throws rather than touching the new one. Errors carry the HTTP status.
async function googleRequest(current, url, options = {}) {
  if (current !== session || Date.now() >= current.expiresAt) throw Error('Sign in again to open your list.');
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    headers: authHeaders(current.token, options.body),
  });
  if (current !== session) throw Error('Your Google session ended.');
  if (response.status === 401 || Date.now() >= current.expiresAt) {
    if (response.status === 401) forgetToken();
    lock();
    throw Error('Your Google session expired. Sign in again to open your list.');
  }
  const body = await response.json();
  if (current !== session) throw Error('Your Google session ended.');
  if (!response.ok)
    throw Object.assign(Error(body.error?.message || 'Google could not access this workbook.'), {
      status: response.status,
    });
  return body;
}

// A Sheets API call on the session's workbook (or the spreadsheets collection when there's no workbook yet).
// sheetId defaults to the shared workbook; the private workbook passes its own.
function sheets(current, path, options, sheetId = current.sheetId) {
  const id = sheetId ? '/' + encodeURIComponent(sheetId) : '';
  return googleRequest(current, 'https://sheets.googleapis.com/v4/spreadsheets' + id + path, options);
}

// The SantaWorkshop tab's properties and rows; signature is the rows as JSON, for spotting changes made elsewhere.
// A save passes the tab it already knows (from the last read or write), so it reads only the rows: one request.
// If that tab has gone (deleted or renamed elsewhere), the rows read fails and a full read reports what's there.
async function readRemote(current, sheetId = current.sheetId, knownTab = null) {
  if (knownTab) {
    try {
      return await readRows(current, sheetId, knownTab);
    } catch (error) {
      if (error.status !== 400) throw error;
    }
  }
  const meta = await sheets(
    current,
    '?fields=sheets.properties(title,sheetId,gridProperties(rowCount))',
    undefined,
    sheetId
  );
  const tab = meta.sheets?.find(sheet => sheet.properties.title === 'SantaWorkshop')?.properties;
  if (!tab) return { tab: null, rows: [], signature: '' };
  return readRows(current, sheetId, tab);
}

async function readRows(current, sheetId, tab) {
  const data = await sheets(current, '/values/' + encodeURIComponent("'SantaWorkshop'!A:B"), undefined, sheetId);
  const rows = data.values || [];
  return { tab, rows, signature: JSON.stringify(rows) };
}

function decodeRows(rows) {
  if (rows[0]?.[0] !== WORKBOOK_FORMAT)
    throw Error('The SantaWorkshop tab contains another format. Choose a different workbook.');
  const result = emptyList();
  for (const [listName, json] of rows.slice(2)) {
    if (!listName) continue;
    if (!RECORD_LISTS.includes(listName)) throw Error('Unknown spreadsheet record type.');
    result[listName].push(JSON.parse(json));
  }
  return validate(result);
}

function encodeRows(list) {
  const rows = [
    [WORKBOOK_FORMAT, crypto.randomUUID()],
    ['recordType', 'json'],
  ];
  for (const listName of RECORD_LISTS)
    for (const record of list[listName]) rows.push([listName, JSON.stringify(record)]);
  return rows;
}

// Runs a Sheets task with the editor locked (busy) and shows any error where the user is looking.
// Resolves true only if the same session is still signed in afterwards.
async function syncTask(task) {
  if (!isConnected() || busy) return false;
  const current = session;
  const controls = [...$('edit-form').querySelectorAll('button,input,select,textarea')];
  controls.forEach(control => {
    control.disabled = true;
  });
  busy = true;
  render();
  try {
    await task(current);
    return current === session;
  } catch (error) {
    if ($('editor').open) $('edit-status').textContent = error.message;
    else errorNotice(error.message);
    return false;
  } finally {
    controls.forEach(control => {
      control.disabled = false;
    });
    busy = false;
    render();
  }
}

// Writes the whole list, but only if each workbook still holds what was last read (Sheets has no compare-and-set,
// so two saves at the same moment can still overlap). The open list changes only after the writes succeed.
// Hidden people and their gifts go to the private workbook (src/google/private.js), the rest to the shared one.
// Whichever side gains records is written first, so a save cut off between the two writes leaves a duplicate
// (which mergeLists resolves as private) rather than losing anything or showing a hidden gift to others.
// The header shows "Saving…" meanwhile; the toast confirms, with an optional action (Undo after a delete).
async function saveToSheet(next, message, action = null) {
  return syncTask(async current => {
    if ($('editor').open) $('edit-status').textContent = 'Saving to Google Sheets…';
    const snapshot = validate(next);
    const { shared, mine } = splitList(snapshot);
    const remote = await readRemote(current, current.sheetId, current.tab);
    if (remote.signature !== current.signature) {
      remoteChanged = true;
      throw Error('Your Google Sheet changed elsewhere. Sync, then reapply your changes.');
    }
    const rows = encodeRows(shared);
    const saveShared = async () => {
      current.tab = null; // re-read the tab's properties next time if this write fails
      current.tab = await writeWorkbook(current, current.sheetId, rows, remote, () => {
        current.signature = '[]';
      });
    };
    const known = current.private?.ids || new Set();
    const privateGains = [...recordIds(mine)].some(id => !known.has(id));
    if (privateGains) {
      await savePrivate(current, mine);
      await saveShared();
    } else {
      await saveShared();
      await savePrivate(current, mine);
    }
    if (current !== session) return;
    current.signature = JSON.stringify(rows);
    remoteChanged = false;
    state = snapshot;
    notice(message, { action });
  });
}

// Rewrites one workbook's tab, adding the tab first if it's missing (onTabAdded records its empty signature).
// Rows past the new list's end are cleared (written empty) when the old list was longer.
// Returns the tab as it now stands, so the next save can skip reading its properties.
async function writeWorkbook(current, sheetId, rows, remote, onTabAdded) {
  const count = Math.max(rows.length, remote.rows.length);
  let requests;
  let tab;
  if (remote.tab) {
    requests = updateTabRequests(remote.tab, rows, count);
    const rowCount = Math.max(remote.tab.gridProperties.rowCount, count);
    tab = { ...remote.tab, gridProperties: { ...remote.tab.gridProperties, rowCount } };
  } else {
    const tabId = await addWorkbookTab(current, count, sheetId);
    onTabAdded();
    requests = [writeRows(tabId, rows, count)];
    tab = { title: 'SantaWorkshop', sheetId: tabId, gridProperties: { rowCount: Math.max(MIN_TAB_ROWS, count) } };
  }
  await sheets(current, ':batchUpdate', { method: 'POST', body: JSON.stringify({ requests }) }, sheetId);
  return tab;
}

// When the tab comes back into view, one read spots edits made elsewhere (another device, or the Sheet itself) so the
// header can say "Changed elsewhere" before a save is refused. It never changes the list; Sync does that.
async function checkForRemoteChanges() {
  if (!isConnected() || busy || remoteChanged) return;
  const current = session;
  const signature = current.signature;
  try {
    const remote = await readRemote(current);
    // Skip if a save or sync moved the signature on while this read was in flight.
    if (current !== session || current.signature !== signature || remote.signature === signature) return;
    remoteChanged = true;
    render();
  } catch (error) {
    console.warn('Couldn’t check the Google Sheet for changes:', error.message);
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkForRemoteChanges();
});

// Adds the SantaWorkshop tab with its own sheet ID, distinct from the default first tab. Returns that ID.
async function addWorkbookTab(current, count, sheetId) {
  const tab = { title: 'SantaWorkshop', gridProperties: { rowCount: Math.max(MIN_TAB_ROWS, count), columnCount: 2 } };
  const added = await sheets(
    current,
    ':batchUpdate',
    { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: tab } }] }) },
    sheetId
  );
  return added.replies[0].addSheet.properties.sheetId;
}

// Grows the tab if the list needs more rows, then writes every row.
function updateTabRequests(tab, rows, count) {
  const sheetId = tab.sheetId ?? 0; // the API omits a sheet ID of 0 (the first tab)
  const requests = [];
  const rowCount = tab.gridProperties.rowCount;
  if (count > rowCount) requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: count - rowCount } });
  requests.push(writeRows(sheetId, rows, count));
  return requests;
}

// stringValue, never a formula: user text is stored as typed, not evaluated.
function writeRows(sheetId, rows, count) {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: 0, endRowIndex: count, startColumnIndex: 0, endColumnIndex: 2 },
      rows: rows.map(row => ({ values: row.map(stringValue => ({ userEnteredValue: { stringValue } })) })),
      fields: 'userEnteredValue',
    },
  };
}
