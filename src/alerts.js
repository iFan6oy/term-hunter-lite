'use strict';

const { log } = require('./util');

const TIER_COLOR = {
  alert: 0x3498db,
  buy: 0x2ecc71,
  strong_buy: 0xe74c3c
};

/**
 * formatAlertEmbed: build a Discord-style embed for a single finding that
 * cleared every gate (deterministic filters, fail-closed LLM validation,
 * brand safety) and came back with a free domain.
 */
function formatAlertEmbed(finding) {
  const tier = finding.composite?.tier;
  const tierLabel = tier === 'strong_buy' ? 'STRONG BUY' : tier === 'buy' ? 'BUY CANDIDATE' : 'FREE';

  return {
    title: `${tierLabel}: ${finding.slug}.com - score ${finding.composite?.total ?? '-'}/100`,
    color: TIER_COLOR[tier] || 0x3498db,
    description: `**${finding.term}**\n${finding.definition || ''}`,
    fields: [
      {
        name: 'Check availability',
        value: `https://www.namecheap.com/domains/registration/results/?domain=${finding.slug}.com`
      },
      { name: 'Found in', value: (finding.url || finding.source || '-').slice(0, 200) },
      { name: 'Evidence', value: `"${(finding.evidence || finding.definition || '-').slice(0, 200)}"` },
      { name: 'Trademark risk', value: finding.tmRisk || '-', inline: true },
      { name: 'Velocity', value: `${finding.velocity ?? 0} source(s)`, inline: true }
    ],
    footer: { text: `term-hunter-lite - ${new Date().toISOString().split('T')[0]}` }
  };
}

/**
 * formatDigestEmbed: bundle several lower-priority findings into one
 * embed instead of sending one message per term.
 */
function formatDigestEmbed(items) {
  return {
    title: `Digest - ${items.length} term(s)`,
    color: 0x1e3a5f,
    description: items
      .slice(0, 10)
      .map((f) => `**${f.term}** (\`${f.slug}.com\`) - score ${f.score ?? f.composite?.total ?? '-'}\n${f.definition || ''}`)
      .join('\n\n')
      .slice(0, 4000),
    footer: { text: `term-hunter-lite - ${new Date().toISOString().split('T')[0]}` }
  };
}

/**
 * postWebhook: POST a JSON payload to a Discord-compatible webhook URL.
 * Reads nothing from env itself -- the caller decides where the URL comes
 * from (see examples/run-example.js and README.md), which keeps this
 * function trivial to test and reuse for any other webhook target.
 */
async function postWebhook(url, payload) {
  if (!url) {
    log('postWebhook: no webhook URL provided, skipping');
    return;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) log(`postWebhook: ${res.status} ${res.statusText}`);
  } catch (e) {
    log(`postWebhook failed: ${e.message}`);
  }
}

module.exports = { formatAlertEmbed, formatDigestEmbed, postWebhook, TIER_COLOR };
