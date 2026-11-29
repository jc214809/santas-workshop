'use strict';
// Finding product photos in a screenshot and cropping them to small JPEGs that fit in a Sheets cell.
//
// The image is scored in square tiles: plain (page background), textured (text, borders) or colourful
// (likely photo). Colourful tiles seed regions; squarish regions become photo options, ranked by ranker.js.

const TILE_PLAIN = 0;
const TILE_TEXTURED = 1;
const TILE_COLOURFUL = 2;
const NEIGHBOURS_4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const NEIGHBOURS_8 = [...NEIGHBOURS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const PHOTO_OPTIONS = 6; // picking the right one beats missing it; only the chosen one is saved
const PHOTO_CROP_PX = 200;

// Brightness of the pixel at byte offset i (ITU-R BT.601 weights).
const brightnessAt = (data, i) => (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;

function findPhotoBoxes({ data, width, height }) {
  const tile = Math.max(6, Math.round(Math.max(width, height) / 160));
  const { cols, rows, kinds } = classifyTiles(data, width, height, tile);
  const minSide = Math.max(48, Math.min(width, height) * 0.04);
  // Pass 1 grows through any textured tile (keeps a photo's plain edges). On order pages a photo touches its title
  // text and card border, merges with them and is rejected, so pass 2 grows through colourful tiles only, then
  // pushes out to the photo's edge.
  const passes = [
    { grows: index => kinds[index] > TILE_PLAIN, neighbours: NEIGHBOURS_4, growEdges: false },
    { grows: index => kinds[index] === TILE_COLOURFUL, neighbours: NEIGHBOURS_8, growEdges: true },
  ];
  const boxes = [];
  for (const pass of passes) {
    const seen = new Uint8Array(kinds.length);
    for (let start = 0; start < kinds.length; start++) {
      if (kinds[start] !== TILE_COLOURFUL || seen[start]) continue;
      const region = growRegion({ kinds, cols, rows, start, seen, ...pass });
      const tilesWide = region.x1 - region.x0 + 1;
      const tilesHigh = region.y1 - region.y0 + 1;
      const x = region.x0 * tile;
      const y = region.y0 * tile;
      const w = Math.min(width, (region.x1 + 1) * tile) - x;
      const h = Math.min(height, (region.y1 + 1) * tile) - y;
      if (w < minSide || h < minSide || w / h > 2 || h / w > 2 || region.seeds < tilesWide * tilesHigh * 0.2) continue;
      const box = pass.growEdges ? growBox(data, width, height, { x, y, w, h }) : { x, y, w, h };
      // A tighter box inside a bigger one is kept: the bigger one may be the photo plus its title or price.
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

// Scores each tile from every other pixel: brightness spread (texture) and average colourfulness.
function classifyTiles(data, width, height, tile) {
  const cols = Math.ceil(width / tile);
  const rows = Math.ceil(height / tile);
  const kinds = new Uint8Array(cols * rows);
  for (let tileY = 0; tileY < rows; tileY++)
    for (let tileX = 0; tileX < cols; tileX++) {
      let samples = 0;
      let sum = 0;
      let sumSquares = 0;
      let chroma = 0;
      for (let y = tileY * tile; y < Math.min(height, tileY * tile + tile); y += 2)
        for (let x = tileX * tile; x < Math.min(width, tileX * tile + tile); x += 2) {
          const i = (y * width + x) * 4;
          const brightness = brightnessAt(data, i);
          samples++;
          sum += brightness;
          sumSquares += brightness * brightness;
          chroma += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
        }
      const spread = Math.sqrt(Math.max(0, sumSquares / samples - (sum / samples) ** 2));
      let kind = TILE_PLAIN;
      if (spread > 12 && chroma / samples > 24) kind = TILE_COLOURFUL;
      else if (spread > 3) kind = TILE_TEXTURED;
      kinds[tileY * cols + tileX] = kind;
    }
  return { cols, rows, kinds };
}

// Flood fill from a colourful tile; returns the region's tile bounds and how many of its tiles are colourful.
function growRegion({ kinds, cols, rows, start, seen, grows, neighbours }) {
  const region = { x0: cols, y0: rows, x1: 0, y1: 0, seeds: 0 };
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const index = stack.pop();
    const x = index % cols;
    const y = (index - x) / cols;
    if (kinds[index] === TILE_COLOURFUL) region.seeds++;
    region.x0 = Math.min(region.x0, x);
    region.x1 = Math.max(region.x1, x);
    region.y0 = Math.min(region.y0, y);
    region.y1 = Math.max(region.y1, y);
    for (const [dx, dy] of neighbours) {
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * cols + nx;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && grows(next) && !seen[next]) {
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
// the photo.
function tightFirst(list) {
  const order = [...list];
  const inside = (inner, outer) =>
    overlap(outer, inner) >= 0.9 * inner.w * inner.h && outer.w * outer.h >= 1.3 * inner.w * inner.h;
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

// Crops the top photo options to small JPEG data URLs (the labeling tool asks for more than the app shows).
function cropPhotos(canvas, limit = PHOTO_OPTIONS) {
  return findPhotoBoxes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
    .slice(0, limit)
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
