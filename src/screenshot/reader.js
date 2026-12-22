'use strict';
// Add from a screenshot: Tesseract.js reads the image in the browser (nothing is uploaded), loaded only on first
// use. Raised cents are read again by raised-cents.js. The text goes to text.js, the pixels (with the words' boxes)
// to photo-finder.js, and the results to the lookup panel.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const TESSERACT_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
// Small text loses decimal points ("$1512"), so lines shorter than this are read again at 2×.
const SMALL_TEXT_PX = 24;
// Words read with at least this confidence are text; a photo's words come out as low-confidence scraps.
const TEXT_CONFIDENCE = 60;

let ocrWorker = null;
let ocrProgress = null;

function loadTesseract() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_URL;
    script.integrity = TESSERACT_SRI;
    script.crossOrigin = 'anonymous';
    script.onload = () =>
      globalThis.Tesseract ? resolve(globalThis.Tesseract) : reject(Error('The text reader didn’t load.'));
    script.onerror = () => {
      script.remove();
      reject(Error('Couldn’t load the text reader. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
}

// One worker is kept for the page's lifetime; a failed load is retried next time.
async function ocrReady() {
  if (!ocrWorker) {
    const started = Date.now();
    ocrWorker = loadTesseract()
      .then(Tesseract => Tesseract.createWorker('eng', 1, { logger: message => ocrProgress?.(message) }))
      .then(worker => {
        console.info('Text reader loaded', { ms: Date.now() - started });
        return worker;
      });
  }
  try {
    return await ocrWorker;
  } catch (error) {
    ocrWorker = null;
    console.warn('Text reader failed to load', error);
    throw error;
  }
}

// Draws the image onto a canvas, scaled; null where the browser (or the test sandbox) can't.
async function imageCanvas(source, scale = 1) {
  if (typeof createImageBitmap !== 'function' || !document.createElement) return null;
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (source instanceof Blob) bitmap.close?.();
  return canvas;
}

// A grey copy for reading text: each pixel takes its darkest channel, so coloured text (a red sale price) turns
// dark. Read in colour, Tesseract can lose red text on a busy page. Photos are still cropped from the colour image.
function inkCanvas(source) {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d');
  context.drawImage(source, 0, 0);
  const colour = context.getImageData(0, 0, canvas.width, canvas.height);
  const grey = context.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < colour.data.length; i += 4) {
    grey.data[i] = grey.data[i + 1] = grey.data[i + 2] = Math.min(colour.data[i], colour.data[i + 1], colour.data[i + 2]);
    grey.data[i + 3] = 255;
  }
  context.putImageData(grey, 0, 0);
  return canvas;
}

// Median text-line height in pixels.
function lineHeight(data) {
  const heights = (data?.blocks || [])
    .flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []))
    .map(line => (line.bbox ? line.bbox.y1 - line.bbox.y0 : 0))
    .filter(height => height > 0)
    .sort((a, b) => a - b);
  return heights.length ? heights[heights.length >> 1] : Infinity;
}

// When a screenshot gives more than one plausible name, price or photo, the finish step lists them (top pick checked).
let shotChoices = null;

function showShotChoices(choices) {
  shotChoices = choices;
  const radios = (id, name, items, label) => {
    $(id).innerHTML = items
      .map(
        (item, i) =>
          `<label class="pick"><input type="radio" name="${name}" value="${i}" ${i ? '' : 'checked'}>${label(item)}</label>`
      )
      .join('');
    $(id)
      .closest?.('fieldset')
      ?.toggleAttribute?.('hidden', items.length < 2);
  };
  radios(
    'pick-name-list',
    'pickName',
    choices.names,
    option => `<span title="${esc(option.text)}">${esc(option.text)}</span>`
  );
  radios('pick-price-list', 'pickPrice', choices.prices, option => esc(money(option.value)));
  radios('pick-photo-list', 'pickPhoto', [...choices.photos, { url: '' }], option =>
    option.url ? `<img class="pick-photo" src="${esc(validImage(option.url))}" alt="Photo option">` : 'No photo'
  );
  $('pick-photo-list').closest?.('fieldset')?.toggleAttribute?.('hidden', !choices.photos.length);
  const anyChoice = [choices.names, choices.prices].some(list => list.length > 1) || choices.photos.length;
  $('shot-choices').hidden = !anyChoice;
}

