'use strict';
// One gift row, used for the Christmas list and the watchlist: photo, name, status pill, price and notes.

// Where a gift goes when its status pill is pressed (Wrapped is the end).
const nextStatus = gift => statuses[statuses.indexOf(gift.status) + 1] || null;

// The store's own /favicon.ico first. Stores that keep their icon elsewhere (Shopify shops like Frost Buddy put it on
// their CDN, named only in the page's <link rel="icon">) fall back to Google's favicon service, which reads that tag.
// Only the store's domain goes to Google, and only when /favicon.ico fails. If both fail, the logo is removed.
const FAVICON_SERVICE = 'https://www.google.com/s2/favicons?sz=32&domain=';

function storeLogo(url) {
  const link = validURL(url);
  if (!link) return '';
  const { hostname } = new URL(link);
  const icon = new URL('/favicon.ico', link).href;
  const fallback = FAVICON_SERVICE + encodeURIComponent(hostname);
  const onError =
    "if(this.dataset.fallback){this.src=this.dataset.fallback;this.dataset.fallback=''}else this.remove()";
  return `<img class="store-logo" src="${esc(icon)}" data-fallback="${esc(fallback)}" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" onerror="${onError}">`;
}

// Shared gifts show the other recipients as initial chips; the sentence stays for screen readers.
function sharedChips(gift, personId) {
  if (!personId || (gift.recipientIds?.length ?? 0) < 2) return '';
  const others = gift.recipientIds
    .filter(id => id !== personId)
    .map(id => state.recipients.find(person => person.id === id)?.name)
    .filter(Boolean);
  const chips = others.map(
    name => `<span class="share-chip" title="${esc(name)}">${esc(name.charAt(0).toUpperCase())}</span>`
  );
  const label = `Shared with ${others.join(', ')}, split ${gift.recipientIds.length} ways`;
  return `<span class="gift-shared" role="img" aria-label="${esc(label)}">${chips.join('')}</span>`;
}

// Under a person, a shared gift leads with their share (what counts toward their budget), with the full price below.
function priceText(gift, personId) {
  const people = personId && gift.recipientIds?.length > 1 ? gift.recipientIds.length : 1;
  const isBought = bought(gift);
  const value = isBought ? gift.paid : gift.target;
  if (value === null) return isBought ? 'Paid price unknown' : 'Target not set';
  if (people > 1)
    return `${money(value / people)} share<small class="price-full">of ${money(value)} ${isBought ? 'paid' : 'target'}</small>`;
  // Once bought, the target no longer matters: only what was paid shows.
  return isBought ? `Paid ${money(value)}` : `Target ${money(value)}`;
}

// Every row has a 64px square: the photo, or the gift's emoji when there is none.
function giftPicture(gift) {
  if (!gift.imageUrl) return `<div class="gift-art" aria-hidden="true">${esc(gift.icon)}</div>`;
  return `<img class="gift-photo" src="${esc(validImage(gift.imageUrl))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">`;
}

// A pill coloured by status. Pressing it moves the gift to the next status; Wrapped has nowhere to go.
function statusPill(gift, personal) {
  const cls = `pill pill-${gift.status.toLowerCase()}`;
  const next = nextStatus(gift);
  if (!next) return `<span class="${cls}">${esc(gift.status)}</span>`;
  const label = `Status ${gift.status}. Mark ${next.toLowerCase()}`;
  return `<button class="${cls}" data-status="${esc(gift.id)}" data-personal="${personal}" title="Mark ${esc(next.toLowerCase())}" aria-label="${esc(label)}">${esc(gift.status)}</button>`;
}

// The store name in the meta line; it links to the product page when the gift has a link.
function storeName(gift) {
  const name = esc(gift.store || 'Retailer not set');
  const href = validURL(gift.url);
  if (!href) return name;
  const label = `Open ${gift.name} on ${gift.store || 'the store'}`;
  return `<a class="store-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}">${esc(gift.store || 'Store')}</a>`;
}

