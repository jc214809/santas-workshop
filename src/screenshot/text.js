'use strict';
// Reading a screenshot's OCR text: candidate product names and prices, plus an order total.

// Words from buttons and page furniture, not product names.
const OCR_LABELS =
  /\b(add to (cart|bag)|buy now|buy with|shop now|visit shop|follow|chat|message|share|reviews?|ratings?|description|specifications|details|overview|shipping|delivery|returns?|coupons?|vouchers?|you may also like|recommended|select|options?|quantity|cart|home|search)\b/i;
// Lines that are page furniture at any length: social proof, promos, search and store bars, labels, Q&A.
const NOT_NAME = [
  /\b(people|others|shoppers)\b.{0,30}\b(view|viewing|viewed|bought|purchased|looking|looked|watching)/i,
  /\bbought\b.{0,20}\b(last|past|since)\b|\bsold by\b|\bin \d+\+? carts?\b/i,
  /\b(limit(ed time)?|valid (through|thru)|prices? may vary|savings|perks|deal ends|gift offers?|purchase|rewards|members (save|get|collect|earn)|stamps|countdown|rebate|promotions?|use code|code:|\d+% off|% off|shop all|in stock|open until|your store|excluded from|customer highlighted|sponsored|bestseller|top rated|available now|retiring soon|price info)\b/i,
  /\b(looking for|help you find|search|sign in|log in|departments|hover image|zoom|questions?|answers?|write a review|ask something|assistant)\b/i,
  /^(colou?r|size|fit|style|flavou?r|scent|formats?|by|item|model|sku|part|mfr)\b|^shop\s/i,
  /\b(get gifts|drive-thru|curbside|arrives?|pickup time|powered by|notifications?)\b|\bup to \d+%?$/i,
  /\b(highly rated|rated by|interest-free|payments? of|use cookies|cookie (settings|preferences|policy)|governed by|privacy|learn more|prequalify|credit card(holders?)?|click for|ways to (save|pay)|afterpay|klarna|(today['’]?s|our|regular|sale|list|black friday|member) price|how many|would you like|^free (engraving|shipping|returns|delivery|pickup)\b|availab(le|ility)|sustainability|gift guide|starting at|share information|how to get|how you['’]ll get|write an? ?review|^get it (free|by|today|tomorrow)\b|purchased online|^high quality$|started debugging|online price|out of stock|last day to order|ask gemini|ask mylow|see if you qualify|last chance|tech specs|by title,? author|new colou?rs|^best ?seller$|free standard shipping|price valid|while suppl(y|ies) lasts?|^(today|only) at\b|pricing policy|shipping by|store finder|gift cards|change your mind|return within|view in 3d|enter zip)\b/i,
  // A series link or an option picker under the title ("More from the KALLAX series", "Choose cover: Grann black").
  /^more from\b|^(choose|select)\s[\p{L} ]{2,15}:/iu,
  // Store and payment furniture: fulfilment toggles, aisle, benefits, protection plans, badges.
  /\bpickup\b.*\bdelivery\b|\bsnap\b.*\beligible\b|\bebt\b|\blocated in aisle\b|\beveryday low price\b|^learn\b|\bbrowse all\b|\bshow more\b|\border within\b|\bcover this product\b|\bdaily cash\b|\bsold (&|and) shipped\b|\bamazon['’]s choice\b|\bperfect for gifting\b|\bcustomer favou?rite\b|\bconvenient returns\b|\bprice adjustment\b|^pay with\b|^all natural$|\bcollect\b.*\bpoints\b|\bfamily price\b|\bthru \d|\bcolou?r:|\bmy items\b|\bwithin \d+ hours\b|\bhow do you want\b|\bhear overview\b|\bsize:|\btrade-in\b|\bprice guarantee\b|\bexplore what\b|\bfree\s?(shipping|holiday returns|\d+-day returns)\b/i,
  // A row of book formats ("Hardcover eBook Audiobook Large Print", "Paperback").
  /^(\W*(hardcover|paperback|ebook|audiobook|large print|audio cd|nook book|board book|mass market|other formats?)\W*)+$/i,
  // A feature bullet: a short label, a colon, then a sentence ("Universal Smart Integration: Stream content from …").
  /^[\p{Lu}][\p{L} ]{2,30}:\s+\S+(\s+\p{Ll}+){2}/u,
  // A checkout step ("Customize your accessory Step 2 of 3").
  /\bstep\s?\d+\s?of\s?\d+\b/i,
  // A store line ("Pickup at Main St/Oak Rd", "Delivery to 12345").
  /^(pickup|pick up|delivery|delivering|ship(ping)?)\s(at|to|from)\b/i,
  // A nutrition strip ("Sugar Sodium SatFat Protein").
  /\b(sugar|sodium|protein|calories)\b.*\b(sodium|protein|sat ?fat|calories)\b/i,
  // A store picker ("In-Store Schnucks 11th Street Change").
  /^in-store\b.*\bchange\b/i,
  /\bvisit the\b.*\bstore\b/i,
  /\b(item|model|part|mfr|sku)\s*(#|number|:)/i,
  // A spec list ("Apple M5 Pro 18-Core CPU; 48GB Unified Memory; 1TB …") or a wrapped piece of one, with a ")"
  // that its line never opened ("Filament Fabrication)").
  /(;\s.*){2}|^[^(]*\)/,
];
// Breadcrumbs ("Home > Kitchen > Mugs", "Women / Sweaters", OCR's "Women's [Hats [Beanies"). A back link ("< Back")
// is caught before cleaning, which drops the "<".
const BREADCRUMB = /\s[>›»]\s|\s\/\s|(\s\[\p{L}.*){2}/u;
// A trailing scrap of an icon after a name: "<Q", "[4", "WY)", "pp". A unit ("50 pk", "3 lbs") stays.
const TRAILING_SCRAP = /\s+(\S{0,2}[<>[\]{}()|]\S{0,2}|(?!(?:pk|ct|lbs?|ft|qt|pcs?)$)[b-df-hj-np-tv-xz]{1,3})$/;
// A description sentence: one sentence ends and another starts, or it asks a question. A unit ("3 lbs. Total")
// isn't a sentence's end.
const SENTENCE = /\b(?!(?:lbs|pcs|oz|pk|ct|qt|gal|in|ft|vol|approx)\.)\p{L}\p{Ll}{2,}[.!] \p{Lu}/u;
// A line ending a sentence: 5+ words ("… in collaboration with Coca-Cola.") or the lowercase end of a wrapped one
// (". one-of-a-kind candy experience."). Not a unit ("Set, 3 lbs.") or a title OCR put a "." after ("Men's Running
// Shoes.").
const SENTENCE_END =
  /^(?=\s*(?:\S+\s+){4,}|[^\p{L}]*\p{Ll}).*\s(?!(?:lbs|pcs|gal|vol|approx|incl)\.)[\p{L}-]*\p{Ll}{3}\.\s*$/u;
// A trailing star rating ("* 4.8 (467)", "4.6 (20)") after a name on the same line.
const TRAILING_RATING = /\s+[*★☆]?\s*\d\.\d\s*\(\d[\d,.kK]*\)\s*$/;
// Short words that are real; any other word needs three letters, or a digit, to count as a word.
const SHORT_WORDS = /^(a|an|of|to|in|on|by|or|for|the|and|&|\+|-|oz|fl|ft|lb|pc|pk|ct|x|de|la|le|el|no|my|up|go|is|it|at|as|us|tv|uk)$/i;
// A product's rating, reviews or item number sits right under its title.
const PRODUCT_META = /reviews?|ratings?|\(\d[\d,]*\)|\d\.\d\s*\(|\b(item|sku|model|part|mfr)\b|^\W*(shop all|by)\s/i;
// The dollars and cents separator. OCR reads a struck-through price's "." as ":" or "-" ("$109:99", "$50-:00").
const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:(\.|[:\-]{1,2})(\d{2}))?(?!\d)/;
// Words around an amount that make it something other than the price to pay for one item.
const WAS_BEFORE = /\b(was|reg|regular|list|compare at|comp\.?|original|msrp|retail|value)(\s+price)?\b[\s.:]*$/i;
// "Reg." after it, or "SAVE $8.00" (the old price, with what's saved on the new one: Micro Center).
const WAS_AFTER = /^\s*(reg(ular)?\b\.?(?!\s*[:$\d])|save\s*\$)/i;
const PER_UNIT_AFTER = /^\s*(\/\s?(oz|0z|ea|ct|lb|count|unit|each|fl)|per\b|ea\.)/i;
const CONDITIONAL_AFTER = /^\s*(with|vith|w\/)\s/i;
// A price at the end of a line, after other text.
// Words from a column right of a title, at its line's end: Walmart's "You save $111.00" and "Price when purchased
// online".
const SIDE_TAIL = /\s+(you ?save\s*\$\s?[\d.,]+|price when purchased on\S*).*$/i;
const TRAILING_PRICE = /(?<=\S)\s+\$\s?\d[\d,]*(?:\.\d{2})?\s*$/;
// A web address in a line: the browser's address bar.
const URL_LINE = /\b[a-z0-9-]+\.(com|net|org|us)\/\S/i;
// An account balance in the header ("Account $199.81") or a protection plan ("2 Year Plan - $49.99").
const NOT_ITEM_BEFORE = /\b(account|plan)\s*[-–:]?\s*$/i;
const BULK_BEFORE = /\b(or more|buy \d+)\b.{0,8}$/i;
const THRESHOLD_BEFORE = /\b(over|any|every|free|spend|orders?|=)\s*$/i;
const THRESHOLD_AFTER = /^\s*(gift card|purchase|or more|\+|off\b)/i;
// A promo banner's amounts ("Buy $150 in gift cards", "Earn a $200 statement credit", "$2.95 & $4.95 gifts") are
// never the item's price.
const PROMO_LINE = /\b(gift cards?|promo|statement credit|off your|sampler|gifts details|limited time only|earn an?|bonus|sponsored|try \d+ days|stamps)\b/i;
// A was price is cut to at least this share of it; a much smaller amount beside a price is a monthly payment in
// the next column ("$139.99 $35.00").
const MARKDOWN_FLOOR = 0.4;
// A row of this many prices is a carousel of other products.
const CAROUSEL_ROW = 4;
// What's saved is on the was price's line or at most this many lines under it.
const SAVE_LINES = 2;
// A line OCR made of an icon between a title's lines (". [1] .", "\"n") is at most this long, with no two letters.
const SPECK_LENGTH = 8;
// "Pay in 4 interest-free payments of $6.25", "or 4 payments of $24.94 with Afterpay".
const INSTALMENT = /\b(\d)\s*(?:interest[- ]free\s+)?payments?\s+of\s*$/i;
const INSTALMENT_ANY = /\bpayments?\s+of\s*$|\/\s?mo\b|\bper month\b/i;
// "$99 & payments starting at" (OCR: "poyments"): a down payment, not the price.
const INSTALMENT_AFTER = /^\s*(&|and)?\s*p\Syments?\b/i;
// A review count after an amount ("$123.45 45 (28392 Reviews)", "$8.47 (13)") or a stray bracket ("$2)"): the
// amount is a misread rating or icon. A price after the review count ("(22 reviews) $19.99") is real.
const REVIEWS_AFTER = /^\s*\)|^\s*\(\d[\d,]+\)|^[^$]*\(\d[\d,]*\s*(reviews?|ratings?)\)/i;
const validAmount = value => Number.isFinite(value) && value >= 0 && value <= MAX_PRICE;
// A desktop browser's address bar ("frostbuddy.com/products/…", or just the domain), near the top of the text.
const WEB_ADDRESS = /\b((?:[a-z0-9-]+\.)+(?:com|net|org|shop|store|co|us|ca|io))\b(?:\/\S*)?/i;
const ADDRESS_LINES = 3;
// A bookmarks bar under the address bar spans the window, so it reads as one very long line.
const BOOKMARKS_LENGTH = 80;
// A row of variant buttons with their prices has at least this many ("$7.96 $8.46 $11.96 …").
const VARIANT_ROW = 3;
// A title sits at most this many text lines above the main price.
const ABOVE_PRICE_LINES = 6;
// A store's menu bar: many words in capitals ("DRINKWARE COZY UPCOMING DROPS BEST SELLERS …").
const MENU_WORDS = 8;
// A desktop menu bar in title case is longer than a title that's all capitalised words ("Hunting Shooting
// Suppressors Personal Protection Fishing Camping …"), or names several store departments.
const TITLE_MENU_WORDS = 9;
const DEPARTMENTS =
  /^(women|men|kids|baby|home|shoes|beauty|accessories|deals|sale|clearance|gifts|services|brands|pharmacy|grocery|toys|electronics|health|seasonal|bakery|frozen|pantry|beverages|fresh|floral|jewelry|holiday|outlet|support|new|clothing|furniture|outdoor|bedding|arrivals|registry|coupons|savings|membership|locations|travel|optical|photo|appliances|bathroom|flooring|kitchen|lighting|tools|paint|plumbing|electrical|hardware|installations|maintenance)$/i;
const DEPARTMENT_WORDS = 4;
// A description runs on in lower case: at least this many words, half of them starting lower case.
const PROSE_WORDS = 9;
// A feature list's bullet, as OCR reads it ("+ Each image carefully selected …", "• Immersive Sound: …"): the line is
// about the item, not its title. Not "»", an order page's icon before its item ("» Plush Reindeer Slippers …").
const FEATURE_BULLET = /^\s*[•·*+▪●◦]\s+\S/;
// A menu bar's dropdown carets, as read ("… Infrastructure ~ Computers & Accessories ~~ Services v Support ~"): two
// or more between words. Cleaning cuts a line at " ~~ ", so this is checked on the line as read.
const DROPDOWN_MENU = /(\s(~~?|v|∨|⌄)\s.*){2}/;
// A wrapped description line has at least this many words.
const DESCRIPTION_WORDS = 5;
// A store's badge under a title ("Doorbuster") isn't the title's last word.
const BADGE = /^(doorbuster|bestseller|exclusive|clearance|sale|new|limited|trending|popular)$/i;
// A phone app's header (search bar, cart total) fills the lines up to this one under the status bar.
const HEADER_LINES = 4;

// Ranked names and prices, and the order total if the page shows one.
function screenshotOptions(text, nameText) {
  const raw = joinSplitDigits(String(text || ''));
  const amountOf = amountReader(raw);
  const rawLines = raw.split(/\r?\n/);
  // Names may come from a copy with a side column's words cut off (withoutColumnTails), line for line the same.
  const nameRaw = nameText ? joinSplitDigits(String(nameText)).split(/\r?\n/) : rawLines;
  const nameLines = nameRaw.length === rawLines.length ? nameRaw : rawLines;
  const lines = nameLines.map(cleanOcrLine);
  const bar = browserBar(rawLines);
  // An order page also lists "Total $x" (with tax and shipping); "Subtotal" doesn't count.
  const total = amountOf(raw.match(new RegExp('(?<!sub)\\btotal\\b[^$\\n]{0,40}' + AMOUNT.source, 'i')));
  const prices = ranked('price', priceOptions(rawLines, amountOf));
  const mainPrice = prices[0]?.line ?? -1;
  return {
    names: ranked('name', nameOptions(lines, nameLines, bar.end, mainPrice)).slice(0, 3),
    prices: prices.slice(0, 4).map(({ line, ...price }) => price),
    total: validAmount(total) ? total : null,
    site: bar.site,
  };
}

// OCR spaces out a big price's digits ("$1 1.89", "$ 1 5 99"): they're put back together, and a missing point is
// then read as usual. An amount with a percent after it ("$5 10%") is left alone.
function joinSplitDigits(raw) {
  return withDollarSigns(raw).replace(/\$ ?(\d(?: \d)* \d+(?:\.\d{2})?)(?![\d.%])/g, (whole, digits) => '$' + digits.replace(/ /g, ''));
}

// OCR can lose a price's "$" or read it as "S": a line starting with an amount in cents ("34.99 Reg-39.99", "19.99")
// or "S58.41" gets it back. A size ("10.25 oz") is left alone.
function withDollarSigns(raw) {
  return raw
    .replace(/^(\s*)(\d{1,4}\.\d{2})(?![\d.%]|\s*(oz|0z|fl|lbs?|in|ft|ml|g|kg|ct|pk|mm|cm)\b)/gim, '$1$$$2')
    .replace(/(^|\s)S(\d{1,4}\.\d{2})(?![\d.])/g, '$1$$$2');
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
    const [, whole, , cents] = match;
    if (cents) return Number(whole.replace(/,/g, '') + '.' + cents);
    if (pageHasCents && !whole.includes(',') && whole.length >= 3) return Number(whole) / 100;
    return Number(whole.replace(/,/g, ''));
  };
}

// A store's urgent call before a title on the same line ("Better Hurry! Women's Petite Max 600 Down Long Maxi"): up to
// three words ending in "!", then a capital.
const URGENT_LEAD = /^(?:[\p{L}'’]+\s){0,2}[\p{L}'’]+!\s+(?=\p{Lu})/u;
// Collapses spaces and trims OCR noise (bullets, stray symbols) from both ends of a line. A trailing star rating
// goes, and so does a right-hand column after a wide gap OCR marks "~~" ("… to ~~ Paperback").
const cleanOcrLine = line =>
  withoutLeadingScraps(line.replace(/\s+/g, ' ').trim())
    .replace(URGENT_LEAD, '')
    .replace(/\s~~\s.*$/, '')
    .replace(TRAILING_RATING, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})\]”"']+$/gu, '')
    .replace(/\s\p{Ll}$/u, '')
    .replace(TRAILING_SCRAP, '')
    .replace(TRAILING_SCRAP, '')
    .trim();

// A name line is mostly letters with at least two words, and isn't a price, rating, "sold" count, button label or
// page furniture. A line continuing a name may be one capitalised word ("Baryonyx"), and after a line left open
// (continuation 'open': it ends in "," "&" "-" or "with") mostly digits ("1/4in. & 1/2in. Drive").
function isNameLine(line, continuation = false) {
  if (
    line.length < 4 ||
    /[$€£]\s?\d/.test(line) ||
    /\d[\d.,]*\s*[kKmM]?\+?\s*sold\b/i.test(line) ||
    /[★☆]|^\d(\.\d)?\s*(\/\s*5|stars?\b|\()/i.test(line)
  )
    return false;
  if (line.length < 30 && OCR_LABELS.test(line)) return false;
  // A title's parenthetical wrapped onto its own lines ("(B&N Exclusive Edition)", "(2026 B&N Children's" / "Book of
  // the Year)"): cleaning drops a line's leading "(", so its ")" looks unmatched and its year and initials unwordy.
  if (continuation === 'paren') {
    const letters = (line.match(/\p{L}/gu) || []).length;
    return !isMenuLine(line) && !PRODUCT_META.test(line) && /\p{L}{3,}/u.test(line) && letters >= line.length * 0.35;
  }
  // A box set's titles go on " / " after its first line ("The Hobbit / The" / "Fellowship of the Ring /"); a breadcrumb
  // never carries a title on.
  const crumb = continuation ? BREADCRUMB.test(line.replace(/\s\/(\s|$)/g, ' ')) : BREADCRUMB.test(line);
  if (isMenuLine(line) || (!continuation && isProse(line)) || crumb || SENTENCE.test(line) || question(line)) return false;
  // A title starts with a capital, a digit or a brand in lower case before a capitalised word ("adidas Samba OG");
  // a wrapped description's line starts with two lower-case words and runs on ("compartments to organize, store,
  // and transport pieces"). A short line of them is a label ("days hours mins secs" over a countdown).
  if (!continuation && /^\p{Ll}{3,}\W*\s\p{Ll}/u.test(line) && line.split(' ').length >= DESCRIPTION_WORDS) return false;
  if (NOT_NAME.some(pattern => pattern.test(line))) return false;
  if (!wordy(line) && !wordy(line.replace(DIMENSIONS, ' ').replace(/\s+/g, ' ').trim())) return false;
  const letters = (line.match(/\p{L}/gu) || []).length;
  if (continuation && /^\p{Lu}\p{Ll}{3,}$/u.test(line)) return !BADGE.test(line);
  // A wrapped line starting "with …" or "and …" carries on the title ("with (1) 2.0 Ah Battery, (1) 4.0 Ah").
  if (continuation === true && /^(with|and|plus|for|of|in)\s/.test(line)) continuation = 'open';
  if (continuation === 'open') return /\p{L}{3,}/u.test(line) && letters >= line.length * 0.35;
  // A wrapped title's last line can be mostly sizes ("Popcorn, 0.625 oz., 50 pk."), but not a rating or item number.
  if (continuation && /^\p{Lu}\p{Ll}{2,}/u.test(line) && !PRODUCT_META.test(line)) return letters >= line.length * 0.35;
  // A wrapped line may break its words with punctuation ("Tower, 3 lbs. Total").
  // A title's words may sit between sizes ("Philips 65\" Class 7875 Series 4K UltraHD").
  // A model number ("Dell Pro 5 Mouse - MS3320W") is short words and digits: when nearly every mark is a letter or
  // digit, spaces don't count against it. OCR debris ("emm—— BY Pair it with (3) J") has other marks.
  // A size ("57 7/8x57 5/8 \"", "21 5/8x21 5/8") is part of a title, so it doesn't count against its letters.
  line = line.replace(DIMENSIONS, ' ').trim();
  const marks = line.replace(/\s/g, '');
  const tidy = (line.match(/[\p{L}\p{N}]/gu) || []).length >= marks.length * 0.9;
  const enough = letters >= (tidy ? marks.length : line.length) * 0.6;
  return enough && /\p{L}{2,}[\s\S]*\s\p{L}{2,}/u.test(line);
}

// A question is page talk ("Is this right?", "Need a gift sooner? Send …"), unless it's a title's first part in title
// case with more after it ("Is This a Plum? A Peek-Through Picture Book").
function question(line) {
  const at = line.indexOf('?');
  if (at < 0) return false;
  const words = line.slice(0, at).split(' ').filter(word => /\p{L}{2,}/u.test(word) && !SHORT_WORDS.test(word));
  const titled = words.length > 0 && words.every(word => /^\p{Lu}/u.test(word));
  return !(titled && /\?\s+\p{Lu}/u.test(line));
}

// A size in inches: "57 7/8x57 5/8 \"", "31 1/2x11x41 3/4", "46 1/2x30 3/4\"", or one length with its inch mark
// ("39 ¼ \"", which OCR reads "39 % \"").
const DIMENSIONS = /\d+(\s\d\/\d+)?\s?(x\s?\d+(\s\d\/\d+)?)+\s?["”]?|\d+\s?([¼½¾⅛⅜⅝⅞%]|\s\d\/\d+)\s?["”]/g;

// OCR of a photo comes out as short scraps ("o Uo py Ev", "CoosScooC OQ mmm"): most of a name's words are real.
function wordy(line) {
  const words = line.split(' ');
  // Brand initials start a title ("UA Charged", "UA Freedom Motion"): two capitals before a capitalised real word.
  const initials = /^\p{Lu}{2}$/u.test(words[0]) && /^\p{Lu}\p{Ll}/u.test(words[1] || '') && realWord(words[1]) ? 1 : 0;
  return words.filter(realWord).length + initials >= words.length * 0.7;
}

// A word with a digit, a short word that's real, or three letters or more with a vowel and no jumbled capitals.
function realWord(word) {
  const bare = word.replace(/^[^\p{L}\p{N}&+-]+|[^\p{L}\p{N}]+$/gu, '');
  // A dash between a title's parts ("Stitch Plush – Lilo & Stitch – Mini", "Keyboard - AW420K").
  if (/^[-–—]$/.test(word)) return true;
  if (/\d/.test(bare) || SHORT_WORDS.test(bare)) return true;
  // Options joined by a slash ("black/Grann", "natural/beige/Vissle") are words each.
  if (/^\p{L}+(\/\p{L}+)+$/u.test(bare)) return bare.split('/').every(part => SHORT_WORDS.test(part) || realWord(part));
  return /^\p{L}[\p{L}'’.-]{2,}$/u.test(bare) && /[aeiouy]/i.test(bare) && !/\p{Ll}\p{Lu}.*\p{Ll}\p{Lu}/u.test(bare);
}

// Drops scraps of an icon before a name ("i | Lip Sleeping Mask", "Qo Miss Dior"), keeping at least two words. Two
// capitals before a real word are a brand ("UA x USA Limitless"), not a scrap.
function withoutLeadingScraps(line) {
  const words = line.split(' ');
  const brand = () => /^\p{Lu}{2}$/u.test(words[0]) && realWord(words[1]);
  while (words.length > 2 && !realWord(words[0]) && !/\d/.test(words[0]) && !brand()) words.shift();
  return words.join(' ');
}

// A menu bar in capitals or in title case, or a bar of departments or brands.
function isMenuLine(line) {
  const letters = (line.match(/\p{L}/gu) || []).length || 1;
  const words = line.split(' ');
  // A title in capitals has a size in it ("YETI RAMBLER 64-OZ. BOTTLE"); a menu doesn't.
  const sized = /\d\s?-?\s?(oz|0z|in|ft|pc|pk|ct|lbs?|qt|gal|ml)\b/i.test(line);
  if (words.length >= MENU_WORDS && !sized && (line.match(/\p{Lu}/gu) || []).length >= letters * 0.8) return true;
  // "iPad" and "iPhone" count as capitalised in a menu ("Store Mac iPad iPhone Watch …").
  const capitalised = words.filter(word => /^[\p{Lu}&]|^i\p{Lu}/u.test(word)).length;
  if (words.length >= TITLE_MENU_WORDS && capitalised === words.length && !/[\d()]|\s[-–—]\s/.test(line))
    return true;
  // Several departments, or fewer with one said twice ("Deals YourPicks New Black Friday Deals …").
  const departments = words.filter(word => DEPARTMENTS.test(word)).map(word => word.toLowerCase());
  const distinct = new Set(departments).size;
  if (distinct >= DEPARTMENT_WORDS || (departments.length >= 3 && distinct < departments.length)) return true;
  // A bar of store or brand names repeats them ("Williams Sonoma Williams Sonoma Home …", "Clarks Clarks Clarks …").
  const counts = {};
  for (const word of words.map(word => word.toLowerCase().replace(/[^\p{L}]/gu, '')))
    if (word.length >= 3 && !SHORT_WORDS.test(word) && word !== 'the') counts[word] = (counts[word] || 0) + 1;
  const repeated = Object.values(counts).filter(count => count > 1);
  // A bar is names in capitals ("Williams Sonoma Home WS Business to Business"); a title may say its words twice,
  // joined by commas or "for", "with", "and" ("Sound Bar for TV, 2-in-1 Detachable Sound Bar with").
  if (/,|\s(for|with|and)\s/.test(line) && !repeated.some(count => count >= 3)) return false;
  return repeated.length >= 2 || repeated.some(count => count >= 3);
}

// A description runs on in lower case. A title's own wrapped line can too ("Great for bedrooms, dining rooms and
// offices, Designed for"), so only a run's first line is held to this.
function isProse(line) {
  const words = line.split(' ');
  return words.length >= PROSE_WORDS && words.filter(word => /^\p{Ll}/u.test(word)).length >= words.length * 0.5;
}

// A book format read from the column beside a title, at its line's end ("… Hardcover", "… ~~ Paperback").
const FORMAT_TAIL = /\s+\W{0,3}\s*(hardcover|paperback|board book|ebook|audiobook|audio cd|mass market paperback|other format)$/i;

// Joins a name broken over lines that OCR set apart: a word hyphenated at the line's end ("Wide-" + "Mouth …"),
// and a two-column title whose right column holds only the price (". . $18.00" between its lines, maybe with a
// blank line after it). The joined
// text moves to the later line, so the run carries on from there; the lines it took are blanked. A row of variant
// buttons over their prices ("Small Medium Large" / "$7 $8 $9") is blanked too.
function joinBrokenNames(lines, rawLines) {
  const joined = [...lines];
  const nextText = index => joined.findIndex((line, i) => i > index && line.trim());
  const amounts = line => (line || '').match(new RegExp(AMOUNT.source, 'g')) || [];
  // The price alone in a right-hand column, with dots or specks to its left (". . $18.00"), not a line of its own.
  const priceOnly = line =>
    amounts(line).length === 1 &&
    !/^\s*\$/.test(line) &&
    !/\p{L}{2}/u.test(line.replace(new RegExp(AMOUNT.source, 'g'), ''));
  for (let i = 0; i < joined.length; i++) {
    const count = amounts(rawLines[i + 1]).length;
    if (count >= VARIANT_ROW && joined[i].split(' ').length === count) joined[i] = '';
    // A breadcrumb wrapped onto this line.
    if (i > 0 && /\s\/\s*$/.test(rawLines[i - 1] || '')) joined[i] = '';
  }
  for (let i = 0; i < joined.length; i++) {
    if (!isNameLine(joined[i])) continue;
    const next = nextText(i);
    if (next < 0) break;
    // A word hyphenated at the line's end goes on in the next text line, maybe past the price alone on a line of its
    // own in the column beside it ("Is This a Plum? A Peek-" / "$19.99" / "Through Picture Book").
    const lonePrice = new RegExp('^\\s*' + AMOUNT.source + '\\s*$').test(rawLines[next] || '');
    const rest = lonePrice && nextText(next) - next <= 2 ? nextText(next) : next;
    if (/\p{L}-$/u.test(rawLines[i].trim()) && next - i <= 2 && rest > 0 && /^\p{L}/u.test(joined[rest])) {
      joined[rest] = joined[i] + '-' + joined[rest];
      joined[i] = '';
    } else if (FORMAT_TAIL.test(rawLines[i] || '') && amounts(rawLines[next]).length === 1) {
      // A bookstore's format and price sit in a column beside the title ("Whale Harbor (2026 B&N   Hardcover" /
      // "$29.00" / "Book of the Year)"): the title goes on under the price, without the format word.
      const after = nextText(next);
      const head = joined[i].replace(FORMAT_TAIL, '');
      if (after > 0 && after - next <= 2 && isNameLine(head + ' ' + joined[after], true)) {
        joined[after] = head + ' ' + joined[after];
        joined[i] = joined[next] = '';
      } else joined[i] = head;
    } else if (priceOnly(rawLines[next] || '') && !/[.!]$/.test(joined[i])) {
      const after = nextText(next);
      if (after > 0 && after - next <= 2 && isNameLine(joined[after], true)) {
        joined[after] = joined[i] + ' ' + joined[after];
        joined[i] = joined[next] = '';
      }
    }
  }
  return joined;
}

// Names are runs of consecutive name lines, so a title wrapped over several lines stays whole. Lines up to
// skipUntil (browser bars) are never names. mainPrice is the line of the top-ranked price (-1 for none): a product
// title sits just above it.
function nameOptions(lines, rawLines, skipUntil = -1, mainPrice = -1) {
  // A title with its price on the same line ("Frito Lay Snacks Bold Mix Variety Packs $15.89") is a name without it.
  // It starts a name but never carries one on ("Ready in 2 hours or Delivered for $5.99" under a title).
  const priceSplit = new Set();
  rawLines = rawLines.map((raw, index) => {
    // A column right of the title that OCR ran into its lines ("… Smart TV (V@D50R- Yousave $111.00" / "10) Price
    // when purchased online"): the title's line goes on without it, and may carry a title on.
    const side = raw.replace(SIDE_TAIL, '');
    if (side !== raw && side.trim() && isNameLine(cleanOcrLine(side), true)) {
      lines[index] = cleanOcrLine(side);
      return side;
    }
    const name = raw.replace(TRAILING_PRICE, '');
    // A price label ("Estimated Value $24.99", "Sales tax $1.13") or lead-in ("Ready in 2 hours or Delivered for
    // $5.99") isn't a title: it needs 3+ words, no was-price word or "for/from/at…" at its end, and no charge word.
    const titleLike =
      name.trim().split(/\s+/).length >= 3 &&
      !WAS_BEFORE.test(name) &&
      !/\b(for|from|at|or|of|just|only|to)\s*$/i.test(name) &&
      !/\b(tax|shipping|total|subtotal|fees?|discount|save|savings|price)\b/i.test(name);
    if (name === raw || !titleLike || !isNameLine(cleanOcrLine(name))) return raw;
    lines[index] = cleanOcrLine(name);
    priceSplit.add(index);
    return name;
  });
  lines = joinBrokenNames(lines, rawLines);
  const hasPrice = line => /\$\s?\d/.test(line || '');
  const priceNearby = index => [index - 2, index - 1, index + 1, index + 2].some(j => hasPrice(rawLines[j]));
  // Text lines between a run's end and the main price: 0 when the title is right above it.
  const linesAbove = end => {
    if (mainPrice < 0 || end >= mainPrice) return Infinity;
    return rawLines.slice(end + 1, mainPrice).filter(line => /\p{L}{2}/u.test(line)).length;
  };
  const option = (block, end) => {
    const text = block.join(' ').slice(0, 200);
    const letters = (text.match(/\p{L}/gu) || []).length || 1;
    const above = linesAbove(end);
    return {
      text,
      f: [
        Math.min(1, Math.max(...block.map(line => line.length)) / 100), // past 100 characters it's a bar, not longer
        text.length / 200,
        block.length,
        (text.match(/\p{Lu}/gu) || []).length / letters,
        (text.match(/\d/g) || []).length / text.length,
        0, // price within 2 lines: set by the caller
        above <= ABOVE_PRICE_LINES ? 1 - above / (ABOVE_PRICE_LINES + 1) : 0,
        0, // rating or item number by it: set by the caller
      ],
    };
  };
  // Cleaning drops a line's leading "$" or "<" and its last ".", so a price, a back link ("< Gift Sets") or a
  // description sentence ("SAMBA OG shoes in collaboration with Coca-Cola.") is looked for in the line as read.
  const nameAt = (index, continuation) =>
    isNameLine(lines[index] || '', continuation) &&
    !/[$€£]\s?\d|^\s*[<«‹]\s/.test(rawLines[index] || '') &&
    !FEATURE_BULLET.test(rawLines[index] || '') &&
    !DROPDOWN_MENU.test(rawLines[index] || '') &&
    !SENTENCE_END.test(rawLines[index] || '');
  // How the line before goes on: not after a finished sentence, and more loosely after a line left open.
  const continues = index => {
    if (priceSplit.has(index)) return false;
    const before = (rawLines[index - 1] || '').trim();
    if (/\p{Ll}{3,}[.!]$/u.test(before)) return false;
    // Inside a parenthesis the line before left open, or opening one of its own.
    const unclosed = (before.match(/\(/g) || []).length > (before.match(/\)/g) || []).length;
    // A review count's "(0)" is checked as read: cleaning drops its "(".
    const raw = (rawLines[index] || '').trim();
    if (unclosed || /^\W{0,2}\(/.test(raw)) return !PRODUCT_META.test(raw) && nameAt(index, 'paren');
    return nameAt(index, /([,&-]|\bwith|\band)$/.test(before) ? 'open' : true);
  };
  // A description's sentence left open on the text line before ("… Stream content from" / "Apple/Android devices
  // via AirPlay 2/Google Cast, and") goes on in this line, so no title starts here.
  const sentenceGoesOn = index => {
    const before = rawLines.slice(Math.max(0, index - 2), index).filter(line => line.trim()).pop() || '';
    return /\s(from|to|with|and|or|for|the|of|an?|in|on|by|your)\s*$/.test(before);
  };
  const names = [];
  for (let start = skipUntil + 1; start < lines.length; start++) {
    // A one-word title right above the price ("Beanie" over "$45"), when no longer title is just above it (a
    // "Doorbuster" badge under the title isn't one).
    const titleAbove = () =>
      lines.slice(Math.max(0, start - ABOVE_PRICE_LINES), start).some((line, i) => nameAt(Math.max(0, start - ABOVE_PRICE_LINES) + i));
    if (/^\p{Lu}\p{Ll}{3,}$/u.test(lines[start]) && linesAbove(start) === 0 && !nameAt(start) && !titleAbove()) {
      const one = option([lines[start]], start);
      one.f[5] = 1;
      one.f[7] = metaNearby(rawLines, start, start) ? 1 : 0;
      names.push(one);
      continue;
    }
    if (!nameAt(start) || sentenceGoesOn(start)) continue;
    let end = start;
    // A brand line under the title repeats its words ("The Big One® … Blanket" / "The Big One"): the title ends.
    const repeats = index => {
      const said = new Set(lines.slice(start, index).join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u));
      return lines[index].toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).every(word => said.has(word));
    };
    // A speck OCR read between a title's lines ("\"n") doesn't end it. A short price ("$95") isn't a speck.
    const speck = index => (rawLines[index] || '').trim().length > 0 && (rawLines[index] || '').trim().length <= SPECK_LENGTH &&
      !/[$€£]\s?\d/.test(rawLines[index] || '') &&
      !/\p{L}{2}/u.test(lines[index] || '');
    // After a colon a subtitle follows, and it may repeat the title's words ("… Boxed Set:" / "The Hobbit / The").
    const afterColon = index => /:\s*$/.test(rawLines[index - 1] || '');
    const blankThenOpen = index =>
      index + 2 < lines.length && !(rawLines[index + 1] || '').trim() && /([,&]|\s-|\bwith|\band|\bfor)\s*$/.test(rawLines[index] || '');
    for (;;) {
      if (end + 1 < lines.length && continues(end + 1) && (afterColon(end + 1) || !repeats(end + 1))) end++;
      else if (speck(end + 1) && end + 2 < lines.length && nameAt(end + 2, true) && !repeats(end + 2)) end += 2;
      // A page read with a blank line between its lines: a line left open ("… Vibrant sounding speaker," / "Great
      // for … Designed for" / "Alexa+, Charcoal") goes on past the blank one.
      else if (blankThenOpen(end) && nameAt(end + 2, 'open') && !repeats(end + 2)) end += 2;
      else break;
    }
    const nearby = priceNearby(start) || priceNearby(end) ? 1 : 0;
    const block = lines.slice(start, end + 1).filter((line, i) => !speck(start + i) && line.trim());
    // A brand line set apart under the title ("The Big One") only repeats it: not offered.
    const previous = names[names.length - 1]?.text.toLowerCase();
    const words = block.join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (previous && previous.length > words.join(' ').length && words.every(word => previous.includes(word))) {
      start = end;
      continue;
    }
    // A product family in capitals on its own line just above ("KALLAX" over "Shelf unit, white, …") starts the
    // name. Only a single word of 4+ letters right above a title that starts in sentence case, not a badge.
    const family = (rawLines[start - 1] || '').trim();
    if (/^\p{Lu}{4,}$/u.test(cleanOcrLine(family).normalize('NFD').replace(/\p{M}/gu, '')) && !BADGE.test(family) && /^\p{Lu}[\p{Ll}-]+,?\s\p{Ll}/u.test(block[0]))
      block[0] = cleanOcrLine(family) + ' ' + block[0];
    const run = option(block, end);
    const meta = metaNearby(rawLines, start, end) ? 1 : 0;
    run.f[5] = nearby;
    run.f[7] = meta;
    names.push(run);
    // A desktop product page puts the title right above the price, often under a small category line in capitals
    // ("TO-GO BUDDY" over "Emerald Glitz"), so that run's last line is offered on its own too.
    const capitals = text => (text.match(/\p{Lu}/gu) || []).length >= (text.match(/\p{L}/gu) || []).length * 0.8;
    if (linesAbove(end) === 0 && block.length > 1 && capitals(block.slice(0, -1).join(' '))) {
      const last = option(block.slice(-1), end);
      last.f[5] = priceNearby(end) ? 1 : 0;
      last.f[7] = meta;
      names.push(last);
    }
    // Some pages read with a blank line between every line, which splits a title: a one-line run one blank line
    // under this one ("Japanese Cherry Blossom" / "Gift Set") is offered joined on, placed as that line.
    const below = end + 2;
    if (!(lines[end + 1] || '').trim() && nameAt(below) && !isNameLine(lines[below + 1] || '', true)) {
      const tail = lines[below];
      if (tail.split(' ').length <= 8 && tail.length <= 60) {
        // The joined line may itself be left open ("Magnetic Power Bank 5K with" / "Stand").
        const tails = [tail];
        let last = below;
        while (blankThenOpen(last) && nameAt(last + 2, 'open')) tails.push(lines[(last += 2)]);
        const both = option([...block, ...tails], last);
        both.f[2] = block.length; // the blank line is OCR's split, not the title's
        both.f[5] = nearby || priceNearby(last) ? 1 : 0;
        both.f[7] = metaNearby(rawLines, start, last) ? 1 : 0;
        names.push(both);
      }
    }
    start = end;
  }
  return names;
}

// A rating, review count or item number in the two text lines under the run (blank lines skipped), or on the
// line above it.
function metaNearby(rawLines, start, end) {
  const below = rawLines.slice(end + 1, end + 6).filter(line => line.trim()).slice(0, 2);
  return [rawLines[start - 1] || '', ...below].some(line => PRODUCT_META.test(line));
}

// What the words around an amount say it is. before and after are the line's text either side of it.
function amountKind(before, after, separator) {
  return {
    was: (separator && separator !== '.') || WAS_BEFORE.test(before) || WAS_AFTER.test(after),
    side:
      PER_UNIT_AFTER.test(after) ||
      REVIEWS_AFTER.test(after) ||
      CONDITIONAL_AFTER.test(after) ||
      BULK_BEFORE.test(before) ||
      NOT_ITEM_BEFORE.test(before) ||
      THRESHOLD_BEFORE.test(before) ||
      THRESHOLD_AFTER.test(after),
    instalment: INSTALMENT_ANY.test(before) || INSTALMENT_AFTER.test(after),
  };
}

// Every distinct $ amount, with features describing where it sits. An instalment ("4 payments of $6.25") also
// offers the whole price it adds up to, unless that's already on the page.
function priceOptions(rawLines, amountOf) {
  const prices = [];
  const seen = new Set();
  let firstOnPage = true;
  const add = (value, line, features) => {
    // $0.00 is an empty cart or a free extra, never the item's price.
    if (!validAmount(value) || value === 0 || seen.has(value)) return;
    seen.add(value);
    prices.push({ value, line, f: features });
  };
  const wholes = [];
  const wasPrices = [];
  const savings = [];
  // A phone shot starts with the status bar's clock ("12:58"); an amount in the app's header just under it is the
  // cart's total ("$199.81" under the cart icon).
  const phone = /^\s*\d{1,2}:\d{2}\b/.test(rawLines[0] || '');
  rawLines.forEach((text, line) => {
    let onLine = 0;
    const matches = [...text.matchAll(new RegExp(AMOUNT.source, 'g'))];
    // The address bar's line ("landsend.com/products/… Mm $1 =)") holds icons OCR reads as amounts.
    // A store menu's amounts are icons or offers ("Design & Ideas $99 Maintenance" in Lowe's department bar).
    const otherProducts =
      PROMO_LINE.test(text) || matches.length >= CAROUSEL_ROW || URL_LINE.test(text) || isMenuLine(text);
    for (const [index, match] of matches.entries()) {
      const value = amountOf(match);
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length);
      const label = before.toLowerCase();
      const kind = amountKind(before, after, match[2]);
      // Beside the sale price, a strike through the was price eats its point ("$4495 $31.47"); a lone small amount
      // can lose it too ("Sales tax $113"). And a was price comes right before the lower price it's cut to ("$19.95 $11.97").
      const next = matches[index + 1];
      const droppedPoint = matches.length > 1 && !match[3] && value !== Number(match[1].replace(/,/g, ''));
      const cutTo =
        next &&
        !text.slice(match.index + match[0].length, next.index).trim() &&
        amountOf(next) < value &&
        amountOf(next) >= value * MARKDOWN_FLOOR;
      // The same on lines of their own: "$45" over "$33.75".
      const below = rawLines.slice(line + 1).find(other => other.trim());
      const lone = other => new RegExp('^\\s*' + AMOUNT.source + '\\s*$').exec(other || '');
      // Each may have up to 3 specks before it and a rating after ("f $34.95 Yc % % rating" over "J\\ $17.00").
      const leading = other => new RegExp('^[^$\\d]{0,3}' + AMOUNT.source).exec(other || '');
      const cutBelow =
        index === 0 &&
        (lone(text) || leading(text)) &&
        leading(below) &&
        amountOf(leading(below)) < value &&
        amountOf(leading(below)) >= value * MARKDOWN_FLOOR;
      const was = kind.was || droppedPoint || cutTo || cutBelow;
      add(value, line, [
        firstOnPage ? 1 : 0,
        /(?<!sub)\btotal\b/.test(label) ? 1 : 0,
        /subtotal/.test(label) ? 1 : 0,
        /tax|shipping|deliver|fee|discount|save|off\b|coupon|voucher/.test(label) ? 1 : 0,
        onLine ? 1 : 0,
        0, // largest: set below
        was ? 1 : 0,
        kind.side || otherProducts || (phone && line <= HEADER_LINES) ? 1 : 0,
        kind.instalment ? 1 : 0,
        0, // picked size or colour: set below
      ]);
      const count = before.match(INSTALMENT)?.[1];
      if (count && validAmount(value)) wholes.push({ value: Math.round(value * count * 100) / 100 });
      if (was && validAmount(value)) wasPrices.push({ value, line });
      if (/\bsave\s*$/i.test(before) && validAmount(value)) savings.push({ value, line });
      firstOnPage = false;
      // The price after a was price is the line's first live one.
      if (!was) onLine++;
    }
  });
  // The whole price has no place on the page, so no line: names aren't placed by it.
  for (const whole of wholes)
    if (!prices.some(price => Math.abs(price.value - whole.value) <= Math.max(0.05, whole.value * 0.01)))
      add(whole.value, -1, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  // A was price with what's saved just under it ("Estimated Value $84.99" / "Save $5.00", Dell) when OCR missed the
  // price itself: the difference is offered (`add` skips it when the page already shows it).
  for (const was of wasPrices)
    for (const saved of savings) {
      const value = Math.round((was.value - saved.value) * 100) / 100;
      if (saved.line < was.line || saved.line - was.line > SAVE_LINES || value < was.value * MARKDOWN_FLOOR) continue;
      add(value, was.line, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
  markPickedVariant(rawLines, prices, amountOf);
  const largest = Math.max(0, ...prices.map(price => price.value));
  for (const price of prices) price.f[5] = price.value === largest ? 1 : 0;
  return prices;
}

// A row of variant buttons ("Small Medium Large") over a row of their prices, with the picked one named above
// ("Size: Large"): that variant's price is marked.
function markPickedVariant(rawLines, prices, amountOf) {
  rawLines.forEach((text, line) => {
    const amounts = [...text.matchAll(new RegExp(AMOUNT.source, 'g'))];
    if (amounts.length < VARIANT_ROW || line < 1) return;
    const labels = rawLines[line - 1].trim().split(/\s+/);
    if (labels.length !== amounts.length) return;
    const picked = rawLines
      .slice(Math.max(0, line - 6), line - 1)
      .map(above => above.match(/\b(?:size|colou?r|style|count|flavou?r)\s*:\s*(.+)$/i)?.[1].trim())
      .find(Boolean);
    const index = labels.findIndex(label => label.toLowerCase() === picked?.toLowerCase());
    const option = index >= 0 && prices.find(price => price.value === amountOf(amounts[index]));
    if (option) option.f[9] = 1;
  });
}
