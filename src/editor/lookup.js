'use strict';
// Product-link lookup: link cleaning, the lookup panel and its finish step.

const PRODUCT_API_URL = 'https://santas-workshop-product-api.disney-ll-watch.workers.dev';
const SLOW_LOOKUP_MS = 4500; // when to say the store is slow
const LOOKUP_TIMEOUT_MS = 40000; // the Worker can render a page (Target prices), which takes a while

// Product links: unwrap affiliate redirects and drop tracking, affiliate and cashback parameters,
// keeping whatever a store needs to identify the product or variant.
const TRACKING_PARAMS =
  /^(utm_.+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|_ga|_gl|irclickid|irgwc|cjevent|cjdata|sscid|afsrc|sharedid|subid|clickid|ref|ref_|ranmid|raneaid|ransiteid|pubname|_pos|_psq|_psid|_ss|_sid|_fid)$/i;
// Affiliate redirect hosts and the parameter that holds the destination link.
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
const MAX_REDIRECT_HOPS = 3;

// Sharing from a store app on a phone can paste words around the link ("Check out this item on Amazon
// https://a.co/d/…"), so the first http(s) link in the text is the one used.
function firstLink(raw) {
  const text = String(raw || '').trim();
  return validURL(text) ? text : text.match(/https?:\/\/[^\s<>"]+/i)?.[0] || '';
}

function cleanProductURL(raw) {
  let url;
  try {
    url = new URL(validURL(firstLink(raw)));
  } catch {
    return '';
  }
  url = unwrapRedirects(url);
  stripTracking(url);
  return url.href;
}

function unwrapRedirects(url) {
  for (let hops = 0; hops < MAX_REDIRECT_HOPS; hops++) {
    // Impact links (goto.<store>.com, *.sjv.io, *.pxf.io) carry the destination in "u".
    const isImpact = /^goto\.|\.(sjv\.io|pxf\.io|7eer\.net)$/.test(url.hostname);
    const param = REDIRECT_PARAMS[url.hostname] || (isImpact ? 'u' : null);
    const inner = param && validURL(url.searchParams.get(param) || '');
    if (!inner) break;
    url = new URL(inner);
  }
  return url;
}

// Big stores get their canonical product link; anything else just loses tracking parameters.
function stripTracking(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (/(^|\.)amazon\.[a-z.]+$/.test(host)) {
    const asin = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?]|$)/i)?.[1];
    if (asin) {
      url.pathname = `/dp/${asin.toUpperCase()}`;
      url.search = '';
    }
  } else if (
    (/(^|\.)(walmart|samsclub)\.com$/.test(host) && url.pathname.startsWith('/ip/')) ||
    (/(^|\.)tiktok\.com$/.test(host) && /\/pdp\/|\/view\/product\//.test(url.pathname))
  ) {
    url.search = '';
  } else if (/(^|\.)target\.com$/.test(host) && url.pathname.startsWith('/p/')) {
    const variant = url.searchParams.get('preselect');
    url.search = '';
    if (variant) url.searchParams.set('preselect', variant);
  } else {
    // Rakuten links also use pid and siteID for tracking.
    const rakuten = [...url.searchParams.keys()].some(key => /^ran(mid|eaid|siteid)$/i.test(key));
    for (const key of [...url.searchParams.keys()])
      if (TRACKING_PARAMS.test(key) || (rakuten && /^(pid|siteid)$/i.test(key))) url.searchParams.delete(key);
  }
}

const hostName = url => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// What the lookup could not find, named for the "Missing" line of the preview card.
function missingFields(products) {
  const missing = [];
  if (!products.name) missing.push('name');
  if (typeof products.price !== 'number') missing.push('price');
  if (!validImage(products.imageUrl)) missing.push('photo');
  return missing;
}

function previewCard(products) {
  const photo = validImage(products.imageUrl);
  const store = products.store || hostName(products.url);
  const price = typeof products.price === 'number' ? money(products.price) : '';
  const missing = missingFields(products);
  return (
    (photo
      ? `<img class="lookup-thumb" src="${esc(photo)}" alt="Product photo" referrerpolicy="no-referrer">`
      : `<span class="lookup-thumb lookup-thumb-empty" aria-hidden="true">${icon('gift')}</span>`) +
    `<div class="lookup-info"><strong>${esc(products.name || 'No name found')}</strong>` +
    `<span>${[store, price].filter(Boolean).map(esc).join(' · ')}</span>` +
    (missing.length ? `<span class="lookup-missing">Missing: ${missing.join(', ')}</span>` : '') +
    '</div>'
  );
}

// While a lookup runs: a moving bar (indeterminate, so it has no value), not an empty grey card that looks stuck.
const LOOKUP_LOADING =
  '<div class="lookup-loading" role="progressbar" aria-label="Looking up the product"><span></span></div>';

