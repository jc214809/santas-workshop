'use strict';
// App-wide mutable state, status notices and sign-out (lock).

let state = null; // the open list, only while signed in
let view = 'christmas'; // 'christmas' | 'personal' | 'spending' (phones only)
let editing = null; // { kind, id } of the item in the editor dialog
let session = null; // Google token, workbook ID and last-read signature
let busy = false; // a Sheets save is in flight
let statusFilter = 'all'; // list filter: 'all' or a gift status
let personFilter = null; // list filter: a section key (recipient id or 'up-for-grabs'), from the toolbar or a spending card
let sortOrder = 'list'; // order of gifts inside each section: 'list' | 'price' | 'status'
let remoteChanged = false; // the Google Sheet no longer holds what was last read, so saves are refused until Sync
let signingIn = false;
let lookup = null; // AbortController of a product fetch or screenshot read in flight

// Toasts: one message at a time at the bottom of the page, read out by screen readers (role=status).
// Messages fade after a few seconds; errors stay until dismissed; an action (Undo) gets longer.
const TOAST_MS = 5000;
const TOAST_ACTION_MS = 10000;
let toastTimer = null;
function notice(message, { action = null, sticky = false } = {}) {
  clearTimeout(toastTimer);
  $('notice').textContent = message;
  $('toast').classList.toggle('visible', Boolean(message));
  $('toast-close').hidden = !message;
  $('toast-action').hidden = !action;
  $('toast-action').textContent = action?.label ?? '';
  $('toast-action').onclick = action
    ? () => {
        notice('');
        return action.run();
      }
    : null;
  if (message && !sticky) toastTimer = setTimeout(() => notice(''), action ? TOAST_ACTION_MS : TOAST_MS);
}
const errorNotice = message => notice(message, { sticky: true });

function isConnected() {
  return Boolean(state && session && Date.now() < session.expiresAt);
}

// Signs out: forgets the token and the list, and closes anything that shows them.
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
  statusFilter = 'all';
  personFilter = null;
  sortOrder = 'list';
  remoteChanged = false;
  view = 'christmas';
  markView();
  closeAccountMenu();
  render();
}
