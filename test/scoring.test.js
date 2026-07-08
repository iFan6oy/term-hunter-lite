'use strict';

// Tests for the composite scoring skeleton in src/scoring.js. Every
// expected value here follows from the ROUNDED PLACEHOLDER weights
// defined in that file, not from any tuned production numbers.
// Run: node test/scoring.test.js

const { check, report } = require('./_check');
const {
  hasExplicitCoinageMarker,
  coinageScore,
  slugQualityScore,
  categoryDurabilityScore,
  velocityScore,
  trademarkSafetyScore,
  buyerDemandScore,
  computeCompositeScore,
  tierFor
} = require('../src/scoring');

console.log('\n-- Coinage marker detection --\n');

check(
  '"we call this technique X" -> explicit marker',
  hasExplicitCoinageMarker('We call this technique Glimmerfault.'),
  true
);
check(
  '"researchers dubbed it" -> explicit marker',
  hasExplicitCoinageMarker('Researchers dubbed it Shadowroute.'),
  true
);
check(
  'plain descriptive sentence -> no marker',
  hasExplicitCoinageMarker('This bug affects caching pipelines.'),
  false
);

console.log('\n-- coinageScore (placeholder weight, 20 max) --\n');
check('explicit marker -> 20', coinageScore('We call this Glimmerfault.', 'Glimmerfault'), 20);
check('quoted name only -> 10', coinageScore('The paper refers to "Glimmerfault" throughout.', 'Glimmerfault'), 10);
check('neither -> 0', coinageScore('A plain description with no naming language.', 'Glimmerfault'), 0);

console.log('\n-- slugQualityScore (placeholder weight, 20 max) --\n');
check('glimmerfault (12 chars, ideal length + pronounceable) -> 20', slugQualityScore('glimmerfault'), 20);
check('bcdfghjklmnpq (13 chars, ideal length, unpronounceable run) -> 15', slugQualityScore('bcdfghjklmnpq'), 15);
check('abcdefghijklmno (15 chars, boundary length, unpronounceable run) -> 9', slugQualityScore('abcdefghijklmno'), 9);

console.log('\n-- categoryDurabilityScore (placeholder weight, 15 max) --\n');
check('mentions "technique" -> 15', categoryDurabilityScore('a general technique for cache invalidation'), 15);
check('mentions "breach" -> 0', categoryDurabilityScore('details about the breach timeline'), 0);
check('neutral text -> 7', categoryDurabilityScore('an interesting finding worth watching'), 7);

console.log('\n-- velocityScore (placeholder weight, 15 max) --\n');
check('0 sources -> 0', velocityScore(0), 0);
check('2 sources -> 10', velocityScore(2), 10);
check('3 sources -> 15 (cap)', velocityScore(3), 15);
check('10 sources -> 15 (still capped)', velocityScore(10), 15);

console.log('\n-- trademarkSafetyScore (placeholder weight, 10 max) --\n');
check('low risk -> 10', trademarkSafetyScore('low'), 10);
check('medium risk -> 4', trademarkSafetyScore('medium'), 4);
check('high risk -> 0', trademarkSafetyScore('high'), 0);

console.log('\n-- buyerDemandScore (placeholder weight, 20 max, pluggable signal) --\n');
check('mid-range signal passes through', buyerDemandScore(5), 5);
check('negative signal clamps to 0', buyerDemandScore(-3), 0);
check('over-range signal clamps to 20', buyerDemandScore(50), 20);
check('no signal defaults to 0', buyerDemandScore(), 0);

console.log('\n-- Composite score tier boundaries (placeholder thresholds) --\n');
check('39 -> reject', tierFor(39), 'reject');
check('40 -> watchlist', tierFor(40), 'watchlist');
check('54 -> watchlist', tierFor(54), 'watchlist');
check('55 -> alert', tierFor(55), 'alert');
check('69 -> alert', tierFor(69), 'alert');
check('70 -> buy', tierFor(70), 'buy');
check('84 -> buy', tierFor(84), 'buy');
check('85 -> strong_buy', tierFor(85), 'strong_buy');
check('100 -> strong_buy', tierFor(100), 'strong_buy');

console.log('\n-- computeCompositeScore (integration) --\n');
const sample = {
  slug: 'glimmerfault',
  term: 'Glimmerfault',
  definition: 'A class of caching bug.',
  evidence: 'We call this failure mode Glimmerfault.'
};
const composite = computeCompositeScore(sample, { velocity: 3, tmRisk: 'low', buyerSignal: 12 });
check(
  'breakdown sums to total',
  Object.values(composite.breakdown).reduce((a, b) => a + b, 0),
  composite.total
);
check('total is 84 for this fixture', composite.total, 84);
check('tier is buy for 84', composite.tier, 'buy');

report('scoring');
