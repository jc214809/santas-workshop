'use strict';
// The list data model: statuses, validation and budget totals.

const statuses = ['Searching', 'Purchased', 'Delivered', 'Wrapped'];
const emptyList = () => ({ version: 1, recipients: [], gifts: [], watchlist: [] });
// Anything past "Searching" has been bought.
const bought = gift => gift.status !== 'Searching';

const MAX_RECIPIENTS = 500;
const MAX_ITEMS = 5000;
const MAX_PRICE = 1e9;

// Checks a whole list (from the workbook or a JSON backup) and returns a clean copy, or throws.
function validate(data) {
  if (
    !data ||
    data.version !== 1 ||
    !Array.isArray(data.recipients) ||
    !Array.isArray(data.gifts) ||
    !Array.isArray(data.watchlist)
  )
    throw Error('Expected a version 1 Santa’s Workshop backup.');
  if (data.recipients.length > MAX_RECIPIENTS || data.gifts.length + data.watchlist.length > MAX_ITEMS)
    throw Error('Backup contains too many records.');

  const text = (value, max = 4000) => {
    if (typeof value !== 'string' || value.length > max) throw Error('Invalid or oversized text field.');
    return value;
  };
  // null means "unknown"; 0 is a real zero.
  const price = value => {
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PRICE)
      throw Error('Prices must be positive numbers or null.');
    return value;
  };
  const seenIds = new Set();
  const uniqueId = value => {
    text(value, 100);
    if (!value || seenIds.has(value)) throw Error('Missing or duplicate record ID.');
    seenIds.add(value);
    return value;
  };

  const recipients = data.recipients.map(person => ({
    id: uniqueId(person.id),
    name: text(person.name, 200),
    budget: price(person.budget),
    // Only you see a hidden person: they and their gifts are saved to your private workbook (src/google/private.js).
    ...(person.hidden === true ? { hidden: true } : {}),
  }));
  const recipientIdSet = new Set(recipients.map(person => person.id));

  // Rows from before shared gifts have a single recipientId; they load as a recipientIds list.
  const giftRecipients = gift => {
    const ids = Array.isArray(gift.recipientIds)
      ? gift.recipientIds
      : gift.recipientId == null
        ? []
        : [gift.recipientId];
    return [...new Set(ids)];
  };

  function item(gift, personal) {
    if (!statuses.includes(gift.status)) throw Error('Invalid gift status.');
    if (!gift.name?.trim()) throw Error('A gift needs a name.');
    const recipientIds = personal ? [] : giftRecipients(gift);
    if (recipientIds.some(id => !recipientIdSet.has(id))) throw Error('Gift points to an unknown recipient.');
    const url = text(gift.url, 2000);
    const imageUrl = text(gift.imageUrl || '', /^data:/.test(gift.imageUrl || '') ? PHOTO_MAX : 2000);
    if (url && !validURL(url)) throw Error('Product links must start with http or https.');
    if (imageUrl && !validImage(imageUrl)) throw Error('Image links must start with http or https.');
    return {
      id: uniqueId(gift.id),
      name: text(gift.name, 200),
      ...(!personal ? { recipientIds } : {}),
      status: gift.status,
      store: text(gift.store, 200),
      paid: price(gift.paid),
      target: price(gift.target),
      url,
      imageUrl,
      notes: text(gift.notes),
      icon: text(gift.icon || '🎁', 20),
    };
  }

  return {
    version: 1,
    recipients,
    gifts: data.gifts.map(gift => item(gift, false)),
    watchlist: data.watchlist.map(gift => item(gift, true)),
  };
}

// What's been spent. With a personId, a shared gift counts only that person's share (paid / number of people).
function totals(gifts, personId = null) {
  const share = gift => (personId && gift.recipientIds?.length > 1 ? 1 / gift.recipientIds.length : 1);
  return {
    spent: gifts.filter(bought).reduce((sum, gift) => sum + (gift.paid ?? 0) * share(gift), 0),
    unknown: gifts.filter(gift => bought(gift) && gift.paid === null).length,
  };
}
