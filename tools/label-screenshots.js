'use strict';
// Local labeling page for the beta ranker: reads each screenshot with the app's own OCR and option code, asks which
// name, price and photo are right, and downloads the labels (feature numbers and picked index only).

const LABELS_STORE = 'santas-workshop-ranker-labels';
// Names of served screenshots already labeled or skipped, so a reload carries on where it stopped. Never downloaded.
const DONE_STORE = 'santas-workshop-ranker-done';
const LABEL_PHOTOS = 12; // more than the app shows, so training sees the right photo when it ranks low
const LABEL_KINDS = { name: 'label-name', price: 'label-price', photo: 'label-photo' };
// Typed correct values (names and prices only). A match picks that option; no match is kept as a reader miss.
const TRUTH_KINDS = { name: 'label-name-truth', price: 'label-price-truth' };
// Misses hold screenshot text, so they're kept apart from labels and downloaded separately.
const MISSES_STORE = 'santas-workshop-ranker-misses';

let labels = loadLabels();
let done = loadDone();
let misses = loadMisses();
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

function loadMisses() {
  try {
    const saved = JSON.parse(localStorage.getItem(MISSES_STORE) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch (error) {
    console.warn('Saved misses ignored', error);
    return [];
  }
}

function saveMisses() {
  try {
    localStorage.setItem(MISSES_STORE, JSON.stringify(misses));
  } catch (error) {
    console.warn('Couldn’t keep misses across reloads; download them before closing', error);
  }
  $('label-misses').disabled = !misses.length;
}

// Lowercase plain words, accents dropped, so "BLÅHAJ® Soft – toy" and "blahaj soft toy" compare equal.
const labelWords = text =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

// Share of `from`'s words that are also in `to`.
const wordOverlap = (from, to) => from.filter(word => to.includes(word)).length / from.length;

// Index of the option a typed value means, or -1. Prices compare the first amount typed ("$34.95 - $139.80" means
// 34.95) to the cent. Names match when most typed words are in the option and most of the option's words were typed,
// because OCR adds, drops or garbles a few ("Gift Bas S" for "Gift Basket"); the closest such option wins.
function matchingOption(kind, typed, options) {
  if (kind === 'price') {
    const value = Number((String(typed).match(/\d[\d,]*(?:\.\d+)?/) || ['0'])[0].replace(/,/g, ''));
    if (!value) return -1;
    return options.findIndex(option => Math.abs(option.value - value) < 0.005);
  }
  const want = labelWords(typed);
  if (!want.length) return -1;
  let best = -1;
  let bestScore = 0;
  options.forEach((option, index) => {
    const have = labelWords(option.text);
    if (!have.length) return;
    const typedFound = wordOverlap(want, have);
    const optionFound = wordOverlap(have, want);
    const score = typedFound + optionFound;
    if (typedFound >= 0.75 && optionFound >= 0.6 && score > bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

// Typing picks the matching radio, or "None of these" when nothing matches, and says which.
function onTruthInput(kind) {
  if (!current) return;
  const typed = $(TRUTH_KINDS[kind]).value.trim();
  const options = kind === 'name' ? current.names : current.prices;
  const hint = $(`${LABEL_KINDS[kind]}-hint`);
  if (!typed) {
    hint.textContent = '';
    return;
  }
  const index = matchingOption(kind, typed, options);
  const value = index >= 0 ? String(index) : 'none';
  const radio = $('label-form').querySelector(`input[name="${LABEL_KINDS[kind]}-pick"][value="${value}"]`);
  if (radio) radio.checked = true;
  hint.textContent =
    index >= 0 ? `Matches option ${index + 1}; picked it.` : 'Not in the list: “None of these” picked, saved as a miss.';
}

function loadDone() {
  try {
    const saved = JSON.parse(localStorage.getItem(DONE_STORE) || '[]');
    return new Set(Array.isArray(saved) ? saved : []);
  } catch (error) {
    console.warn('Saved progress ignored', error);
    return new Set();
  }
}

// Served screenshots (from tools/serve-labels.cjs) are remembered by name; chosen files aren't.
function markDone(shot) {
  if (!shot?.url) return;
  done.add(shot.name);
  try {
    localStorage.setItem(DONE_STORE, JSON.stringify([...done]));
  } catch (error) {
    console.warn('Couldn’t keep progress across reloads', error);
  }
}

// A served screenshot as a File, so it goes through the same OCR path as a chosen one.
async function shotFile(shot) {
  if (!shot.url) return shot;
  const response = await fetch(shot.url);
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  return new File([blob], shot.name, { type: blob.type || 'image/png' });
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

// Link back to the store page (from retailers.csv via serve-labels.cjs) so a shot can be checked against the real page,
// plus the name and price noted when the link was picked. Prices may have changed since.
function showSource(shot) {
  const link = validURL(shot.link || '');
  $('label-source').hidden = !link;
  if (!link) return;
  $('label-link').href = link;
  $('label-link').textContent = `Open the ${shot.retailer || 'product'} page`;
  const noted = [shot.product, shot.price && `$${shot.price}`].filter(Boolean).join(', ');
  $('label-expected').textContent = noted ? ` (noted when the link was picked: ${noted})` : '';
}

async function readNext() {
  current = null;
  $('label-form').hidden = true;
  const shot = queue.shift();
  if (!shot) {
    setStatus('Done. Download the labels, or choose more screenshots.');
    return;
  }
  setStatus(`Reading ${shot.name} (${queue.length} more after this)…`);
  try {
    const file = await shotFile(shot);
    const worker = await ocrReady();
    const { canvas, result } = await recognizeScreenshot(worker, file, () => true);
    const options = screenshotOptions(result?.data?.text, { all: true });
    const photos = screenshotPhotos(canvas, LABEL_PHOTOS);
    current = { shot, text: result?.data?.text || '', names: options.names, prices: options.prices, photos };
    for (const kind of Object.keys(TRUTH_KINDS)) {
      $(TRUTH_KINDS[kind]).value = '';
      $(`${LABEL_KINDS[kind]}-hint`).textContent = '';
    }
    showSource(shot);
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
    setStatus(`Couldn’t read ${shot.name}: ${error.message}. Moving on.`);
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
  recordMisses();
  markDone(current.shot);
  readNext();
});

// A typed value with "None of these" picked means the reader didn't offer the right one.
function recordMisses() {
  const found = [];
  for (const kind of Object.keys(TRUTH_KINDS)) {
    const typed = $(TRUTH_KINDS[kind]).value.trim();
    const picked = $('label-form').querySelector(`input[name="${LABEL_KINDS[kind]}-pick"]:checked`)?.value;
    if (!typed || picked !== 'none') continue;
    const options = kind === 'name' ? current.names : current.prices;
    found.push({ kind, typed, offered: options.map(option => (kind === 'name' ? option.text : option.value)) });
  }
  if (!found.length) return;
  misses.push({ shot: current.shot.name, misses: found, text: current.text });
  saveMisses();
}

for (const kind of Object.keys(TRUTH_KINDS)) $(TRUTH_KINDS[kind]).addEventListener('input', () => onTruthInput(kind));

$('label-misses').addEventListener('click', () => {
  const file = { format: 'santas-workshop-ranker-misses', version: 1, misses };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }));
  link.download = `ranker-misses-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// A shot not worth labeling (bot check, page that didn't load, pop-up over the product): no label, and the server
// notes the reason in bad-shots.txt, so it leaves the list and goes on the retake list.
const BAD_BUTTONS = [...document.querySelectorAll('[data-bad]')];

async function markBad(reason) {
  const shot = current?.shot;
  if (!shot) return;
  BAD_BUTTONS.forEach(button => (button.disabled = true));
  try {
    if (shot.url) {
      const response = await fetch('/shots/bad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: shot.name, reason }),
      });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
    }
    console.info(`Marked ${reason}:`, shot.name);
    markDone(shot);
    readNext();
  } catch (error) {
    console.warn('Couldn’t mark the screenshot', error);
    setStatus(`Couldn’t mark ${shot.name} (${error.message}). Is serve-labels.cjs running? Skip it instead.`);
  } finally {
    BAD_BUTTONS.forEach(button => (button.disabled = false));
  }
}

BAD_BUTTONS.forEach(button => button.addEventListener('click', () => markBad(button.dataset.bad)));

$('label-skip').addEventListener('click', () => {
  markDone(current?.shot);
  readNext();
});

$('label-download').addEventListener('click', () => {
  const file = { format: 'santas-workshop-ranker-labels', version: 1, screens: labels };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  link.download = `ranker-labels-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$('label-clear').addEventListener('click', () => {
  if (!confirm(`Delete all ${labels.length} labels, ${misses.length} misses and the done list from this browser? Download them first if you need them.`)) return;
  labels = [];
  saveLabels();
  misses = [];
  saveMisses();
  done = new Set();
  try {
    localStorage.removeItem(DONE_STORE);
  } catch (error) {
    console.warn('Couldn’t clear saved progress', error);
  }
  setStatus('Cleared.');
});

// Under tools/serve-labels.cjs the screenshots load by themselves; under a plain file server this 404s and the
// file picker is the way in.
async function loadServedShots() {
  let list;
  try {
    const response = await fetch('/shots/list.json', { cache: 'no-store' });
    if (!response.ok) return false;
    list = await response.json();
  } catch (error) {
    console.info('No screenshot server; choose files instead', error);
    return false;
  }
  const shots = Array.isArray(list?.shots) ? list.shots.filter(shot => shot?.name && shot?.url) : [];
  queue = shots.filter(shot => !done.has(shot.name));
  const left = list.skipped ? ` ${list.skipped} blocked or failed left out.` : '';
  if (!queue.length) {
    setStatus(`All ${shots.length} screenshots in ${list.folder} are done.${left} Download the labels.`);
    return true;
  }
  setStatus(`Loaded ${queue.length} of ${shots.length} screenshots from ${list.folder}.${left}`);
  readNext();
  return true;
}

saveLabels();
saveMisses();
setStatus(labels.length ? 'Choose more screenshots, or download.' : 'Choose screenshots to start.');
loadServedShots();
