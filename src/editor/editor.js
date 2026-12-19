'use strict';
// The gift/recipient editor dialog: form fields, ways to add, saving and deleting.

const PRICE_LIMITS = 'min="0" max="1000000000" step="0.01"';

// A hint goes below the field (linked with aria-describedby) rather than inside the label.
function input(label, name, value = '', type = 'text', extra = '', hint = '') {
  const describedBy = hint ? ` aria-describedby="hint-${name}"` : '';
  const field = `<label>${label}<input name="${name}" type="${type}" value="${esc(value ?? '')}" ${extra}${describedBy}></label>`;
  return hint ? `<div class="field">${field}<p id="hint-${name}" class="help">${hint}</p></div>` : field;
}

const newGift = recipientId => ({
  name: '',
  recipientIds: recipientId ? [recipientId] : [],
  status: 'Searching',
  store: '',
  paid: null,
  target: null,
  url: '',
  imageUrl: '',
  notes: '',
  icon: '🎁',
});

// Opens the editor for a recipient, gift or watchlist item. linkMode is "＋ Add gift": start from a store link,
// a screenshot or manual entry, with the other fields tucked away in #more-fields until needed.
function openEditor(kind, id = null, recipientId = null, linkMode = false) {
  if (!isConnected() || busy) return;
  resetLookup();
  $('edit-status').textContent = '';
  const personal = kind === 'watchlist';
  const list = kind === 'recipient' ? state.recipients : personal ? state.watchlist : state.gifts;
  const existing = list.find(record => record.id === id);
  editing = { kind, id };
  const noun = kind === 'recipient' ? 'recipient' : personal ? 'watchlist item' : 'gift';
  $('dialog-title').textContent = `${id ? 'Edit' : 'Add'} ${noun}`;
  $('delete-item').hidden = !id;
  $('fields').innerHTML =
    kind === 'recipient' ? recipientFields(existing) : giftFields(existing || newGift(recipientId), personal, linkMode);
  $('edit-form').classList.toggle('link-only', kind !== 'recipient' && linkMode);
  resetDeleteConfirm();
  updateEditPhoto();
  wireEditorButtons();
  openDialog($('editor'));
}

function recipientFields(person) {
  return (
    input('Name', 'name', person?.name ?? '', 'text', 'required maxlength="200"') +
    moneyInput('Budget', 'budget', person?.budget, 'For Christmas. Leave blank if unknown.') +
    hiddenField(person) +
    (person ? personSummary(person) : '')
  );
}

// "Only I can see this person": saved to your private workbook (src/google/private.js), so people you share the
// list with never get it. Off, with the reason, when the private workbook couldn't be checked at sign-in.
function hiddenField(person) {
  const status = session.private;
  const checked = person?.hidden ? ' checked' : '';
  const disabled = status?.ready ? '' : ' disabled';
  const help = status?.ready
    ? 'They and their gifts are saved to a separate Google Sheet in your Drive that isn’t shared, so people you share this list with won’t see them. A gift that includes them is hidden too, even if it’s also for someone else. Gifts saved before you hide someone can still show in the shared Sheet’s version history.'
    : `${esc(status?.reason || 'Your private workbook isn’t available.')} Sign in again and allow Google Drive to hide people.`;
  return `<div class="field"><label class="pick"><input type="checkbox" name="hidden" value="yes" aria-describedby="hint-hidden"${checked}${disabled}> Only I can see this person</label><p id="hint-hidden" class="help">${help}</p></div>`;
}

// "3 gifts · 2 bought · $137.00 spent of $150": their share of shared gifts, as on the spending card.
function personSummary(person) {
  const gifts = state.gifts.filter(gift => gift.recipientIds.includes(person.id));
  if (!gifts.length) return '<p class="help person-summary">No gifts for them yet.</p>';
  const { spent, hasBudget } = spendingRow(person);
  const budget = hasBudget ? ` of ${wholeMoney(person.budget)}` : '';
  const counts = `${plural(gifts.length, 'gift')} · ${gifts.filter(bought).length} bought`;
  return `<p class="person-summary">${counts} · ${money(spent)} spent${budget}</p>`;
}

