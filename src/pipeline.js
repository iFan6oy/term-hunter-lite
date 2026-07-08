'use strict';

const { callLlm } = require('./llm');
const { isHeadlineFragment } = require('./filters');
const { fetchArticleText } = require('./feeds');
const { sleep, log } = require('./util');

const EXTRACT_SYSTEM = `You extract newly coined technical terms from articles. A coined term is a NAME the author deliberately created or is propagating, not a description.

Positive signals - need at least one:
- The text says "we call this", "dubbed", "known as", "a technique called", "coined", or introduces the term in quotes on first use.
- The term is capitalized or quoted as a proper name for a technique, category, or class of thing.
- The term is a portmanteau or compound word that does not exist in ordinary English.

Automatic disqualifiers:
- It is the article headline or a fragment of the headline.
- It is a descriptive phrase, not a name.
- It is a company, product, tool, project, or brand name owned by one vendor.
- It is a person, team, or organization name.
- It requires abbreviation or truncation to form a slug.
- It is generic vocabulary.

The term must appear verbatim in the provided text. Do not invent, combine, shorten, or improve terms.
Slug must be 6-15 lowercase alphanumeric characters. No truncation allowed - if the natural slug exceeds 15 chars, omit the term entirely.

Return JSON only:
{ "items": [ { "term": "exact string from text", "slug": "lowercase6to15chars", "definition": "one sentence definition", "evidence": "exact sentence where the term is introduced", "idx": 1 } ] }
Empty is valid: { "items": [] }`;

/**
 * extractTerms: Pass 1 of the pipeline.
 *
 * Ask the model to name candidate terms in a batch of articles, then run
 * three cheap deterministic gates on whatever it hands back before
 * anything is treated as a real candidate:
 *
 *   1. slug length (6-15 chars)
 *   2. isHeadlineFragment (see filters.js)
 *   3. verbatim evidence check - the term must actually appear in the
 *      source text, not just in the model's imagination
 *
 * Idempotent / retry-safe: article URLs are only added to the returned
 * `processed` list after their chunk successfully round-trips through
 * the model. If a chunk fails (network error, bad JSON), its URLs are
 * simply left out of `processed`. Callers persist `processed` however
 * they like (a Set, a file, a database column) and pass it back in next
 * time as `alreadyProcessed` - articles that failed last time are
 * naturally retried, and articles that already succeeded are naturally
 * skipped. No separate retry bookkeeping needed.
 *
 * @param {Array<{url:string,title:string,desc?:string,source?:string,body?:string}>} articles
 * @param {object} [options]
 * @param {Set<string>} [options.alreadyProcessed] - URLs to skip
 * @param {number} [options.chunkSize=25]
 * @returns {Promise<{ terms: Array, processed: string[] }>}
 */
