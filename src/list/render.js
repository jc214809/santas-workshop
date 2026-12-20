'use strict';
// Rendering the list: person sections, the watchlist and the spending summary (rows are in gift-row.js).

// "1 gift", "2 gifts".
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// "3 Gifts · 1 Bought" under a person's name: Title Case so the counts read as a label, not a sentence.
const titleCase = text => text.replace(/\b[a-z]/g, letter => letter.toUpperCase());

// Marks the tab for the current view as pressed.
function markView() {
  document
    .querySelectorAll('[data-view]')
    .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
}

// Phones get a separate "Spending" tab instead of the summary above the list.
const isPhone = () => Boolean(window.matchMedia?.('(max-width: 600px)').matches);

// Spending summary: a card per person with a ring for how much of their budget is used (their share of shared
// gifts). Clicking a card filters the list to that person. Above the Christmas list on wider screens; its own tab on phones.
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
  const rows = spendingRows();
  // Most of their budget used first (over budget on top); people without a budget last, biggest spend first.
  rows.sort((a, b) => b.percent - a.percent || b.spent - a.spent);
  const cards = rows.map(spendingCard).join('');
  panel.innerHTML = `${title}<ul class="spend-cards">${cards}</ul>`;
}

const spendingRows = () => state.recipients.map(spendingRow);

// One person's spend against their budget. percent is -1 without a budget, Infinity for spend on a $0 budget.
function spendingRow(person) {
  const gifts = state.gifts.filter(gift => gift.recipientIds.includes(person.id));
  const spent = totals(gifts, person.id).spent;
  const hasBudget = person.budget !== null;
  let percent = -1;
  if (hasBudget) percent = person.budget > 0 ? (spent / person.budget) * 100 : spent > 0 ? Infinity : 0;
  return { person, spent, hasBudget, percent, over: hasBudget && spent > person.budget };
}

// Budgets are usually round numbers: "$100" reads better than "$100.00".
const wholeMoney = value => (Number.isInteger(value) ? money(value).replace(/\.00$/, '') : money(value));

// Green while comfortably inside the budget, gold from 80%, red once over it.
function ringColor(percent) {
  if (percent > 100) return 'var(--danger)';
  return percent >= 80 ? 'var(--warning)' : 'var(--success)';
}

function spendingCard({ person, spent, hasBudget, percent, over }) {
  let label = '—';
  if (hasBudget) label = Number.isFinite(percent) ? `${Math.round(percent)}%` : 'Over';
  const fill = ringColor(percent);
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
  const lock = person.hidden ? '🔒 ' : '';
  const note = person.hidden ? ` (only you can see ${esc(person.name)})` : '';
  const pick = `<button class="spend-pick" data-filter-person="${esc(person.id)}" aria-label="Show only ${esc(person.name)}’s gifts${note}">${ring}<div><h4>${lock}${esc(person.name)}</h4>${detail}</div></button>`;
  return `<li class="spend-card${over ? ' over' : ''}" title="${esc(tooltip)}">${pick}</li>`;
}

// The overview card: money first (spent and what's left), a bar for spent against the total budget, then the gift
// counts. Unknown prices show only when there are some.
function renderStats() {
  const overall = totals(state.gifts);
  const purchased = state.gifts.filter(bought).length;
  const budgeted = spendingRows().filter(row => row.hasBudget);
  const budget = budgeted.reduce((sum, row) => sum + row.person.budget, 0);
  const left = budgeted.reduce((sum, row) => sum + Math.max(0, row.person.budget - row.spent), 0);
  const stat = (value, label, kind) =>
    `<div class="stat stat-${kind}"><strong>${value}</strong><small>${label}</small></div>`;
  const unknown = overall.unknown
    ? `<p class="stat-warning">⚠ ${plural(overall.unknown, 'paid price')} unknown</p>`
    : '';
  $('stats').innerHTML =
    '<div class="stats-money">' +
    stat(money(overall.spent), budgeted.length ? `Spent of ${wholeMoney(budget)} budget` : 'Spent', 'spent') +
    stat(budgeted.length ? money(left) : '—', 'Left to spend', 'left') +
    '</div>' +
    overviewBar(overall.spent, budget) +
    '<div class="stats-counts">' +
    stat(`${purchased} of ${state.gifts.length}`, 'Gifts bought', 'count') +
    stat(state.gifts.length - purchased, 'Still to find', 'count') +
    '</div>' +
    unknown;
}

