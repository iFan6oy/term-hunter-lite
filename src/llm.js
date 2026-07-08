'use strict';

const { sleep, log } = require('./util');

// Any OpenAI-compatible chat-completions endpoint works here (Groq,
// Together, Fireworks, a local proxy in front of an open-weight model,
// whatever). The default below points at Groq's free tier because it is
// the fastest way to try this repo without a paid key, but nothing in
// this file is Groq-specific -- override LLM_API_BASE_URL / LLM_MODELS
// to point anywhere else that speaks the same API shape.
const DEFAULT_BASE_URL =
  process.env.LLM_API_BASE_URL || 'https://api.groq.com/openai/v1/chat/completions';

const DEFAULT_MODELS = (
  process.env.LLM_MODELS || 'llama-3.3-70b-versatile,llama-3.1-8b-instant'
)
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

/**
 * callLlm: model-cascade wrapper around an OpenAI-compatible chat
 * completions API.
 *
 * Tries each model in `models`, in order, until one returns content.
 * This is the "model cascade" pattern: a cheap/fast model first, a
 * bigger model as fallback, and if every model in the list fails, the
 * caller gets `null` back instead of a thrown exception.
 *
 * That `null` is the whole point. Callers are expected to treat it as
 * "the model could not answer" and decide what that should mean for
 * their own gate -- see the fail-closed functions in pipeline.js for why
 * "no answer" and "yes" must never collapse into the same code path.
 *
 * @param {string} system - system prompt
 * @param {string} user - user prompt
 * @param {object} [options]
 * @param {boolean} [options.jsonMode=false] - request strict JSON output
 * @param {string[]} [options.models] - override the model cascade
 * @param {string} [options.baseUrl] - override the API endpoint
 * @param {number} [options.timeoutMs=25000]
 * @returns {Promise<string|null>} raw text content, or null if every model failed
 */
async function callLlm(system, user, options = {}) {
  const {
    jsonMode = false,
    models = DEFAULT_MODELS,
    baseUrl = DEFAULT_BASE_URL,
    timeoutMs = 25000
  } = options;

  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    log('callLlm: LLM_API_KEY is not set, skipping call');
    return null;
  }

  for (const model of models) {
    try {
      const payload = {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        temperature: 0.2,
        max_tokens: 1400
      };
      // json_object mode asks the API to guarantee syntactically valid JSON back.
      if (jsonMode) payload.response_format = { type: 'json_object' };

      const res = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs)
      });
      const data = await res.json();
      if (data?.choices?.[0]?.message?.content) return data.choices[0].message.content;
      if (data?.error) log(`callLlm: ${model} returned an error: ${JSON.stringify(data.error)}`);
    } catch (e) {
      log(`callLlm: ${model} failed: ${e.message}`);
    }
    await sleep(600);
  }
  return null;
}

module.exports = { callLlm };
