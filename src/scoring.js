'use strict';

// Composite scoring SKELETON.
//
// Every weight below is a rounded placeholder chosen so the six
// components sum cleanly to 100 -- these are NOT tuned production
// values. Swap them for numbers backed by your own data before trusting
// this for anything real.
//
// What's worth keeping is the shape: several small, independently
// testable signals rolled into one 0-100 score with named tiers, so a
// human can see WHY something scored the way it did (see `breakdown` in
// the return value of computeCompositeScore) instead of trusting an
// opaque number.

const COINAGE_MARKERS = ['we call', 'we are calling', 'dubbed', 'known as', 'a technique called', 'coined'];

function hasExplicitCoinageMarker(evidence) {
  const e = (evidence || '').toLowerCase();
  return COINAGE_MARKERS.some((m) => e.includes(m));
}

function isQuotedName(evidence, term) {
  if (!evidence || !term) return false;
  const patterns = [`"${term.toLowerCase()}"`, `'${term.toLowerCase()}'`];
  return patterns.some((p) => evidence.toLowerCase().includes(p));
}

// placeholder weight: 20 points max
function coinageScore(evidence, term) {
  if (hasExplicitCoinageMarker(evidence)) return 20;
  if (isQuotedName(evidence, term)) return 10;
  return 0;
}

// placeholder weight: 20 points max
function slugQualityScore(slug, { idealMin = 6, idealMax = 13, hardMax = 15 } = {}) {
  let score = 5;
  if (slug.length >= idealMin && slug.length <= idealMax) score += 10;
  else if (slug.length <= hardMax) score += 4;
  if (!/[^aeiou]{5,}/.test(slug)) score += 5; // rough pronounceability: no 5+ consonant run
  return Math.min(20, score);
}

// placeholder weight: 15 points max
function categoryDurabilityScore(text) {
  const t = (text || '').toLowerCase();
  const categoryWords = ['technique', 'attack class', 'category', 'method', 'approach', 'class of attack'];
  if (categoryWords.some((w) => t.includes(w))) return 15;
  const incidentWords = ['breach', 'incident', 'this specific', 'the campaign', 'one-off'];
  if (incidentWords.some((w) => t.includes(w))) return 0;
  return 7; // unclear -- split the difference rather than guess
}

// placeholder weight: 15 points max
function velocityScore(distinctSourceCount) {
  return Math.min(15, distinctSourceCount * 5);
}

// placeholder weight: 10 points max
function trademarkSafetyScore(riskLevel) {
  if (riskLevel === 'low') return 10;
  if (riskLevel === 'medium') return 4;
  return 0; // 'high' should usually be rejected upstream before scoring even runs
}

// placeholder weight: 20 points max.
// Stand-in for whatever external demand signal you wire up (an LLM
// buyer-research call, a marketplace comps API, search volume, whatever
// you have). This skeleton just clamps and passes a 0-20 number through
// so the rest of the pipeline has something to compose against.
function buyerDemandScore(rawSignal = 0) {
  return Math.max(0, Math.min(20, rawSignal));
}

// placeholder thresholds -- tune for your own domain
const TIERS = [
  { max: 40, name: 'reject' },
  { max: 55, name: 'watchlist' },
  { max: 70, name: 'alert' },
  { max: 85, name: 'buy' }
  // anything >= 85 falls through to 'strong_buy'
];

function tierFor(total) {
  for (const t of TIERS) if (total < t.max) return t.name;
  return 'strong_buy';
}

/**
 * computeCompositeScore: combine every signal above into one 0-100 score.
 *
 * @param {object} term - { slug, term, definition, evidence }
 * @param {object} [context]
 * @param {number} [context.velocity=0] - distinct sources that have mentioned this term
 * @param {'low'|'medium'|'high'} [context.tmRisk='medium'] - trademark/brand risk level
 * @param {number} [context.buyerSignal=0] - external demand signal, 0-20
 * @returns {{ total: number, tier: string, breakdown: object }}
 */
function computeCompositeScore(term, context = {}) {
  const { velocity = 0, tmRisk = 'medium', buyerSignal = 0 } = context;

  const breakdown = {
    coinage: coinageScore(term.evidence, term.term),
    slugQuality: slugQualityScore(term.slug),
    buyerDemand: buyerDemandScore(buyerSignal),
    velocity: velocityScore(velocity),
    durability: categoryDurabilityScore(`${term.definition || ''} ${term.evidence || ''}`),
    trademarkSafety: trademarkSafetyScore(tmRisk)
  };

  const total = Object.values(breakdown).reduce((sum, n) => sum + n, 0);
  return { total, tier: tierFor(total), breakdown };
}

module.exports = {
  hasExplicitCoinageMarker,
  isQuotedName,
  coinageScore,
  slugQualityScore,
  categoryDurabilityScore,
  velocityScore,
  trademarkSafetyScore,
  buyerDemandScore,
  computeCompositeScore,
  tierFor,
  TIERS
};
