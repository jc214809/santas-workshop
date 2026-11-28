'use strict';
// App-wide mutable state, status notices and sign-out (lock).

let state = null; // the open list, only while signed in
let view = 'christmas'; // 'christmas' | 'personal' | 'spending' (phones only)
let editing = null; // { kind, id } of the item in the editor dialog
let session = null; // Google token, workbook ID and last-read signature
let busy = false; // a Sheets save is in flight
let statusFilter = 'all'; // list filter: 'all' or a gift status
let personFilter = null; // list filter: a recipient id, set by clicking their spending card
let signingIn = false;
let lookup = null; // AbortController of a product fetch or screenshot read in flight

function notice(message) {
  $('notice').textContent = message;
  $('notice').classList.toggle('visible', !!message);
}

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
  view = 'christmas';
  markView();
  closeAccountMenu();
  render();
}
