'use strict';
// App-wide mutable state, status notices and sign-out (lock).
let state = null,
  view = 'christmas',
  editing = null,
  session = null,
  busy = false,
  signingIn = false,
  lookup = null;
function notice(message) {
  $('notice').textContent = message;
  $('notice').classList.toggle('visible', !!message);
}
function isConnected() {
  return Boolean(state && session && Date.now() < session.expiresAt);
}
function lock() {
  if (session) clearTimeout(session.timer);
  session = null;
  state = null;
  editing = null;
  resetLookup();
  $('editor').close();
  $('share-dialog').close();
  $('fields').replaceChildren();
  $('edit-status').textContent = '';
  $('search').value = '';
  $('filter').value = 'all';
  view = 'christmas';
  document
    .querySelectorAll('[data-view]')
    .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
  render();
}
