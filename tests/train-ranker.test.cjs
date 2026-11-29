// tools/train-ranker.cjs on synthetic labels (never real screenshots): reading label files, training, holding out,
// and writing RANK_TRAINED into ranker.js's source.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const trainer = require('../tools/train-ranker.cjs');

const defaults = trainer.rankDefaults();
assert.equal(defaults.name.length, 7, 'defaults are read from the app');
assert.equal(defaults.price.length, 7);

// Prices where the right one is always "after Total" (feature 1), which the defaults score low, and the
// defaults' favourite (first on the page) is always a decoy.
function priceScreen(i) {
  const decoy = [1, 0, 0, 0, 0, 0];
  const right = [0, 1, 0, 0, i % 2, 1];
  const other = [0, 0, 1, 0, 1, 0];
  const options = [decoy, right, other];
  const order = [(i + 0) % 3, (i + 1) % 3, (i + 2) % 3];
  return { price: { options: order.map(k => options[k]), picked: order.indexOf(1) } };
}
const file = screens => ({ format: 'santas-workshop-ranker-labels', version: 1, screens });

// Training learns the pattern and beats the defaults on held-out screenshots.
const screens = Array.from({ length: 20 }, (_, i) => priceScreen(i));
const { examples, skipped } = trainer.examplesFrom([file(screens)], defaults);
assert.equal(examples.price.length, 20);
assert.equal(examples.price[0].options[0].length, 7, 'labels from before the "no $ sign" feature get a 0 for it');
assert.equal(examples.price[0].options[0][6], 0);
assert.equal(skipped, 0);
assert.equal(trainer.accuracy(defaults.price, examples.price), 0);
const { trained, report } = trainer.trainAll(examples, defaults);
assert.equal(report.price.kept, true);
assert.equal(report.price.trainedHeldOut, 1);
assert.ok(trained.price[1] > trained.price[0], 'after-Total now beats first-on-page');
assert.ok(
  trained.price.every(weight => Math.abs(weight) <= 10),
  'weights stay clamped'
);
assert.equal(trained.name, undefined, 'kinds without labels are left out');
assert.equal(report.name.kept, false);

// Too few labels, or no improvement, keeps nothing.
const few = trainer.examplesFrom([file(screens.slice(0, trainer.MIN_EXAMPLES - 1))], defaults).examples;
assert.equal(trainer.trainAll(few, defaults).trained, null);
const agrees = Array.from({ length: 12 }, () => ({
  price: {
    options: [
      [1, 0, 0, 0, 0, 0],
      [0, 0, 0, 1, 1, 0],
    ],
    picked: 0,
  },
}));
const agreeRun = trainer.trainAll(trainer.examplesFrom([file(agrees)], defaults).examples, defaults);
assert.equal(agreeRun.report.price.defaultHeldOut, 1);
assert.equal(agreeRun.report.price.kept, false, 'no better than the defaults: not kept');

// Bad labels are skipped, not trusted; a wrong file is refused.
const bad = trainer.examplesFrom(
  [
    file([
      { name: { options: [[1, 2]], picked: 0 } }, // one option: ignored, not skipped
      {
        price: {
          options: [
            [1, 0, 0, 0, 0, 0, 0],
            [1, 0, 0, 0, 0, 0, 0, 0],
          ],
          picked: 0,
        },
      }, // wider than the app's features
      {
        price: {
          options: [
            [1, 0, 0, 0, 0, 0],
            [0, 1, 0, 0, 0, 0],
          ],
          picked: 5,
        },
      }, // picked out of range
      {
        photo: {
          options: [
            [1, 1, 1, 1],
            [0, 0, 0, 'x'],
          ],
          picked: 1,
        },
      }, // not a number
      {
        photo: {
          options: [
            [1, 1, 1, 1],
            [0, 0, 0, 0],
          ],
          picked: null,
        },
      }, // "None of these": not counted
    ]),
  ],
  defaults
);
assert.equal(bad.skipped, 3);
assert.equal(bad.examples.price.length + bad.examples.photo.length + bad.examples.name.length, 0);
assert.throws(() => trainer.examplesFrom([{ screens: [] }], defaults), /Not a ranker labels file/);

// Ties go to the earlier option, like the app's stable sort.
assert.equal(
  trainer.topIndex(
    [1, 0],
    [
      [1, 0],
      [1, 0],
    ]
  ),
  0
);

// --write replaces only the RANK_TRAINED declaration; null when nothing was kept.
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'screenshot', 'ranker.js'), 'utf8');
const written = trainer.writeTrained(source, { price: [1, 2, 3, 4, 5, 6] });
assert.match(written, /const RANK_TRAINED = \{\n  price: \[1, 2, 3, 4, 5, 6\],\n\};\n/);
assert.equal(
  written.replace(/const RANK_TRAINED = [\s\S]*?;\n/, ''),
  source.replace(/const RANK_TRAINED = [\s\S]*?;\n/, '')
);
assert.match(trainer.writeTrained(written, null), /const RANK_TRAINED = null;\n/);
assert.equal(JSON.stringify(trainer.rankDefaults(written)), JSON.stringify(defaults), 'the written file still loads');
assert.throws(() => trainer.writeTrained('const x = 1;\n', null), /RANK_TRAINED not found/);

console.log('Passed ranker training: label checks, held-out keep rule, clamping, ties, and writing RANK_TRAINED.');