// The link field and its Get details button read as one control.
function productLinkField(url, linkMode) {
  const label = linkMode ? 'Product link' : 'Product link (optional)';
  const extra = linkMode ? 'required maxlength="2000" placeholder="Paste a store link"' : 'maxlength="2000"';
  return `<div class="link-group">${input(label, 'url', url, 'url', extra)}<button type="button" id="fetch-product" class="fetch-product">Get details</button></div>`;
}

const ADD_WAYS = [
  ['link', 'link', 'Link'],
  ['shot', 'camera', 'Screenshot'],
  ['type', 'pencil', 'Type it'],
];

// The three equal ways to add in link mode; "Type it" opens the whole form, the others fill it for you.
function addWays(linkField) {
  const tabs = ADD_WAYS.map(
    ([way, iconName, label], index) =>
      `<button type="button" class="add-way" data-way="${way}" aria-pressed="${index === 0}">${icon(iconName)} ${label}</button>`
  ).join('');
  return (
    `<div class="add-ways" role="group" aria-label="How do you want to add it?">${tabs}</div>` +
    `<div id="way-link" class="add-panel">${linkField}<p class="help">Paste a link and details fill in. Amazon, Target, Walmart and most big stores. TikTok Shop blocks link lookups, so use a screenshot for it.</p></div>` +
    `<div id="way-shot" class="add-panel" hidden><button type="button" id="screenshot-entry" class="drop-zone"><strong>Choose a screenshot</strong><span>or drag one here · paste with ⌘V</span></button><button type="button" id="paste-screenshot" class="paste-screenshot" hidden>${icon('camera')} Paste screenshot</button><p class="help">A product or order page. The name, price and photo are read on this device; the image isn’t uploaded or kept.</p></div>` +
    '<div id="more-fields" hidden>'
  );
}

// Person chips: checkboxes styled as toggle pills, so the form and the lookup step share one picker.
function personChips(name, selectedIds) {
  const chips = state.recipients
    .map(
      person =>
        `<label class="person-chip"><input type="checkbox" name="${name}" value="${esc(person.id)}" ${selectedIds.includes(person.id) ? 'checked' : ''}><span>${person.hidden ? '🔒 ' : ''}${esc(person.name)}</span></label>`
    )
    .join('');
  return `<div class="person-chips">${chips}</div>`;
}

function recipientPicks(gift) {
  return `<fieldset class="form-group recipient-picks"><legend>For</legend>${personChips('recipientIds', gift.recipientIds)}<p class="help">Pick more than one to share a gift; its price is split evenly. Pick no one for Up for grabs.</p></fieldset>`;
}

function statusSegments(current) {
  const options = statuses
    .map(
      status =>
        `<label class="segment"><input type="radio" name="status" value="${status}" ${status === current ? 'checked' : ''}><span>${status}</span></label>`
    )
    .join('');
  return `<fieldset class="form-group"><legend>Status</legend><div class="segmented">${options}</div></fieldset>`;
}

// A dollar field: short label, "$" inside the box, and the hint below it (linked for screen readers).
function moneyInput(label, name, value, hint) {
  const describedBy = hint ? ` aria-describedby="hint-${name}"` : '';
  const help = hint ? `<p id="hint-${name}" class="help">${hint}</p>` : '';
  return `<div><label>${label}<span class="money"><span aria-hidden="true">$</span><input name="${name}" type="number" value="${esc(value ?? '')}" inputmode="decimal" ${PRICE_LIMITS}${describedBy}></span></label>${help}</div>`;
}

function formGroup(title, body) {
  return `<fieldset class="form-group"><legend>${title}</legend>${body}</fieldset>`;
}