// Index of the checked radio in a choice list (0 when none is checked).
const pickedIndex = id => Number($(id).querySelector('input:checked')?.value) || 0;

// Picking a different name, price or photo updates "What we found".
$('shot-choices').addEventListener('change', () => {
  if (!shotChoices) return;
  const { names, prices, photos } = shotChoices;
  showLookupFields({
    ...shownLookup,
    name: names[pickedIndex('pick-name-list')]?.text ?? shownLookup.name,
    price: prices[pickedIndex('pick-price-list')]?.value ?? shownLookup.price,
    imageUrl: photos.length ? photos[pickedIndex('pick-photo-list')]?.url || '' : shownLookup.imageUrl,
  });
});

// Copies the picked options into the form and teaches the ranker; runs before quick save or "Review all details".
function applyShotChoices() {
  if (!shotChoices) return;
  const form = $('edit-form');
  const { names, prices, photos } = shotChoices;
  const nameIndex = pickedIndex('pick-name-list');
  const priceIndex = pickedIndex('pick-price-list');
  const photoIndex = pickedIndex('pick-photo-list');
  if (names[nameIndex]) form.elements.name.value = names[nameIndex].text;
  if (prices[priceIndex]) form.elements.target.value = prices[priceIndex].value;
  if (photos.length) form.elements.imageUrl.value = photos[photoIndex]?.url || '';
  learnChoice('name', names, nameIndex);
  learnChoice('price', prices, priceIndex);
  if (photoIndex < photos.length) learnChoice('photo', photos, photoIndex);
  updateEditPhoto();
  shotChoices = null;
}

// Tesseract's automatic page layout, used for names on screenshots wider than tall (readLayout).
const WIDE_PAGE_MODE = '3';

// Runs OCR, and again at 2× when the text is small, then reads raised cents and big unread prices again
// (raised-cents.js). Returns the text, and the boxes of the words read with confidence in the colour image's
// pixels (text, not photo, for the photo finder). canvas is null where the browser can't draw the image.
async function recognizeScreenshot(worker, file, isCurrent) {
  const canvas = await imageCanvas(file).catch(error => {
    console.warn('Screenshot couldn’t be drawn', error);
    return null;
  });
  let ink = null;
  try {
    ink = canvas && inkCanvas(canvas);
  } catch (error) {
    console.warn('Screenshot couldn’t be greyed; reading it in colour', error);
  }
  let page = ink || canvas;
  let result = await worker.recognize(page || file);
  let scaled = false;
  if (page && isCurrent() && lineHeight(result?.data) < SMALL_TEXT_PX) {
    const enlarged = await imageCanvas(page, 2).catch(error => {
      console.warn('Screenshot couldn’t be enlarged', error);
      return null;
    });
    if (enlarged) {
      scaled = true;
      page = enlarged;
      result = await worker.recognize(enlarged);
    }
  }
  let text = String(result?.data?.text || '');
  if (page && isCurrent())
    text = await withRaisedCents(worker, page, result?.data, lineHeight(result?.data)).catch(error => {
      console.warn('Raised cents couldn’t be read', error);
      return text;
    });
  if (page && isCurrent()) {
    const before = text;
    text = await withUnreadPrices(worker, page, result?.data, lineHeight(result?.data), text).catch(error => {
      console.warn('Unread prices couldn’t be read', error);
      return before;
    });
  }
  if (canvas && isCurrent()) {
    const before = text;
    text = await withBadgePrices(worker, canvas, result?.data, lineHeight(result?.data), text, scaled ? 2 : 1).catch(error => {
      console.warn('Badge prices couldn’t be read', error);
      return before;
    });
  }
  // Layout is read at full size even when small text was enlarged: on the enlarged page it found 15 of 29
  // new-desktop titles, not 14, for 33 s a shot instead of 27 s.
  const layoutText = canvas && canvas.width > canvas.height && isCurrent() ? await readLayout(worker, ink || canvas) : '';
  const scale = scaled ? 2 : 1;
  const textBoxes = ocrWords(result?.data)
    .filter(word => word.confidence >= TEXT_CONFIDENCE && /[\p{L}\p{N}]{2}/u.test(word.text || ''))
    .map(({ bbox }) => ({ x0: bbox.x0 / scale, y0: bbox.y0 / scale, x1: bbox.x1 / scale, y1: bbox.y1 / scale }));
  // A tall (phone) page has no layout read; its names come from the text without a side column's tails.
  const nameText = layoutText ? '' : withoutColumnTails(result?.data, text);
  // After the side column is cut (it finds lines as read): a garbled price is put right in its line, which keeps
  // the line count, so nameText still lines up.
  if (page && isCurrent()) {
    const before = text;
    text = await withGarbledPrices(worker, page, result?.data, text).catch(error => {
      console.warn('Garbled prices couldn’t be read', error);
      return before;
    });
  }
  return { canvas, result, scaled, text, layoutText, nameText, textBoxes };
}

