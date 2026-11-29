'use strict';
// Reading a screenshot's OCR text: candidate product names and prices, plus an order total.

// Words from buttons and page furniture, not product names.
const OCR_LABELS =
  /\b(add to cart|buy now|buy with|shop now|visit shop|follow|chat|message|share|reviews?|ratings?|description|specifications|details|overview|shipping|delivery|returns?|coupons?|vouchers?|you may also like|recommended|select|options?|quantity|cart|home|search)\b/i;
const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/;
const validAmount = value => Number.isFinite(value) && value >= 0 && value <= MAX_PRICE;
// A desktop browser's address bar ("frostbuddy.com/products/…", or just the domain), near the top of the text.
const WEB_ADDRESS = /\b((?:[a-z0-9-]+\.)+(?:com|net|org|shop|store|co|us|ca|io))\b(?:\/\S*)?/i;
const ADDRESS_LINES = 3;
// A bookmarks bar under the address bar spans the window, so it reads as one very long line.
const BOOKMARKS_LENGTH = 80;
// A store's menu bar: many words in capitals ("DRINKWARE COZY UPCOMING DROPS BEST SELLERS …").
const MENU_WORDS = 8;

// Ranked names and prices, and the order total if the page shows one. The app shows the top few; the labeling
// tool asks for every option ({ all: true }) so training sees the right answer even when it was ranked low.
function screenshotOptions(text, { all = false } = {}) {
  const raw = String(text || '');
  const amountOf = amountReader(raw);
  const rawLines = raw.split(/\r?\n/);
  const lines = rawLines.map(cleanOcrLine);
  const bar = browserBar(rawLines);
  // An order page also lists "Total $x" (with tax and shipping); "Subtotal" doesn't count.
  const total = amountOf(raw.match(new RegExp('(?<!sub)\\btotal\\b[^$\\n]{0,40}' + AMOUNT.source, 'i')));
  return {
    names: ranked('name', nameOptions(lines, rawLines, bar.end)).slice(0, all ? undefined : 3),
    prices: ranked('price', priceOptions(rawLines, amountOf)).slice(0, all ? undefined : 4),
    total: validAmount(total) ? total : null,
    site: bar.site,
  };
}

// Store names for sites whose domain doesn't capitalize into one ("frostbuddy.com" → "Frost Buddy").
const SITE_STORES = { frostbuddy: 'Frost Buddy', tiktok: 'TikTok Shop', bestbuy: 'Best Buy', samsclub: 'Sam’s Club' };

// "frostbuddy.com" → "Frost Buddy", "target.com" → "Target", "shop.tiktok.com" → "TikTok Shop".
function siteStore(site) {
  const parts = String(site).toLowerCase().split('.');
  const key = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  return SITE_STORES[key] || key.replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

// Desktop screenshots start with the browser's address bar (and often a bookmarks bar). Neither is a name, but the
// address says which store it is. end is the last line of browser bars (-1 for none); site is the bare domain.
function browserBar(rawLines) {
  const index = rawLines.findIndex(line => WEB_ADDRESS.test(line));
  const before = rawLines.slice(0, Math.max(0, index)).filter(line => line.trim()).length;
  if (index < 0 || before >= ADDRESS_LINES) return { end: -1, site: '' };
  const next = rawLines.findIndex((line, i) => i > index && line.trim());
  const end = next > 0 && rawLines[next].trim().length >= BOOKMARKS_LENGTH ? next : index;
  return { end, site: rawLines[index].match(WEB_ADDRESS)[1].toLowerCase().replace(/^www\./, '') };
}

// The top-ranked name and price, plus the order total.
function parseScreenshotText(text) {
  const { names, prices, total } = screenshotOptions(text);
  return { name: names[0]?.text || '', price: prices[0]?.value ?? null, total };
}

// Turns an AMOUNT match into a number. OCR often drops the point in small text ("$15.12" → "$1512"): when other
// amounts on the page have cents, a 3+ digit amount without them is read as cents.
function amountReader(raw) {
  const pageHasCents = /\$\s?\d[\d,]*\.\d{2}(?!\d)/.test(raw);
  return match => {
    if (!match) return null;
    const [, whole, cents] = match;
    if (cents) return Number(whole.replace(/,/g, '') + '.' + cents);
    if (pageHasCents && !whole.includes(',') && whole.length >= 3) return Number(whole) / 100;
    return Number(whole.replace(/,/g, ''));
  };
}

// Collapses spaces and trims OCR noise (bullets, stray symbols) from both ends of a line.
const cleanOcrLine = line =>
  line
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})\]”"']+$/gu, '')
    .trim();