function giftFields(gift, personal, linkMode) {
  const linkField = productLinkField(gift.url, linkMode);
  const item =
    input('Gift name', 'name', gift.name, 'text', 'required maxlength="200"') +
    input('Store', 'store', gift.store, 'text', 'maxlength="200"') +
    (linkMode ? '' : linkField);
  const more =
    `<label>Notes<textarea name="notes" rows="3" maxlength="4000">${esc(gift.notes)}</textarea></label>` +
    input('Product image link (optional)', 'imageUrl', gift.imageUrl, 'url', 'maxlength="2000"');
  return (
    (linkMode ? addWays(linkField) : '') +
    formGroup('Item', '<figure id="edit-photo" class="edit-photo" hidden></figure>' + item) +
    (personal ? '' : recipientPicks(gift)) +
    statusSegments(gift.status) +
    `<div class="field-row">${moneyInput('Paid', 'paid', gift.paid, 'Leave blank if unknown.')}${moneyInput('Target', 'target', gift.target, 'What you hope to pay.')}</div>` +
    `<details class="more-details"><summary>More</summary>${more}</details>` +
    (linkMode ? '</div>' : '')
  );
}

// The buttons inside #fields are re-created on every open, so they're wired up here rather than at load.
function wireEditorButtons() {
  const fetchButton = $('fetch-product');
  if (fetchButton) fetchButton.onclick = fetchProductDetails;
  // Shown only where the browser can read pictures from the clipboard (it's the only way to paste on a phone).
  const pasteButton = $('paste-screenshot');
  if (pasteButton) {
    pasteButton.hidden = !canPasteImages();
    pasteButton.onclick = pasteScreenshot;
  }
  const dropZone = $('screenshot-entry');
  if (dropZone) {
    dropZone.onclick = () => $('screenshot-file').click();
    dropZone.addEventListener('dragover', event => {
      event.preventDefault();
      dropZone.classList.add('dragging');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragging'));
    dropZone.addEventListener('drop', event => {
      event.preventDefault();
      dropZone.classList.remove('dragging');
      readScreenshot([...(event.dataTransfer?.files || [])].find(file => /^image\//.test(file.type || '')));
    });
  }
  $('fields')
    .querySelectorAll('.add-way')
    .forEach(button => (button.onclick = () => showWay(button.dataset.way)));
}

// Link-first add: switch between the store-link and screenshot panels, or open the whole form.
function showWay(way) {
  if (way === 'type') return showAllFields();
  $('fields')
    .querySelectorAll('.add-way')
    .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.way === way)));
  $('way-link').hidden = way !== 'link';
  $('way-shot').hidden = way !== 'shot';
  (way === 'link' ? $('edit-form').elements.url : $('screenshot-entry'))?.focus?.();
}

// Large product photo at the top of the gift/watchlist form, following the image field.
function updateEditPhoto() {
  const figure = $('edit-photo');
  if (!figure) return;
  const field = $('edit-form').elements?.imageUrl;
  const src = field ? validImage(field.value.trim()) : '';
  figure.hidden = !src;
  figure.innerHTML = src
    ? `<img src="${esc(src)}" alt="Product photo" referrerpolicy="no-referrer" onerror="this.parentNode.hidden=true">`
    : '';
}
// Pasting a link starts the lookup only on the add-by-link panel, where the link is the whole form. In the full form
// (editing a gift, or "Type it") a pasted link just sits there until Get details, so it can't overwrite typed fields.
function onEditorInput(event) {
  const target = event.target;
  if (target?.name === 'imageUrl') updateEditPhoto();
  const linkOnly = $('edit-form').classList.contains('link-only');
  if (target?.name === 'url' && linkOnly && event.inputType === 'insertFromPaste' && validURL(target.value.trim()))
    fetchProductDetails();
}
$('edit-form').addEventListener('input', onEditorInput);

// Saves the editor's form (plus any overrides from the lookup panel) to the workbook; closes on success.
async function saveEditor(overrides = {}) {
  if (!isConnected() || busy || !editing) return false;
  const data = new FormData($('edit-form'));
  const item = Object.fromEntries(data);
  item.name = (item.name || '').trim();
  if (!item.name) return false;
  const { kind, id } = editing;
  item.id = id || crypto.randomUUID();
  const numberOrNull = key => (item[key] === '' ? null : Number(item[key]));
  if (kind === 'recipient') {
    item.budget = numberOrNull('budget');
    if (data.getAll('hidden').includes('yes')) item.hidden = true;
    else delete item.hidden;
  } else {
    item.paid = numberOrNull('paid');
    item.target = numberOrNull('target');
    // The form has no icon field: keep the gift's existing emoji (rows without a photo show it), else 🎁.
    const existing = (kind === 'watchlist' ? state.watchlist : state.gifts).find(record => record.id === id);
    item.icon = (existing && existing.icon) || '🎁';
    if (item.url) item.url = cleanProductURL(item.url) || item.url;
    if (kind === 'gifts') item.recipientIds = data.getAll('recipientIds');
    Object.assign(item, overrides);
  }
  const next = clone(state);
  const list = kind === 'recipient' ? next.recipients : next[kind];
  const index = list.findIndex(record => record.id === id);
  if (index < 0) list.push(item);
  else list[index] = item;
  const saved = await saveToSheet(next, 'Saved to Google Sheets.');
  if (saved) $('editor').close();
  return saved;
}
$('edit-form').addEventListener('submit', event => {
  event.preventDefault();
  saveEditor();
});

// Delete asks inline in the dialog footer, saying what happens to shared gifts.
function deleteQuestion(kind) {
  return kind === 'recipient'
    ? 'Delete this person? Gifts only for them move to Up for grabs; shared gifts stay with the others.'
    : 'Delete this item?';
}

function setDeleteConfirm(asking) {
  $('delete-confirm').hidden = !asking;
  $('edit-actions').hidden = asking;
  if (asking) $('delete-question').textContent = deleteQuestion(editing.kind);
}

function resetDeleteConfirm() {
  setDeleteConfirm(false);
}

$('delete-item').onclick = () => {
  if (!isConnected() || busy || !editing) return;
  setDeleteConfirm(true);
  $('delete-no').focus();
};
$('delete-no').onclick = () => {
  setDeleteConfirm(false);
  $('delete-item').focus();
};
$('delete-yes').onclick = async () => {
  if (!isConnected() || busy || !editing) return;
  const { kind, id } = editing;
  const listName = kind === 'recipient' ? 'recipients' : kind;
  const index = state[listName].findIndex(item => item.id === id);
  const deleted = {
    listName,
    index,
    record: clone(state[listName][index]),
    // Gifts that lose this person, so Undo can put them back.
    giftIds:
      kind === 'recipient' ? state.gifts.filter(gift => gift.recipientIds.includes(id)).map(gift => gift.id) : [],
  };
  const next = clone(state);
  next[listName] = next[listName].filter(item => item.id !== id);
  // A gift left with no one moves to Up for grabs.
  if (kind === 'recipient')
    next.gifts.forEach(gift => {
      gift.recipientIds = gift.recipientIds.filter(personId => personId !== id);
    });
  const current = session;
  const undo = { label: 'Undo', run: () => session === current && restoreDeleted(deleted) };
  if (await saveToSheet(next, `Deleted “${deleted.record.name}”.`, undo)) $('editor').close();
  else resetDeleteConfirm();
};

// Undo puts the record back into the list as it is now (not the old snapshot), so later edits survive.
function restoreDeleted({ listName, index, record, giftIds }) {
  if (!isConnected() || busy || state[listName].some(item => item.id === record.id)) return Promise.resolve(false);
  const next = clone(state);
  next[listName].splice(Math.min(index, next[listName].length), 0, record);
  for (const gift of next.gifts)
    if (giftIds.includes(gift.id) && !gift.recipientIds.includes(record.id)) gift.recipientIds.push(record.id);
  return saveToSheet(next, `Restored “${record.name}”.`);
}

for (const id of ['close-dialog', 'cancel'])
  $(id).onclick = () => {
    if (!busy) $('editor').close();
  };
$('editor').addEventListener('cancel', event => {
  if (busy || lookup) event.preventDefault();
  if (lookup) $('lookup-dismiss').click();
});
$('editor').addEventListener('close', () => {
  if ($('editor').open) return;
  resetLookup();
  editing = null;
  $('fields').replaceChildren();
  $('edit-status').textContent = '';
});
