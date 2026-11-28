'use strict';
// Rendering the list: gift cards, share prices and the spending summary.
function storeLogo(url) {
  const u = validURL(url);
  return u
    ? `<img class="store-logo" src="${esc(new URL('/favicon.ico', u).href)}" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
}
function sharedLine(g, personId) {
  if (!personId || (g.recipientIds?.length ?? 0) < 2) return '';
  const names = g.recipientIds
    .filter(id => id !== personId)
    .map(id => state.recipients.find(r => r.id === id)?.name)
    .filter(Boolean);
  return `<p class="gift-shared">Shared with ${esc(names.join(', '))} · split ${g.recipientIds.length} ways</p>`;
}
// Under a person, a shared gift leads with their share (what counts toward their budget), with the full price below.
function priceText(g, personId) {
  const n = personId && g.recipientIds?.length > 1 ? g.recipientIds.length : 1,
    value = bought(g) ? g.paid : g.target,
    label = bought(g) ? 'paid' : 'target';
  if (value === null) return bought(g) ? 'Paid price unknown' : 'Target not set';
  return n > 1
    ? `${money(value / n)} share<small class="price-full">of ${money(value)} ${label}</small>`
    : `${money(value)} ${label}`;
}
// Phones get a separate "Spending" tab instead of the chart above the list.
const isPhone = () => Boolean(window.matchMedia?.('(max-width: 600px)').matches);
// Spending summary: three totals, then a card per person with a ring for how much of their budget is used
// (their share of shared gifts). Above the Christmas list on wider screens; its own tab on phones.
function spendingSummary() {
  const chart = $('spending-summary'),
    own = view === 'spending';
  chart.hidden = view === 'personal' || (!own && (isPhone() || !state.recipients.length));
  if (chart.hidden) {
    chart.replaceChildren();
    return;
  }
  if (!state.recipients.length) {
    chart.innerHTML =
      '<h3 id="spending-title" class="spend-title">Spending</h3><p class="empty">Add a recipient to see what you’ve spent on each person.</p>';
    return;
  }
  const rows = state.recipients.map(r => {
    const spent = totals(
        state.gifts.filter(g => g.recipientIds.includes(r.id)),
        r.id
      ).spent,
      has = r.budget !== null,
      pct = has ? (r.budget > 0 ? (spent / r.budget) * 100 : spent > 0 ? Infinity : 0) : -1;
    return { r, spent, has, pct, over: has && spent > r.budget };
  });
  const budgeted = rows.filter(x => x.has),
    spentAll = rows.reduce((n, x) => n + x.spent, 0),
    left = budgeted.reduce((n, x) => n + Math.max(0, x.r.budget - x.spent), 0),
    over = budgeted.filter(x => x.over).length,
    idle = rows.filter(x => !x.spent).length;
  const whole = value => (Number.isInteger(value) ? money(value).replace(/\.00$/, '') : money(value)); // budgets are usually round numbers
  const stat = (value, label) => `<div class="spend-stat"><b>${value}</b><small>${label}</small></div>`;
  const stats =
    stat(money(spentAll), 'spent so far') +
    (budgeted.length
      ? stat(money(left), `left in ${budgeted.length} budget${budgeted.length === 1 ? '' : 's'}`)
      : stat('No budgets', 'set one with Edit person')) +
    stat(`${over} over`, `${idle} not started`);
  // Most of their budget used first (over budget on top); people without a budget last, biggest spend first.
  const cards = rows
    .sort((a, b) => b.pct - a.pct || b.spent - a.spent)
    .map(({ r, spent, has, pct, over }) => {
      const label = !has ? '—' : Number.isFinite(pct) ? `${Math.round(pct)}%` : 'Over',
        fill = over ? 'var(--red)' : 'var(--green)',
        deg = has ? Math.min(100, Number.isFinite(pct) ? pct : 100) * 3.6 : 0;
      const detail = !has
        ? `<p>${money(spent)} spent · no budget</p>`
        : `<p>${money(spent)} of ${whole(r.budget)}</p>${over ? `<p class="spend-over">⚠ ${money(spent - r.budget)} over</p>` : `<p>${money(r.budget - spent)} left</p>`}`;
      return `<li class="spend-card${over ? ' over' : ''}" title="${esc(`${r.name}: ${money(spent)} spent${has ? ` of ${money(r.budget)} budget` : ', no budget set'}`)}"><span class="spend-ring" aria-hidden="true" style="background:conic-gradient(${fill} ${deg.toFixed(1)}deg,var(--line) 0)"><span>${label}</span></span><div><h4>${esc(r.name)}</h4>${detail}</div></li>`;
    })
    .join('');
  chart.innerHTML = `<h3 id="spending-title" class="spend-title">Spending</h3><div class="spend-stats">${stats}</div><ul class="spend-cards">${cards}</ul>`;
}
function giftHTML(g, personal = false, personId = null) {
  return `<article class="gift">${g.imageUrl ? `<img class="gift-photo" src="${esc(validImage(g.imageUrl))}" alt="${esc(g.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">` : `<div class="gift-art" aria-hidden="true">${esc(g.icon)}</div>`}<div class="gift-content"><p class="gift-title">${esc(g.name)}</p><p class="gift-meta">${storeLogo(g.url)}${esc(g.store || 'Retailer not set')}</p>${sharedLine(g, personId)}${g.notes ? `<p class="gift-notes">${esc(g.notes)}</p>` : ''}${g.url ? `<a class="product-link" href="${esc(validURL(g.url))}" target="_blank" rel="noopener noreferrer">Product website</a>` : ''}<div class="gift-bottom"><span class="badge ${g.status === 'Searching' ? 'searching' : ''}">${esc(g.status)}</span><button class="gift-edit" data-edit="${esc(g.id)}" data-personal="${personal}" aria-label="Edit ${esc(g.name)}">Edit</button><span class="price ${bought(g) && g.paid === null ? 'unknown' : ''}">${priceText(g, personId)}</span></div></div></article>`;
}
function render() {
  const connected = isConnected();
  // The Spending tab only exists on phones; a wider screen goes back to the list (with the chart above it).
  if (view === 'spending' && !isPhone()) {
    view = 'christmas';
    document
      .querySelectorAll('[data-view]')
      .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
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
  const t = totals(state.gifts),
    budget = state.recipients.reduce((n, r) => n + (r.budget ?? 0), 0),
    purchased = state.gifts.filter(bought).length;
  $('stats').innerHTML = [
    ['♡', state.recipients.length, 'People on your list'],
    ['🎁', purchased, 'Gifts purchased'],
    ['✧', state.gifts.length - purchased, 'Ideas still to find'],
    ['＄', money(t.spent), `${t.unknown} paid price${t.unknown === 1 ? '' : 's'} unknown`],
  ]
    .map(
      ([icon, value, label]) =>
        `<div class="stat"><span class="stat-icon" aria-hidden="true">${icon}</span><div><strong>${value}</strong><small>${label}</small></div></div>`
    )
    .join('');
  const query = $('search').value.trim().toLowerCase(),
    filter = $('filter').value;
  const matches = (g, name = '') =>
    (filter === 'all' || g.status === filter) &&
    `${g.name} ${g.store} ${g.notes} ${name}`.toLowerCase().includes(query);
  $('section-eyebrow').textContent = view === 'personal' ? 'A LITTLE SOMETHING FOR YOU' : 'THE NICE LIST';
  $('section-title').textContent =
    view === 'personal' ? 'Your personal wishful thinking.' : 'A little something for everyone.';
  $('add-person').hidden = view === 'personal';
  for (const id of ['section-heading', 'cards', 'item-actions']) $(id).hidden = view === 'spending';
  // One entry point: the panel offers a store link, a screenshot, or typing it in.
  $('add-link').textContent = view === 'personal' ? '＋ Add item' : '＋ Add gift';
  if (view === 'personal') {
    $('cards').innerHTML =
      `<section class="recipient wide"><div class="recipient-head"><span class="avatar">☆</span><div><h3>Personal watchlist</h3><small>Separate from Christmas budgets · historical quotes only</small></div></div><div class="gift-list">${
        state.watchlist
          .filter(g => matches(g))
          .map(g => giftHTML(g, true))
          .join('') || '<p class="empty">No matching items. Add something you’re watching.</p>'
      }</div></section>`;
  } else {
    const groups = [...state.recipients, { id: null, name: 'Up for grabs', budget: null }];
    $('cards').innerHTML =
      groups
        .map(r => {
          const gifts = state.gifts.filter(g =>
              r.id === null ? !g.recipientIds.length : g.recipientIds.includes(r.id)
            ),
            shown = gifts.filter(g => matches(g, r.name)),
            t = totals(gifts, r.id);
          if ((query || filter !== 'all') && !shown.length) return '';
          return `<section class="recipient ${r.id === null ? 'wide' : ''}"><div class="recipient-head"><span class="avatar" aria-hidden="true">${r.id === null ? '✧' : esc(r.name.charAt(0).toUpperCase())}</span><div><h3>${esc(r.name)}</h3><small>${gifts.length} gift${gifts.length === 1 ? '' : 's'} · ${gifts.filter(bought).length} purchased</small></div>${r.id !== null ? `<button data-person="${esc(r.id)}" aria-label="Edit ${esc(r.name)} recipient">Edit person</button>` : ''}</div><div class="gift-list">${shown.map(g => giftHTML(g, false, r.id)).join('') || '<p class="empty">A little magic starts with an idea. Add their first gift.</p>'}</div><div class="recipient-foot"><span>${money(t.spent)} known spend${t.unknown ? ` · ${t.unknown} price${t.unknown === 1 ? '' : 's'} unknown` : ''}${r.id !== null ? `<br>${r.budget === null ? 'Budget not set' : `${money(r.budget)} budget · ${money(Math.max(0, r.budget - t.spent))} remaining${t.spent > r.budget ? ' · over budget' : ''}`}` : ''}</span><button data-add-for="${esc(r.id ?? '')}">＋ Add gift</button></div></section>`;
        })
        .join('') || '<p class="empty wide">No matches. Try another search or status.</p>';
  }
  spendingSummary();
  $('storage-state').textContent = busy
    ? 'Working with Google Sheets…'
    : `Google Sheets · ${money(budget)} total set budgets`;
  for (const id of ['load-shared', 'disconnect', 'open-sheet', 'invite', 'add-editor']) $(id).hidden = false;
  $('load-shared').disabled = busy;
  $('disconnect').disabled = busy;
  $('open-sheet').href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(session.sheetId)}/edit`;
}
