'use strict';
// Page wiring that needs every other file loaded: list controls, refresh, sign-out and first render.
$('add-person').onclick = () => openEditor('recipient');
$('add-link').onclick = () => openEditor(view === 'personal' ? 'watchlist' : 'gifts', null, null, true);
$('cards').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.hasAttribute('data-edit')) openEditor(b.dataset.personal === 'true' ? 'watchlist' : 'gifts', b.dataset.edit);
  if (b.hasAttribute('data-person')) openEditor('recipient', b.dataset.person);
  if (b.hasAttribute('data-add-for')) openEditor('gifts', null, b.dataset.addFor || null, true);
};
window.matchMedia?.('(max-width: 600px)').addEventListener?.('change', () => {
  if (isConnected()) render();
});
document.querySelectorAll('[data-view]').forEach(
  b =>
    (b.onclick = () => {
      view = b.dataset.view;
      document.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      $('filter').value = 'all';
      $('search').value = '';
      render();
    })
);
$('search').oninput = render;
$('filter').onchange = render;
$('export').onclick = () => {
  if (!isConnected() || busy) return;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }),
    url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = `santas-workshop-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('import').onclick = () => {
  if (isConnected() && !busy) $('import-file').click();
};
$('import-file').onchange = async event => {
  const file = event.target.files[0],
    current = session;
  try {
    if (!file || !isConnected() || busy) return;
    if (file.size > 5e6) throw Error('Backup must be smaller than 5 MB.');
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
    notice('Refreshed from Google Sheets.');
  });
$('disconnect').onclick = () => {
  if (!busy) {
    lock();
    notice('');
  }
};
window.addEventListener('pagehide', () => {
  choosing?.(null);
  signingIn = false;
  lock();
  $('settings').close();
  notice('');
});
render();