// A name line is mostly letters with at least two words, and isn't a price, rating, "sold" count or button label.
function isNameLine(line) {
  if (
    line.length < 4 ||
    /[$€£]\s?\d/.test(line) ||
    /\d[\d.,]*\s*[kKmM]?\+?\s*sold\b/i.test(line) ||
    /[★☆]|^\d(\.\d)?\s*(\/\s*5|stars?\b|\()/i.test(line)
  )
    return false;
  if (line.length < 30 && OCR_LABELS.test(line)) return false;
  if (isMenuLine(line)) return false;
  return (line.match(/\p{L}/gu) || []).length >= line.length * 0.6 && /\p{L}{2,}\s+\p{L}{2,}/u.test(line);
}

function isMenuLine(line) {
  const letters = (line.match(/\p{L}/gu) || []).length || 1;
  return line.split(' ').length >= MENU_WORDS && (line.match(/\p{Lu}/gu) || []).length >= letters * 0.8;
}

// Names are runs of consecutive name lines, so a title wrapped over several lines stays whole. Lines up to
// skipUntil (browser bars) are never names.
function nameOptions(lines, rawLines, skipUntil = -1) {
  const hasPrice = line => /\$\s?\d/.test(line || '');
  const priceNearby = index => [index - 2, index - 1, index + 1, index + 2].some(j => hasPrice(rawLines[j]));
  // A desktop product page puts the title right above the price, often under a small category line
  // ("TO-GO BUDDY" over "Emerald Glitz"), so that run's last line is offered on its own too.
  const firstPrice = rawLines.findIndex(hasPrice);
  const nextLine = index => rawLines.findIndex((line, i) => i > index && line.trim());
  const option = (block, abovePrice) => {
    const text = block.join(' ').slice(0, 200);
    const letters = (text.match(/\p{L}/gu) || []).length || 1;
    return {
      text,
      f: [
        Math.max(...block.map(line => line.length)) / 100,
        text.length / 200,
        block.length,
        (text.match(/\p{Lu}/gu) || []).length / letters,
        (text.match(/\d/g) || []).length / text.length,
        0, // price within 2 lines: set by the caller
        abovePrice ? 1 : 0,
      ],
    };
  };
  const names = [];
  for (let start = skipUntil + 1; start < lines.length; start++) {
    if (!isNameLine(lines[start])) continue;
    let end = start;
    while (end + 1 < lines.length && isNameLine(lines[end + 1])) end++;
    const abovePrice = firstPrice >= 0 && nextLine(end) === firstPrice;
    const nearby = priceNearby(start) || priceNearby(end) ? 1 : 0;
    const block = lines.slice(start, end + 1);
    const run = option(block, abovePrice);
    run.f[5] = nearby;
    names.push(run);
    if (abovePrice && block.length > 1) {
      const last = option(block.slice(-1), true);
      last.f[5] = priceNearby(end) ? 1 : 0;
      names.push(last);
    }
    start = end;
  }
  return names;
}

// Every distinct $ amount, with features describing where it sits.
function priceOptions(rawLines, amountOf) {
  const prices = [];
  const seen = new Set();
  let firstOnPage = true;
  for (const line of rawLines) {
    let onLine = 0;
    for (const match of line.matchAll(new RegExp(AMOUNT.source, 'g'))) {
      const value = amountOf(match);
      const label = line.slice(0, match.index).toLowerCase();
      if (validAmount(value) && !seen.has(value)) {
        seen.add(value);
        prices.push({
          value,
          f: [
            firstOnPage ? 1 : 0,
            /(?<!sub)\btotal\b/.test(label) ? 1 : 0,
            /subtotal/.test(label) ? 1 : 0,
            /tax|shipping|fee|discount|save|off\b|coupon|voucher/.test(label) ? 1 : 0,
            onLine ? 1 : 0,
            0, // largest: set below
          ],
        });
      }
      firstOnPage = false;
      onLine++;
    }
  }
  const largest = Math.max(0, ...prices.map(price => price.value));
  for (const price of prices) price.f[5] = price.value === largest ? 1 : 0;
  return prices;
}