// Reads a wide (desktop) page again with automatic page layout (psm 3). One text block runs a desktop page's
// columns together, mixing the title with menus and prices, but this read splits big prices ("$1 1 89"), so only
// its names are used. Always sets the worker back. A failed read gives '' (names come from the first read).
async function readLayout(worker, page) {
  try {
    await worker.setParameters({ tessedit_pageseg_mode: WIDE_PAGE_MODE });
    return String((await worker.recognize(page))?.data?.text || '');
  } catch (error) {
    console.warn('Screenshot layout couldn’t be read', error);
    return '';
  } finally {
    await worker.setParameters(OCR_DEFAULTS).catch(error => console.warn('OCR settings couldn’t be reset', error));
  }
}

// A narrow column beside the title (Barnes & Noble's phone page: format and price to the right) ends each title
// line with a word or two of its own after a wide gap ("The Hobbit and The Lord   Other", "Chase and Finnegan   soo").
// A gap at least COLUMN_GAP word heights wide before at most COLUMN_TAIL_WORDS words at a line's end marks one, on
// two lines at most two apart whose tails overlap side to side and whose rest reads as a title's line. A single
// line's stray tail is an icon ("Dlenzp store, \Y) B": a garbled logo, would pass as a name without it), and cuts in
// a photo's scraps reshuffled two Etsy titles.
const COLUMN_GAP = 2;
const COLUMN_TAIL_WORDS = 2;

// The page text with those column tails cut off, for names only (prices stay in the full text, so a price in that
// column is still read). A line that is all column between two cut lines ("Exclusive") gives its place to the title
// line above it, so the title's lines meet. Lines keep their count, so a name's line still lines up with a price's.
function withoutColumnTails(data, text) {
  const lines = (data?.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []));
  const boxes = lines.map(line => (line.words || []).filter(word => word.bbox).sort((a, b) => a.bbox.x0 - b.bbox.x0));
  const tails = boxes.map(words => {
    if (words.length < 3) return null;
    const heights = words.map(word => word.bbox.y1 - word.bbox.y0).sort((a, b) => a - b);
    const height = heights[heights.length >> 1];
    const at = words.findIndex((word, i) => i >= 2 && word.bbox.x0 - words[i - 1].bbox.x1 >= height * COLUMN_GAP);
    if (at < 0 || words.length - at > COLUMN_TAIL_WORDS) return null;
    // Beside a title: what's left reads as a title's line, not scraps of a photo ("®@e > 0 OO").
    const head = words.slice(0, at).map(word => word.text).join(' ');
    if (!isNameLine(cleanOcrLine(head), true)) return null;
    const x0 = words[at].bbox.x0;
    const x1 = Math.max(...words.slice(at).map(word => word.bbox.x1));
    return { head, x0, x1 };
  });
  const overlaps = (a, b) => a && b && a.x0 < b.x1 && b.x0 < a.x1;
  const column = tails.map((tail, index) => tail && [-2, -1, 1, 2].some(step => overlaps(tail, tails[index + step])) ? tail : null);
  // Each OCR line's place in the text, found in order.
  const out = text.split('\n');
  let from = 0;
  const place = lines.map(line => {
    const whole = String(line.text || '').replace(/\n+$/, '');
    const at = whole ? out.indexOf(whole, from) : -1;
    if (at >= 0) from = at + 1;
    return at;
  });
  lines.forEach((line, index) => {
    if (column[index] && place[index] >= 0) out[place[index]] = column[index].head;
  });
  // A line inside the column, right under a cut line and over another, takes that title line's head.
  lines.forEach((line, index) => {
    const above = column[index - 1];
    const below = column[index + 1];
    const words = boxes[index];
    if (!above || !below || column[index] || !words.length || place[index] < 0 || place[index - 1] < 0) return;
    const left = Math.min(above.x0, below.x0);
    const right = Math.max(above.x1, below.x1);
    if (!words.every(word => word.bbox.x0 >= left - 10 && word.bbox.x1 <= right + 10)) return;
    out[place[index]] = out[place[index - 1]];
    out[place[index - 1]] = '';
  });
  return out.join('\n');
}