// Spent against the whole budget. Past 100% the bar fills and turns red, and the label says so in words.
function overviewBar(spent, budget) {
  if (!budget) return '';
  const used = Math.round((spent / budget) * 100);
  const over = spent > budget;
  const label = over ? `${used}% of budget used · over budget` : `${used}% of budget used`;
  return `<div class="stats-bar${over ? ' over' : ''}" role="img" aria-label="${label}"><span style="width:${Math.min(100, used)}%"></span></div>`;
}

// "Christmas 2026 · 27 days to go"; after Dec 25 it counts down to next year's.
function christmasCountdown(today = new Date()) {
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let year = today.getFullYear();
  if (midnight > new Date(year, 11, 25)) year += 1;
  const days = Math.round((new Date(year, 11, 25) - midnight) / 864e5);
  if (days === 0) return `Christmas ${year} · Merry Christmas!`;
  return `Christmas ${year} · ${days} ${days === 1 ? 'day' : 'days'} to go`;
}

// Gifts in a section keep their list order unless the toolbar asks for price (unknown last) or status order.
const sortValue = gift => (bought(gift) ? gift.paid : gift.target);
function sortGifts(gifts) {
  if (sortOrder === 'price') return [...gifts].sort((a, b) => (sortValue(b) ?? -1) - (sortValue(a) ?? -1));
  if (sortOrder === 'status') return [...gifts].sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
  return gifts;
}

// Empty states: what to do next, as a button, rather than a blank space.
function emptyState(title, body, button) {
  return `<div class="empty-state"><h3>${title}</h3><p>${body}</p>${button}</div>`;
}
const clearFiltersButton = '<button data-clear-filters>Clear filters</button>';
const noMatches = () => emptyState('No matches', 'Nothing fits this search and filter.', clearFiltersButton);

function renderWatchlist(matches, filtering) {
  const items = sortGifts(state.watchlist.filter(gift => matches(gift))).map(gift => giftHTML(gift, true));
  let empty = '<p class="empty">Nothing here yet. Add something you’re watching.</p>';
  if (filtering) empty = `<p class="empty">No matching items. ${clearFiltersButton}</p>`;
  $('cards').innerHTML =
    `<section class="recipient"><div class="recipient-head"><span class="avatar" aria-hidden="true">${icon('star')}</span><div class="recipient-name"><h3>Personal watchlist</h3><small>Things you’re tracking for yourself. Not counted in Christmas budgets.</small></div></div><div class="gift-list">${items.join('') || empty}</div></section>`;
}

const UP_FOR_GRABS = { id: null, name: 'Up for grabs', budget: null };
// Names a section for folding and filtering; Up for grabs has no recipient id.
const sectionKey = person => person.id ?? 'up-for-grabs';

// filtering (a search or status) hides sections with no matches; the person filter picks sections, empty or not.
function renderChristmasList(matches, filtering) {
  const everyone = [...state.recipients, UP_FOR_GRABS];
  const people = personFilter ? everyone.filter(person => sectionKey(person) === personFilter) : everyone;
  const sections = people.map(person => recipientSection(person, matches, filtering)).join('');
  $('cards').innerHTML = gettingStarted() + (sections || noMatches());
}

// A new list starts with people, then a first gift. Gifts already in Up for grabs count as a start.
function gettingStarted() {
  if (!state.recipients.length && !state.gifts.length)
    return emptyState(
      'Add the people you’re shopping for',
      'Give each person a budget if you like, then add gifts for them.',
      `<button class="primary" data-add-person>${icon('plus')} Add a person</button>`
    );
  if (!state.gifts.length)
    return emptyState(
      'Add your first gift',
      'Paste a store link, use a screenshot, or type it in.',
      `<button class="primary" data-add-for="">${icon('plus')} Add gift</button>`
    );
  return '';
}

