'use strict';
// Ranks screenshot options (names, prices, photos) with a tiny linear model whose weights learn from what
// the user picks (learnChoice). Only the weights are stored, never screenshot text.
//
// Features (each option's `f` array):
// - name:  [longest line/100, length/200, lines, capitals share, digits share, price within 2 lines,
//           closeness above the main price (1 right above, falling to 0 six text lines up), rating or item
//           number beside it]
// - price: [first on page, after "Total", after "Subtotal", fee/tax/discount label, not first on its line, largest,
//           was/regular (or struck through), per unit/with coupon/bulk/spend-over, instalment, picked variant]
// - photo: [area share ×8 (max 1), squareness, colourful-tile share, nearness to the top]

const RANK_DEFAULTS = {
  name: [3, 0.5, -0.3, -2, -2, 0.5, 2, 3],
  price: [2, -1.5, -0.5, -3, -1.5, 0, -3, -3, -3, 4],
  photo: [3, 1, 1, 0.3],
};
const RANK_KEY = 'santas-workshop-ocr-weights-v1';
const MAX_WEIGHT = 10;
const LEARNING_RATE = 0.5;

let rankWeights = null;

// Saved weights are used only when they have the right shape; anything else falls back to the defaults. Weights
// saved before a feature was added are kept, with the new feature's default weight appended.
function rankWeightsFor(kind) {
  if (!rankWeights) {
    rankWeights = {};
    try {
      const saved = JSON.parse(localStorage.getItem(RANK_KEY) || '{}');
      for (const name of Object.keys(RANK_DEFAULTS)) {
        const weights = saved?.[name];
        const defaults = RANK_DEFAULTS[name];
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
  return rankWeights[kind] || RANK_DEFAULTS[kind];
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
    localStorage.setItem(RANK_KEY, JSON.stringify(rankWeights));
  } catch (error) {
    console.warn('Couldn’t save screenshot weights', error);
  }
  console.info('Screenshot choice learned', { kind, picked });
}