// Options from the read: prices from the single-block text, names from the layout text first (when there is one),
// then the single-block names it didn't find. nameText (withoutColumnTails), when given, stands in for the text's
// names.
function readOptions(text, layoutText, nameText) {
  const options = screenshotOptions(text, nameText);
  if (!layoutText) return options;
  // Prices come from the single block (the layout read splits big prices), unless it found none: Disney's red sale
  // price on a grey panel ("$38.99 $23.39") was read only by the layout.
  const prices = options.prices.length ? options.prices : screenshotOptions(layoutText).prices;
  // A layout name that is only a piece of a title the single block read whole ("Headphones — Slate Blue" of
  // "Beats Solo 4 — On-Ear Wireless Headphones — Slate Blue") gives way to the whole one.
  const whole = name =>
    options.names.find(other => other.text.length > name.text.length && other.text.toLowerCase().includes(name.text.toLowerCase())) || name;
  // The layout read splits the bookmarks bar under the address bar into pieces; a piece is no name. The single
  // block finds the bar (browserBar), so a layout name with nearly all its words on that line is left out.
  const rawLines = text.split('\n');
  const bar = browserBar(rawLines);
  // Only the bookmarks line: the tab above the address bar holds the product's own name.
  const address = rawLines.findIndex(line => WEB_ADDRESS.test(line));
  const barWords = new Set((bar.end > address ? rawLines[bar.end] : '').toLowerCase().split(/\s+/).filter(Boolean));
  const inBar = name => {
    const words = name.text.toLowerCase().split(/\s+/);
    return barWords.size > 0 && words.filter(word => barWords.has(word)).length >= words.length * 0.7;
  };
  const names = screenshotOptions(layoutText).names.filter(name => !inBar(name)).map(whole);
  const seen = new Set(names.map(name => name.text.toLowerCase()));
  const more = options.names.filter(name => !seen.has(name.text.toLowerCase()));
  return { ...options, prices, names: [...names, ...more].slice(0, 3) };
}

function screenshotPhotos(canvas, textBoxes = []) {
  if (!canvas) return [];
  try {
    return cropPhotos(canvas, textBoxes);
  } catch (error) {
    console.warn('Screenshot photo crop failed', error);
    return [];
  }
}

// Fills the form from what was read. Keeps an image the item already has. An empty store is named from the
// browser's address bar in the screenshot, or else TikTok Shop unless the form's link is from another store.
// Returns whether the found photo was used, and the cleaned link.
function fillFromScreenshot(form, found, photo) {
  if (found.name) form.elements.name.value = found.name;
  if (found.price != null) form.elements.target.value = found.price;
  const photoUsed = !form.elements.imageUrl.value.trim();
  if (photo && photoUsed) form.elements.imageUrl.value = photo;
  const url = validURL(cleanProductURL(form.elements.url.value.trim()));
  const host = url ? new URL(url).hostname : ''; // url is '' or a valid http(s) link
  if (!form.elements.store.value.trim()) {
    if (found.site) form.elements.store.value = siteStore(found.site);
    else if (!host || /(^|\.)tiktok\.com$/.test(host)) form.elements.store.value = 'TikTok Shop';
  }
  return { photoUsed, url };
}

function screenshotMessage(found) {
  let priceNote = '';
  if (found.total != null) priceNote = `Order total ${money(found.total)} includes tax and shipping. `;
  else if (found.price == null) priceNote = 'No price found. ';
  return `${lookupNote} ${priceNote}Check the name before saving.`;
}