const COLLAPSED_KEY = 'santas-workshop-collapsed';

// Which person sections are folded, remembered per browser. Storage can be blocked, so reads and writes are guarded.
function collapsedSections() {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function toggleSection(key) {
  const folded = collapsedSections();
  if (!folded.delete(key)) folded.add(key);
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...folded]));
  } catch {
    // Folding still works for this visit; it just won't be remembered.
  }
  render();
}

// How close a person's spend is to their budget before the header bar turns gold (either side of it).
const BUDGET_NEAR = 10;

// "$137 / $150" with a bar: white while well under budget, gold within $10 either side, red beyond that.
function budgetBar(person, spent) {
  if (person.budget === null || person.id === null) return '';
  const percent = person.budget > 0 ? Math.min(100, (spent / person.budget) * 100) : spent > 0 ? 100 : 0;
  const tone = budgetTone(spent, person.budget);
  const words = { near: ', close to budget', over: ', over budget' };
  const label = `${money(spent)} of ${money(person.budget)} budget${words[tone] || ''}`;
  return `<span class="budget-bar${tone ? ` ${tone}` : ''}" role="img" aria-label="${esc(label)}"><span class="budget-track"><span style="width:${percent.toFixed(1)}%"></span></span><small>${wholeMoney(spent)} / ${wholeMoney(person.budget)}</small></span>`;
}

// '' well under budget, 'near' within BUDGET_NEAR either side, 'over' beyond it. Cents avoid float edges.
function budgetTone(spent, budget) {
  const gap = Math.round(spent * 100) - Math.round(budget * 100);
  if (Math.abs(gap) <= BUDGET_NEAR * 100) return 'near';
  return gap > 0 ? 'over' : '';
}

function recipientHead(person, gifts, folded) {
  const isPerson = person.id !== null;
  const key = sectionKey(person);
  const avatar = isPerson ? esc(person.name.charAt(0).toUpperCase()) : '✧';
  const editButton = isPerson
    ? `<button class="icon-btn" data-person="${esc(person.id)}" aria-label="Edit ${esc(person.name)} recipient">${icon('pencil')}</button>`
    : '';
  const toggle = `<button class="icon-btn" data-collapse="${esc(key)}" aria-expanded="${!folded}" aria-label="${folded ? 'Show' : 'Hide'} ${esc(person.name)}’s gifts">${folded ? '▸' : '▾'}</button>`;
  const counts = titleCase(`${plural(gifts.length, 'gift')} · ${gifts.filter(bought).length} bought`);
  const bar = budgetBar(person, totals(gifts, person.id).spent);
  // Hidden people come from your private workbook; nobody you share the list with sees this section.
  const only = person.hidden ? '🔒 Only You · ' : '';
  return `<div class="recipient-head"><span class="avatar" aria-hidden="true">${avatar}</span><div class="recipient-name"><h3>${esc(person.name)}</h3><small>${only}${counts}</small></div>${bar}${editButton}${toggle}</div>`;
}

// One person's section (or "Up for grabs" for gifts with no one), or '' when a search/filter hides all their gifts.
function recipientSection(person, matches, filtering) {
  const gifts = state.gifts.filter(gift =>
    person.id !== null ? gift.recipientIds.includes(person.id) : !gift.recipientIds.length
  );
  const shown = sortGifts(gifts.filter(gift => matches(gift, person.name)));
  if (filtering && !shown.length) return '';
  const folded = collapsedSections().has(sectionKey(person));
  const list =
    shown.map(gift => giftHTML(gift, false, person.id)).join('') ||
    '<p class="empty">A little magic starts with an idea. Add their first gift.</p>';
  const foot = `<div class="recipient-foot"><span class="foot-warning">${recipientWarnings(person, gifts)}</span><button data-add-for="${esc(person.id ?? '')}">${icon('plus')} Add gift</button></div>`;
  const body = folded ? '' : `<div class="gift-list">${list}</div>${foot}`;
  return `<section class="recipient${folded ? ' folded' : ''}">${recipientHead(person, gifts, folded)}${body}</section>`;
}

