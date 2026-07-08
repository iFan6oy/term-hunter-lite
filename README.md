# term-hunter-lite

A multi-stage LLM pipeline that knows when NOT to trust the model.

This is a small, dependency-light showcase of a pattern: chain an LLM
extraction step, a skeptical LLM validation step, and a handful of
deterministic filters together, and make sure that every point where a
model call can fail has a defined, safe default instead of an undefined
one. It also ships a clean three-state RDAP domain-availability check,
because "is this domain available" is a surprisingly common thing to get
wrong in exactly the same way (treating "I don't know" as "yes").

Nothing here calls out to a database, a dashboard, or any private
infrastructure. It reads two environment variables, hits public HTTP
endpoints, and prints to stdout.

## Why this exists

Most "LLM pipeline" example code stops at the happy path: call the
model, parse the JSON, move on. This repo is about the other path. Four
ideas, demonstrated in code you can actually read start to finish:

- **Fail-closed LLM gates.** When a model call fails, times out, or
  returns garbage, the pipeline does not guess. It falls back to
  whichever outcome is safe for that specific gate, explicitly, every
  time. See "The fail-closed pattern" below.
- **Deterministic + LLM hybrid filtering.** Cheap, instant, un-foolable
  string checks run before and after the model, so the model only has to
  be good at the part only a model can do (recognizing a name), not the
  part plain code already does better (checking if that name is just the
  headline).
- **Three-state RDAP domain checks.** Domain availability is not a
  boolean. A registry response is either "taken," "free," or "I don't
  actually know right now," and collapsing that third state into either
  of the first two is a bug.
- **Idempotent, retry-safe state.** The pipeline stages take a "what have
  we already done" set as input and only add to it after success, so a
  failed batch is automatically eligible for retry on the next run
  without any special-cased retry logic.

## Quickstart

Requires Node 18 or later (uses the built-in `fetch` and
`AbortSignal.timeout`, no HTTP client dependency).

```bash
npm install
cp .env.example .env
# optional: fill in LLM_API_KEY to exercise the LLM-gated stages
npm test      # deterministic tests, no network or key required
npm start     # runs examples/run-example.js
```

`npm start` fetches a couple of example feeds and scores two sample
candidate terms using the deterministic filters, the scoring skeleton,
and a live RDAP lookup. It does not require `LLM_API_KEY` - the LLM
extract/validate/risk-screen stages are separate (see below) and need a
real key to run.

## Pipeline stages

```
  fetch feeds          src/feeds.js       fetchRSS / fetchAtom / fetchArxiv
        |
  extract candidates   src/pipeline.js    extractTerms()   [LLM, then 3 deterministic gates]
        |
  validate candidates  src/pipeline.js    validateTerms()  [LLM, FAIL CLOSED]
        |
  brand-safety filter  src/filters.js     brandSafetyReject()  [deterministic]
        |
  risk screen          src/pipeline.js    screenRisk()     [LLM, FAIL CLOSED]
        |
  domain check         src/domain.js      checkDomain()    [RDAP, three-state]
        |
  composite score       src/scoring.js     computeCompositeScore()
        |
  alert                src/alerts.js      formatAlertEmbed() + postWebhook()
```

Each stage is a plain function you can call on its own - there is no
framework, no orchestrator class, and no required order beyond what
makes logical sense (you cannot validate a candidate that was never
extracted). `examples/run-example.js` shows a partial run using sample
data instead of a live model.

## The fail-closed pattern

This is the part worth stealing. Look at `validateTerms` in
`src/pipeline.js`:

```js
const resp = await callLlm(VALIDATE_SYSTEM, list, { jsonMode: true });

// FAIL CLOSED: model unavailable -> 0 candidates pass.
if (!resp) {
  log('validation: model unavailable - FAILING CLOSED, 0 candidates pass');
  return [];
}
```

If the API is down, the request times out, every model in the cascade
fails, the response is not valid JSON, or the response is an empty
array, this function returns `[]`. Not "let's assume they're fine." Not
"retry forever." An empty list, logged clearly, every time.

The reason this matters: the alternative is a pipeline that silently
treats "the model didn't answer" as "sure, go ahead." That bug is
invisible in testing, because your test key works and your test network
is fine. It shows up for real the one time your API key expires, or the
provider has an outage, or you hit a rate limit at 3am - and at that
exact moment, instead of pausing, the pipeline waves everything through
unfiltered.

`screenRisk` in the same file shows that "fail closed" is not one fixed
value, it depends on what the gate protects:

```js
if (!resp) {
  log(`screenRisk: model unavailable for "${term.slug}" - FAILING CLOSED to high risk`);
  return { risk: 'high', reasons: ['model unavailable - fail closed'], resembles: [] };
}
```

