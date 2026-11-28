'use strict';
// Rendering the list: gift cards, share prices and the spending summary.

// "1 gift", "2 gifts".
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Marks the tab for the current view as pressed.
function markView() {
  document
    .querySelectorAll('[data-view]')
    .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
}

// Phones get a separate "Spending" tab instead of the summary above the list.
const isPhone = () => Boolean(window.matchMedia?.('(max-width: 600px)').matches);

function storeLogo(url) {
  const link = validURL(url);
  if (!link) return '';
  const icon = new URL('/favicon.ico', link).href;
  return `<img class="store-logo" src="${esc(icon)}" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`;
}

function sharedLine(gift, personId) {
  if (!personId || (gift.recipientIds?.length ?? 0) < 2) return '';
  const others = gift.recipientIds
    .filter(id => id !== personId)
    .map(id => state.recipients.find(person => person.id === id)?.name)
    .filter(Boolean);
  return `<p class="gift-shared">Shared with ${esc(others.join(', '))} · split ${gift.recipientIds.length} ways</p>`;
}

// Under a person, a shared gift leads with their share (what counts toward their budget), with the full price below.
function priceText(gift, personId) {
  const people = personId && gift.recipientIds?.length > 1 ? gift.recipientIds.length : 1;
  const value = bought(gift) ? gift.paid : gift.target;
  const label = bought(gift) ? 'paid' : 'target';
  if (value === null) return bought(gift) ? 'Paid price unknown' : 'Target not set';
  if (people === 1) return `${money(value)} ${label}`;
  return `${money(value / people)} share<small class="price-full">of ${money(value)} ${label}</small>`;
}

function giftPicture(gift) {
  if (!gift.imageUrl) return `<div class="gift-art" aria-hidden="true">${esc(gift.icon)}</div>`;
  return `<img class="gift-photo" src="${esc(validImage(gift.imageUrl))}" alt="${esc(gift.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">`;
}

function giftHTML(gift, personal = false, personId = null) {
  const notes = gift.notes ? `<p class="gift-notes">${esc(gift.notes)}</p>` : '';
  const link = gift.url
    ? `<a class="product-link" href="${esc(validURL(gift.url))}" target="_blank" rel="noopener noreferrer">Product website</a>`
    : '';
  const badge = `<span class="badge ${gift.status === 'Searching' ? 'searching' : ''}">${esc(gift.status)}</span>`;
  const edit = `<button class="text-button" data-edit="${esc(gift.id)}" data-personal="${personal}" aria-label="Edit ${esc(gift.name)}">Edit</button>`;
  const price = `<span class="price ${bought(gift) && gift.paid === null ? 'unknown' : ''}">${priceText(gift, personId)}</span>`;
  return (
    `<article class="gift">${giftPicture(gift)}<div class="gift-content">` +
    `<p class="gift-title">${esc(gift.name)}</p>` +
    `<p class="gift-meta">${storeLogo(gift.url)}${esc(gift.store || 'Retailer not set')}</p>` +
    `${sharedLine(gift, personId)}${notes}${link}` +
    `<div class="gift-bottom">${badge}${edit}${price}</div></div></article>`
  );
}

// Spending summary: three totals, then a card per person with a ring for how much of their budget is used
// (their share of shared gifts). Above the Christmas list on wider screens; its own tab on phones.
function spendingSummary() {
  const panel = $('spending-summary');
  const ownTab = view === 'spending';
  panel.hidden = view === 'personal' || (!ownTab && (isPhone() || !state.recipients.length));
  if (panel.hidden) {
    panel.replaceChildren();
    return;
  }
  const title = '<h3 id="spending-title" class="spend-title">Spending</h3>';
  if (!state.recipients.length) {
    panel.innerHTML = `${title}<p class="empty">Add a recipient to see what you’ve spent on each person.</p>`;
    return;
  }
  const rows = state.recipients.map(spendingRow);
  // Most of their budget used first (over budget on top); people without a budget last, biggest spend first.
  rows.sort((a, b) => b.percent - a.percent || b.spent - a.spent);
  const cards = rows.map(spendingCard).join('');
  panel.innerHTML = `${title}<div class="spend-stats">${spendingStats(rows)}</div><ul class="spend-cards">${cards}</ul>`;
}

