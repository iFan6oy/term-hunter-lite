'use strict';

const fs = require('fs');
const path = require('path');
const { distance: levenshtein } = require('fastest-levenshtein');

const STOPWORDS = new Set([
  'a', 'an', 'the', 'in', 'on', 'of', 'at', 'to', 'for', 'and', 'or', 'but',
  'with', 'by', 'is', 'are', 'was', 'were', 'how', 'why', 'when', 'what'
]);

/**
 * isHeadlineFragment: deterministic kill gate, no model call involved.
 *
 * An LLM asked to "find a coined term in this article" will sometimes
 * just hand back a mashed-together fragment of the article's own
 * headline, dressed up as a discovery. This function runs AFTER the LLM
 * extraction step and needs no model call at all, so it is free, instant,
 * and the model can't talk its way around it.
 *
 * Three passes, cheapest first:
 *   1. Does the normalized headline contain the slug as a raw substring?
 *   2. Same check, but after stripping stopwords first (catches gaps like
 *      "Pickle in the Middle" -> strip "in"/"the" -> "picklemiddle").
 *   3. Is the slug literally the first or last 2-4 words of the headline,
 *      concatenated?
 *
 * @param {string} slug
 * @param {string} title
 * @returns {boolean} true if the slug looks like it was lifted from the headline
 */
function isHeadlineFragment(slug, title) {
  if (!title) return false;
  const normSlug = slug.toLowerCase().replace(/[^a-z0-9]/g, '');

  const normTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normTitle.includes(normSlug)) return true;

  const sigWords = title
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ''))
    .filter((w) => w.length > 0 && !STOPWORDS.has(w));
  if (sigWords.join('').includes(normSlug)) return true;

  const allWords = title
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);
  for (let n = 2; n <= Math.min(4, allWords.length); n++) {
    if (allWords.slice(0, n).join('') === normSlug) return true;
    if (allWords.slice(-n).join('') === normSlug) return true;
  }
  return false;
}

/**
 * loadBrandTokens: read a plain-text, one-token-per-line brand list.
 * Blank lines and lines starting with # are ignored. Defaults to the
 * brands.txt shipped at the repo root.
 */
function loadBrandTokens(brandsPath = path.join(__dirname, '..', 'brands.txt')) {
  if (!fs.existsSync(brandsPath)) return [];
  return fs
    .readFileSync(brandsPath, 'utf8')
    .split('\n')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && !s.startsWith('#'));
}

/**
 * brandTokenMatch: hard substring gate against a brand list. Tokens
 * shorter than 4 characters are skipped so short strings don't
 * false-positive on unrelated slugs.
 */
function brandTokenMatch(slug, brandTokens) {
  const s = slug.toLowerCase();
  return brandTokens.find((b) => b.length >= 4 && s.includes(b)) || null;
}

/**
 * typosquatMatch: Levenshtein-distance gate against a list of known
 * domain labels (SLDs, no TLD). Catches near-misses a plain substring
 * check would miss, e.g. "gooogle" vs "google".
 *
 * In production you would feed this a large reference list (a public
 * top-domains ranking, your own customer list, whatever matters to you).
 * This repo ships only a tiny illustrative list in examples/ to keep it
 * dependency-light and runnable without any external download.
 */
function typosquatMatch(slug, knownDomains, maxDistance = 2) {
  const s = slug.toLowerCase();
  for (const d of knownDomains) {
    if (Math.abs(d.length - s.length) > maxDistance) continue; // cheap skip before the real distance calc
    if (levenshtein(s, d) <= maxDistance) return d;
  }
  return null;
}

/**
 * brandSafetyReject: combined hard gate. Returns a human-readable
 * rejection reason, or null if the slug clears both checks.
 */
function brandSafetyReject(slug, { brandTokens = [], knownDomains = [], maxDistance = 2 } = {}) {
  const brandHit = brandTokenMatch(slug, brandTokens);
  if (brandHit) return `brand token match: "${brandHit}"`;
  const domainHit = typosquatMatch(slug, knownDomains, maxDistance);
  if (domainHit) return `within Levenshtein ${maxDistance} of known domain "${domainHit}"`;
  return null;
}

module.exports = {
  isHeadlineFragment,
  loadBrandTokens,
  brandTokenMatch,
  typosquatMatch,
  brandSafetyReject
};
