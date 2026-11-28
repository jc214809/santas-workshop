'use strict';
// Shared dialog behaviour: every dialog opens on its first field, not on the ✕ button.

const FIRST_FIELD = 'input:not([type=file]):not([type=hidden]):not([hidden]),select,textarea';

// showModal() focuses the first focusable element, which is the ✕ in the header; move focus to the first field.
function openDialog(dialog) {
  dialog.showModal();
  dialog.querySelector(FIRST_FIELD)?.focus?.();
}
