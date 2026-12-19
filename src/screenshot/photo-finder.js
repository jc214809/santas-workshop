'use strict';
// Finding product photos in a screenshot and cropping them to small JPEGs that fit in a Sheets cell.
//
// The image is scored in square tiles: plain (page background), textured (text, borders) or colourful
// (likely photo). Colourful tiles seed regions; squarish regions become photo options, ranked by ranker.js.

const TILE_PLAIN = 0;
const TILE_FLAT = 1;
const TILE_PHOTO = 2;
const TILE_TEXT = 3; // under a word OCR read
const NEIGHBOURS_8 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const PHOTO_OPTIONS = 6; // picking the right one beats missing it; only the chosen one is saved
const PHOTO_CROP_PX = 200;
// A photo covers at least this share of the screenshot, and its shorter side this share of the narrower side:
// thumbnails, icons and the browser's own bubbles are smaller.
const PHOTO_MIN_AREA = 0.025;
const PHOTO_MIN_SIDE = 0.08;
// How many tiles apart a photo's pieces can be and still join; less without OCR's words to keep text out.
const TEXT_BRIDGE = 2;
// Text, icons and buttons are two-toned: this share of a tile's pixels or more are in its two commonest colours.
const FLAT_SHARE = 0.8;
// A box inside a bigger one is the tighter photo only while the bigger one is at most this many times its size.
const TIGHT_MAX = 2;
// A gap this many tiles wide with no photo tiles splits a region (a photo and the details beside it).
const GUTTER_TILES = 2;

// Brightness of the pixel at byte offset i (ITU-R BT.601 weights).
const brightnessAt = (data, i) => (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;

// Photo boxes, best first. The image is scored in square tiles: plain (page background), flat (two-toned: text,
// icons, buttons) or photo (many tones, in colour or grey). Regions of photo tiles become photo options. textBoxes
// (from OCR, in image pixels) mark text the tiles alone might take for a photo.
function findPhotoBoxes({ data, width, height }, textBoxes = []) {
  const tile = Math.max(6, Math.round(Math.max(width, height) / 160));
  const { cols, rows, kinds } = classifyTiles(data, width, height, tile);
  for (const box of textBoxes)
    for (let y = Math.floor(box.y0 / tile); y <= Math.min(rows - 1, Math.floor(box.y1 / tile)); y++)
      for (let x = Math.floor(box.x0 / tile); x <= Math.min(cols - 1, Math.floor(box.x1 / tile)); x++)
        if (x >= 0 && y >= 0) kinds[y * cols + x] = TILE_TEXT;
  const minSide = Math.max(48, Math.min(width, height) * PHOTO_MIN_SIDE);
  const near = nearPhoto(kinds, cols, rows, textBoxes.length ? TEXT_BRIDGE : 1);
  const seen = new Uint8Array(kinds.length);
  const boxes = [];
  for (let start = 0; start < kinds.length; start++) {
    if (kinds[start] !== TILE_PHOTO || seen[start]) continue;
    const whole = growRegion({ kinds, near, cols, rows, start, seen });
    // Details sit beside the photo only on a wide (desktop) page; on a phone a gap is inside the photo.
    const parts = width > height ? splitAtGutter(whole, kinds, cols) : [];
    for (const region of [whole, ...parts]) {
      const tilesWide = region.x1 - region.x0 + 1;
      const tilesHigh = region.y1 - region.y0 + 1;
      const x = region.x0 * tile;
      const y = region.y0 * tile;
      const w = Math.min(width, (region.x1 + 1) * tile) - x;
      const h = Math.min(height, (region.y1 + 1) * tile) - y;
      if (w < minSide || h < minSide || w * h < width * height * PHOTO_MIN_AREA || w / h > 3.5 || h / w > 3.5) continue;
      const box = region === whole ? growBox(data, width, height, { x, y, w, h }) : { x, y, w, h };
      if (boxes.some(other => nearlySame(other, box))) continue;
      boxes.push({ ...box, seedShare: region.seeds / (tilesWide * tilesHigh) });
    }
  }
  return tightFirst(
    ranked(
      'photo',
      boxes.map(box => photoOption(data, width, height, box))
    )
  );
}

// Each tile's kind, from every pixel: its brightness spread, and how much of it is its two commonest colours.
function classifyTiles(data, width, height, tile) {
  const cols = Math.ceil(width / tile);
  const rows = Math.ceil(height / tile);
  const kinds = new Uint8Array(cols * rows);
  const counts = new Uint16Array(512);
  for (let tileY = 0; tileY < rows; tileY++)
    for (let tileX = 0; tileX < cols; tileX++) {
      let samples = 0;
      let sum = 0;
      let sumSquares = 0;
      const used = [];
      for (let y = tileY * tile; y < Math.min(height, tileY * tile + tile); y++)
        for (let x = tileX * tile; x < Math.min(width, tileX * tile + tile); x++) {
          const i = (y * width + x) * 4;
          const brightness = brightnessAt(data, i);
          samples++;
          sum += brightness;
          sumSquares += brightness * brightness;
          const bin = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
          if (!counts[bin]++) used.push(bin);
        }
      const spread = Math.sqrt(Math.max(0, sumSquares / samples - (sum / samples) ** 2));
      let first = 0;
      let second = 0;
      for (const bin of used) {
        const count = counts[bin];
        if (count > first) [first, second] = [count, first];
        else if (count > second) second = count;
        counts[bin] = 0;
      }
      let kind = TILE_PHOTO;
      if (spread <= 3) kind = TILE_PLAIN;
      else if (first + second >= samples * FLAT_SHARE) kind = TILE_FLAT;
      kinds[tileY * cols + tileX] = kind;
    }
  return { cols, rows, kinds };
}

// Tiles within reach of a photo tile, other than text: a product's smooth or dark parts read as flat or plain, so
// its photo tiles come in pieces that this joins up.
function nearPhoto(kinds, cols, rows, reach) {
  const near = new Uint8Array(kinds.length);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (kinds[y * cols + x] !== TILE_PHOTO) continue;
      for (let ny = Math.max(0, y - reach); ny <= Math.min(rows - 1, y + reach); ny++)
        for (let nx = Math.max(0, x - reach); nx <= Math.min(cols - 1, x + reach); nx++)
          if (kinds[ny * cols + nx] !== TILE_TEXT) near[ny * cols + nx] = 1;
    }
  return near;
}

