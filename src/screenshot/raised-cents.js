'use strict';
// Store prices with raised cents ("$39⁹⁸"): OCR reads the big dollars and loses or garbles the small cents, so
// the price's glyphs are measured on the page and each part is read again on its own.

// A price's dollar digits stand at least 0.8 of a text line. A line's box includes ascenders and descenders, so
// ordinary digits stand about 0.7 of it; Amazon's "$39⁹⁹" digits stand 41 px on a page of 44 px lines.
const RAISED_MIN_SCALE = 0.8;
// Cents are under this share of the dollar digits' height, and their tops line up with the dollars' tops.
const RAISED_CENTS_SHARE = 0.68;
// Words that may be a price with raised cents: "$", "$39", "39°", "$34%", "$1999", a "$" read as a mark ("*649*",
// "\"79%", "4°%°"), big cents read as ordinary ones with the wrong dollars ("$474.00" for "$174⁰⁰"), and digits
// read as round letters after a "$" ("$QQoo" for "$99⁰⁰"). The glyphs decide: an ordinary "$12.99" has no raised
// cents, so it is left as read. A raised "$" can read as a digit before the dollars ("34999" for "$49⁹⁹"), and
// the cents can follow a dash ("39-00" for "$139⁰⁰").
const PRICE_ANCHOR = /^(?:[*"'“”]?[$S]?\d{0,5}(?:[.,:-]\d{2})?[°%*'"“”]{0,3}|\$[\dOoQ]{2,6})$/;
// A word this many text lines tall may be a price even on a line with no "$" or two-digit number (Best Buy's
// "*1 1 4°%°" for "$114⁹⁹").
const TALL_ANCHOR_SCALE = 1.5;
// Tesseract.js's own settings (its PSM.SINGLE_BLOCK), put back after the digit reads: the worker is shared, and
// any other mode changes how every later screenshot reads.
const OCR_DEFAULTS = { tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' };
// At most this many anchors are measured, tallest first, so a page full of numbers stays quick. A raised price's
// own word can be short (Lowe's "99" of "$4.⁹⁹" was eighth tallest).
const RAISED_MAX_ANCHORS = 12;

// The words OCR found, with their line's text, from Tesseract's blocks.
function ocrWords(data) {
  return (data?.blocks || []).flatMap(block =>
    (block.paragraphs || []).flatMap(paragraph =>
      (paragraph.lines || []).flatMap(line =>
        (line.words || []).filter(word => word.bbox).map(word => ({ ...word, line: line.text || '' }))
      )
    )
  );
}

// Boxes of prices with raised cents: { dollars, cents, word, line } per price, in page pixels. image is ImageData
// of the grey page OCR read; lineHeight is its median text line height.
function raisedPriceBoxes(image, words, lineHeight) {
  const anchors = words
    .filter(
      word =>
        PRICE_ANCHOR.test(word.text.trim()) &&
        /[$\d]/.test(word.text) &&
        (/\$|\d{2}/.test(word.line) || word.bbox.y1 - word.bbox.y0 >= lineHeight * TALL_ANCHOR_SCALE) &&
        !sizeOrCount(word)
    )
    .sort((a, b) => b.bbox.y1 - b.bbox.y0 - (a.bbox.y1 - a.bbox.y0))
    .slice(0, RAISED_MAX_ANCHORS);
  const found = [];
  for (const word of anchors) {
    const box = raisedPriceAt(image, word.bbox, lineHeight);
    if (box && !found.some(other => other.dollars.x === box.dollars.x && other.dollars.y === box.dollars.y))
      found.push({ ...box, word: word.text, line: word.line });
  }
  return found;
}

// A number before a fraction is a size, and one before "Ratings" or "sold" a count, not a price: Disney's
// "Cinderella Plush Doll – 14 1/2\"", whose small raised numerator looks like raised cents, became "$1412.11", and
// Chewy's "8687 Ratings" beside the stars "$384.86". A rating before its review count ("47 (13)") became "$8.47".
// A size with its inch mark after a title's dash ("Cinderella Singing Doll — 11\"") became "$1.11".
function sizeOrCount(word) {
  const text = word.text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (/^\d{1,3}["”″]$/.test(word.text.trim()) && new RegExp(`\\s[-–—]\\s+${text}`).test(word.line)) return true;
  return new RegExp(`(^|\\s)${text}\\s+(\\d\\/\\d|\\(\\d[\\d,]*\\)|(ratings?|reviews?|answered|questions?|sold|bought)\\b)`, 'i').test(word.line);
}

// Looks around one word for a row of tall digits followed by raised cents. Each tall glyph by the word is tried
// as a dollar digit, tallest first: a "$" can stand taller than the digits.
function raisedPriceAt(image, bbox, lineHeight) {
  const wordHeight = bbox.y1 - bbox.y0;
  const reach = Math.max(wordHeight, lineHeight) * 2;
  const area = {
    x0: Math.max(0, bbox.x0 - reach * 2),
    y0: Math.max(0, bbox.y0 - reach),
    x1: Math.min(image.width - 1, bbox.x1 + reach * 3),
    y1: Math.min(image.height - 1, bbox.y1 + reach),
  };
  const glyphs = inkGlyphs(image, area, edgeLevel(image, bbox)).filter(glyph => glyph.w <= glyph.h * 2);
  const seeds = glyphs
    .filter(glyph => glyph.x1 >= bbox.x0 - wordHeight && glyph.x0 <= bbox.x1 + wordHeight)
    .filter(glyph => glyph.h >= lineHeight * RAISED_MIN_SCALE)
    .sort((a, b) => b.h - a.h);
  for (const seed of seeds) {
    const found = raisedPriceFrom(seed, glyphs);
    if (found) return { dollars: padded(found.dollars, image, 4), cents: padded(found.cents, image, 4) };
  }
  return null;
}

// The seed's row of tall glyphs on one baseline, and the one or two small glyphs top-aligned just after it (two
// cents digits; they can touch and read as one glyph).
function raisedPriceFrom(seed, glyphs) {
  const tall = glyph =>
    glyph.h >= seed.h * 0.8 && glyph.h <= seed.h * 1.2 && Math.abs(glyph.y1 - seed.y1) <= seed.h * 0.15;
  const gap = seed.h * 0.6;
  const dollars = [seed];
  for (let grew = true; grew; ) {
    grew = false;
    for (const glyph of glyphs)
      if (
        !dollars.includes(glyph) &&
        tall(glyph) &&
        dollars.some(d => glyph.x0 - d.x1 <= gap && d.x0 - glyph.x1 <= gap)
      ) {
        dollars.push(glyph);
        grew = true;
      }
  }
  // A big "$" stands over the digits, above and below, and can touch the first one (Lowe's bold "$39": "$3" is
  // one glyph). It's kept with the dollars so that digit isn't lost; the read drops the "$".
  const row = boundsOf(dollars);
  const sign = glyphs.find(
    glyph =>
      !dollars.includes(glyph) &&
      glyph.x1 <= row.x0 + 2 &&
      row.x0 - glyph.x1 <= gap &&
      glyph.y0 < row.y0 &&
      glyph.y1 > row.y1 &&
      glyph.h <= seed.h * 1.6
  );
  if (sign) dollars.push(sign);
  const dollarBox = boundsOf(dollars);
  const cents = glyphs
    .filter(
      glyph =>
        glyph.x0 > dollarBox.x1 - 2 &&
        glyph.h < seed.h * RAISED_CENTS_SHARE &&
        glyph.h >= seed.h * 0.25 &&
        Math.abs(glyph.y0 - dollarBox.y0) <= seed.h * 0.2
    )
    .sort((a, b) => a.x0 - b.x0);
  // Two glyphs at most: what follows close by is the next word ("$104⁹⁴/bundle"), not more cents.
  const pair = [];
  for (const glyph of cents) {
    if (pair.length === 2) break;
    const last = pair[pair.length - 1];
    if (last ? glyph.x0 - last.x1 <= seed.h * 0.3 : glyph.x0 - dollarBox.x1 <= gap) pair.push(glyph);
    else break;
  }
  if (!pair.length || pair.length > 2) return null;
  const centsBox = boundsOf(pair);
  // One glyph must be wide enough to be two touching digits.
  if (pair.length === 1 && centsBox.x1 - centsBox.x0 < (centsBox.y1 - centsBox.y0) * 1.1) return null;
  return { dollars: dollarBox, cents: centsBox };
}

// Connected runs of ink (pixels far from the background brightness), as boxes.
function inkGlyphs(image, area, background) {
  const width = area.x1 - area.x0 + 1;
  const height = area.y1 - area.y0 + 1;
  if (width < 2 || height < 2) return [];
  const level = (x, y) => image.data[((area.y0 + y) * image.width + area.x0 + x) * 4];
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) ink[y * width + x] = Math.abs(level(x, y) - background) > 80 ? 1 : 0;
  const glyphs = [];
  const seen = new Uint8Array(width * height);
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    const glyph = { x0: width, y0: height, x1: 0, y1: 0, pixels: 0 };
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index - x) / width;
      glyph.pixels++;
      glyph.x0 = Math.min(glyph.x0, x);
      glyph.x1 = Math.max(glyph.x1, x);
      glyph.y0 = Math.min(glyph.y0, y);
      glyph.y1 = Math.max(glyph.y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const next = ny * width + nx;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && ink[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
    }
    // Specks and anything cut by the area's edge (part of something bigger) aren't glyphs.
    const cut = glyph.x0 === 0 || glyph.y0 === 0 || glyph.x1 === width - 1 || glyph.y1 === height - 1;
    if (glyph.pixels < 6 || cut) continue;
    glyphs.push({
      x0: glyph.x0 + area.x0,
      y0: glyph.y0 + area.y0,
      x1: glyph.x1 + area.x0,
      y1: glyph.y1 + area.y0,
      w: glyph.x1 - glyph.x0 + 1,
      h: glyph.y1 - glyph.y0 + 1,
    });
  }
  return glyphs;
}

// The background is the usual brightness along the word's box edges (light page, dark mode or a coloured badge).
function edgeLevel(image, box) {
  const level = (x, y) => image.data[(y * image.width + x) * 4];
  const x0 = Math.max(0, box.x0);
  const y0 = Math.max(0, box.y0);
  const x1 = Math.min(image.width - 1, box.x1);
  const y1 = Math.min(image.height - 1, box.y1);
  const edge = [];
  for (let x = x0; x <= x1; x++) edge.push(level(x, y0), level(x, y1));
  for (let y = y0; y <= y1; y++) edge.push(level(x0, y), level(x1, y));
  edge.sort((a, b) => a - b);
  return edge[edge.length >> 1];
}

const boundsOf = glyphs => ({
  x0: Math.min(...glyphs.map(glyph => glyph.x0)),
  y0: Math.min(...glyphs.map(glyph => glyph.y0)),
  x1: Math.max(...glyphs.map(glyph => glyph.x1)),
  y1: Math.max(...glyphs.map(glyph => glyph.y1)),
});

// A box with a margin, as Tesseract's { left, top, width, height } rectangle.
function padded(box, image, margin) {
  const left = Math.max(0, box.x0 - margin);
  const top = Math.max(0, box.y0 - margin);
  return {
    x: left,
    y: top,
    left,
    top,
    width: Math.min(image.width, box.x1 + margin + 1) - left,
    height: Math.min(image.height, box.y1 + margin + 1) - top,
  };
}

// Reads each found price's dollars and cents with digits only, and writes "$39.98" into the page text in place
// of the word OCR misread. Returns the text unchanged when nothing is found or a part doesn't read as digits.
async function withRaisedCents(worker, page, data, lineHeight) {
  const text = String(data?.text || '');
  if (!page?.getContext || !worker?.setParameters) return text;
  const image = page.getContext('2d').getImageData(0, 0, page.width, page.height);
  const boxes = raisedPriceBoxes(image, ocrWords(data), lineHeight);
  if (!boxes.length) return text;
  let fixed = text;
  try {
    for (const box of boxes) {
      const price = await readRaisedParts(worker, page, box);
      if (!price) continue;
      const line = box.line.replace(/\n$/, '');
      const at = fixed.indexOf(line);
      if (at < 0) continue;
      fixed = fixed.slice(0, at) + line.replace(box.word, price) + fixed.slice(at + line.length);
    }
  } finally {
    await worker.setParameters(OCR_DEFAULTS);
  }
  return fixed;
}

// Reads a raised price's dollars and cents boxes, each as one word: "$39.98", or null when a part isn't digits.
// The dollars may hold a big "$": read as a digit it would be a "4" ("$39" → "439"), so "$" is allowed and dropped.
// Leaves the worker in single-word mode; the caller puts OCR_DEFAULTS back.
async function readRaisedParts(worker, page, box) {
  await worker.setParameters({ tessedit_char_whitelist: '$0123456789', tessedit_pageseg_mode: '8' });
  const dollars = (await worker.recognize(page, { rectangle: box.dollars }))?.data?.text?.trim().replace(/^\$/, '');
  await worker.setParameters({ tessedit_char_whitelist: '0123456789' });
  const cents = (await worker.recognize(page, { rectangle: box.cents }))?.data?.text?.trim();
  if (!/^\d{1,4}$/.test(dollars || '') || !/^\d{2}$/.test(cents || '')) return null;
  return `$${Number(dollars)}.${cents}`;
}

// Big prices OCR read nothing for at all (Costco "$59⁹⁹", Dell "$19.99" beside a photo): rows of glyphs at least
// UNREAD_MIN_SCALE text lines tall that no confident word covers are read again as one line of "$", digits and
// points. Only a read starting with "$" is kept; a row with raised cents gets its point back ("$5999" → "$59.99").
const UNREAD_MIN_SCALE = 1.3;
// At most this many rows are read again, from at most this many tallest seed glyphs (a photo has many).
const UNREAD_MAX_ROWS = 5;
const UNREAD_MAX_SEEDS = 24;
// A price is at most this many glyphs ("$1,299.99"); a longer row is text.
const UNREAD_MAX_GLYPHS = 9;
const UNREAD_PRICE = /^\$(\d{1,4})(?:[.,](\d{2}))?$/;

// Rows of tall glyphs OCR left unread: [{ box, raised }] in page pixels.
function unreadPriceRows(image, words, lineHeight) {
  const glyphs = inkGlyphs(image, { x0: 0, y0: 0, x1: image.width - 1, y1: image.height - 1 }, pageLevel(image)).filter(
    glyph => glyph.w <= glyph.h * 2
  );
  const read = words.filter(word => word.confidence >= 60 && /[\p{L}\p{N}]{2}/u.test(word.text || ''));
  const covered = glyph =>
    read.some(({ bbox }) => glyph.x0 < bbox.x1 && glyph.x1 > bbox.x0 && glyph.y0 < bbox.y1 && glyph.y1 > bbox.y0);
  const seeds = glyphs
    .filter(glyph => glyph.h >= lineHeight * UNREAD_MIN_SCALE && glyph.w >= glyph.h * 0.25 && glyph.w <= glyph.h && !covered(glyph))
    .sort((a, b) => b.h - a.h)
    .slice(0, UNREAD_MAX_SEEDS);
  const rows = [];
  for (const seed of seeds) {
    if (rows.length >= UNREAD_MAX_ROWS) break;
    if (rows.some(({ box }) => seed.x0 >= box.x0 && seed.x1 <= box.x1 && seed.y0 >= box.y0 && seed.y1 <= box.y1)) continue;
    // The row: glyphs from a quarter of the seed's height (cents, "$", points) up to a bit taller, near each other.
    const band = glyphs.filter(glyph => glyph.y0 >= seed.y0 - seed.h * 0.3 && glyph.y1 <= seed.y1 + seed.h * 0.3);
    const row = [seed];
    for (let grew = true; grew && row.length <= UNREAD_MAX_GLYPHS; ) {
      grew = false;
      for (const glyph of band)
        if (
          !row.includes(glyph) &&
          glyph.h >= seed.h * 0.25 &&
          glyph.h <= seed.h * 1.3 &&
          glyph.y0 >= seed.y0 - seed.h * 0.3 &&
          glyph.y1 <= seed.y1 + seed.h * 0.3 &&
          row.some(other => glyph.x0 - other.x1 <= seed.h * 0.6 && other.x0 - glyph.x1 <= seed.h * 0.6)
        ) {
          row.push(glyph);
          grew = true;
        }
    }
    if (row.length < 2 || row.length > UNREAD_MAX_GLYPHS) continue;
    const raised = raisedPriceFrom(seed, row);
    rows.push({
      box: boundsOf(row),
      raised: raised && { dollars: padded(raised.dollars, image, 4), cents: padded(raised.cents, image, 4) },
    });
  }
  return rows;
}

// The commonest brightness on the page (sampled): its background.
function pageLevel(image) {
  const counts = new Uint32Array(256);
  for (let index = 0; index < image.data.length; index += 4 * 7) counts[image.data[index]]++;
  let level = 0;
  for (let value = 1; value < 256; value++) if (counts[value] > counts[level]) level = value;
  return level;
}

// One unread row as a price, or null. A row with raised cents is read part by part, as the raised-cents pass does:
// read as one line, Best Buy's "$948⁹⁹" came out "$9.48". Otherwise the row is one line of "$", digits and points.
async function readUnreadRow(worker, page, image, box, raised) {
  if (raised) {
    const parts = await readRaisedParts(worker, page, raised);
    if (parts) return parts;
  }
  await worker.setParameters({ tessedit_char_whitelist: '$.,0123456789', tessedit_pageseg_mode: '7' });
  const read = (await worker.recognize(page, { rectangle: padded(box, image, 6) }))?.data?.text?.trim() || '';
  // Raised cents have no point to read: the last two digits are the cents.
  const match = (raised && read.match(/^\$(\d{1,4})(\d{2})$/)) || read.match(UNREAD_PRICE);
  if (!match) return null;
  return match[2] ? `$${Number(match[1])}.${match[2]}` : `$${Number(match[1])}`;
}

// Reads the unread rows and puts each price found on its own line, after the line of the nearest word above it
// (so a title just above stays beside it), or at the end. Returns the text unchanged when nothing is found.
async function withUnreadPrices(worker, page, data, lineHeight, text) {
  if (!page?.getContext || !worker?.setParameters) return text;
  const image = page.getContext('2d').getImageData(0, 0, page.width, page.height);
  const words = ocrWords(data);
  // A price the raised-cents pass measured is read there, part by part, which is more exact than one line.
  const raised = raisedPriceBoxes(image, words, lineHeight).map(({ dollars, cents }) => ({
    x0: dollars.left,
    y0: Math.min(dollars.top, cents.top),
    x1: cents.left + cents.width,
    y1: dollars.top + dollars.height,
  }));
  const rows = unreadPriceRows(image, words, lineHeight).filter(
    ({ box }) => !raised.some(other => box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0)
  );
  if (!rows.length) return text;
  let fixed = text;
  try {
    for (const { box, raised } of rows) {
      const price = await readUnreadRow(worker, page, image, box, raised);
      if (!price) continue;
      const height = box.y1 - box.y0;
      const above = words
        .filter(word => word.bbox.y1 <= box.y0 + height / 2 && word.bbox.x1 >= box.x0 - height * 4 && word.bbox.x0 <= box.x1 + height * 4)
        .sort((a, b) => b.bbox.y1 - a.bbox.y1)[0];
      const line = above?.line.replace(/\n$/, '');
      const at = line ? fixed.indexOf(line) : -1;
      fixed = at < 0 ? `${fixed.replace(/\n?$/, '\n')}${price}\n` : `${fixed.slice(0, at + line.length)}\n${price}${fixed.slice(at + line.length)}`;
    }
  } finally {
    await worker.setParameters(OCR_DEFAULTS);
  }
  return fixed;
}

// A price OCR garbled with low confidence ("$78.00" read "800", "$9.99" read "soo" in Barnes & Noble's column beside
// a phone title, its box run together with "(Paperback)" above): the word's box is read again on its own as a block,
// and a whole price found there ("$78.00") takes the word's place in its line, so the line count stays.
const GARBLED_MAX_CONFIDENCE = 40;
const GARBLED_MAX_WORDS = 4;
// Only digits and the letters OCR makes of them (3+ marks), maybe a "$" and cents: no word.
const GARBLED_PRICE = /^[$Ss§]?[\dOoQSsBgl]{2,5}(?:[.,:][\dOo]{2})?$/;
const WHOLE_PRICE = /\$\d{1,4}[.,]\d{2}(?!\d)/g;

function garbledPriceWords(words) {
  return words
    .filter(word => word.confidence < GARBLED_MAX_CONFIDENCE && (word.text || '').trim().length >= 3)
    .filter(word => GARBLED_PRICE.test(word.text.trim()))
    .sort((a, b) => b.bbox.y1 - b.bbox.y0 - (a.bbox.y1 - a.bbox.y0))
    .slice(0, GARBLED_MAX_WORDS);
}

async function withGarbledPrices(worker, page, data, text) {
  if (!page?.getContext || !worker?.setParameters) return text;
  const words = garbledPriceWords(ocrWords(data));
  if (!words.length) return text;
  const image = { width: page.width, height: page.height };
  let fixed = text;
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6' });
    for (const word of words) {
      const read = String((await worker.recognize(page, { rectangle: padded(word.bbox, image, 6) }))?.data?.text || '');
      const price = read.match(WHOLE_PRICE)?.pop();
      if (!price) continue;
      const line = word.line.replace(/\n$/, '');
      const at = fixed.indexOf(line);
      const inLine = line.lastIndexOf(word.text);
      if (at < 0 || inLine < 0) continue;
      const changed = line.slice(0, inLine) + price.replace(',', '.') + line.slice(inLine + word.text.length);
      fixed = fixed.slice(0, at) + changed + fixed.slice(at + line.length);
    }
  } finally {
    await worker.setParameters(OCR_DEFAULTS);
  }
  return fixed;
}