`validateTerms` fails closed to an **empty list** (nothing survives).
`screenRisk` fails closed to **high risk** (the worst label). Both are
the same principle - never let a missing answer look like a green light
- applied to two different shapes of gate. Figuring out what "safe"
means for your specific gate is the actual design work; returning it
consistently is the easy part once you know what it is.

## Three-state RDAP domain check

`src/domain.js` hits a registry's RDAP endpoint directly and maps the
HTTP status to one of six states:

```js
if (res.status === 200) status = 'taken';
else if (res.status === 404) status = 'free';
else if (res.status === 429) status = 'unknown_rate_limited';
else if (res.status >= 500) status = 'unknown_server_error';
else status = 'unknown';
// (network errors -> 'unknown_network_error')
```

The point is that four of those six states start with `unknown`. A
naive check ("not a 200, so it must be free") will confidently tell you
a taken domain is available the moment the registry rate-limits you.
Callers of `checkDomain` are expected to treat any `unknown_*` status as
"try again later," never as "free."

## Project layout

```
term-hunter-lite/
  README.md
  LICENSE
  package.json
  .env.example
  .gitignore
  brands.txt              plain-text brand/typosquat-safety token list
  src/
    index.js              barrel export
    util.js                sleep / log / getJSON / getText
    llm.js                  callLlm() - OpenAI-compatible model-cascade wrapper
    domain.js                checkDomain() - three-state RDAP check
    feeds.js                 fetchRSS / fetchAtom / fetchArxiv / fetchArticleText
    filters.js                isHeadlineFragment / brand + typosquat gates
    scoring.js                 0-100 composite scoring skeleton
    alerts.js                   Discord-style embed formatting + webhook POST
    pipeline.js                  extractTerms / validateTerms / screenRisk
  test/
    _check.js               tiny zero-dependency test helper
    filters.test.js          tests for src/filters.js
    scoring.test.js           tests for src/scoring.js
  examples/
    run-example.js          runnable demo, no LLM key required
```

## Configuration

| Variable | Required | Default | Used by |
|---|---|---|---|
| `LLM_API_KEY` | only for LLM-gated stages | none | `src/llm.js` |
| `LLM_API_BASE_URL` | no | Groq's chat completions endpoint | `src/llm.js` |
| `LLM_MODELS` | no | `llama-3.3-70b-versatile,llama-3.1-8b-instant` | `src/llm.js` |
| `WEBHOOK_URL` | no | none | wherever you call `postWebhook()` |

`callLlm` targets any OpenAI-compatible chat completions API. The
default points at Groq because it has a usable free tier, which makes
this repo easy to try end to end, but nothing about the pipeline is
Groq-specific - point `LLM_API_BASE_URL` at whatever you run.

## What's intentionally simplified

This is a "lite" showcase, not the production system it was extracted
from. On purpose, it does not include:

- **Persistence.** There is no database. `extractTerms` takes an
  `alreadyProcessed` set and returns a `processed` list; wiring that to
  a file, a database, or just an in-memory `Set` for the life of one
  process is left to the caller. A minimal file-backed example:

  ```js
  const fs = require('fs');
  const { extractTerms } = require('term-hunter-lite');

  const STATE_PATH = './processed.json';
  const alreadyProcessed = new Set(
    fs.existsSync(STATE_PATH) ? JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) : []
  );

  const { terms, processed } = await extractTerms(articles, { alreadyProcessed });
  processed.forEach((url) => alreadyProcessed.add(url));
  fs.writeFileSync(STATE_PATH, JSON.stringify([...alreadyProcessed]));
  ```

- **Tuned scoring weights.** Every weight in `src/scoring.js` is a
  rounded placeholder chosen to sum to 100, not a value backed by real
  outcome data. Replace them before using this for anything that
  matters.
- **A large typosquat reference list.** `typosquatMatch()` in
  `src/filters.js` will happily check a slug's Levenshtein distance
  against however many known domains you give it; this repo just
  doesn't ship a large one, to stay dependency-light and runnable
  without an external download.
- **A wide feed source list.** `examples/run-example.js` watches two
  feeds as a demonstration. `src/feeds.js` supports RSS, Atom, and arXiv
  categories; point it at whatever you actually want to track.

## Testing

```bash
npm test
```

Runs `test/filters.test.js` and `test/scoring.test.js`: pure-function
tests for the deterministic gates and the scoring skeleton. No network
access, no API key, and no test framework dependency - a small `check` /
`report` helper in `test/_check.js` does the whole job.

## License

MIT, see [LICENSE](LICENSE).
