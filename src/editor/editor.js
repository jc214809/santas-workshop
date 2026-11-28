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
  updateEditPhoto();
  wireEditorButtons();
  openDialog($('editor'));
}

function recipientFields(person) {
  return (
    input('Name', 'name', person?.name ?? '', 'text', 'required maxlength="200"') +
    input(
      'Budget',
      'budget',
      person?.budget,
      'number',
      PRICE_LIMITS,
      'For Christmas, in dollars. Leave blank if unknown.'
    )
  );
}

function productLinkField(url, linkMode) {
  const field = linkMode
    ? input('Product link', 'url', url, 'url', 'required maxlength="2000" placeholder="Paste a store link"')
    : input('Product link (optional)', 'url', url, 'url', 'maxlength="2000"');
  // In link mode the lookup is the only action on screen, so it is the primary button.
  return `${field}<button type="button" id="fetch-product" class="${linkMode ? 'primary' : ''}">Get details</button>`;
}

// The three ways to add in link mode; the rest of the form opens after a lookup or "Enter details manually".
function addWays(linkField) {
  return (
    `<div class="add-ways" role="group" aria-label="How do you want to add it?"><button type="button" class="add-way" data-way="link" aria-pressed="true">${icon('link')} Store link</button><button type="button" class="add-way" data-way="shot" aria-pressed="false">${icon('camera')} Screenshot</button></div>` +
    `<div id="way-link" class="add-panel">${linkField}<p class="help">Amazon, Target, Walmart and most big stores. TikTok Shop blocks link lookups, so use a screenshot for it.</p></div>` +
    `<div id="way-shot" class="add-panel" hidden><button type="button" id="screenshot-entry" class="drop-zone"><strong>Choose a screenshot</strong><span>or drag one here · paste with ⌘V</span></button><p class="help">A product or order page. The name, price and photo are read on this device; the image isn’t uploaded or kept.</p></div>` +
    `<p class="add-manual">Rather type it? <button type="button" id="manual-entry" class="text-button">Enter details manually</button></p><div id="more-fields" hidden>`
  );
}

function recipientPicks(gift) {
  const boxes = state.recipients
    .map(
      person =>
        `<label class="pick"><input type="checkbox" name="recipientIds" value="${esc(person.id)}" ${gift.recipientIds.includes(person.id) ? 'checked' : ''}>${esc(person.name)}</label>`
    )
    .join('');
  return `<fieldset class="recipient-picks"><legend>For</legend>${boxes}<p class="help">Pick more than one to share a gift; its price is split evenly. Leave all unchecked for Up for grabs.</p></fieldset>`;
}

function giftFields(gift, personal, linkMode) {
  const linkField = productLinkField(gift.url, linkMode);
  const statusOptions = statuses
    .map(status => `<option ${status === gift.status ? 'selected' : ''}>${status}</option>`)
    .join('');
  return (
    '<figure id="edit-photo" class="edit-photo" hidden></figure>' +
    (linkMode ? addWays(linkField) : '') +
    input('Gift name', 'name', gift.name, 'text', 'required maxlength="200"') +
    (personal ? '' : recipientPicks(gift)) +
    `<div class="field-row"><label>Status<select name="status">${statusOptions}</select></label>${input('Store', 'store', gift.store, 'text', 'maxlength="200"')}</div>` +
    `<div class="field-row">${input('Paid', 'paid', gift.paid, 'number', PRICE_LIMITS, 'In dollars. Leave blank if unknown.')}${input('Target', 'target', gift.target, 'number', PRICE_LIMITS, 'In dollars: what you expect to pay.')}</div>` +
    (linkMode ? '' : linkField) +
    input('Product image link (optional)', 'imageUrl', gift.imageUrl, 'url', 'maxlength="2000"') +
    input('Icon / emoji', 'icon', gift.icon, 'text', 'maxlength="20"') +
    `<label>Notes<textarea name="notes" rows="3" maxlength="4000">${esc(gift.notes)}</textarea></label>` +
    (linkMode ? '</div>' : '')
  );
}

// The buttons inside #fields are re-created on every open, so they're wired up here rather than at load.
function wireEditorButtons() {
  const fetchButton = $('fetch-product');
  if (fetchButton) fetchButton.onclick = fetchProductDetails;
  const manual = $('manual-entry');
  if (manual) manual.onclick = () => showAllFields();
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

// Link-first add: switch between the store-link and screenshot panels.
function showWay(way) {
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
$('edit-form').addEventListener('input', event => {
  if (event.target?.name === 'imageUrl') updateEditPhoto();
});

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
  if (kind === 'recipient') item.budget = numberOrNull('budget');
  else {
    item.paid = numberOrNull('paid');
    item.target = numberOrNull('target');
    item.icon = item.icon || '🎁';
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

$('delete-item').onclick = async () => {
  if (!isConnected() || busy || !editing) return;
  const { kind, id } = editing;
  const question =
    kind === 'recipient'
      ? 'Delete this recipient? Gifts only for them move to Up for grabs; shared gifts stay with the others.'
      : 'Delete this item?';
  if (!confirm(question)) return;
  const next = clone(state);
  const listName = kind === 'recipient' ? 'recipients' : kind;
  next[listName] = next[listName].filter(item => item.id !== id);
  // A gift left with no one moves to Up for grabs.
  if (kind === 'recipient')
    next.gifts.forEach(gift => {
      gift.recipientIds = gift.recipientIds.filter(personId => personId !== id);
    });
  if (await saveToSheet(next, 'Deleted from Google Sheets.')) $('editor').close();
};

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