async function extractTerms(articles, options = {}) {
  const { alreadyProcessed = new Set(), chunkSize = 25 } = options;

  const fresh = articles.filter((a) => a.url && !alreadyProcessed.has(a.url));
  if (fresh.length === 0) {
    log('extraction: no fresh articles');
    return { terms: [], processed: [] };
  }
  log(`extraction: ${fresh.length} fresh articles`);

  const results = [];
  const successfulUrls = [];

  for (let i = 0; i < fresh.length; i += chunkSize) {
    const chunk = fresh.slice(i, i + chunkSize);
    const userMsg = chunk
      .map((a, j) => `[${j + 1}] source=${a.source}\ntitle=${a.title}\ndesc=${(a.desc || '').slice(0, 200)}`)
      .join('\n\n---\n\n');

    const resp = await callLlm(EXTRACT_SYSTEM, userMsg, { jsonMode: true });
    if (!resp) {
      log(`extraction: model unavailable for chunk ${Math.floor(i / chunkSize) + 1} - articles eligible for retry next run`);
      await sleep(1000);
      continue; // do NOT mark these articles as processed
    }

    let items = [];
    try {
      const parsed = JSON.parse(resp);
      items = Array.isArray(parsed) ? parsed : parsed.items || [];
    } catch (e) {
      log(`extraction: JSON parse failed for chunk ${Math.floor(i / chunkSize) + 1}: ${e.message} - skipping`);
      continue; // do NOT mark as processed
    }

    let chunkCandidates = 0;
    let chunkKilled = 0;

    for (const t of items) {
      if (!t.term || !t.slug) continue;
      const slug = t.slug.toLowerCase().replace(/[^a-z0-9]/g, '');

      if (slug.length < 6 || slug.length > 15) {
        log(`slug gate: "${slug}" len=${slug.length} - rejected`);
        chunkKilled++;
        continue;
      }

      const src = chunk[(t.idx || 1) - 1] || chunk[0];

      if (isHeadlineFragment(slug, src.title)) {
        log(`headline-fragment kill: slug="${slug}" title="${src.title}"`);
        chunkKilled++;
        continue;
      }

      if (!src.body) {
        const bodyText = await fetchArticleText(src.url);
        src.body = bodyText || null;
        await sleep(250);
      }

      const sourceText = [src.title, src.desc, src.body].filter(Boolean).join(' ').toLowerCase();
      if (!sourceText.includes(t.term.toLowerCase())) {
        log(`evidence gate: "${t.term}" not found in source text`);
        chunkKilled++;
        continue;
      }

      chunkCandidates++;
      results.push({
        term: t.term,
        slug,
        definition: t.definition || '',
        evidence: t.evidence || '',
        title: src.title,
        bodySnip: (src.body || src.desc || src.title).slice(0, 400),
        url: src.url,
        source: src.source
      });
    }

    log(`chunk ${Math.floor(i / chunkSize) + 1}: ${items.length} raw -> ${chunkCandidates} passed gates, ${chunkKilled} killed`);
    chunk.forEach((a) => successfulUrls.push(a.url));
    await sleep(1000);
  }

  return { terms: results, processed: successfulUrls };
}

const VALIDATE_SYSTEM = `You are a skeptical reviewer of candidate terms. Assume every candidate is junk until proven otherwise.

Score each candidate 1 to 5.
5 = genuine coined term, explicitly named in the source, plausible durable category name, clean slug.
4 = genuine coined term, minor slug weakness or unproven category.
3 = real term but generic, descriptive, or already mainstream.
2 = phrase-mash, headline fragment, or vendor-owned name.
1 = truncation, hallucination, or the term is just the article title.

Automatic 1:
- The term substantially overlaps the source headline.
- Removing spaces from the headline or part of it produces the slug.
- The term does not appear verbatim in the source text or evidence sentence.

Automatic 2:
- Only one company would realistically want this.
- The term is vendor-owned or product-specific.

Return JSON only:
{ "items": [ { "idx": 1, "score": 1, "kill_reason": "headline fragment" } ] }
Only candidates with score >= 4 survive.`;

/**
 * validateTerms: Pass 2 of the pipeline, and the centerpiece fail-closed
 * gate of this whole repo.
 *
 * This sends every surviving candidate to a second, more skeptical
 * prompt for re-scoring. The important part isn't the scoring, it's what
 * happens when the model DOESN'T answer:
 *
 *   - API down, times out, or every model in the cascade fails
 *     -> callLlm returns null -> this function returns [] (nothing passes).
 *   - The model answers but the response isn't valid JSON
 *     -> [] (nothing passes).
 *   - The model answers with an empty or malformed items array
 *     -> [] (nothing passes).
 *
 * In every failure mode you get the SAFE outcome (reject everything),
 * never the LOOSE outcome (accept everything). A pipeline that treats
 * "the model didn't answer" as "sure, let it through" will happily
 * publish garbage the one time an API key expires or a provider has an
 * outage. Fail closed instead: no answer means no result, not a shrug
 * and a yes.
 *
 * @param {Array} candidates - output of extractTerms().terms
 * @returns {Promise<Array>} the subset that scored >= 4
 */