// One person's spend against their budget. percent is -1 without a budget, Infinity for spend on a $0 budget.
function spendingRow(person) {
  const gifts = state.gifts.filter(gift => gift.recipientIds.includes(person.id));
  const spent = totals(gifts, person.id).spent;
  const hasBudget = person.budget !== null;
  let percent = -1;
  if (hasBudget) percent = person.budget > 0 ? (spent / person.budget) * 100 : spent > 0 ? Infinity : 0;
  return { person, spent, hasBudget, percent, over: hasBudget && spent > person.budget };
}

function spendingStats(rows) {
  const budgeted = rows.filter(row => row.hasBudget);
  const spentAll = rows.reduce((sum, row) => sum + row.spent, 0);
  const left = budgeted.reduce((sum, row) => sum + Math.max(0, row.person.budget - row.spent), 0);
  const overCount = budgeted.filter(row => row.over).length;
  const notStarted = rows.filter(row => !row.spent).length;
  const stat = (value, label) => `<div class="spend-stat"><b>${value}</b><small>${label}</small></div>`;
  const leftStat = budgeted.length
    ? stat(money(left), `left in ${plural(budgeted.length, 'budget')}`)
    : stat('No budgets', 'set one with Edit person');
  return stat(money(spentAll), 'spent so far') + leftStat + stat(`${overCount} over`, `${notStarted} not started`);
}

// Budgets are usually round numbers: "$100" reads better than "$100.00".
const wholeMoney = value => (Number.isInteger(value) ? money(value).replace(/\.00$/, '') : money(value));

function spendingCard({ person, spent, hasBudget, percent, over }) {
  let label = '—';
  if (hasBudget) label = Number.isFinite(percent) ? `${Math.round(percent)}%` : 'Over';
  const fill = over ? 'var(--danger)' : 'var(--success)';
  const degrees = hasBudget ? Math.min(100, Number.isFinite(percent) ? percent : 100) * 3.6 : 0;
  let detail = `<p>${money(spent)} spent · no budget</p>`;
  if (hasBudget) {
    const status = over
      ? `<p class="spend-over">${icon('warning')} ${money(spent - person.budget)} over</p>`
      : `<p>${money(person.budget - spent)} left</p>`;
    detail = `<p>${money(spent)} of ${wholeMoney(person.budget)}</p>${status}`;
  }
  const tooltip = `${person.name}: ${money(spent)} spent${hasBudget ? ` of ${money(person.budget)} budget` : ', no budget set'}`;
  const ring = `<span class="spend-ring" aria-hidden="true" style="background:conic-gradient(${fill} ${degrees.toFixed(1)}deg,var(--border) 0)"><span>${label}</span></span>`;
  return `<li class="spend-card${over ? ' over' : ''}" title="${esc(tooltip)}">${ring}<div><h4>${esc(person.name)}</h4>${detail}</div></li>`;
}

function renderStats() {
  const overall = totals(state.gifts);
  const purchased = state.gifts.filter(bought).length;
  $('stats').innerHTML = [
    ['heart', state.recipients.length, 'People on your list'],
    ['gift', purchased, 'Gifts purchased'],
    ['sparkle', state.gifts.length - purchased, 'Ideas still to find'],
    ['dollar', money(overall.spent), `${plural(overall.unknown, 'paid price')} unknown`],
  ]
    .map(
      ([name, value, label]) =>
        `<div class="stat"><span class="stat-icon">${icon(name)}</span><div><strong>${value}</strong><small>${label}</small></div></div>`
    )
    .join('');
}

function renderWatchlist(matches) {
  const items =
    state.watchlist
      .filter(gift => matches(gift))
      .map(gift => giftHTML(gift, true))
      .join('') || '<p class="empty">No matching items. Add something you’re watching.</p>';
  $('cards').innerHTML =
    `<section class="recipient wide"><div class="recipient-head"><span class="avatar" aria-hidden="true">${icon('star')}</span><div><h3>Personal watchlist</h3><small>Separate from Christmas budgets · historical quotes only</small></div></div><div class="gift-list">${items}</div></section>`;
}

const UP_FOR_GRABS = { id: null, name: 'Up for grabs', budget: null };

function renderChristmasList(matches, filtering) {
  const sections = [...state.recipients, UP_FOR_GRABS].map(person => recipientSection(person, matches, filtering));
  $('cards').innerHTML = sections.join('') || '<p class="empty wide">No matches. Try another search or status.</p>';
}

