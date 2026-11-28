'use strict';
// Product-link lookup: link cleaning, the lookup panel and its finish step.
const PRODUCT_API_URL = 'https://santas-workshop-product-api.disney-ll-watch.workers.dev';
// Product links: unwrap affiliate redirects and drop tracking, affiliate and cashback parameters,
// keeping whatever a store needs to identify the product or variant.
const TRACKING_PARAMS =
  /^(utm_.+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|_ga|_gl|irclickid|irgwc|cjevent|cjdata|sscid|afsrc|sharedid|subid|clickid|ref|ref_|ranmid|raneaid|ransiteid|pubname)$/i;
const REDIRECT_PARAMS = {
  'click.linksynergy.com': 'murl',
  'linksynergy.walmart.com': 'murl',
  'go.skimresources.com': 'url',
  'redirect.viglink.com': 'u',
  'www.anrdoezrs.net': 'url',
  'www.dpbolvw.net': 'url',
  'www.jdoqocy.com': 'url',
  'www.kqzyfj.com': 'url',
  'www.tkqlhce.com': 'url',
};
function cleanProductURL(raw) {
  let u;
  try {
    u = new URL(validURL(raw));
  } catch {
    return '';
  }
  for (let hops = 0; hops < 3; hops++) {
    // Impact links (goto.<store>.com, *.sjv.io, *.pxf.io) carry the destination in "u".
    const key = REDIRECT_PARAMS[u.hostname] || (/^goto\.|\.(sjv\.io|pxf\.io|7eer\.net)$/.test(u.hostname) ? 'u' : null);
    const inner = key && validURL(u.searchParams.get(key) || '');
    if (!inner) break;
    u = new URL(inner);
  }
  const host = u.hostname.replace(/^www\./, '');
  if (/(^|\.)amazon\.[a-z.]+$/.test(host)) {
    const asin = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?]|$)/i)?.[1];
    if (asin) {
      u.pathname = `/dp/${asin.toUpperCase()}`;
      u.search = '';
    }
  } else if (
    (/(^|\.)(walmart|samsclub)\.com$/.test(host) && u.pathname.startsWith('/ip/')) ||
    (/(^|\.)tiktok\.com$/.test(host) && /\/pdp\/|\/view\/product\//.test(u.pathname))
  ) {
    u.search = '';
  } else if (/(^|\.)target\.com$/.test(host) && u.pathname.startsWith('/p/')) {
    const variant = u.searchParams.get('preselect');
    u.search = '';
    if (variant) u.searchParams.set('preselect', variant);
  } else {
    const rakuten = [...u.searchParams.keys()].some(k => /^ran(mid|eaid|siteid)$/i.test(k));
    for (const k of [...u.searchParams.keys()])
      if (TRACKING_PARAMS.test(k) || (rakuten && /^(pid|siteid)$/i.test(k))) u.searchParams.delete(k);
  }
  return u.href;
}
const lookupFields = [
  ['name', 'Product name'],
  ['store', 'Store'],
  ['price', 'Listed price'],
  ['currency', 'Currency'],
  ['imageUrl', 'Product image'],
  ['url', 'Product link'],
];
const hostName = url => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
const lookupValue = text => `<span class="lookup-value" title="${esc(text)}">${esc(text)}</span>`;
const lookupPhoto = url =>
  validImage(url)
    ? `<img class="lookup-thumb" src="${esc(validImage(url))}" alt="Product photo" referrerpolicy="no-referrer">`
    : '';
