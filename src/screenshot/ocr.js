'use strict';
// Reading a screenshot: Tesseract.js loaded on first use, the image drawn and greyed for OCR, and photos cropped.
// No DOM wiring here, so the local labeling tool (tools/label-screenshots.html) can use it too.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const TESSERACT_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
// Small text loses decimal points ("$1512"), so lines shorter than this are read again at 2×.
const SMALL_TEXT_PX = 24;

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
    grey.data[i] =
      grey.data[i + 1] =
      grey.data[i + 2] =
        Math.min(colour.data[i], colour.data[i + 1], colour.data[i + 2]);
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

// Runs OCR, and again at 2× when the text is small. canvas is null where the browser can't draw the image.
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
  const page = ink || canvas;
  let result = await worker.recognize(page || file);
  let scaled = false;
  if (page && isCurrent() && lineHeight(result?.data) < SMALL_TEXT_PX) {
    const enlarged = await imageCanvas(page, 2).catch(error => {
      console.warn('Screenshot couldn’t be enlarged', error);
      return null;
    });
    if (enlarged) {
      scaled = true;
      result = await worker.recognize(enlarged);
    }
  }
  return { canvas, result, scaled };
}

function screenshotPhotos(canvas, limit) {
  if (!canvas) return [];
  try {
    return cropPhotos(canvas, limit);
  } catch (error) {
    console.warn('Screenshot photo crop failed', error);
    return [];
  }
}
