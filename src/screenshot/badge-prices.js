'use strict';
// Prices on a coloured badge (Kroger's and Publix's yellow), found in the colour image and read on their own.

// The grey copy OCR reads takes each pixel's darkest channel, so a yellow badge turns as dark as its black price
// (Publix's (245, 215, 40) greys to 40 against the text's 32) or close to it (Kroger's (247, 211, 94) to 94), and
// the price is lost. A badge is found in colour instead: a run of saturated pixels (its brightest and darkest
// channels at least BADGE_SATURATION apart) filling at least BADGE_FILL of its box, BADGE_MIN_SCALE to
// BADGE_MAX_SCALE text lines tall (a product photo is taller; Publix's desktop badge is shorter than the median
// line, which counts the gap between lines) and BADGE_MIN_WIDTH to BADGE_MAX_WIDTH times as wide as tall (a
// button bar is wider). Only a light badge with dark text is one: brightness at least BADGE_LIGHT, its text at
// least BADGE_CONTRAST darker. A button's white text on green or blue reads fine on the grey copy already. Only a
// read that is a whole "$" price is kept.
const BADGE_SATURATION = 100;
const BADGE_FILL = 0.45;
const BADGE_MIN_SCALE = 0.8;
const BADGE_MAX_SCALE = 4;
const BADGE_MIN_WIDTH = 1.5;
const BADGE_MAX_WIDTH = 10;
const BADGE_LIGHT = 150;
const BADGE_CONTRAST = 80;
// At most this many badges are read, tallest first.
const BADGE_MAX = 6;
// A badge is read at least this many pixels tall: small crops read badly.
const BADGE_READ_HEIGHT = 80;
const BADGE_PRICE = /^\$(\d{1,4})[.,](\d{2})$/;

// Boxes of saturated runs that look like price badges, in the colour image's pixels.
function badgeBoxes(image, lineHeight) {
  const { width, height, data } = image;
  const saturated = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index++) {
    const red = data[index * 4];
    const green = data[index * 4 + 1];
    const blue = data[index * 4 + 2];
    saturated[index] = Math.max(red, green, blue) - Math.min(red, green, blue) >= BADGE_SATURATION ? 1 : 0;
  }
  const seen = new Uint8Array(width * height);
  const boxes = [];
  for (let start = 0; start < saturated.length; start++) {
    if (!saturated[start] || seen[start]) continue;
    const box = { x0: width, y0: height, x1: 0, y1: 0, pixels: 0 };
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index - x) / width;
      box.pixels++;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
      for (const next of [index - 1, index + 1, index - width, index + width]) {
        const nx = next % width;
        if (next >= 0 && next < saturated.length && Math.abs(nx - x) <= 1 && saturated[next] && !seen[next]) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    const h = box.y1 - box.y0 + 1;
    if (h >= lineHeight * BADGE_MIN_SCALE && h <= lineHeight * BADGE_MAX_SCALE) boxes.push(box);
  }
  return joinedPieces(boxes)
    .filter(box => {
      const w = box.x1 - box.x0 + 1;
      const h = box.y1 - box.y0 + 1;
      if (w < h * BADGE_MIN_WIDTH || w > h * BADGE_MAX_WIDTH || box.pixels < w * h * BADGE_FILL) return false;
      const { fill, text } = badgeTones(image, box);
      return fill >= BADGE_LIGHT && text <= fill - BADGE_CONTRAST;
    })
    .map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }))
    .sort((a, b) => b.y1 - b.y0 - (a.y1 - a.y0))
    .slice(0, BADGE_MAX);
}

// A price's digits as tall as its badge cut the badge's colour into pieces side by side (Publix's "$4.99"): pieces
// with the same top and bottom (within BADGE_EDGE pixels) and less than their height apart are one badge.
const BADGE_EDGE = 3;
function joinedPieces(boxes) {
  const pieces = boxes.map(box => ({ ...box })).sort((a, b) => a.x0 - b.x0);
  const joined = [];
  for (const piece of pieces) {
    const badge = joined.find(
      other =>
        Math.abs(other.y0 - piece.y0) <= BADGE_EDGE &&
        Math.abs(other.y1 - piece.y1) <= BADGE_EDGE &&
        piece.x0 - other.x1 <= piece.y1 - piece.y0
    );
    if (!badge) {
      joined.push(piece);
      continue;
    }
    badge.x1 = Math.max(badge.x1, piece.x1);
    badge.y0 = Math.min(badge.y0, piece.y0);
    badge.y1 = Math.max(badge.y1, piece.y1);
    badge.pixels += piece.pixels;
  }
  return joined;
}

