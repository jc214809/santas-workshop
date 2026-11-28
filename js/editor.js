'use strict';
// The gift/recipient editor dialog: form fields, ways to add, saving and deleting.
function input(label, name, value = '', type = 'text', extra = '') {
  return `<label>${label}<input name="${name}" type="${type}" value="${esc(value ?? '')}" ${extra}></label>`;
}
function openEditor(kind, id = null, recipientId = null, linkMode = false) {
  if (!isConnected() || busy) return;
  resetLookup();
  $('edit-status').textContent = '';
  const personal = kind === 'watchlist',
    list = kind === 'recipient' ? state.recipients : personal ? state.watchlist : state.gifts,
    obj = list.find(x => x.id === id);
  editing = { kind, id };
  $('dialog-title').textContent =
    `${id ? 'Edit' : 'Add'} ${kind === 'recipient' ? 'recipient' : personal ? 'watchlist item' : 'gift'}`;
  $('delete-item').hidden = !id;
  if (kind === 'recipient')
    $('fields').innerHTML =
      input('Name', 'name', obj?.name ?? '', 'text', 'required maxlength="200"') +
      input(
        'Christmas budget ($, blank = unknown)',
        'budget',
        obj?.budget,
        'number',
        'min="0" max="1000000000" step="0.01"'
      );
  else {
    const g = obj || {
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
    };
    const urlField =
      (linkMode
        ? input('Product link', 'url', g.url, 'url', 'required maxlength="2000" placeholder="Paste a store link"')
        : input('Product link (optional)', 'url', g.url, 'url', 'maxlength="2000"')) +
      `<button type="button" id="fetch-product" class="fetch-product">Fetch details</button>`;
    $('fields').innerHTML =
      '<figure id="edit-photo" class="edit-photo" hidden></figure>' +
      (linkMode
        ? `<div class="add-ways" role="group" aria-label="How do you want to add it?"><button type="button" class="add-way" data-way="link" aria-pressed="true"><span aria-hidden="true">🔗</span> Store link</button><button type="button" class="add-way" data-way="shot" aria-pressed="false"><span aria-hidden="true">📷</span> Screenshot</button></div><div id="way-link" class="add-panel">${urlField}<p class="help">Amazon, Target, Walmart and most big stores. TikTok Shop blocks link lookups, so use a screenshot for it.</p></div><div id="way-shot" class="add-panel" hidden><button type="button" id="screenshot-entry" class="drop-zone"><strong>Choose a screenshot</strong><span>or drag one here · paste with ⌘V</span></button><p class="help">A product or order page. The name, price and photo are read on this device; the image isn’t uploaded or kept.</p></div><p class="add-manual">Rather type it? <button type="button" id="manual-entry" class="text-button">Enter details manually</button></p><div id="more-fields" hidden>`
        : '') +
      input('Gift name', 'name', g.name, 'text', 'required maxlength="200"') +
      (!personal
        ? `<fieldset class="recipient-picks"><legend>For</legend>${state.recipients.map(r => `<label class="pick"><input type="checkbox" name="recipientIds" value="${esc(r.id)}" ${g.recipientIds.includes(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`).join('')}<p class="help">Pick more than one to share a gift; its price is split evenly. Leave all unchecked for Up for grabs.</p></fieldset>`
        : '') +
      `<div class="field-row"><label>Status<select name="status">${statuses.map(s => `<option ${s === g.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>${input('Store', 'store', g.store, 'text', 'maxlength="200"')}</div><div class="field-row">${input('Paid price ($, blank = unknown)', 'paid', g.paid, 'number', 'min="0" max="1000000000" step="0.01"')}${input('Target price ($)', 'target', g.target, 'number', 'min="0" max="1000000000" step="0.01"')}</div>` +
      (linkMode ? '' : urlField) +
      input('Product image link (optional)', 'imageUrl', g.imageUrl, 'url', 'maxlength="2000"') +
      input('Icon / emoji', 'icon', g.icon, 'text', 'maxlength="20"') +
      `<label>Notes<textarea name="notes" rows="3" maxlength="4000">${esc(g.notes)}</textarea></label>` +
      (linkMode ? '</div>' : '');
  }
  $('edit-form').classList.toggle('link-only', kind !== 'recipient' && linkMode);
  updateEditPhoto();
  $('editor').showModal();
  const fetchButton = $('fetch-product');
  if (fetchButton) fetchButton.onclick = fetchProductDetails;
  const manual = $('manual-entry');
  if (manual) manual.onclick = () => showAllFields();
  const shot = $('screenshot-entry');
  if (shot) {
    shot.onclick = () => $('screenshot-file').click();
    // Drag a screenshot onto the drop area.
    shot.addEventListener('dragover', event => {
      event.preventDefault();
      shot.classList.add('dragging');
    });
    shot.addEventListener('dragleave', () => shot.classList.remove('dragging'));
    shot.addEventListener('drop', event => {
      event.preventDefault();
      shot.classList.remove('dragging');
      readScreenshot([...(event.dataTransfer?.files || [])].find(f => /^image\//.test(f.type || '')));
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
  const figure = $('edit-photo'),
    field = $('edit-form').elements?.imageUrl;
  if (!figure) return;
  const src = field ? validImage(field.value.trim()) : '';
  figure.hidden = !src;
  figure.innerHTML = src
    ? `<img src="${esc(src)}" alt="Product photo" referrerpolicy="no-referrer" onerror="this.parentNode.hidden=true">`
    : '';
}
$('edit-form').addEventListener('input', event => {
  if (event.target?.name === 'imageUrl') updateEditPhoto();
});
async function saveEditor(overrides = {}) {
  if (!isConnected() || busy || !editing) return false;
  const data = new FormData($('edit-form')),
    item = Object.fromEntries(data);
  item.name = (item.name || '').trim();
  if (!item.name) return false;
  const { kind, id } = editing;
  item.id = id || crypto.randomUUID();
  const number = key => (item[key] === '' ? null : Number(item[key]));
  if (kind === 'recipient') item.budget = number('budget');
  else {
    item.paid = number('paid');
    item.target = number('target');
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
  if (
    !confirm(
      kind === 'recipient'
        ? 'Delete this recipient? Gifts only for them move to Up for grabs; shared gifts stay with the others.'
        : 'Delete this item?'
    )
  )
    return;
  const next = clone(state);
  const list = kind === 'recipient' ? 'recipients' : kind;
  next[list] = next[list].filter(item => item.id !== id);
  if (kind === 'recipient')
    next.gifts.forEach(gift => {
      gift.recipientIds = gift.recipientIds.filter(r => r !== id);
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