// The whole row opens the editor (see main.js); the pill and the store name link keep their own jobs.
function giftHTML(gift, personal = false, personId = null) {
  const notes = gift.notes ? `<p class="gift-notes">${esc(gift.notes)}</p>` : '';
  const price = `<span class="price ${bought(gift) && gift.paid === null ? 'unknown' : ''}">${priceText(gift, personId)}</span>`;
  return (
    `<article class="gift-row" tabindex="0" data-edit="${esc(gift.id)}" data-personal="${personal}" aria-label="Edit ${esc(gift.name)}">` +
    `${giftPicture(gift)}<div class="gift-content"><p class="gift-title">${esc(gift.name)}</p>` +
    `<p class="gift-meta">${storeLogo(gift.url)}${storeName(gift)}${sharedChips(gift, personId)}</p>${notes}</div>` +
    `<div class="gift-side">${price}<span class="gift-actions">${statusPill(gift, personal)}</span></div></article>`
  );
}

// Status pill clicks change the list straight away and save in the background. Clicks within STATUS_SAVE_MS of
// each other (on one gift or several) go out as one save; a failed save puts every unsaved status back.
const STATUS_SAVE_MS = 700;
const pendingStatuses = new Map(); // `${listName}:${id}` → { listName, id, from, to }, oldest click first
let pendingSession = null;
let statusTimer = null;

const hasPendingStatuses = () => pendingStatuses.size > 0 && pendingSession === session;

// Leaving the tab (switching apps on a phone, closing it) sends queued statuses now rather than after the wait.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && hasPendingStatuses()) saveStatuses();
});

// Moves a gift to its next status in the open list and queues the save. Returns whether anything changed.
function advanceStatus(id, personal) {
  if (!isConnected()) return false;
  if (pendingSession !== session) pendingStatuses.clear();
  const listName = personal ? 'watchlist' : 'gifts';
  const gift = state[listName].find(item => item.id === id);
  const status = gift && nextStatus(gift);
  if (!status) return false;
  const key = `${listName}:${id}`;
  const from = pendingStatuses.get(key)?.from ?? gift.status;
  pendingStatuses.set(key, { listName, id, from, to: status });
  pendingSession = session;
  gift.status = status;
  render();
  scheduleStatusSave(STATUS_SAVE_MS);
  return true;
}

function scheduleStatusSave(delay) {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(saveStatuses, delay);
}

// Sets each queued gift to the given side of its change (to: the clicked status, from: what was saved).
function applyStatuses(changes, side) {
  for (const change of changes) {
    const gift = state?.[change.listName].find(item => item.id === change.id);
    if (gift) gift.status = change[side];
  }
}

// Saves the queued statuses as one write. Waits while another save is in flight; that save already carries them
// (it was cloned from the open list), so this one only confirms. Resolves true when they were saved.
async function saveStatuses() {
  clearTimeout(statusTimer);
  if (!hasPendingStatuses()) return true;
  if (pendingSession !== session || !isConnected()) {
    pendingStatuses.clear();
    return false;
  }
  if (busy) {
    scheduleStatusSave(STATUS_SAVE_MS);
    return false;
  }
  const batch = [...pendingStatuses.values()];
  pendingStatuses.clear();
  applyStatuses(batch, 'to'); // a Sync since the click may have replaced the list
  const message =
    batch.length === 1 ? `Marked ${batch[0].to.toLowerCase()}.` : `Updated the status of ${batch.length} gifts.`;
  const current = session;
  const saved = await saveToSheet(clone(state), message);
  // Clicks made while this save was in flight are still queued: keep them on the list the save just set.
  const later = [...pendingStatuses.values()];
  if (saved) applyStatuses(later, 'to');
  else if (current === session) {
    // Later clicks first: their "from" is this batch's "to", so this batch's "from" wins where both touch a gift.
    applyStatuses(later, 'from');
    applyStatuses(batch, 'from');
    pendingStatuses.clear();
    clearTimeout(statusTimer);
  }
  render();
  return saved;
}
