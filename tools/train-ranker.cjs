// Trains the screenshot ranker's beta weights from label files made with tools/label-screenshots.html.
//
//   node tools/train-ranker.cjs ranker-labels.json [more.json …] [--write]
//
// Labels hold only feature numbers and which option was right, never screenshot text. Each kind (name, price,
// photo) is trained on its own and kept only when it beats the defaults in cross-validation. --write puts the kept
// weights into RANK_TRAINED in src/screenshot/ranker.js; nothing kept writes null (the beta switch stays hidden).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RANKER_PATH = path.join(__dirname, '..', 'src', 'screenshot', 'ranker.js');
const LABELS_FORMAT = 'santas-workshop-ranker-labels';
const KINDS = ['name', 'price', 'photo'];
const MIN_EXAMPLES = 10; // fewer screenshots than this can't show a real improvement
const MAX_WEIGHT = 10; // same clamp as learnChoice in the app
const STEPS = 3000;
const STEP_SIZE = 0.05;
const PULL_TO_DEFAULTS = 0.02; // keeps weights near the hand-tuned defaults when the labels say little
const FOLDS = 10;

// RANK_DEFAULTS read from the app itself, so the script never drifts from it.
function rankDefaults(source = fs.readFileSync(RANKER_PATH, 'utf8')) {
  const context = vm.createContext({ localStorage: { getItem: () => null }, console });
  vm.runInContext(source, context);
  return vm.runInContext('RANK_DEFAULTS', context);
}

// Usable examples per kind: a picked index in range and features of the right length. Labels with one option are
// ignored; malformed ones are counted as skipped. Labels made before a feature was added (shorter, never longer) get
// 0 for it: new features are appended and are 0 for what older code found (price "no $ sign": every old price had a $).
function examplesFrom(files, defaults) {
  const examples = { name: [], price: [], photo: [] };
  let skipped = 0;
  for (const file of files) {
    if (file?.format !== LABELS_FORMAT || file.version !== 1 || !Array.isArray(file.screens))
      throw Error('Not a ranker labels file (version 1).');
    for (const screen of file.screens)
      for (const kind of KINDS) {
        const label = screen?.[kind];
        if (!label || label.picked == null) continue;
        const { options, picked } = label;
        if (Array.isArray(options) && options.length < 2) continue; // nothing to rank, so nothing to learn
        const width = defaults[kind].length;
        const usable =
          Array.isArray(options) &&
          Number.isInteger(picked) &&
          picked >= 0 &&
          picked < options.length &&
          options.every(
            features =>
              Array.isArray(features) &&
              features.length > 0 &&
              features.length <= width &&
              features.every(value => Number.isFinite(value))
          );
        const padded = () => options.map(features => [...features, ...Array(width - features.length).fill(0)]);
        if (usable) examples[kind].push({ options: padded(), picked });
        else skipped++;
      }
  }
  return { examples, skipped };
}

const score = (weights, features) => weights.reduce((sum, weight, i) => sum + weight * features[i], 0);

// Index the app would put first: highest score, earliest on a tie (the app's sort is stable).
function topIndex(weights, options) {
  let best = 0;
  for (let i = 1; i < options.length; i++) if (score(weights, options[i]) > score(weights, options[best])) best = i;
  return best;
}

const accuracy = (weights, examples) =>
  examples.length
    ? examples.filter(example => topIndex(weights, example.options) === example.picked).length / examples.length
    : 0;