// The values found (not just Found/Unavailable) stay at the top of the panel while you finish.
let shownLookup = {};
function showLookupFields(products = {}, pending = false) {
  shownLookup = pending ? {} : products;
  $('lookup-found-title').hidden = pending;
  $('lookup-fields').innerHTML = lookupFields
    .map(([key, label]) => {
      const found =
        key === 'currency'
          ? products.price != null && Boolean(products.currency)
          : key === 'price'
            ? typeof products.price === 'number'
            : Boolean(products[key]);
      const status = pending ? 'Checking' : found ? 'Found' : 'Unavailable';
      const value =
        status !== 'Found'
          ? ''
          : key === 'imageUrl'
            ? lookupPhoto(products.imageUrl)
            : lookupValue(
                key === 'price' ? money(products.price) : key === 'url' ? hostName(products.url) : String(products[key])
              );
      return `<li><span class="lookup-label">${label}</span>${value}<span class="lookup-badge" data-status="${status}">${status}</span></li>`;
    })
    .join('');
  if (!pending) updateEditPhoto();
}
function resetLookup() {
  if (lookup) lookup.abort();
  lookup = null;
  $('lookup-tracker').hidden = true;
  $('lookup-finish').hidden = true;
  $('lookup-manual').hidden = true;
  $('lookup-screenshot').hidden = true;
  $('shot-choices').hidden = true;
  shotChoices = null;
  $('lookup-dismiss').hidden = false;
  $('edit-form').inert = false;
}
$('lookup-dismiss').onclick = () => {
  resetLookup();
  $('fetch-product')?.focus();
};
// Show every field (manual entry, a failed fetch, or "Review all details").
function showAllFields(message = '') {
  const form = $('edit-form');
  resetLookup();
  form.classList.remove('link-only');
  const more = $('more-fields');
  if (more) more.hidden = false;
  if (more) $('way-link').hidden = false;
  if (form.elements.url) form.elements.url.required = false;
  if (message) $('edit-status').textContent = message;
  form.elements.name.focus();
}
$('lookup-manual').onclick = () => showAllFields();

// After a fetch: ask what was paid and who it's for, then save straight from the panel.
let lookupNote = '',
  foundPrice = null;
const paidChoices = { 'paid-found': 'found', 'paid-other-choice': 'other', 'paid-none': 'none' };
function askFinish(price) {
  const form = $('edit-form'),
    found = typeof price === 'number' && Number.isFinite(price);
  foundPrice = found ? price : null;
  $('paid-question').textContent = found ? `Did you pay ${money(price)}?` : 'What did you pay?';
  $('paid-found-row').hidden = !found;
  $('paid-found-label').textContent = found ? `Yes, I paid ${money(price)}` : '';
  // New items start with nothing chosen; an existing item starts from what it already has.
  const paid = form.elements.paid.value,
    status = form.elements.status.value;
  const choice = !editing?.id
    ? ''
    : status === 'Searching'
      ? 'none'
      : found && paid !== '' && Number(paid) === price
        ? 'found'
        : paid !== ''
          ? 'other'
          : '';
  for (const [id, value] of Object.entries(paidChoices)) $(id).checked = value === choice;
  $('paid-other').value = paid;
  $('paid-other').hidden = choice !== 'other';
  const gift = editing?.kind === 'gifts';
  $('lookup-for').hidden = !gift;
  if (gift) {
    const chosen = new Set([...form.querySelectorAll('input[name="recipientIds"]:checked')].map(box => box.value));
    $('lookup-for-list').innerHTML =
      state.recipients
        .map(
          r =>
            `<label class="pick"><input type="checkbox" name="lookupFor" value="${esc(r.id)}" ${chosen.has(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`
        )
        .join('') || '<p class="help">No people on your list yet.</p>';
  }
  $('quick-save').textContent = editing?.id ? 'Save changes' : gift ? 'Save gift' : 'Save item';
  $('finish-error').textContent = '';
  $('lookup-finish').hidden = false;
  $('lookup-dismiss').hidden = true;
  $('paid-question').closest?.('fieldset')?.querySelector('input:not([hidden])')?.focus();
}
for (const id of Object.keys(paidChoices))
  $(id).onchange = () => {
    $('paid-other').hidden = !$('paid-other-choice').checked;
    if ($('paid-other-choice').checked) $('paid-other').focus();
  };
