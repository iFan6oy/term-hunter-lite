'use strict';

// Dependency-light feed adapters. Each one does its own regex-based
// parsing instead of pulling in an XML/HTML parsing library, on the
// theory that RSS/Atom/Arxiv's Atom-flavored XML are simple and stable
// enough that a handful of regexes is less code and less dependency
// weight than a full parser, as long as you keep the patterns forgiving.

const { getText } = require('./util');

const USER_AGENT = 'term-hunter-lite/1.0 (generic feed reader)';

/**
 * fetchArxiv: pull recent papers for an arXiv category (e.g. "cs.AI") via
 * arXiv's public Atom-based API. The abstract is returned as both `desc`
 * and `body` since arXiv already gives us the full summary up front.
 */
async function fetchArxiv(category) {
  const url = `https://export.arxiv.org/api/query?search_query=cat:${category}&sortBy=submittedDate&sortOrder=descending&max_results=20`;
  const xml = await getText(url, { 'User-Agent': USER_AGENT });
  if (!xml) return [];
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map((m) => {
      const title = (m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]?.trim().replace(/\s+/g, ' ') || '';
      const id = (m[1].match(/<id>(.*?)<\/id>/) || [])[1]?.trim() || '';
      const abstract = (m[1].match(/<summary>([\s\S]*?)<\/summary>/) || [])[1]?.trim().replace(/\s+/g, ' ') || '';
      return { title, url: id, source: `arXiv:${category}`, desc: abstract.slice(0, 500), body: abstract };
    })
    .filter((a) => a.url && a.title.length > 5);
}

/**
 * fetchRSS: minimal RSS 2.0 <item> parser. Handles both CDATA-wrapped and
 * plain title/description tags, which covers the large majority of
 * real-world feeds.
 */
async function fetchRSS(url, label) {
  const xml = await getText(url, { 'User-Agent': USER_AGENT });
  if (!xml) return [];
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .slice(0, 20)
    .map((m) => {
      const title = (
        m[1].match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) ||
        m[1].match(/<title>(.*?)<\/title>/) ||
        []
      )[1]?.trim() || '';
      const link = (
        m[1].match(/<link>(.*?)<\/link>/) ||
        m[1].match(/<guid>(.*?)<\/guid>/) ||
        []
      )[1]?.trim() || '';
      const desc = (
        m[1].match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || []
      )[1]?.replace(/<[^>]+>/g, '').trim().slice(0, 300) || '';
      return { title, url: link, source: label, desc };
    })
    .filter((a) => a.url && a.title.length > 5);
}

/**
 * fetchAtom: minimal Atom <entry> parser. Prefers the rel="alternate"
 * link (the canonical human-readable URL) and falls back to the first
 * <link> or the <id> if no alternate link is present.
 */
async function fetchAtom(url, label) {
  const xml = await getText(url, { 'User-Agent': USER_AGENT });
  if (!xml) return [];
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .slice(0, 20)
    .map((m) => {
      const e = m[1];
      const title = (
        e.match(/<title[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) ||
        e.match(/<title[^>]*>([\s\S]*?)<\/title>/) ||
        []
      )[1]?.replace(/<[^>]+>/g, '').trim() || '';

      const linkTags = [...e.matchAll(/<link\b[^>]*\/?>/g)].map((l) => l[0]);
      const altLink = linkTags.find((l) => /rel=["']alternate["']/.test(l)) || linkTags[0];
      let link = altLink ? (altLink.match(/href=["']([^"']+)["']/) || [])[1] || '' : '';
      if (!link) link = (e.match(/<id>(.*?)<\/id>/) || [])[1]?.trim() || '';

      const descRaw = (
        e.match(/<summary[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/summary>/) ||
        e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/) ||
        e.match(/<content[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/content>/) ||
        e.match(/<content[^>]*>([\s\S]*?)<\/content>/) ||
        []
      )[1] || '';
      const desc = descRaw
        .replace(/&lt;[^&]*?&gt;/g, ' ') // entity-encoded HTML tags
        .replace(/<[^>]+>/g, ' ') // literal HTML tags (e.g. CDATA-wrapped feeds)
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300);

      return { title, url: link, source: label, desc };
    })
    .filter((a) => a.url && a.title.length > 5);
}

/**
 * fetchArticleText: lazy full-body fetch for a single article URL. Meant
 * to be called only for articles that already produced a candidate term,
 * not for every item in a feed -- fetching and stripping full HTML for
 * every article you see is wasteful when most of them never matter.
 *
 * Routes through getText, which runs every request past the SSRF egress
 * guard (src/net-guard.js): the URL here comes from feed content we do not
 * control, so it must never be fetched blindly.
 */
async function fetchArticleText(url) {
  if (!url) return null;
  if (url.includes('arxiv.org')) return null; // abstract is already in desc
  const html = await getText(url, { 'User-Agent': USER_AGENT });
  if (!html) return null;
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3500);
  return text || null;
}

module.exports = { fetchArxiv, fetchRSS, fetchAtom, fetchArticleText };
