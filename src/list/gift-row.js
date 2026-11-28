'use strict';
// One gift row, used for the Christmas list and the watchlist: photo, name, status pill, price and notes.

// Where a gift goes when its status pill is pressed (Delivered is the end).
const nextStatus = gift => statuses[statuses.indexOf(gift.status) + 1] || null;

function storeLogo(url) {
  const link = validURL(url);
  if (!link) return '';
  const icon = new URL('/favicon.ico', link).href;
  return `<img class="store-logo" src="${esc(icon)}" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`;
}

// Shared gifts show the other recipients as initial chips; the sentence stays for screen readers.
function sharedChips(gift, personId) {
  if (!personId || (gift.recipientIds?.length ?? 0) < 2) return '';
  const others = gift.recipientIds
    .filter(id => id !== personId)
    .map(id => state.recipients.find(person => person.id === id)?.name)
    .filter(Boolean);
  const chips = others.map(name => `<span class="share-chip" title="${esc(name)}">${esc(name.charAt(0).toUpperCase())}</span>`);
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
  if (!isBought) return `Target ${money(value)}`;
  if (gift.target === null) return `Paid ${money(value)}`;
  const saved = gift.target - value;
  return `Paid ${money(value)} · target ${money(gift.target)}${saved > 0 ? `<small class="price-saved">saved ${money(saved)}</small>` : ''}`;
}

// Every row has a 64px square: the photo, or the gift's emoji when there is none.
function giftPicture(gift) {
  if (!gift.imageUrl) return `<div class="gift-art" aria-hidden="true">${esc(gift.icon)}</div>`;
  return `<img class="gift-photo" src="${esc(validImage(gift.imageUrl))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">`;
}

// A pill coloured by status. Pressing it moves the gift to the next status; Delivered has nowhere to go.
function statusPill(gift, personal) {
  const cls = `pill pill-${gift.status.toLowerCase()}`;
  const next = nextStatus(gift);
  if (!next) return `<span class="${cls}">${esc(gift.status)}</span>`;
  const label = `Status ${gift.status}. Mark ${next.toLowerCase()}`;
  return `<button class="${cls}" data-status="${esc(gift.id)}" data-personal="${personal}" title="Mark ${esc(next.toLowerCase())}" aria-label="${esc(label)}">${esc(gift.status)}</button>`;
}

function storeLink(gift) {
  const href = validURL(gift.url);
  if (!href) return '';
  return `<a class="store-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(gift.name)} on ${esc(gift.store || 'the store')}">↗ ${esc(gift.store || 'Store')}</a>`;
}

// The whole row opens the editor (see main.js); the pill and store link keep their own jobs.
function giftHTML(gift, personal = false, personId = null) {
  const notes = gift.notes ? `<p class="gift-notes">${esc(gift.notes)}</p>` : '';
  const price = `<span class="price ${bought(gift) && gift.paid === null ? 'unknown' : ''}">${priceText(gift, personId)}</span>`;
  return (
    `<article class="gift-row" tabindex="0" data-edit="${esc(gift.id)}" data-personal="${personal}" aria-label="Edit ${esc(gift.name)}">` +
    `${giftPicture(gift)}<div class="gift-content"><p class="gift-title">${esc(gift.name)}</p>` +
    `<p class="gift-meta">${storeLogo(gift.url)}${esc(gift.store || 'Retailer not set')}${sharedChips(gift, personId)}</p>${notes}</div>` +
    `<div class="gift-side">${price}<span class="gift-actions">${statusPill(gift, personal)}${storeLink(gift)}</span></div></article>`
  );
}

// Moves a gift to its next status through the normal save path.
async function advanceStatus(id, personal) {
  if (!isConnected() || busy) return false;
  const next = clone(state);
  const gift = next[personal ? 'watchlist' : 'gifts'].find(item => item.id === id);
  const status = gift && nextStatus(gift);
  if (!status) return false;
  gift.status = status;
  return saveToSheet(next, `Marked ${status.toLowerCase()}.`);
}
