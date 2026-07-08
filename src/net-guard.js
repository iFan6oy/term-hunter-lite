'use strict';

// SSRF egress guard. The pipeline fetches URLs that come straight out of
// third-party feed content, so before any outbound request we confirm the
// target is a public http(s) address and never a loopback, private, or
// link-local one (the classic SSRF targets, including the cloud metadata
// endpoint 169.254.169.254).
//
// Known residual: this resolves the hostname and checks every address it
// points at, which stops a name that resolves to a private IP, but it does
// not fully close DNS rebinding (the address fetch() ultimately connects to
// could change between our check and the request). Pinning the resolved IP
// for the connection is the next step if you need that guarantee.

const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB cap on any fetched body
const MAX_REDIRECTS = 3;

function ipIsBlocked(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 127) return true;             // this-host, loopback
    if (a === 10) return true;                         // private
    if (a === 172 && b >= 16 && b <= 31) return true;  // private
    if (a === 192 && b === 168) return true;           // private
    if (a === 169 && b === 254) return true;           // link-local + metadata
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true;                         // multicast / reserved
    return false;
  }
  if (kind === 6) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;                 // unspecified, loopback
    if (v.startsWith('fe80')) return true;                      // link-local
    if (v.startsWith('fc') || v.startsWith('fd')) return true;  // unique-local
    if (v.startsWith('::ffff:')) return ipIsBlocked(v.slice(7)); // IPv4-mapped
    return false;
  }
  return true; // not a valid IP literal -> refuse
}

// Confirm a URL is a public http(s) target. Resolves the hostname and
// rejects the request if ANY resolved address is private/reserved.
async function assertPublicUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error('invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`blocked scheme: ${u.protocol}`);
  }
  const host = u.hostname.replace(/^\[|\]$/g, ''); // strip IPv6 brackets
  const addresses = net.isIP(host)
    ? [host]
    : (await dns.lookup(host, { all: true })).map((r) => r.address);
  if (addresses.length === 0) throw new Error(`could not resolve host: ${host}`);
  for (const ip of addresses) {
    if (ipIsBlocked(ip)) {
      throw new Error(`blocked private/reserved target: ${host} -> ${ip}`);
    }
  }
  return u;
}

// fetch() that validates the target is public, follows redirects manually
// so every hop is re-checked (a 302 to a private address cannot slip past a
// one-time check), and refuses an over-large declared body.
async function safeFetch(rawUrl, options = {}) {
  let target = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(target);
    const res = await fetch(target, { ...options, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      target = new URL(location, target).toString();
      continue;
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared && declared > MAX_BYTES) throw new Error('response too large');
    return res;
  }
  throw new Error('too many redirects');
}

// Read a response body as text without buffering past MAX_BYTES, aborting a
// response that streams past the cap even when it declared no length.
async function readTextCapped(res, maxBytes = MAX_BYTES) {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared && declared > maxBytes) throw new Error('response too large');
  if (!res.body || typeof res.body.getReader !== 'function') {
    return await res.text();
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('cap exceeded');
        throw new Error('response too large');
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

module.exports = { safeFetch, assertPublicUrl, ipIsBlocked, readTextCapped, MAX_BYTES };