async function validateTerms(candidates) {
  if (candidates.length === 0) return [];

  const list = candidates
    .map((t, i) =>
      [
        `[${i + 1}]`,
        `term: ${t.term}`,
        `slug: ${t.slug}`,
        `source title: ${t.title}`,
        `evidence: ${t.evidence || '(none provided)'}`,
        `body snippet: ${t.bodySnip || '(none)'}`,
        `definition: ${t.definition}`
      ].join('\n')
    )
    .join('\n\n---\n\n');

  const resp = await callLlm(VALIDATE_SYSTEM, list, { jsonMode: true });

  // FAIL CLOSED: model unavailable -> 0 candidates pass.
  if (!resp) {
    log('validation: model unavailable - FAILING CLOSED, 0 candidates pass');
    return [];
  }

  let items = [];
  try {
    const parsed = JSON.parse(resp);
    items = Array.isArray(parsed) ? parsed : parsed.items || [];
  } catch (e) {
    // FAIL CLOSED: unparseable response -> 0 candidates pass.
    log(`validation: JSON parse failed (${e.message}) - FAILING CLOSED, 0 candidates pass`);
    return [];
  }

  if (!Array.isArray(items) || items.length === 0) {
    // FAIL CLOSED: empty/malformed response -> 0 candidates pass.
    log('validation: empty response - FAILING CLOSED, 0 candidates pass');
    return [];
  }

  const scoreMap = {};
  items.forEach((s) => {
    scoreMap[s.idx] = s.score;
    if (s.score < 4) {
      const cand = candidates[s.idx - 1];
      log(`validation kill [${s.idx}] "${cand?.term}" score=${s.score}: ${s.kill_reason || ''}`);
    }
  });

  const passed = candidates
    .map((c, i) => ({ ...c, validationScore: scoreMap[i + 1] || 0 }))
    .filter((c) => c.validationScore >= 4);
  log(`validation: ${passed.length}/${candidates.length} passed (score >= 4)`);
  return passed;
}

const RISK_SYSTEM = `Assess brand/trademark risk for this term being used as a public-facing name.

Flag as HIGH RISK if any apply:
- Contains or closely resembles a company, product, service, or open-source project name
- Is within 1-2 character edits of a well-known domain or brand
- Is a "brand + word" pattern
- The obvious and only interested party is a specific trademark holder

Flag as LOW RISK if:
- It descriptively names a technique, category, or industry concept
- Multiple unrelated parties could legitimately use it

Return JSON only:
{"risk":"low|medium|high","reasons":["..."],"resembles":["brands/products it echoes, or empty"]}`;

/**
 * screenRisk: a second flavor of fail-closed gate, deliberately different
 * from validateTerms.
 *
 * validateTerms fails closed to an EMPTY result. screenRisk fails closed
 * to the WORST label ("high" risk) instead, because for this check
 * "unknown" and "unsafe" should be treated identically. Same principle
 * both times (never let a missing model answer look like a green light),
 * different safe default, because the two gates guard against different
 * failure modes - one produces a list, the other produces a verdict.
 *
 * @param {{term:string, slug:string, definition?:string, evidence?:string}} term
 * @returns {Promise<{risk:string, reasons:string[], resembles:string[]}>}
 */
async function screenRisk(term) {
  const user = `term: ${term.term}\nslug: ${term.slug}\ndefinition: ${term.definition}\nevidence: ${term.evidence || '(none)'}`;
  const resp = await callLlm(RISK_SYSTEM, user, { jsonMode: true });
  if (!resp) {
    log(`screenRisk: model unavailable for "${term.slug}" - FAILING CLOSED to high risk`);
    return { risk: 'high', reasons: ['model unavailable - fail closed'], resembles: [] };
  }
  try {
    return JSON.parse(resp);
  } catch (e) {
    log(`screenRisk: JSON parse failed for "${term.slug}" - FAILING CLOSED to high risk`);
    return { risk: 'high', reasons: ['parse failure - fail closed'], resembles: [] };
  }
}

module.exports = { extractTerms, validateTerms, screenRisk, EXTRACT_SYSTEM, VALIDATE_SYSTEM, RISK_SYSTEM };