// One compact card shows what was found; only the missing pieces are flagged.
let shownLookup = {};
function showLookupFields(products = {}, pending = false) {
  shownLookup = pending ? {} : products;
  $('lookup-found-title').hidden = pending;
  $('lookup-fields').classList.toggle('pending', pending);
  $('lookup-fields').innerHTML = pending ? LOOKUP_LOADING : previewCard(products);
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
  const moreFields = $('more-fields');
  if (moreFields) {
    moreFields.hidden = false;
    $('way-link').hidden = false;
  }
  if (form.elements.url) form.elements.url.required = false;
  if (message) $('edit-status').textContent = message;
  form.elements.name.focus();
}
$('lookup-manual').onclick = () => showAllFields();

// After a fetch: ask what was paid and who it's for, then save straight from the panel.
let lookupNote = '';
let foundPrice = null;
const paidChoices = { 'paid-found': 'found', 'paid-other-choice': 'other', 'paid-none': 'none' };

// New items start with nothing chosen; an existing item starts from what it already has.
function initialPaidChoice(found, price, paid, status) {
  if (!editing?.id) return '';
  if (status === 'Searching') return 'none';
  if (found && paid !== '' && Number(paid) === price) return 'found';
  return paid !== '' ? 'other' : '';
}

function askFinish(price) {
  const form = $('edit-form');
  const found = typeof price === 'number' && Number.isFinite(price);
  foundPrice = found ? price : null;
  $('paid-question').textContent = found ? `Did you pay ${money(price)}?` : 'What did you pay?';
  $('paid-found-row').hidden = !found;
  $('paid-found-label').textContent = found ? `Yes, I paid ${money(price)}` : '';
  const paid = form.elements.paid.value;
  const choice = initialPaidChoice(found, price, paid, form.elements.status.value);
  for (const [id, value] of Object.entries(paidChoices)) $(id).checked = value === choice;
  $('paid-other').value = paid;
  $('paid-other').hidden = choice !== 'other';
  const isGift = editing?.kind === 'gifts';
  $('lookup-for').hidden = !isGift;
  if (isGift) showLookupFor(form);
  $('quick-save').textContent = editing?.id ? 'Save changes' : isGift ? 'Save gift' : 'Save item';
  $('finish-error').textContent = '';
  $('lookup-finish').hidden = false;
  $('lookup-dismiss').hidden = true;
  $('paid-question').closest?.('fieldset')?.querySelector('input:not([hidden])')?.focus();
}

// "Who is it for?" starts from the people ticked in the form.
function showLookupFor(form) {
  const chosen = [...form.querySelectorAll('input[name="recipientIds"]:checked')].map(box => box.value);
  $('lookup-for-list').innerHTML = state.recipients.length
    ? personChips('lookupFor', chosen)
    : '<p class="help">No people on your list yet.</p>';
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
    const raw = choice === 'found' ? String(foundPrice) : $('paid-other').value.trim();
    const amount = Number(raw);
    if (raw === '' || !Number.isFinite(amount) || amount < 0 || amount > MAX_PRICE)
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

// Opens the lookup panel in its "Checking…" state; the form stays inert until the lookup ends.
function startLookupPanel(title, progress, dismissLabel) {
  showLookupFields({}, true);
  $('lookup-title').textContent = title;
  $('lookup-progress').textContent = progress;
  $('lookup-dismiss').textContent = dismissLabel;
  $('lookup-tracker').hidden = false;
  $('edit-form').inert = true;
  $('lookup-title').focus();
}

// Copies what the store returned into the form. Prices fill the target (never paid), and only USD prices.
function fillFromProduct(form, product) {
  const productUrl = cleanProductURL(product.url);
  if (productUrl) form.elements.url.value = productUrl;
  if (product.name) form.elements.name.value = product.name;
  if (product.store) form.elements.store.value = product.store;
  if (product.imageUrl) form.elements.imageUrl.value = product.imageUrl;
  const hasPrice = typeof product.price === 'number';
  if (hasPrice && product.currency === 'USD') form.elements.target.value = product.price;
  if (hasPrice && product.currency && product.currency !== 'USD') {
    const note = `Listed price: ${product.price} ${product.currency}. Convert to USD before entering a target price.`;
    form.elements.notes.value = `${note}\n${form.elements.notes.value}`.slice(0, 4000);
  }
}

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
  startLookupPanel('Product lookup', 'Checking the store’s product page…', 'Cancel lookup');

  const slow = setTimeout(() => {
    if (lookup === controller)
      $('lookup-progress').textContent = 'Still checking the store. Prices can take longer to load.';
  }, SLOW_LOOKUP_MS);
  const timeout = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  // A closed dialog, another lookup or a signed-out session must never get this lookup's late result.
  const isCurrent = () => lookup === controller && editing === currentEdit && $('editor').open && isConnected();
  try {
    const response = await fetch(`${PRODUCT_API_URL}/fetch?url=${encodeURIComponent(url)}`, {
      signal: controller.signal,
    });
    const product = await response.json();
    if (!isCurrent()) return;
    if (!response.ok) throw Error(product.error || 'Could not fetch product details.');
    fillFromProduct(form, product);
    showLookupFields(product);
    const advice =
      product.price == null
        ? 'The store didn’t return a price. You can enter it manually.'
        : 'Review the details before saving.';
    const message = (product.note ? product.note + ' ' : '') + advice;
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
