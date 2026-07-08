'use strict';

// Runnable example: fetch a couple of example feeds, then run the
// deterministic filters + scoring skeleton + a live RDAP check on a
// couple of sample candidate terms.
//
// This intentionally SKIPS the LLM extract/validate/risk-screen stages
// in src/pipeline.js, since those need a real LLM_API_KEY. The sample
// candidates below stand in for what extractTerms() would hand you
// after Pass 1 of the full pipeline. Set LLM_API_KEY in .env and see
// src/pipeline.js to run the complete extract -> validate -> screen flow.
//
// Run: npm start   (or) node examples/run-example.js

require('dotenv').config();

const { fetchArxiv, fetchRSS } = require('../src/feeds');
const { isHeadlineFragment, loadBrandTokens, brandSafetyReject } = require('../src/filters');
const { computeCompositeScore } = require('../src/scoring');
const { checkDomain } = require('../src/domain');

// A couple of innocuous example feeds. Swap these for whatever you
// actually want to watch - see README.md for the full pipeline this
// feeds into.
const EXAMPLE_FEEDS = [
  { name: 'ArXiv CS.AI', fn: () => fetchArxiv('cs.AI') },
  { name: 'GitHub Blog', fn: () => fetchRSS('https://github.blog/feed/', 'GitHub Blog') }
];

// A couple of made-up sample candidates, standing in for extractTerms()
// output. Good enough to exercise the deterministic filters and the
// scoring skeleton without needing an LLM key.
const SAMPLE_CANDIDATES = [
  {
    term: 'Glimmerfault',
    slug: 'glimmerfault',
    definition: 'A class of caching bug where stale entries silently outlive their invalidation trigger.',
    evidence: 'We call this failure mode Glimmerfault: the cache looks healthy right up until it is not.',
    title: 'Debugging a cache invalidation bug that took three weeks to find'
  },
  {
    term: 'Shadowroute',
    slug: 'shadowroute',
    definition: 'A network path that quietly bypasses an intended security boundary.',
    evidence: 'Researchers dubbed the technique Shadowroute after finding it in three separate incident reports.',
    title: 'New technique lets attackers bypass network segmentation'
  }
];

// Tiny illustrative "known domains" list for the typosquat gate - see
// src/filters.js for why this repo doesn't ship a large reference list.
const KNOWN_DOMAINS = ['example', 'sample-corp', 'acme'];

async function main() {
  console.log('=== term-hunter-lite example ===\n');

  console.log('-- fetching example feeds --');
  for (const feed of EXAMPLE_FEEDS) {
    const items = await feed.fn().catch((e) => {
      console.log(`${feed.name} failed: ${e.message}`);
      return [];
    });
    console.log(`${feed.name}: ${items.length} item(s) (showing up to 3)`);
    items.slice(0, 3).forEach((a) => console.log(`  - ${a.title}`));
  }

  console.log('\n-- scoring sample candidates --');
  const brandTokens = loadBrandTokens();

  for (const candidate of SAMPLE_CANDIDATES) {
    const headlineFragment = isHeadlineFragment(candidate.slug, candidate.title);
    const brandReject = brandSafetyReject(candidate.slug, { brandTokens, knownDomains: KNOWN_DOMAINS });
    const domainStatus = await checkDomain(candidate.slug).catch(() => 'unknown_network_error');

    const composite = computeCompositeScore(candidate, {
      velocity: 1,
      tmRisk: 'low',
      buyerSignal: 8 // placeholder - see buyerDemandScore in src/scoring.js
    });

    console.log(`\n${candidate.term} (${candidate.slug}.com)`);
    console.log(`  headline fragment: ${headlineFragment}`);
    console.log(`  brand safety: ${brandReject || 'clear'}`);
    console.log(`  domain status: ${domainStatus}`);
    console.log(`  score: ${composite.total}/100 (${composite.tier})`);
    console.log(`  breakdown: ${JSON.stringify(composite.breakdown)}`);
  }

  console.log('\nFor the full LLM extract -> validate -> risk-screen flow, set LLM_API_KEY in .env and see src/pipeline.js.');
}

main().catch((e) => {
  console.error('example failed:', e);
  process.exit(1);
});