// A region that ran from the photo into the details beside it (swatches, buttons) has a gutter: columns with no
// photo tiles. The parts either side, cut to their own photo tiles, are offered too.
function splitAtGutter(region, kinds, cols) {
  const photoIn = x => {
    let count = 0;
    for (let y = region.y0; y <= region.y1; y++) if (kinds[y * cols + x] === TILE_PHOTO) count++;
    return count;
  };
  const parts = [];
  let left = region.x0;
  for (let x = region.x0 + 1; x < region.x1; x++) {
    if (photoIn(x)) continue;
    let end = x;
    while (end + 1 < region.x1 && !photoIn(end + 1)) end++;
    if (end - x + 1 >= GUTTER_TILES) {
      parts.push(photoBounds(region, kinds, cols, left, x - 1));
      left = end + 1;
    }
    x = end;
  }
  if (!parts.length) return [];
  parts.push(photoBounds(region, kinds, cols, left, region.x1));
  return parts.filter(Boolean);
}

// The bounds of the photo tiles in the region's columns from x0 to x1, and their count.
function photoBounds(region, kinds, cols, x0, x1) {
  const part = { x0: cols, y0: region.y1, x1: 0, y1: 0, seeds: 0 };
  for (let y = region.y0; y <= region.y1; y++)
    for (let x = x0; x <= x1; x++)
      if (kinds[y * cols + x] === TILE_PHOTO) {
        part.seeds++;
        part.x0 = Math.min(part.x0, x);
        part.x1 = Math.max(part.x1, x);
        part.y0 = Math.min(part.y0, y);
        part.y1 = Math.max(part.y1, y);
      }
  return part.seeds ? part : null;
}

// Flood fill from a photo tile through tiles near photo tiles; returns the bounds of its photo tiles and their count.
function growRegion({ kinds, near, cols, rows, start, seen }) {
  const region = { x0: cols, y0: rows, x1: 0, y1: 0, seeds: 0 };
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const index = stack.pop();
    const x = index % cols;
    const y = (index - x) / cols;
    if (kinds[index] === TILE_PHOTO) {
      region.seeds++;
      region.x0 = Math.min(region.x0, x);
      region.x1 = Math.max(region.x1, x);
      region.y0 = Math.min(region.y0, y);
      region.y1 = Math.max(region.y1, y);
    }
    for (const [dx, dy] of NEIGHBOURS_8) {
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * cols + nx;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && near[next] && !seen[next]) {
        seen[next] = 1;
        stack.push(next);
      }
    }
  }
  return region;
}

