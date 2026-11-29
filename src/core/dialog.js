'use strict';
// Shared dialog behaviour: every dialog opens on its first field, not on the ✕ button, and shows errors by the field.

const FIRST_FIELD = 'input:not([type=file]):not([type=hidden]):not([hidden]),select,textarea';

// showModal() focuses the first focusable element, which is the ✕ in the header; move focus to the first field.
function openDialog(dialog) {
  // Errors from the last time this dialog was open don't carry over.
  for (const old of dialog.querySelectorAll?.('.field-error') ?? []) old.remove();
  for (const field of dialog.querySelectorAll?.('[aria-invalid]') ?? []) field.removeAttribute('aria-invalid');
  dialog.showModal();
  const field = dialog.querySelector(FIRST_FIELD);
  field?.focus?.();
  // A field inside a closed <details> can't take focus (sign-in's "Open a different list…"); start on the main action.
  if (!field || document.activeElement !== field) dialog.querySelector('.dialog-actions .primary')?.focus?.();
}

// Field-level errors: the browser's validation message goes under the field (linked for screen readers) instead
// of a tooltip bubble, and clears as soon as the field is edited.
function showFieldError(event) {
  const field = event.target;
  event.preventDefault();
  const id = `error-${field.name || field.id}`;
  let message = document.getElementById(id);
  if (!message) {
    message = document.createElement('p');
    message.id = id;
    message.className = 'field-error';
    (field.closest('label') || field).after(message);
  }
  message.textContent = field.validationMessage;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-errormessage', id);
  // Several fields can fail at once; focus the first.
  if (field.form?.querySelector('input:invalid,select:invalid,textarea:invalid') === field) field.focus();
}

function clearFieldError(event) {
  const field = event.target;
  if (field.getAttribute?.('aria-invalid') !== 'true') return;
  document.getElementById(field.getAttribute('aria-errormessage'))?.remove();
  field.removeAttribute('aria-invalid');
  field.removeAttribute('aria-errormessage');
}

document.querySelectorAll('dialog form').forEach(form => {
  form.addEventListener('invalid', showFieldError, true);
  form.addEventListener('input', clearFieldError);
});
