'use strict';
// Page wiring that needs every other file loaded: list controls, refresh, sign-out and first render.

const addKind = () => (view === 'personal' ? 'watchlist' : 'gifts');
$('add-person').onclick = () => openEditor('recipient');
$('add-link').onclick = () => openEditor(addKind(), null, null, true);

// One click handler for the list: rows open the editor, their pill moves the status, links go to the store.
$('cards').onclick = event => {
  const hit = event.target.closest('button, a, [data-edit]');
  if (!hit || hit.tagName === 'A') return;
  if (hit.hasAttribute('data-status')) advanceStatus(hit.dataset.status, hit.dataset.personal === 'true');
  else if (hit.hasAttribute('data-edit'))
    openEditor(hit.dataset.personal === 'true' ? 'watchlist' : 'gifts', hit.dataset.edit);
  if (hit.hasAttribute('data-person')) openEditor('recipient', hit.dataset.person);
  if (hit.hasAttribute('data-collapse')) toggleSection(hit.dataset.collapse);
  if (hit.hasAttribute('data-add-for')) openEditor('gifts', null, hit.dataset.addFor || null, true);
  if (hit.hasAttribute('data-add-person')) openEditor('recipient');
  if (hit.hasAttribute('data-clear-filters')) clearFilters();
};

// "Clear filters" in an empty result: back to the whole list (the person filter stays; it isn't what hid things).
function clearFilters() {
  $('search').value = '';
  statusFilter = 'all';
  render();
  whenGoogleReady(autoSignIn);
}
// A focused row opens with Enter or Space, like a button.
$('cards').onkeydown = event => {
  const row = event.target;
  if (!row.hasAttribute?.('data-edit') || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  openEditor(row.dataset.personal === 'true' ? 'watchlist' : 'gifts', row.dataset.edit);
};

// Crossing the phone width moves the spending summary between its own tab and the top of the list.
window.matchMedia?.('(max-width: 600px)').addEventListener?.('change', () => {
  if (isConnected()) render();
  whenGoogleReady(autoSignIn);
});

document.querySelectorAll('[data-view]').forEach(button => {
  button.onclick = () => {
    view = button.dataset.view;
    markView();
    statusFilter = 'all';
    personFilter = null;
    $('search').value = '';
    render();
    whenGoogleReady(autoSignIn);
  };
});
$('search').oninput = render;

// Status chips, the person dropdown, and a person's spending card all filter the same list.
$('status-chips').onclick = event => {
  const chip = event.target.closest('[data-status]');
  if (!chip) return;
  statusFilter = chip.dataset.status;
  render();
  whenGoogleReady(autoSignIn);
};
$('person-select').onchange = () => setPersonFilter($('person-select').value || null);
$('sort-select').onchange = () => {
  sortOrder = $('sort-select').value;
  render();
  whenGoogleReady(autoSignIn);
};
$('spending-summary').onclick = event => {
  const card = event.target.closest('[data-filter-person]');
  if (card) setPersonFilter(card.dataset.filterPerson);
};

// Phones show the person's gifts on the Gifts tab, so leave the Spending tab.
function setPersonFilter(id) {
  personFilter = id;
  if (id && view === 'spending') {
    view = 'christmas';
    markView();
  }
  render();
  whenGoogleReady(autoSignIn);
}

$('fab').onclick = () => $('add-link').onclick();
$('toast-close').onclick = () => notice('');

// Account menu: a disclosure button; Esc, an outside click, or choosing an action closes it.
function closeAccountMenu() {
  $('account-panel').hidden = true;
  $('account-toggle').setAttribute('aria-expanded', 'false');
}
$('account-toggle').onclick = () => {
  const open = $('account-panel').hidden;
  $('account-panel').hidden = !open;
  $('account-toggle').setAttribute('aria-expanded', String(open));
};
$('account-panel').addEventListener('click', event => {
  if (event.target.closest('button, a')) closeAccountMenu();
});
document.addEventListener('click', event => {
  if (!event.target.closest?.('.account-menu')) closeAccountMenu();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('account-panel').hidden) return;
  closeAccountMenu();
  $('account-toggle').focus();
});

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
    if (current === session) errorNotice(`Import failed: ${error.message}`);
  } finally {
    event.target.value = '';
  }
};

// Sync: reload the list from the Google Sheet, from the menu or the header's "Changed elsewhere" button.
$('load-shared').onclick = $('sync-now').onclick = () =>
  syncTask(async current => {
    const remote = await readRemote(current);
    const next = await loadLists(current, remote);
    if (current !== session) return;
    current.signature = remote.signature;
    current.tab = remote.tab;
    state = next;
    remoteChanged = false;
    const warning = privateWarning(current);
    if (warning) errorNotice(warning);
    else notice('Synced with your Google Sheet.');
  });

$('disconnect').onclick = () => {
  if (!busy) {
    forgetSignIn();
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
whenGoogleReady(autoSignIn);
