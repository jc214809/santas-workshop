'use strict';
// The list data model: statuses, validation and budget totals.
const statuses = ['Searching', 'Purchased', 'Wrapped', 'Delivered'];
const emptyList = () => ({ version: 1, recipients: [], gifts: [], watchlist: [] });
const bought = x => x.status !== 'Searching';
function validate(data) {
  if (
    !data ||
    data.version !== 1 ||
    !Array.isArray(data.recipients) ||
    !Array.isArray(data.gifts) ||
    !Array.isArray(data.watchlist)
  )
    throw Error('Expected a version 1 Santa’s Workshop backup.');
  const text = (v, max = 4000) => {
    if (typeof v !== 'string' || v.length > max) throw Error('Invalid or oversized text field.');
    return v;
  };
  const price = v => {
    if (v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e9)
      throw Error('Prices must be positive numbers or null.');
    return v;
  };
  const ids = new Set();
  const id = v => {
    text(v, 100);
    if (!v || ids.has(v)) throw Error('Missing or duplicate record ID.');
    ids.add(v);
    return v;
  };
  if (data.recipients.length > 500 || data.gifts.length + data.watchlist.length > 5000)
    throw Error('Backup contains too many records.');
  const recipients = data.recipients.map(r => ({ id: id(r.id), name: text(r.name, 200), budget: price(r.budget) }));
  const people = new Set(recipients.map(r => r.id));
  function item(g, personal) {
    if (!statuses.includes(g.status)) throw Error('Invalid gift status.');
    if (!g.name?.trim()) throw Error('A gift needs a name.');
    const recipientIds = personal
      ? []
      : [...new Set(Array.isArray(g.recipientIds) ? g.recipientIds : g.recipientId == null ? [] : [g.recipientId])];
    if (recipientIds.some(r => !people.has(r))) throw Error('Gift points to an unknown recipient.');
    const url = text(g.url, 2000),
      imageUrl = text(g.imageUrl || '', /^data:/.test(g.imageUrl || '') ? PHOTO_MAX : 2000);
    if (url && !validURL(url)) throw Error('Product links must start with http or https.');
    if (imageUrl && !validImage(imageUrl)) throw Error('Image links must start with http or https.');
    return {
      id: id(g.id),
      name: text(g.name, 200),
      ...(!personal ? { recipientIds } : {}),
      status: g.status,
      store: text(g.store, 200),
      paid: price(g.paid),
      target: price(g.target),
      url,
      imageUrl,
      notes: text(g.notes),
      icon: text(g.icon || '🎁', 20),
    };
  }
  return {
    version: 1,
    recipients,
    gifts: data.gifts.map(g => item(g, false)),
    watchlist: data.watchlist.map(g => item(g, true)),
  };
}
function totals(gifts, personId = null) {
  const share = g => (personId && g.recipientIds?.length > 1 ? 1 / g.recipientIds.length : 1);
  return {
    spent: gifts.filter(bought).reduce((n, g) => n + (g.paid ?? 0) * share(g), 0),
    unknown: gifts.filter(g => bought(g) && g.paid === null).length,
  };
}
