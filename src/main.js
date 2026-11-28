'use strict';
// Page wiring that needs every other file loaded: list controls, refresh, sign-out and first render.

const addKind = () => (view === 'personal' ? 'watchlist' : 'gifts');
$('add-person').onclick = () => openEditor('recipient');
$('add-link').onclick = () => openEditor(addKind(), null, null, true);

// One click handler for every button inside the list cards.
$('cards').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-edit'))
    openEditor(button.dataset.personal === 'true' ? 'watchlist' : 'gifts', button.dataset.edit);
  if (button.hasAttribute('data-person')) openEditor('recipient', button.dataset.person);
  if (button.hasAttribute('data-add-for')) openEditor('gifts', null, button.dataset.addFor || null, true);
};

// Crossing the phone width moves the spending summary between its own tab and the top of the list.
window.matchMedia?.('(max-width: 600px)').addEventListener?.('change', () => {
  if (isConnected()) render();
});

document.querySelectorAll('[data-view]').forEach(button => {
  button.onclick = () => {
    view = button.dataset.view;
    markView();
    $('filter').value = 'all';
    $('search').value = '';
    render();
  };
});
$('search').oninput = render;
$('filter').onchange = render;

$('export').onclick = () => {
  if (!isConnected() || busy) return;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const download = document.createElement('a');
  download.href = url;
  download.download = `santas-workshop-${new Date().toISOString().slice(0, 10)}.json`;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const MAX_BACKUP_BYTES = 5e6;
$('import').onclick = () => {
  if (isConnected() && !busy) $('import-file').click();
};
$('import-file').onchange = async event => {
  const file = event.target.files[0];
  const current = session;
  try {
    if (!file || !isConnected() || busy) return;
    if (file.size > MAX_BACKUP_BYTES) throw Error('Backup must be smaller than 5 MB.');
    const next = validate(JSON.parse(await file.text()));
    if (current !== session || !isConnected() || busy) return;
    if (confirm('Replace the list in your connected Google Sheet with this backup?'))
      await saveToSheet(next, 'Backup saved to Google Sheets.');
  } catch (error) {
    if (current === session) notice(`Import failed: ${error.message}`);
  } finally {
    event.target.value = '';
  }
};

$('load-shared').onclick = () =>
  syncTask(async current => {
    const remote = await readRemote(current);
    state = remote.rows.length ? decodeRows(remote.rows) : emptyList();
    current.signature = remote.signature;
    notice('Synced with your Google Sheet.');
  });

$('disconnect').onclick = () => {
  if (!busy) {
    lock();
    notice('');
  }
};

// Leaving the page signs out, so a restored back/forward page never shows a stale list.
window.addEventListener('pagehide', () => {
  choosing?.(null);
  signingIn = false;
  lock();
  $('settings').close();
  notice('');
});

render();