// The box trimmed to its content, with its ranking features.
function photoOption(data, width, height, box) {
  const trimmed = trimBox(data, width, box);
  return {
    ...trimmed,
    f: [
      Math.min(1, ((trimmed.w * trimmed.h) / (width * height)) * 8),
      1 - Math.min(1, Math.abs(Math.log(trimmed.w / trimmed.h)) / Math.LN2),
      box.seedShare,
      1 - trimmed.y / height,
    ],
  };
}

const overlap = (a, b) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// Intersection over union above 0.85.
function nearlySame(a, b) {
  const shared = overlap(a, b);
  return shared / (a.w * a.h + b.w * b.h - shared) > 0.85;
}

// A box that sits inside a noticeably bigger one goes ahead of it: the bigger one has picked up something next to
// the photo. One under half the bigger one's size is a piece of the photo (a banner on it, its top half), not the photo.
function tightFirst(list) {
  const order = [...list];
  const inside = (inner, outer) =>
    overlap(outer, inner) >= 0.9 * inner.w * inner.h &&
    outer.w * outer.h >= 1.3 * inner.w * inner.h &&
    outer.w * outer.h <= TIGHT_MAX * inner.w * inner.h;
  for (let i = 0; i < order.length; i++) {
    const tighter = order.findIndex((box, k) => k > i && inside(box, order[i]));
    if (tighter > 0) {
      order.splice(i, 0, ...order.splice(tighter, 1));
      i--;
    }
  }
  return order;
}

// True when the area's brightness barely varies: page background or a gap, not photo or text.
function plainArea(data, width, left, top, right, bottom) {
  let samples = 0;
  let sum = 0;
  let sumSquares = 0;
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const brightness = brightnessAt(data, (y * width + x) * 4);
      samples++;
      sum += brightness;
      sumSquares += brightness * brightness;
    }
  return sumSquares / samples - (sum / samples) ** 2 < 9;
}

// Push each edge out until a plain line (the gap around the photo), at most half the box again per side.
function growBox(data, width, height, box) {
  let { x, y, w, h } = box;
  const maxX = w >> 1;
  const maxY = h >> 1;
  const plain = (left, top, right, bottom) => plainArea(data, width, left, top, right, bottom);
  for (let i = 0; i < maxY && y > 0 && !plain(x, y - 1, x + w - 1, y - 1); i++) {
    y--;
    h++;
  }
  for (let i = 0; i < maxY && y + h < height && !plain(x, y + h, x + w - 1, y + h); i++) h++;
  for (let i = 0; i < maxX && x > 0 && !plain(x - 1, y, x - 1, y + h - 1); i++) {
    x--;
    w++;
  }
  for (let i = 0; i < maxX && x + w < width && !plain(x + w, y, x + w, y + h - 1); i++) w++;
  return { x, y, w, h };
}

// Pull each edge in past plain rows/columns (the page around the photo).
function trimBox(data, width, box) {
  let { x, y, w, h } = box;
  const plain = (left, top, right, bottom) => plainArea(data, width, left, top, right, bottom);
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

// The best photo box, without its ranking details.
const findPhotoBox = image => {
  const best = findPhotoBoxes(image)[0];
  return best ? { x: best.x, y: best.y, w: best.w, h: best.h } : null;
};

// Crops the top photo options to small JPEG data URLs. textBoxes are the words OCR read, in canvas pixels.
function cropPhotos(canvas, textBoxes = []) {
  return findPhotoBoxes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), textBoxes)
    .slice(0, PHOTO_OPTIONS)
    .map(box => ({ url: cropBox(canvas, box), f: box.f }))
    .filter(photo => photo.url);
}

// ≤200px on the long side, on white (JPEG has no transparency); lower quality if it's still too big for a cell.
function cropBox(canvas, box) {
  const scale = Math.min(1, PHOTO_CROP_PX / Math.max(box.w, box.h));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.w * scale));
  out.height = Math.max(1, Math.round(box.h * scale));
  const context = out.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, out.width, out.height);
  context.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
  for (const quality of [0.8, 0.6]) {
    const url = out.toDataURL('image/jpeg', quality);
    if (validImage(url)) return url;
  }
  return '';
}