// The footer only warns: the header's budget bar already shows spend against budget.
// Over budget is a red chip; unknown prices a gold one (like the overview's warning).
function recipientWarnings(person, gifts) {
  const spend = totals(gifts, person.id);
  const chip = (kind, text) => `<span class="alert-chip ${kind}">${icon('warning')} ${text}</span>`;
  let warnings = '';
  if (person.id !== null && person.budget !== null && spend.spent > person.budget)
    warnings += chip('alert-danger', `${money(spend.spent - person.budget)} over budget`);
  if (spend.unknown) warnings += chip('alert-warning', `${plural(spend.unknown, 'price')} unknown`);
  return warnings;
}

function render() {
  const connected = isConnected();
  // The Spending tab only exists on phones; a wider screen goes back to the list (with the summary above it).
  if (view === 'spending' && !isPhone()) {
    view = 'christmas';
    markView();
  }
  for (const id of ['season-strip', 'item-actions', 'stats', 'workspace', 'fab']) $(id).hidden = !connected;
  $('hero').hidden = connected;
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
  const matches = (gift, name = '') =>
    (statusFilter === 'all' || gift.status === statusFilter) &&
    `${gift.name} ${gift.store} ${gift.notes} ${name}`.toLowerCase().includes(query);
  const personal = view === 'personal';
  $('add-person').hidden = personal;
  for (const id of ['section-heading', 'cards', 'item-actions', 'fab']) $(id).hidden = view === 'spending';
  $('days-to-go').textContent = christmasCountdown();
  renderFilters(personal);
  // One entry point: the panel offers a store link, a screenshot, or typing it in.
  $('add-link-label').textContent = personal ? 'Add item' : 'Add gift';
  $('fab').setAttribute('aria-label', personal ? 'Add item' : 'Add gift');
  const filtering = Boolean(query) || statusFilter !== 'all';
  if (personal) renderWatchlist(matches, filtering);
  else renderChristmasList(matches, filtering);
  spendingSummary();
  renderSyncBar();
}

// Status chips with counts (over the current list), the person filter (Christmas list only) and the sort.
function renderFilters(personal) {
  const items = personal ? state.watchlist : state.gifts;
  const chip = (status, label) => {
    const count = status === 'all' ? items.length : items.filter(gift => gift.status === status).length;
    return `<button class="chip" data-status="${status}" aria-pressed="${status === statusFilter}">${label} <span>${count}</span></button>`;
  };
  $('status-chips').innerHTML = chip('all', 'All') + statuses.map(status => chip(status, status)).join('');
  renderPersonSelect(personal);
  $('sort-select').value = sortOrder;
}

function renderPersonSelect(personal) {
  const sections = [...state.recipients, UP_FOR_GRABS];
  // A filter on someone who has since been deleted (here or elsewhere) falls back to everyone.
  if (!sections.some(person => sectionKey(person) === personFilter)) personFilter = null;
  const option = (value, label) =>
    `<option value="${esc(value)}"${value === (personFilter ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
  const select = $('person-select');
  $('person-field').hidden = personal;
  select.innerHTML = option('', 'Everyone') + sections.map(person => option(sectionKey(person), person.name)).join('');
  select.value = personFilter ?? '';
}

// "Changed elsewhere" comes from a refused save or the check when the tab comes back into view (sheets.js).
function syncLabel() {
  if (busy || hasPendingStatuses()) return 'Saving…';
  return remoteChanged ? 'Changed elsewhere' : '✓ Saved';
}

function renderSyncBar() {
  const label = syncLabel();
  // Rewriting the same text would make some screen readers announce it again on every render.
  if ($('storage-state').textContent !== label) $('storage-state').textContent = label;
  $('storage-state').classList.toggle('stale', remoteChanged && !busy);
  $('sync-now').hidden = !remoteChanged || busy;
  $('load-shared').disabled = busy;
  $('disconnect').disabled = busy;
  $('open-sheet').href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(session.sheetId)}/edit`;
}
