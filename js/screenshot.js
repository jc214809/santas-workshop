'use strict';
// Add from a screenshot: OCR, option ranking, the photo finder and the choices step.
// Picking a different name, price or photo updates "What we found".
$('shot-choices').addEventListener('change', () => {
  if (!shotChoices) return;
  const pick = id => Number($(id).querySelector('input:checked')?.value) || 0,
    { names, prices, photos } = shotChoices;
  showLookupFields({
    ...shownLookup,
    name: names[pick('pick-name-list')]?.text ?? shownLookup.name,
    price: prices[pick('pick-price-list')]?.value ?? shownLookup.price,
    imageUrl: photos.length ? photos[pick('pick-photo-list')]?.url || '' : shownLookup.imageUrl,
  });
});
// Add from a screenshot: Tesseract.js reads the image in the browser (nothing is uploaded), loaded only on first use.
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  TESSERACT_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
let ocrWorker = null,
  ocrProgress = null;
function loadTesseract() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESSERACT_URL;
    s.integrity = TESSERACT_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () =>
      globalThis.Tesseract ? resolve(globalThis.Tesseract) : reject(Error('The text reader didn’t load.'));
    s.onerror = () => {
      s.remove();
      reject(Error('Couldn’t load the text reader. Check your connection and try again.'));
    };
    document.head.appendChild(s);
  });
}
// One worker is kept for the page's lifetime; a failed load is retried next time.
async function ocrReady() {
  if (!ocrWorker) {
    const started = Date.now();
    ocrWorker = loadTesseract()
      .then(T => T.createWorker('eng', 1, { logger: m => ocrProgress?.(m) }))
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
// Screenshot options are ranked by a tiny linear model whose weights learn from what the user picks (learnChoice).
// Features — name: [longest line/100, length/200, lines, capitals share, digits share, price within 2 lines];
// price: [first on page, after "Total", after "Subtotal", fee/tax/discount label, not first on its line, largest];
// photo: [area share ×8 (max 1), squareness, colourful-tile share, nearness to the top].
const RANK_DEFAULTS = { name: [3, 0.5, -0.3, -2, -2, 0.5], price: [2, -1.5, -0.5, -3, -1.5, 0], photo: [3, 1, 1, 0.3] },
  RANK_KEY = 'santas-workshop-ocr-weights-v1';
let rankWeights = null;
function rankWeightsFor(kind) {
  if (!rankWeights) {
    rankWeights = {};
    try {
      const saved = JSON.parse(localStorage.getItem(RANK_KEY) || '{}');
      for (const k of Object.keys(RANK_DEFAULTS))
        if (
          Array.isArray(saved?.[k]) &&
          saved[k].length === RANK_DEFAULTS[k].length &&
          saved[k].every(v => Number.isFinite(v))
        )
          rankWeights[k] = saved[k];
    } catch (error) {
      console.warn('Saved screenshot weights ignored', error);
    }
  }
  return rankWeights[kind] || RANK_DEFAULTS[kind];
}
function ranked(kind, list) {
  const w = rankWeightsFor(kind);
  return list
    .map(c => ({ ...c, score: w.reduce((sum, x, i) => sum + x * c.f[i], 0) }))
    .sort((a, b) => b.score - a.score);
}
// Perceptron step: picking anything but the top option moves the weights toward the pick. Only weights are stored, never screenshot text.
function learnChoice(kind, list, picked) {
  if (!list?.[picked] || picked === 0) return;
  const a = list[picked].f,
    b = list[0].f;
  rankWeights[kind] = rankWeightsFor(kind).map((x, i) => Math.max(-10, Math.min(10, x + 0.5 * (a[i] - b[i]))));
  try {
    localStorage.setItem(RANK_KEY, JSON.stringify(rankWeights));
  } catch (error) {
    console.warn('Couldn’t save screenshot weights', error);
  }
  console.info('Screenshot choice learned', { kind, picked });
}
// Names are runs of consecutive lines that aren't a price, rating, "sold" count, button label or OCR noise (a wrapped title stays whole).
const OCR_LABELS =
  /\b(add to cart|buy now|buy with|shop now|visit shop|follow|chat|message|share|reviews?|ratings?|description|specifications|details|overview|shipping|delivery|returns?|coupons?|vouchers?|you may also like|recommended|select|options?|quantity|cart|home|search)\b/i;
function screenshotOptions(text) {
  const raw = String(text || ''),
    AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/;
  // OCR often drops the point in small text ("$15.12" → "$1512"): when other amounts have cents, a 3+ digit amount without them is read as cents.
  const withCents = /\$\s?\d[\d,]*\.\d{2}(?!\d)/.test(raw);
  const amount = m =>
    !m
      ? null
      : m[2]
        ? Number(m[1].replace(/,/g, '') + '.' + m[2])
        : withCents && !m[1].includes(',') && m[1].length >= 3
          ? Number(m[1]) / 100
          : Number(m[1].replace(/,/g, ''));
  const fine = v => Number.isFinite(v) && v >= 0 && v <= 1e9;
  const rawLines = raw.split(/\r?\n/),
    lines = rawLines.map(line =>
      line
        .replace(/\s+/g, ' ')
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})\]”"']+$/gu, '')
        .trim()
    );
  const ok = line => {
    if (
      line.length < 4 ||
      /[$€£]\s?\d/.test(line) ||
      /\d[\d.,]*\s*[kKmM]?\+?\s*sold\b/i.test(line) ||
      /[★☆]|^\d(\.\d)?\s*(\/\s*5|stars?\b|\()/i.test(line)
    )
      return false;
    if (line.length < 30 && OCR_LABELS.test(line)) return false;
    return (line.match(/\p{L}/gu) || []).length >= line.length * 0.6 && /\p{L}{2,}\s+\p{L}{2,}/u.test(line);
  };
  const hasPrice = i => [i - 2, i - 1, i + 1, i + 2].some(j => /\$\s?\d/.test(rawLines[j] || ''));
  const names = [];
  for (let i = 0; i < lines.length; i++) {
    if (!ok(lines[i])) continue;
    let j = i;
    while (j + 1 < lines.length && ok(lines[j + 1])) j++;
    const block = lines.slice(i, j + 1),
      text = block.join(' ').slice(0, 200),
      letters = (text.match(/\p{L}/gu) || []).length || 1;
    names.push({
      text,
      f: [
        Math.max(...block.map(l => l.length)) / 100,
        text.length / 200,
        block.length,
        (text.match(/\p{Lu}/gu) || []).length / letters,
        (text.match(/\d/g) || []).length / text.length,
        hasPrice(i) || hasPrice(j) ? 1 : 0,
      ],
    });
    i = j;
  }
  const prices = [],
    seen = new Set();
  let first = true;
  rawLines.forEach(line => {
    let before = '',
      onLine = 0;
    for (const m of line.matchAll(new RegExp(AMOUNT.source, 'g'))) {
      const value = amount(m),
        label = line.slice(0, m.index).toLowerCase();
      if (fine(value) && !seen.has(value)) {
        seen.add(value);
        prices.push({
          value,
          f: [
            first ? 1 : 0,
            /(?<!sub)\btotal\b/.test(label) ? 1 : 0,
            /subtotal/.test(label) ? 1 : 0,
            /tax|shipping|fee|discount|save|off\b|coupon|voucher/.test(label) ? 1 : 0,
            onLine ? 1 : 0,
            0,
          ],
        });
      }
      first = false;
      onLine++;
    }
  });
  const top = Math.max(0, ...prices.map(p => p.value));
  prices.forEach(p => {
    p.f[5] = p.value === top ? 1 : 0;
  });
  // An order page also lists "Total $x" (with tax and shipping); "Subtotal" doesn't count.
  const total = amount(raw.match(new RegExp('(?<!sub)\\btotal\\b[^$\\n]{0,40}' + AMOUNT.source, 'i')));
  return {
    names: ranked('name', names).slice(0, 3),
    prices: ranked('price', prices).slice(0, 4),
    total: fine(total) ? total : null,
  };
}
// The top-ranked name and price, plus the order total.
function parseScreenshotText(text) {
  const { names, prices, total } = screenshotOptions(text);
  return { name: names[0]?.text || '', price: prices[0]?.value ?? null, total };
}
// Draws the image onto a canvas, scaled; null where the browser (or the test sandbox) can't.
async function imageCanvas(source, scale = 1) {
  if (typeof createImageBitmap !== 'function' || !document.createElement) return null;
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source,
    canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (source instanceof Blob) bitmap.close?.();
  return canvas;
}
// Median text-line height in pixels; small text loses decimal points ("$1512"), so it's read again at 2×.
function lineHeight(data) {
  const lines = (data?.blocks || [])
    .flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []))
    .map(l => (l.bbox ? l.bbox.y1 - l.bbox.y0 : 0))
    .filter(h => h > 0)
    .sort((a, b) => a - b);
  return lines.length ? lines[lines.length >> 1] : Infinity;
}
// Product photos: colourful, high-contrast tiles seed a region that grows through any textured tile; squarish regions are ranked as photo options.
function findPhotoBoxes({ data, width, height }) {
  const T = Math.max(6, Math.round(Math.max(width, height) / 160)),
    cols = Math.ceil(width / T),
    rows = Math.ceil(height / T),
    kind = new Uint8Array(cols * rows);
  for (let ty = 0; ty < rows; ty++)
    for (let tx = 0; tx < cols; tx++) {
      let n = 0,
        sum = 0,
        sq = 0,
        chroma = 0;
      for (let y = ty * T; y < Math.min(height, ty * T + T); y += 2)
        for (let x = tx * T; x < Math.min(width, tx * T + T); x += 2) {
          const i = (y * width + x) * 4,
            r = data[i],
            g = data[i + 1],
            b = data[i + 2],
            l = (r * 299 + g * 587 + b * 114) / 1000;
          n++;
          sum += l;
          sq += l * l;
          chroma += Math.max(r, g, b) - Math.min(r, g, b);
        }
      const sd = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
      kind[ty * cols + tx] = sd > 12 && chroma / n > 24 ? 2 : sd > 3 ? 1 : 0;
    }
  const min = Math.max(48, Math.min(width, height) * 0.04),
    boxes = [],
    near4 = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ],
    near8 = [...near4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
  // Pass 1 grows through any textured tile (keeps a photo's plain edges). On order pages a photo touches its title text and
  // card border, merges with them and is rejected, so pass 2 grows through colourful tiles only, then pushes out to the photo's edge.
  for (const [grows, near] of [
    [k => kind[k] > 0, near4],
    [k => kind[k] === 2, near8],
  ]) {
    const seen = new Uint8Array(kind.length);
    for (let start = 0; start < kind.length; start++) {
      if (kind[start] !== 2 || seen[start]) continue;
      let x0 = cols,
        y0 = rows,
        x1 = 0,
        y1 = 0,
        seeds = 0;
      const stack = [start];
      seen[start] = 1;
      while (stack.length) {
        const k = stack.pop(),
          x = k % cols,
          y = (k - x) / cols;
        if (kind[k] === 2) seeds++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        for (const [dx, dy] of near) {
          const nx = x + dx,
            ny = y + dy,
            j = ny * cols + nx;
          if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && grows(j) && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      const bx = x0 * T,
        by = y0 * T,
        w = Math.min(width, (x1 + 1) * T) - bx,
        h = Math.min(height, (y1 + 1) * T) - by;
      if (w < min || h < min || w / h > 2 || h / w > 2 || seeds < (x1 - x0 + 1) * (y1 - y0 + 1) * 0.2) continue;
      const box = near === near8 ? growBox(data, width, height, { x: bx, y: by, w, h }) : { x: bx, y: by, w, h };
      // Skip a pass-2 box that's nearly the same as one already found. A tighter box inside a bigger one is kept:
      // the bigger one may be the photo plus its title or price.
      if (
        boxes.some(b => {
          const i = overlap(b, box);
          return i / (b.w * b.h + box.w * box.h - i) > 0.85;
        })
      )
        continue;
      boxes.push({ ...box, seedShare: seeds / ((x1 - x0 + 1) * (y1 - y0 + 1)) });
    }
  }
  return tightFirst(
    ranked(
      'photo',
      boxes.map(box => {
        const b = trimBox(data, width, box);
        return {
          ...b,
          f: [
            Math.min(1, ((b.w * b.h) / (width * height)) * 8),
            1 - Math.min(1, Math.abs(Math.log(b.w / b.h)) / Math.LN2),
            box.seedShare,
            1 - b.y / height,
          ],
        };
      })
    )
  );
}
const overlap = (a, b) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
// A box that sits inside a noticeably bigger one goes ahead of it: the bigger one has picked up something next to the photo.
function tightFirst(list) {
  const order = [...list],
    inside = (b, a) => overlap(a, b) >= 0.9 * b.w * b.h && a.w * a.h >= 1.3 * b.w * b.h;
  for (let i = 0; i < order.length; i++) {
    const j = order.findIndex((b, k) => k > i && inside(b, order[i]));
    if (j > 0) {
      order.splice(i, 0, ...order.splice(j, 1));
      i--;
    }
  }
  return order;
}
// True when the area's brightness barely varies: page background or a gap, not photo or text.
function plainArea(data, width, ax, ay, bx, by) {
  let n = 0,
    s = 0,
    q = 0;
  for (let py = ay; py <= by; py++)
    for (let px = ax; px <= bx; px++) {
      const i = (py * width + px) * 4,
        l = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      n++;
      s += l;
      q += l * l;
    }
  return q / n - (s / n) ** 2 < 9;
}
// Push each edge out until a plain line (the gap around the photo), at most half the box again per side.
function growBox(data, width, height, box) {
  let { x, y, w, h } = box;
  const mx = w >> 1,
    my = h >> 1;
  const plain = (ax, ay, bx, by) => plainArea(data, width, ax, ay, bx, by);
  for (let i = 0; i < my && y > 0 && !plain(x, y - 1, x + w - 1, y - 1); i++) {
    y--;
    h++;
  }
  for (let i = 0; i < my && y + h < height && !plain(x, y + h, x + w - 1, y + h); i++) h++;
  for (let i = 0; i < mx && x > 0 && !plain(x - 1, y, x - 1, y + h - 1); i++) {
    x--;
    w++;
  }
  for (let i = 0; i < mx && x + w < width && !plain(x + w, y, x + w, y + h - 1); i++) w++;
  return { x, y, w, h };
}
// Pull each edge in past plain rows/columns (the page around the photo).
function trimBox(data, width, box) {
  let { x, y, w, h } = box;
  const plain = (ax, ay, bx, by) => plainArea(data, width, ax, ay, bx, by);
  while (h > 1 && plain(x, y, x + w - 1, y)) {
    y++;
    h--;
  }
  while (h > 1 && plain(x, y + h - 1, x + w - 1, y + h - 1)) h--;
  while (w > 1 && plain(x, y, x, y + h - 1)) {
    x++;
    w--;
  }
  while (w > 1 && plain(x + w - 1, y, x + w - 1, y + h - 1)) w--;
  return { x, y, w, h };
}
const findPhotoBox = image => {
  const b = findPhotoBoxes(image)[0];
  return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
};
// Crops the top photo options to ≤200px JPEG data URLs that fit a Sheets cell. Up to six: picking the right one beats
// missing it (only the chosen one is saved).
const PHOTO_OPTIONS = 6;
function cropPhotos(canvas) {
  return findPhotoBoxes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
    .slice(0, PHOTO_OPTIONS)
    .map(box => ({ url: cropBox(canvas, box), f: box.f }))
    .filter(p => p.url);
}
function cropBox(canvas, box) {
  const scale = Math.min(1, 200 / Math.max(box.w, box.h)),
    out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.w * scale));
  out.height = Math.max(1, Math.round(box.h * scale));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
  for (const quality of [0.8, 0.6]) {
    const url = out.toDataURL('image/jpeg', quality);
    if (validImage(url)) return url;
  }
  return '';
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
  radios('pick-name-list', 'pickName', choices.names, n => `<span title="${esc(n.text)}">${esc(n.text)}</span>`);
  radios('pick-price-list', 'pickPrice', choices.prices, p => esc(money(p.value)));
  radios('pick-photo-list', 'pickPhoto', [...choices.photos, { url: '' }], p =>
    p.url ? `<img class="pick-photo" src="${esc(validImage(p.url))}" alt="Photo option">` : 'No photo'
  );
  $('pick-photo-list').closest?.('fieldset')?.toggleAttribute?.('hidden', !choices.photos.length);
  $('shot-choices').hidden = ![choices.names, choices.prices].some(list => list.length > 1) && !choices.photos.length;
}
// Copies the picked options into the form and teaches the ranker; runs before quick save or "Review all details".
function applyShotChoices() {
  if (!shotChoices) return;
  const form = $('edit-form'),
    pick = id => Number($(id).querySelector('input:checked')?.value) || 0,
    { names, prices, photos } = shotChoices;
  const n = pick('pick-name-list'),
    p = pick('pick-price-list'),
    ph = pick('pick-photo-list');
  if (names[n]) form.elements.name.value = names[n].text;
  if (prices[p]) form.elements.target.value = prices[p].value;
  if (photos.length) form.elements.imageUrl.value = photos[ph]?.url || '';
  learnChoice('name', names, n);
  learnChoice('price', prices, p);
  if (ph < photos.length) learnChoice('photo', photos, ph);
  updateEditPhoto();
  shotChoices = null;
}
async function readScreenshot(file) {
  const form = $('edit-form'),
    status = $('edit-status');
  if (!file || !isConnected() || !editing || editing.kind === 'recipient') return;
  if (!/^image\//.test(file.type || '')) {
    status.textContent = 'Choose an image file.';
    return;
  }
  resetLookup();
  const controller = new AbortController(),
    currentEdit = editing;
  lookup = controller;
  status.textContent = '';
  showLookupFields({}, true);
  $('lookup-title').textContent = 'Reading your screenshot';
  $('lookup-progress').textContent = ocrWorker
    ? 'Reading your screenshot…'
    : 'Loading the text reader. The first time downloads a few megabytes…';
  $('lookup-dismiss').textContent = 'Cancel';
  $('lookup-tracker').hidden = false;
  form.inert = true;
  $('lookup-title').focus();
  const isCurrent = () => lookup === controller && editing === currentEdit && $('editor').open && isConnected();
  ocrProgress = m => {
    if (isCurrent() && m?.status === 'recognizing text')
      $('lookup-progress').textContent = `Reading your screenshot… ${Math.round((m.progress || 0) * 100)}%`;
  };
  try {
    const worker = await ocrReady();
    if (!isCurrent()) return;
    $('lookup-progress').textContent = 'Reading your screenshot…';
    const started = Date.now(),
      canvas = await imageCanvas(file).catch(error => {
        console.warn('Screenshot couldn’t be drawn', error);
        return null;
      });
    let result = await worker.recognize(canvas || file),
      scaled = false;
    if (canvas && isCurrent() && lineHeight(result?.data) < 24) {
      const big = await imageCanvas(canvas, 2).catch(error => {
        console.warn('Screenshot couldn’t be enlarged', error);
        return null;
      });
      if (big) {
        scaled = true;
        result = await worker.recognize(big);
      }
    }
    const options = screenshotOptions(result?.data?.text),
      found = { name: options.names[0]?.text || '', price: options.prices[0]?.value ?? null, total: options.total };
    let photos = [];
    try {
      photos = canvas ? cropPhotos(canvas) : [];
    } catch (error) {
      console.warn('Screenshot photo crop failed', error);
    }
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
    if (found.name) form.elements.name.value = found.name;
    if (found.price != null) form.elements.target.value = found.price;
    const ownPhoto = !form.elements.imageUrl.value.trim();
    if (photo && ownPhoto) form.elements.imageUrl.value = photo;
    const url = validURL(cleanProductURL(form.elements.url.value.trim()));
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {}
    if (!form.elements.store.value.trim() && (!host || /(^|\.)tiktok\.com$/.test(host)))
      form.elements.store.value = 'TikTok Shop';
    showLookupFields({
      name: found.name,
      store: form.elements.store.value,
      price: found.price ?? found.total,
      currency: (found.price ?? found.total) != null ? 'USD' : '',
      imageUrl: photo,
      url,
    });
    lookupNote = 'Text read from a screenshot can be wrong.';
    const message = `${lookupNote} ${found.total != null ? `Order total ${money(found.total)} includes tax and shipping. ` : found.price == null ? 'No price found. ' : ''}Check the name before saving.`;
    $('lookup-progress').textContent = message;
    status.textContent = message;
    // On an order page, what was paid is the total; the item price stays the target.
    askFinish(found.total ?? found.price);
    showShotChoices({ names: options.names, prices: options.prices, photos: ownPhoto ? photos : [] });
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
// Paste a screenshot (⌃⇧⌘4 on a Mac copies one) into an open gift or watchlist editor. Text pastes are left alone.
document.addEventListener('paste', event => {
  if (!$('editor').open || !editing || editing.kind === 'recipient' || (lookup && $('lookup-screenshot').hidden))
    return;
  const file = [...(event.clipboardData?.files || [])].find(f => /^image\//.test(f.type || ''));
  if (!file) return;
  event.preventDefault();
  readScreenshot(file);
});