// Gradient descent on softmax loss (the picked option should outscore the rest), pulled toward the defaults.
function train(examples, defaults) {
  let weights = [...defaults];
  for (let step = 0; step < STEPS; step++) {
    const gradient = weights.map((weight, i) => 2 * PULL_TO_DEFAULTS * (weight - defaults[i]));
    for (const { options, picked } of examples) {
      const scores = options.map(features => score(weights, features));
      const top = Math.max(...scores);
      const exps = scores.map(value => Math.exp(value - top));
      const total = exps.reduce((sum, value) => sum + value, 0);
      options.forEach((features, k) => {
        const push = exps[k] / total - (k === picked ? 1 : 0);
        features.forEach((value, i) => (gradient[i] += (push * value) / examples.length));
      });
    }
    weights = weights.map((weight, i) => Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, weight - STEP_SIZE * gradient[i])));
  }
  return weights.map(weight => Math.round(weight * 100) / 100);
}

// Held-out accuracy: each fold is scored by weights trained without it.
function crossValidate(examples, defaults) {
  const folds = Math.min(FOLDS, examples.length);
  let right = 0;
  for (let fold = 0; fold < folds; fold++) {
    const held = examples.filter((_, i) => i % folds === fold);
    const weights = train(
      examples.filter((_, i) => i % folds !== fold),
      defaults
    );
    right += accuracy(weights, held) * held.length;
  }
  return examples.length ? right / examples.length : 0;
}

// Per kind: trained weights and the numbers behind keeping them or not.
function trainAll(examples, defaults) {
  const report = {};
  const trained = {};
  for (const kind of KINDS) {
    const list = examples[kind];
    const row = { examples: list.length, defaultHeldOut: accuracy(defaults[kind], list) };
    if (list.length >= MIN_EXAMPLES) {
      row.weights = train(list, defaults[kind]);
      row.trainedHeldOut = crossValidate(list, defaults[kind]);
      row.kept = row.trainedHeldOut > row.defaultHeldOut;
      if (row.kept) trained[kind] = row.weights;
    } else row.kept = false;
    report[kind] = row;
  }
  return { trained: Object.keys(trained).length ? trained : null, report };
}

// Replaces the RANK_TRAINED declaration in ranker.js's source.
function writeTrained(source, trained) {
  const declaration = /const RANK_TRAINED = [\s\S]*?;\n/;
  if (!declaration.test(source)) throw Error('RANK_TRAINED not found in ranker.js.');
  const value = trained
    ? `{\n${Object.entries(trained)
        .map(([kind, weights]) => `  ${kind}: [${weights.join(', ')}],`)
        .join('\n')}\n}`
    : 'null';
  return source.replace(declaration, `const RANK_TRAINED = ${value};\n`);
}

const percent = value => (value == null ? '–' : `${Math.round(value * 100)}%`);

function main(args) {
  const write = args.includes('--write');
  const paths = args.filter(arg => arg !== '--write');
  if (!paths.length) {
    console.error('Usage: node tools/train-ranker.cjs <labels.json> [more.json …] [--write]');
    return 2;
  }
  const defaults = rankDefaults();
  const files = paths.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  const { examples, skipped } = examplesFrom(files, defaults);
  const { trained, report } = trainAll(examples, defaults);
  console.log('Kind    Examples  Defaults  Trained (held out)  Kept');
  for (const kind of KINDS) {
    const row = report[kind];
    console.log(
      `${kind.padEnd(8)}${String(row.examples).padEnd(10)}${percent(row.defaultHeldOut).padEnd(10)}${percent(
        row.trainedHeldOut
      ).padEnd(20)}${row.kept ? 'yes' : row.examples < MIN_EXAMPLES ? `no (needs ${MIN_EXAMPLES})` : 'no'}`
    );
  }
  if (skipped) console.log(`Skipped ${skipped} unusable labels.`);
  console.log('RANK_TRAINED =', JSON.stringify(trained));
  if (write) {
    fs.writeFileSync(RANKER_PATH, writeTrained(fs.readFileSync(RANKER_PATH, 'utf8'), trained));
    console.log('Wrote', path.relative(process.cwd(), RANKER_PATH));
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  rankDefaults,
  examplesFrom,
  topIndex,
  accuracy,
  train,
  crossValidate,
  trainAll,
  writeTrained,
  MIN_EXAMPLES,
};
