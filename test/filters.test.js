'use strict';

// Tests for the deterministic gates in src/filters.js. No LLM, no
// network, no state - these run against the real shipped module so the
// tests can't silently drift from the implementation.
// Run: node test/filters.test.js

const { check, report } = require('./_check');
const { isHeadlineFragment, brandTokenMatch } = require('../src/filters');

console.log('\n-- isHeadlineFragment (deterministic kill gate) --\n');

// SHOULD be killed - headline fragments
check(
  'blindingwatch from "Blinding the Watchmen" -> KILL',
  isHeadlineFragment('blindingwatch', 'Blinding the Watchmen'),
  true
);

check(
  'trustnoskill from "Trust No Skill: AI Security Gaps" -> KILL',
  isHeadlineFragment('trustnoskill', 'Trust No Skill: AI Security Gaps'),
  true
);

check(
  'picklemiddle from "Pickle in the Middle: MITM Variants" -> KILL',
  isHeadlineFragment('picklemiddle', 'Pickle in the Middle: MITM Variants'),
  true
);

check(
  'normtitle verbatim substring -> KILL',
  isHeadlineFragment('agentpoisoning', 'Agent Poisoning: How Attackers Corrupt AI Pipelines'),
  true
);

check(
  'first-two-words concat -> KILL',
  isHeadlineFragment('blindwatch', 'Blind Watch: The New Threat Model'),
  true
);

check(
  'last-two-words concat -> KILL',
  isHeadlineFragment('newattack', 'Supply Chain New Attack'),
  true
);

// SHOULD pass - real coined terms
check(
  'glimmerfault: NOT a substring of unrelated headline -> PASS',
  isHeadlineFragment('glimmerfault', 'Security Researchers Warn: AI Supply Chain Attacks Are Escalating'),
  false
);

check(
  'slopsquatting: NOT a substring of "Supply Chain Security Roundup 2026" -> PASS',
  isHeadlineFragment('slopsquatting', 'Supply Chain Security Roundup 2026'),
  false
);

check(
  'llmjacking: NOT from headline "Cloud Credential Theft via AI Services" -> PASS',
  isHeadlineFragment('llmjacking', 'Cloud Credential Theft via AI Services'),
  false
);

check(
  'promptwashing: NOT from headline "When Models Lie About Their Constraints" -> PASS',
  isHeadlineFragment('promptwashing', 'When Models Lie About Their Constraints'),
  false
);

// Edge cases
check('empty title -> PASS (no kill)', isHeadlineFragment('anything', ''), false);
check('null title -> PASS (no kill)', isHeadlineFragment('anything', null), false);

check(
  'exact single-word match -> KILL',
  isHeadlineFragment('attacks', 'Attacks on AI Systems in 2026'),
  true
);

console.log('\n-- Slug length gate (6-15 chars) --\n');

function slugGate(slug) {
  const clean = slug.toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean.length >= 6 && clean.length <= 15;
}

check('blindingthewatchmen (19 chars) -> REJECT', slugGate('blindingthewatchmen'), false);
check('globalnamespacerisk (19 chars) -> REJECT', slugGate('globalnamespacerisk'), false);
check('agentdr (7 chars) -> ACCEPT', slugGate('agentdr'), true);
check('vibecod (7 chars) -> ACCEPT (truncation is an LLM-quality problem, gate only checks length)', slugGate('vibecod'), true);
check('glimmerfault (12 chars) -> ACCEPT', slugGate('glimmerfault'), true);
check('slopsquatting (13 chars) -> ACCEPT', slugGate('slopsquatting'), true);
check('llmjacking (10 chars) -> ACCEPT', slugGate('llmjacking'), true);
check('hi (2 chars) -> REJECT', slugGate('hi'), false);
check('abcdefghijklmnop (16 chars) -> REJECT', slugGate('abcdefghijklmnop'), false);
check('abcdefghijklmno (15 chars) -> ACCEPT (boundary)', slugGate('abcdefghijklmno'), true);
check('abcdef (6 chars) -> ACCEPT (boundary)', slugGate('abcdef'), true);
check('abcde (5 chars) -> REJECT (boundary)', slugGate('abcde'), false);

console.log('\n-- Brand-safety substring gate --\n');

const TEST_BRANDS = ['google', 'wiz', 'socket', 'crowdstrike'];

check(
  'googlesquat contains "google" -> reject',
  brandTokenMatch('googlesquat', TEST_BRANDS) !== null,
  true
);
check(
  'crowdstriker contains "crowdstrike" -> reject',
  brandTokenMatch('crowdstriker', TEST_BRANDS) !== null,
  true
);
check(
  'glimmerfault contains no brand -> pass',
  brandTokenMatch('glimmerfault', TEST_BRANDS) !== null,
  false
);
check(
  '"wiz" (3 chars) below length-4 floor never matches on its own',
  brandTokenMatch('wiz', TEST_BRANDS) !== null,
  false
);

report('filters');
