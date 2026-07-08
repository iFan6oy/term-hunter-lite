'use strict';

// Small shared helpers used across the pipeline modules: a sleep timer, a
// timestamped logger, and two thin fetch wrappers that turn network/parse
// failures into `null` instead of throwing (callers decide what "no data"
// means). The fetch wrappers route through the SSRF egress guard in
// net-guard.js, because the URLs they receive come from feed content we do
// not control.

const { safeFetch, readTextCapped } = require('./net-guard');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message) {
  console.log(`[term-hunter-lite] ${new Date().toISOString()} ${message}`);
}

async function getJSON(url, headers = {}) {
  try {
    const res = await safeFetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return null;
    return JSON.parse(await readTextCapped(res));
  } catch {
    return null;
  }
}

async function getText(url, headers = {}) {
  try {
    const res = await safeFetch(url, {
      headers,
      signal: AbortSignal.timeout(12000)
    });
    return res.ok ? await readTextCapped(res) : null;
  } catch {
    return null;
  }
}

module.exports = { sleep, log, getJSON, getText };
