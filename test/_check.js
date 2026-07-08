'use strict';

// Zero-dependency test helper. Deliberately not named `assert` to avoid
// any confusion with Node's built-in `assert` module (this file doesn't
// use it, but the name would be misleading if it did).

let passed = 0;
let failed = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) console.log(`     expected: ${expected}   got: ${actual}`);
  ok ? passed++ : failed++;
}

function report(suiteName) {
  console.log(`\n${suiteName}: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    console.error(`FAIL - ${failed} test(s) failed`);
    process.exit(1);
  }
  console.log('ALL TESTS PASSED');
}

module.exports = { check, report };
