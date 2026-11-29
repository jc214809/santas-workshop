'use strict';
// Local labeling page for the beta ranker: reads each screenshot with the app's own OCR and option code, asks which
// name, price and photo are right, and downloads the labels (feature numbers and picked index only).

const LABELS_STORE = 'santas-workshop-ranker-labels';
const LABEL_PHOTOS = 12; // more than the app shows, so training sees the right photo when it ranks low
const LABEL_KINDS = { name: 'label-name', price: 'label-price', photo: 'label-photo' };

let labels = loadLabels();
let queue = [];
let current = null;

// Labels survive a reload; anything unreadable starts empty.
function loadLabels() {
  try {
    const saved = JSON.parse(localStorage.getItem(LABELS_STORE) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch (error) {
    console.warn('Saved labels ignored', error);
    return [];
  }
}

function saveLabels() {
  try {
    localStorage.setItem(LABELS_STORE, JSON.stringify(labels));
  } catch (error) {
    console.warn('Couldn’t keep labels across reloads; download them before closing', error);
  }
  $('label-download').disabled = $('label-clear').disabled = !labels.length;
}

function setStatus(text) {
  $('label-status').textContent = `${labels.length} labeled. ${text}`;
}

// Radio list for one kind; nothing is checked, so every pick is a real choice. The last radio is "None of these".
function showOptions(id, options, label) {
  const name = id + '-pick';
  const radios = options.map(
    (option, i) =>
      `<label class="pick"><input type="radio" name="${name}" value="${i}" required>${label(option)}</label>`
  );
  radios.push(`<label class="pick"><input type="radio" name="${name}" value="none" required>None of these</label>`);
  $(id).innerHTML = options.length ? radios.join('') : '<p class="help">Nothing found.</p>';
}

async function readNext() {
  current = null;
  $('label-form').hidden = true;
  const file = queue.shift();
  if (!file) {
    setStatus('Done. Download the labels, or choose more screenshots.');
    return;
  }
  setStatus(`Reading ${file.name} (${queue.length} more after this)…`);
  try {
    const worker = await ocrReady();
    const { canvas, result } = await recognizeScreenshot(worker, file, () => true);
    const options = screenshotOptions(result?.data?.text, { all: true });
    const photos = screenshotPhotos(canvas, LABEL_PHOTOS);
    current = { names: options.names, prices: options.prices, photos };
    URL.revokeObjectURL($('label-shot').src);
    $('label-shot').src = URL.createObjectURL(file);
    showOptions(LABEL_KINDS.name, current.names, option => `<span>${esc(option.text)}</span>`);
    showOptions(LABEL_KINDS.price, current.prices, option => esc(money(option.value)));
    showOptions(
      LABEL_KINDS.photo,
      current.photos,
      option => `<img class="pick-photo" src="${esc(validImage(option.url))}" alt="Photo option">`
    );
    $('label-error').textContent = '';
    $('label-form').hidden = false;
    setStatus(`Labeling ${file.name} (${queue.length} more after this).`);
    $('label-form').querySelector('input')?.focus();
  } catch (error) {
    console.warn('Screenshot couldn’t be read', error);
    setStatus(`Couldn’t read ${file.name}: ${error.message}. Moving on.`);
    setTimeout(readNext, 1500);
  }
}

// One kind's label: every option's features and the picked index (null for "None of these" or nothing found).
function labelFor(kind, options) {
  const value = $('label-form').querySelector(`input[name="${LABEL_KINDS[kind]}-pick"]:checked`)?.value;
  const picked = value == null || value === 'none' ? null : Number(value);
  return { options: options.map(option => option.f), picked };
}

$('label-files').addEventListener('change', event => {
  queue = [...event.target.files].filter(file => /^image\//.test(file.type));
  event.target.value = '';
  if (!queue.length) return setStatus('Choose image files.');
  readNext();
});

$('label-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!current) return;
  labels.push({
    name: labelFor('name', current.names),
    price: labelFor('price', current.prices),
    photo: labelFor('photo', current.photos),
  });
  saveLabels();
  readNext();
});

$('label-skip').addEventListener('click', readNext);

$('label-download').addEventListener('click', () => {
  const file = { format: 'santas-workshop-ranker-labels', version: 1, screens: labels };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  link.download = `ranker-labels-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$('label-clear').addEventListener('click', () => {
  if (!confirm(`Delete all ${labels.length} labels from this browser? Download them first if you need them.`)) return;
  labels = [];
  saveLabels();
  setStatus('Cleared.');
});

saveLabels();
setStatus(labels.length ? 'Choose more screenshots, or download.' : 'Choose screenshots to start.');