// The mean brightness of a badge's saturated fill and of the rest (its text).
function badgeTones(image, box) {
  const data = image.data;
  let fill = 0;
  let fillCount = 0;
  let text = 0;
  let textCount = 0;
  for (let y = box.y0; y <= box.y1; y++)
    for (let x = box.x0; x <= box.x1; x++) {
      const at = (y * image.width + x) * 4;
      const brightness = 0.3 * data[at] + 0.59 * data[at + 1] + 0.11 * data[at + 2];
      if (
        Math.max(data[at], data[at + 1], data[at + 2]) - Math.min(data[at], data[at + 1], data[at + 2]) >=
        BADGE_SATURATION
      ) {
        fill += brightness;
        fillCount++;
      } else {
        text += brightness;
        textCount++;
      }
    }
  return { fill: fill / Math.max(1, fillCount), text: textCount ? text / textCount : 255 };
}

// The badge as a grey crop for OCR (by brightness, so the yellow is light and the price dark), enlarged to
// BADGE_READ_HEIGHT.
function badgeCrop(canvas, box) {
  const scale = Math.max(1, BADGE_READ_HEIGHT / (box.y1 - box.y0 + 1));
  const crop = document.createElement('canvas');
  crop.width = Math.round((box.x1 - box.x0 + 1) * scale);
  crop.height = Math.round((box.y1 - box.y0 + 1) * scale);
  const context = crop.getContext('2d');
  context.filter = 'grayscale(1)';
  context.drawImage(canvas, box.x0, box.y0, box.x1 - box.x0 + 1, box.y1 - box.y0 + 1, 0, 0, crop.width, crop.height);
  return crop;
}

// Reads each badge and puts a price found there on a line of its own after the text line just above it (or at the
// end). A badge under a confident word that already reads as a price is skipped. scale is the OCR page's size
// over the colour canvas's (2 when small text was enlarged).
async function withBadgePrices(worker, canvas, data, lineHeight, text, scale = 1) {
  if (!canvas?.getContext || !worker?.setParameters) return text;
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const words = ocrWords(data).map(word => ({
    ...word,
    box: { x0: word.bbox.x0 / scale, y0: word.bbox.y0 / scale, x1: word.bbox.x1 / scale, y1: word.bbox.y1 / scale },
  }));
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const read = box => words.some(word => word.confidence >= 60 && /\$\s?\d/.test(word.text) && overlaps(word.box, box));
  const boxes = badgeBoxes(image, lineHeight / scale).filter(box => !read(box));
  if (!boxes.length) return text;
  let fixed = text;
  try {
    await worker.setParameters({ tessedit_char_whitelist: '$.,0123456789', tessedit_pageseg_mode: '7' });
    for (const box of boxes) {
      const price = (await worker.recognize(badgeCrop(canvas, box)))?.data?.text?.trim().replace(',', '.') || '';
      if (!BADGE_PRICE.test(price)) continue;
      const height = box.y1 - box.y0;
      const above = words
        .filter(
          word =>
            word.box.y1 <= box.y0 + height / 2 &&
            word.box.x1 >= box.x0 - height * 4 &&
            word.box.x0 <= box.x1 + height * 4
        )
        .sort((a, b) => b.box.y1 - a.box.y1)[0];
      const line = above?.line.replace(/\n$/, '');
      const at = line ? fixed.indexOf(line) : -1;
      fixed =
        at < 0
          ? `${fixed.replace(/\n?$/, '\n')}${price}\n`
          : `${fixed.slice(0, at + line.length)}\n${price}${fixed.slice(at + line.length)}`;
    }
  } finally {
    await worker.setParameters(OCR_DEFAULTS);
  }
  return fixed;
}
