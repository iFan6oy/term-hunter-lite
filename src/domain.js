'use strict';

const { log } = require('./util');

// RDAP endpoints that answer directly for a given TLD. Verisign operates
// the registry (and its RDAP service) for both .com and .net, so both map
// to the same host. Add more entries here if you want to check other
// TLDs -- just point at that TLD's actual RDAP base URL.
const RDAP_ENDPOINTS = {
  com: 'https://rdap.verisign.com/com/v1/domain/',
  net: 'https://rdap.verisign.com/net/v1/domain/'
};

/**
 * checkDomain: three-state RDAP availability check. This is the flagship
 * pattern of this repo.
 *
 * RDAP (Registration Data Access Protocol) is the modern, structured
 * successor to WHOIS. Hitting a registry's RDAP endpoint for a domain
 * gives you a plain HTTP status code, which maps onto three states:
 *
 *   200            -> registered   ("taken")
 *   404            -> unregistered ("free")
 *   anything else  -> we don't actually know (rate limited, registry
 *                     hiccup, network error) -- and that is NOT the same
 *                     thing as "free"
 *
 * That third state is the whole point of this function. A lot of domain
 * tooling collapses "not a 200" into "available," which is wrong and will
 * make a taken domain look free the moment the registry rate-limits you
 * or has a bad minute. Callers should treat any `unknown_*` status as
 * "try again later," never as "free."
 *
 * @param {string} slug - the label only, e.g. "example" not "example.com"
 * @param {object} [options]
 * @param {'com'|'net'} [options.tld='com']
 * @param {number} [options.timeoutMs=9000]
 * @returns {Promise<string>} one of:
 *   taken | free | unknown | unknown_rate_limited | unknown_server_error | unknown_network_error
 */
async function checkDomain(slug, options = {}) {
  const { tld = 'com', timeoutMs = 9000 } = options;
  const base = RDAP_ENDPOINTS[tld];
  if (!base) throw new Error(`checkDomain: no RDAP endpoint configured for .${tld}`);

  // Guard the slug even though the RDAP host is a fixed constant: this
  // function is exported and callable on its own, and letting arbitrary
  // characters into the request path is how a "trusted host" call turns
  // into something it should not be. A domain label is [a-z0-9-] only.
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,63}$/i.test(slug)) {
    throw new Error('checkDomain: slug must be 1-63 chars of a-z, 0-9, hyphen');
  }

  const domain = `${slug}.${tld}`;
  let status;
  let httpCode;
  try {
    const res = await fetch(`${base}${domain}`, { signal: AbortSignal.timeout(timeoutMs) });
    httpCode = res.status;
    if (res.status === 200) status = 'taken';
    else if (res.status === 404) status = 'free';
    else if (res.status === 429) status = 'unknown_rate_limited';
    else if (res.status >= 500) status = 'unknown_server_error';
    else status = 'unknown';
  } catch (e) {
    status = 'unknown_network_error';
    httpCode = null;
  }
  log(`checkDomain ${domain}: http=${httpCode ?? 'err'} -> ${status}`);
  return status;
}

module.exports = { checkDomain, RDAP_ENDPOINTS };