// Read the panel's answers; returns form overrides, or an error message.
function finishChoices() {
  const choice = paidChoices[Object.keys(paidChoices).find(id => $(id).checked)];
  if (!choice) return { error: 'Choose what you paid, or “I haven’t bought it yet.”' };
  const overrides = {};
  if (choice !== 'none') {
    const raw = choice === 'found' ? String(foundPrice) : $('paid-other').value.trim(),
      amount = Number(raw);
    if (raw === '' || !Number.isFinite(amount) || amount < 0 || amount > 1e9)
      return { error: 'Enter an amount of $0 or more.' };
    overrides.paid = Math.round(amount * 100) / 100;
    // A paid price only counts once the item is bought.
    if ($('edit-form').elements.status.value === 'Searching') overrides.status = 'Purchased';
  }
  if (editing?.kind === 'gifts')
    overrides.recipientIds = [...$('lookup-for-list').querySelectorAll('input[name="lookupFor"]:checked')].map(
      box => box.value
    );
  return { overrides };
}
// Copy the panel's answers into the form so "Review all details" shows them.
function applyToForm(overrides) {
  const form = $('edit-form');
  if ('paid' in overrides) form.elements.paid.value = overrides.paid;
  if (overrides.status) form.elements.status.value = overrides.status;
  if (overrides.recipientIds)
    form.querySelectorAll('input[name="recipientIds"]').forEach(box => {
      box.checked = overrides.recipientIds.includes(box.value);
    });
}
$('quick-save').onclick = async () => {
  const { error, overrides } = finishChoices();
  if (error) {
    $('finish-error').textContent = error;
    return;
  }
  applyShotChoices();
  applyToForm(overrides);
  if (!$('edit-form').elements.name.value.trim()) {
    showAllFields('Add a name, then save.');
    return;
  }
  resetLookup();
  if (!(await saveEditor(overrides))) showAllFields();
};
$('review-details').onclick = () => {
  applyShotChoices();
  const { overrides } = finishChoices();
  if (overrides) applyToForm(overrides);
  showAllFields(`${lookupNote ? lookupNote + ' ' : ''}Review the details, then save.`);
};
$('paid-other').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('quick-save').click();
  }
});

async function fetchProductDetails() {
  const form = $('edit-form');
  const url = cleanProductURL(form.elements.url.value.trim());
  const status = $('edit-status');
  if (!url) {
    status.textContent = 'Paste a valid product link first.';
    return;
  }
  form.elements.url.value = url;
  if (lookup || !isConnected()) return;

  const controller = new AbortController();
  const currentEdit = editing;
  lookup = controller;
  status.textContent = '';
  showLookupFields({}, true);
  $('lookup-title').textContent = 'Product lookup';
  $('lookup-progress').textContent = 'Checking the store’s product page…';
  $('lookup-dismiss').textContent = 'Cancel lookup';
  $('lookup-tracker').hidden = false;
  form.inert = true;
  $('lookup-title').focus();

  const slow = setTimeout(() => {
    if (lookup === controller)
      $('lookup-progress').textContent = 'Still checking the store. Prices can take longer to load.';
  }, 4500);
  const timeout = setTimeout(() => controller.abort(), 40000);
  const isCurrent = () => lookup === controller && editing === currentEdit && $('editor').open && isConnected();
  try {
    const response = await fetch(`${PRODUCT_API_URL}/fetch?url=${encodeURIComponent(url)}`, {
      signal: controller.signal,
    });
    const product = await response.json();
    if (!isCurrent()) return;
    if (!response.ok) throw Error(product.error || 'Could not fetch product details.');
    const productUrl = cleanProductURL(product.url);
    if (productUrl) form.elements.url.value = productUrl;
    if (product.name) form.elements.name.value = product.name;
    if (product.store) form.elements.store.value = product.store;
    if (product.imageUrl) form.elements.imageUrl.value = product.imageUrl;
    if (typeof product.price === 'number' && product.currency === 'USD') form.elements.target.value = product.price;
    if (typeof product.price === 'number' && product.currency && product.currency !== 'USD') {
      const note = `Listed price: ${product.price} ${product.currency}. Convert to USD before entering a target price.`;
      form.elements.notes.value = `${note}\n${form.elements.notes.value}`.slice(0, 4000);
    }
    showLookupFields(product);
    const message =
      (product.note ? product.note + ' ' : '') +
      (product.price == null
        ? 'The store didn’t return a price. You can enter it manually.'
        : 'Review the details before saving.');
    $('lookup-progress').textContent = message;
    status.textContent = message;
    lookupNote = product.note || '';
    askFinish(typeof product.price === 'number' && product.currency === 'USD' ? product.price : null);
  } catch (error) {
    if (!isCurrent()) return;
    const message = error.name === 'AbortError' ? 'The store took too long to respond.' : error.message;
    showLookupFields();
    $('lookup-progress').textContent = message;
    status.textContent = message;
    $('lookup-dismiss').textContent = form.classList.contains('link-only') ? 'Try another link' : 'Back to form';
    $('lookup-manual').hidden = false;
    $('lookup-screenshot').hidden = false;
  } finally {
    clearTimeout(slow);
    clearTimeout(timeout);
  }
}