async function readScreenshot(file) {
  const form = $('edit-form');
  const status = $('edit-status');
  if (!file || !isConnected() || !editing || editing.kind === 'recipient') return;
  if (!/^image\//.test(file.type || '')) {
    status.textContent = 'Choose an image file.';
    return;
  }
  resetLookup();
  const controller = new AbortController();
  const currentEdit = editing;
  lookup = controller;
  status.textContent = '';
  startLookupPanel(
    'Reading your screenshot',
    ocrWorker ? 'Reading your screenshot…' : 'Loading the text reader. The first time downloads a few megabytes…',
    'Cancel'
  );
  // A closed dialog, a new read or a signed-out session must never get this read's late result.
  const isCurrent = () => lookup === controller && editing === currentEdit && $('editor').open && isConnected();
  ocrProgress = message => {
    if (isCurrent() && message?.status === 'recognizing text')
      $('lookup-progress').textContent = `Reading your screenshot… ${Math.round((message.progress || 0) * 100)}%`;
  };
  try {
    const worker = await ocrReady();
    if (!isCurrent()) return;
    $('lookup-progress').textContent = 'Reading your screenshot…';
    const started = Date.now();
    const { canvas, result, scaled, text, layoutText, nameText, textBoxes } = await recognizeScreenshot(worker, file, isCurrent);
    const options = readOptions(text, layoutText, nameText);
    const found = {
      name: options.names[0]?.text || '',
      price: options.prices[0]?.value ?? null,
      total: options.total,
      site: options.site,
    };
    const photos = screenshotPhotos(canvas, textBoxes);
    const photo = photos[0]?.url || '';
    // Outcome only: the screenshot's text can hold personal details, so it isn't logged.
    console.info('Screenshot read', {
      ms: Date.now() - started,
      bytes: file.size,
      scaled,
      confidence: result?.data?.confidence,
      chars: String(result?.data?.text || '').length,
      foundName: Boolean(found.name),
      foundPrice: found.price != null,
      foundTotal: found.total != null,
      photoChars: photo.length,
      options: { names: options.names.length, prices: options.prices.length, photos: photos.length },
      current: isCurrent(),
    });
    if (!isCurrent()) return;
    if (!found.name && found.price == null && found.total == null)
      throw Error('Couldn’t find product text in that image. Try a clearer screenshot of the product page.');
    const { photoUsed, url } = fillFromScreenshot(form, found, photo);
    const price = found.price ?? found.total;
    showLookupFields({
      name: found.name,
      store: form.elements.store.value,
      price,
      currency: price != null ? 'USD' : '',
      imageUrl: photo,
      url,
    });
    lookupNote = 'Text read from a screenshot can be wrong.';
    const message = screenshotMessage(found);
    $('lookup-progress').textContent = message;
    status.textContent = message;
    // On an order page, what was paid is the total; the item price stays the target.
    askFinish(found.total ?? found.price);
    showShotChoices({ names: options.names, prices: options.prices, photos: photoUsed ? photos : [] });
  } catch (error) {
    if (!isCurrent()) return;
    console.warn('Screenshot reading failed', error);
    showLookupFields();
    $('lookup-progress').textContent = error.message;
    status.textContent = error.message;
    $('lookup-dismiss').textContent = 'Back to form';
    $('lookup-manual').hidden = false;
  }
}

$('screenshot-file').onchange = event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  readScreenshot(file);
};
$('lookup-screenshot').onclick = () => $('screenshot-file').click();

// The Paste screenshot button: phones have no ⌘V here, so it reads an image from the clipboard (iOS Safari shows its
// own small "Paste" prompt first). Blocked or empty clipboards say what to do instead.
async function pasteScreenshot() {
  const status = $('edit-status');
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find(kind => /^image\//.test(kind));
      if (type) return readScreenshot(await item.getType(type));
    }
    status.textContent = 'There’s no picture on your clipboard. Copy a screenshot first, or choose one.';
  } catch (error) {
    console.warn('Clipboard read failed', error);
    status.textContent =
      error.name === 'NotAllowedError'
        ? 'Pasting wasn’t allowed. Tap Paste when your phone asks, or choose the screenshot instead.'
        : 'Couldn’t read the clipboard. Choose the screenshot instead.';
  }
}
const canPasteImages = () => typeof navigator.clipboard?.read === 'function';

// Paste a screenshot (⌃⇧⌘4 on a Mac copies one) into an open gift or watchlist editor. Text pastes are left alone.
document.addEventListener('paste', event => {
  if (!$('editor').open || !editing || editing.kind === 'recipient' || (lookup && $('lookup-screenshot').hidden))
    return;
  const file = [...(event.clipboardData?.files || [])].find(item => /^image\//.test(item.type || ''));
  if (!file) return;
  event.preventDefault();
  readScreenshot(file);
});
