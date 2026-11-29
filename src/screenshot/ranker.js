'use strict';
// Ranks screenshot options (names, prices, photos) with a tiny linear model whose weights learn from what
// the user picks (learnChoice). Only the weights are stored, never screenshot text.
// Beta: weights trained offline (tools/train-ranker.cjs) can be switched on instead of the defaults. The beta learns
// under its own key, so switching back always returns to the standard ranker exactly as it was.
//
// Features (each option's `f` array):
// - name:  [longest line/100, length/200, lines, capitals share, digits share, price within 2 lines,
//           right above the page's first price]
// - price: [first on page, after "Total", after "Subtotal", fee/tax/discount/was label, not first on its line, largest,
//           no $ sign]
// - photo: [area share ×8 (max 1), squareness, colourful-tile share, nearness to the top]

const RANK_DEFAULTS = {
  name: [3, 0.5, -0.3, -2, -2, 0.5, 2],
  price: [2, -1.5, -0.5, -3, -1.5, 0, -1],
  photo: [3, 1, 1, 0.3],
};
// Written by `node tools/train-ranker.cjs <labels.json> --write`; null (or a missing kind) means no trained weights.
const RANK_TRAINED = {
  name: [2.29, -0.06, 0.47, -1.56, -1.69, -0.62, 0.99],
  photo: [3.86, 1.33, 0.69, -0.03],
};
const RANK_KEY = 'santas-workshop-ocr-weights-v1';
const RANK_BETA_KEY = 'santas-workshop-ocr-weights-beta-v1';
const RANK_BETA_FLAG = 'santas-workshop-ranker-beta';
const MAX_WEIGHT = 10;
const LEARNING_RATE = 0.5;

let rankWeights = null;

// The beta can only be on when trained weights exist.
const hasTrainedWeights = () => Boolean(RANK_TRAINED && Object.keys(RANK_TRAINED).length);

function rankerBeta() {
  if (!hasTrainedWeights()) return false;
  try {
    return localStorage.getItem(RANK_BETA_FLAG) === '1';
  } catch {
    return false;
  }
}

function setRankerBeta(on) {
  try {
    if (on) localStorage.setItem(RANK_BETA_FLAG, '1');
    else localStorage.removeItem(RANK_BETA_FLAG);
  } catch (error) {
    console.warn('Couldn’t save the screenshot beta setting', error);
  }
  rankWeights = null;
  console.info('Screenshot ranker', { ranker: rankerName() });
}

const rankerName = () => (rankerBeta() ? 'trained' : 'standard');

// Starting weights for a kind: trained ones in the beta (when that kind was trained and has the right length).
function startingWeights(kind) {
  const trained = rankerBeta() && RANK_TRAINED?.[kind];
  return Array.isArray(trained) && trained.length === RANK_DEFAULTS[kind].length ? trained : RANK_DEFAULTS[kind];
}

// Saved weights are used only when they have the right shape; anything else falls back to the starting weights.
// Weights saved before a feature was added are kept, with the new feature's starting weight appended.
function rankWeightsFor(kind) {
  if (!rankWeights) {
    rankWeights = {};
    try {
      const saved = JSON.parse(localStorage.getItem(rankerBeta() ? RANK_BETA_KEY : RANK_KEY) || '{}');
      for (const name of Object.keys(RANK_DEFAULTS)) {
        const weights = saved?.[name];
        const defaults = startingWeights(name);
        if (
          Array.isArray(weights) &&
          weights.length > 0 &&
          weights.length <= defaults.length &&
          weights.every(weight => Number.isFinite(weight))
        )
          rankWeights[name] = [...weights, ...defaults.slice(weights.length)];
      }
    } catch (error) {
      console.warn('Saved screenshot weights ignored', error);
    }
  }
  return rankWeights[kind] || startingWeights(kind);
}

// Scores each option (weights · features) and sorts best first.
function ranked(kind, options) {
  const weights = rankWeightsFor(kind);
  return options
    .map(option => ({ ...option, score: weights.reduce((sum, weight, i) => sum + weight * option.f[i], 0) }))
    .sort((a, b) => b.score - a.score);
}

// Perceptron step: picking anything but the top option moves the weights toward the pick.
function learnChoice(kind, options, picked) {
  if (!options?.[picked] || picked === 0) return;
  const chosen = options[picked].f;
  const top = options[0].f;
  const weights = rankWeightsFor(kind).map((weight, i) =>
    Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, weight + LEARNING_RATE * (chosen[i] - top[i])))
  );
  rankWeights[kind] = weights;
  try {
    localStorage.setItem(rankerBeta() ? RANK_BETA_KEY : RANK_KEY, JSON.stringify(rankWeights));
  } catch (error) {
    console.warn('Couldn’t save screenshot weights', error);
  }
  console.info('Screenshot choice learned', { kind, picked, ranker: rankerName() });
}