// One person's card (or "Up for grabs" for gifts with no one), or '' when a search/filter hides all their gifts.
function recipientSection(person, matches, filtering) {
  const isPerson = person.id !== null;
  const gifts = state.gifts.filter(gift =>
    isPerson ? gift.recipientIds.includes(person.id) : !gift.recipientIds.length
  );
  const shown = gifts.filter(gift => matches(gift, person.name));
  if (filtering && !shown.length) return '';
  const avatar = isPerson ? esc(person.name.charAt(0).toUpperCase()) : icon('sparkle');
  const editButton = isPerson
    ? `<button data-person="${esc(person.id)}" class="small" aria-label="Edit ${esc(person.name)} recipient">Edit person</button>`
    : '';
  const head = `<div class="recipient-head"><span class="avatar" aria-hidden="true">${avatar}</span><div><h3>${esc(person.name)}</h3><small>${plural(gifts.length, 'gift')} · ${gifts.filter(bought).length} purchased</small></div>${editButton}</div>`;
  const list =
    shown.map(gift => giftHTML(gift, false, person.id)).join('') ||
    '<p class="empty">A little magic starts with an idea. Add their first gift.</p>';
  const foot = `<div class="recipient-foot"><span>${recipientSpend(person, gifts)}</span><button class="small" data-add-for="${esc(person.id ?? '')}">${icon('plus')} Add gift</button></div>`;
  return `<section class="recipient ${isPerson ? '' : 'wide'}">${head}<div class="gift-list">${list}</div>${foot}</section>`;
}

function recipientSpend(person, gifts) {
  const spend = totals(gifts, person.id);
  const unknown = spend.unknown ? ` · ${plural(spend.unknown, 'price')} unknown` : '';
  let budget = '';
  if (person.id !== null) {
    budget =
      person.budget === null
        ? '<br>Budget not set'
        : `<br>${money(person.budget)} budget · ${money(Math.max(0, person.budget - spend.spent))} remaining${spend.spent > person.budget ? ' · over budget' : ''}`;
  }
  return `${money(spend.spent)} known spend${unknown}${budget}`;
}

function render() {
  const connected = isConnected();
  // The Spending tab only exists on phones; a wider screen goes back to the list (with the summary above it).
  if (view === 'spending' && !isPhone()) {
    view = 'christmas';
    markView();
  }
  for (const id of ['item-actions', 'stats', 'workspace']) $(id).hidden = !connected;
  $('sign-in-message').hidden = connected;
  $('connect').hidden = connected;
  $('account-actions').hidden = !connected;
  if (!connected) {
    $('stats').replaceChildren();
    $('cards').replaceChildren();
    $('open-sheet').removeAttribute('href');
    return;
  }
  renderStats();
  const query = $('search').value.trim().toLowerCase();
  const filter = $('filter').value;
  const matches = (gift, name = '') =>
    (filter === 'all' || gift.status === filter) &&
    `${gift.name} ${gift.store} ${gift.notes} ${name}`.toLowerCase().includes(query);
  const personal = view === 'personal';
  $('section-eyebrow').textContent = personal ? 'A LITTLE SOMETHING FOR YOU' : 'THE NICE LIST';
  $('section-title').textContent = personal ? 'Your personal wishful thinking.' : 'A little something for everyone.';
  $('add-person').hidden = personal;
  for (const id of ['section-heading', 'cards', 'item-actions']) $(id).hidden = view === 'spending';
  // One entry point: the panel offers a store link, a screenshot, or typing it in.
  $('add-link-label').textContent = personal ? 'Add item' : 'Add gift';
  if (personal) renderWatchlist(matches);
  else renderChristmasList(matches, Boolean(query) || filter !== 'all');
  spendingSummary();
  renderSyncBar();
}

function renderSyncBar() {
  const budgets = state.recipients.reduce((sum, person) => sum + (person.budget ?? 0), 0);
  $('storage-state').textContent = busy
    ? 'Working with Google Sheets…'
    : `Google Sheets · ${money(budgets)} total set budgets`;
  for (const id of ['load-shared', 'disconnect', 'open-sheet', 'invite', 'add-editor']) $(id).hidden = false;
  $('load-shared').disabled = busy;
  $('disconnect').disabled = busy;
  $('open-sheet').href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(session.sheetId)}/edit`;
}
