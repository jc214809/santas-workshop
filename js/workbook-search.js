'use strict';
// Blank field and nothing remembered (e.g. a new browser or origin): look for the workbook in Drive instead of
// silently creating another. drive.file only sees files this OAuth client created, so a workbook someone else
// created and shared still needs its link or an invite.

const WORKBOOK_TITLE = 'Santa’s Workshop';
const SEARCH_LIMIT = 10;
let choosing = null; // resolves the workbook choice while the sign-in dialog shows it

// Spreadsheets with the app's title (curly or straight apostrophe), newest first, each checked for a real
// SantaWorkshop tab. incomplete means some couldn't be checked, so the result isn't known.
async function searchWorkbooks(current) {
  const query = `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and (name='${WORKBOOK_TITLE}' or name='Santa\\'s Workshop')`;
  const params = new URLSearchParams({
    q: query,
    orderBy: 'modifiedTime desc',
    pageSize: String(SEARCH_LIMIT),
    fields: 'files(id,name,modifiedTime,owners(displayName,emailAddress,me))',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const list = await googleRequest(current, 'https://www.googleapis.com/drive/v3/files?' + params);
  const files = (Array.isArray(list.files) ? list.files : []).filter(file => WORKBOOK_ID.test(file?.id || ''));
  const checked = await Promise.all(files.map(file => checkWorkbook(current, file)));
  return { found: checked.filter(file => file && !file.failed), incomplete: checked.some(file => file?.failed) };
}

// Reads column A: a workbook is ours when A1 is the format marker, or the tab is still empty. Counts its records.
async function checkWorkbook(current, file) {
  try {
    const data = await googleRequest(
      current,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(file.id)}/values/${encodeURIComponent("'SantaWorkshop'!A:A")}`
    );
    const column = (data.values || []).map(row => row?.[0]);
    if (column.length && column[0] !== WORKBOOK_FORMAT) return null;
    const count = type => column.slice(2).filter(value => value === type).length;
    return { ...file, people: count('recipients'), items: count('gifts') + count('watchlist') };
  } catch (error) {
    if (current !== session) throw error;
    console.warn(`Skipping ${file.id}: ${error.message}`);
    // 400 = no SantaWorkshop tab, so not one of ours. Anything else (rate limit, outage) leaves the result unknown.
    return error.status === 400 ? null : { failed: true };
  }
}

// Resolves with a workbook ID, '' to create one, or null when sign-in is cancelled.
async function findWorkbook(current, canSearch) {
  let found = [];
  let incomplete = false;
  let problem = 'No Santa’s Workshop workbook was found in your Google Drive.';
  if (!canSearch) problem = 'Google Drive access wasn’t granted, so the app couldn’t look for your workbook.';
  else {
    signInStatus('Looking for your workbook…');
    try {
      ({ found, incomplete } = await searchWorkbooks(current));
    } catch (error) {
      if (current !== session) throw error;
      console.warn(`Workbook search failed: ${error.message}`);
      problem = 'The app couldn’t search your Google Drive.';
    }
  }
  // Never guess: open without asking only when the search was complete and found exactly one.
  if (found.length === 1 && !incomplete) return found[0].id;
  return chooseWorkbook(found, choiceMessage(found, incomplete, problem));
}

function choiceMessage(found, incomplete, problem) {
  const partly =
    'The app couldn’t check every Santa’s Workshop workbook in your Google Drive. Try again in a minute, or ';
  if (found.length)
    return incomplete
      ? `${partly}choose one below.`
      : `You have ${found.length} Santa’s Workshop workbooks. Choose the one to open.`;
  return incomplete
    ? `${partly}cancel and paste a link to your workbook.`
    : `${problem} Create a new one, or cancel and paste a link to your existing workbook.`;
}

const shortDate = value => {
  const date = new Date(value);
  return isNaN(date) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

// One picker button: the title, then owner, last change and size, so similar workbooks can be told apart.
function workbookButton(file) {
  const owner = file.owners?.[0];
  const who = owner?.me ? 'You' : owner?.displayName || owner?.emailAddress || '';
  const size =
    file.people || file.items
      ? `${file.people} ${file.people === 1 ? 'person' : 'people'}, ${plural(file.items, 'item')}`
      : 'Empty';
  const changed = shortDate(file.modifiedTime);
  const details = [who && `Owner: ${who}`, changed && `Changed ${changed}`, size].filter(Boolean).join(' · ');
  return `<li><button type="button" data-workbook="${esc(file.id)}"><strong>${esc(file.name || WORKBOOK_TITLE)}</strong><small>${esc(details)}</small></button></li>`;
}

function chooseWorkbook(found, message) {
  $('workbook-list').innerHTML = found.map(workbookButton).join('');
  // The dialog may have closed while searching (a repeated Esc); treat that as cancelling.
  if ($('settings').open === false) return Promise.resolve(null);
  $('workbook-list').hidden = !found.length;
  $('workbook-choices').hidden = false;
  signInStatus(message);
  return new Promise(resolve => {
    choosing = id => {
      choosing = null;
      $('workbook-choices').hidden = true;
      $('workbook-list').innerHTML = '';
      resolve(id);
    };
  });
}

$('workbook-list').onclick = event => {
  const button = event.target.closest('button[data-workbook]');
  if (button) choosing?.(button.dataset.workbook);
};
$('create-workbook').onclick = () => choosing?.('');
