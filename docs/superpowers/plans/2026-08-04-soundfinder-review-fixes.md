# SoundFinder Review Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all five confirmed SoundFinder review issues with deterministic feedback, safe candidate resolution, bounded server resources, and regression coverage.

**Architecture:** Preserve the dependency-free Node.js application while extracting testable recommendation, runtime, and browser-state helpers. Keep `server.js` as the composition root, use browser-compatible UMD helpers for UI state, and validate the complete flow with Node's built-in test runner plus real-browser QA.

**Tech Stack:** Node.js 18+ built-ins (`http`, `node:test`, `assert`, `stream`), native browser JavaScript, HTML/CSS, agent-browser.

---

## File Map

- Create `soundfinder/` from the supplied ZIP as the project root.
- Create `soundfinder/package.json` for zero-dependency scripts.
- Create `soundfinder/lib/recommendation.js` for normalization, strict matching, candidate merging, and feedback-aware selection.
- Create `soundfinder/lib/runtime.js` for application errors, JSON body limits, TTL/LRU caching, rate limiting, and upstream concurrency.
- Create `soundfinder/public/ui-state.js` for feedback transitions and optional progress updates.
- Modify `soundfinder/public/index.html` to consume UI helpers, send blocked feedback, cancel stale searches, retry failed rounds, and clean player state.
- Modify `soundfinder/server.js` to compose the new modules, validate inputs, enforce limits, and expose a testable server factory.
- Create `soundfinder/test/recommendation.test.js`, `runtime.test.js`, `ui-state.test.js`, and `server.test.js`.
- Modify `soundfinder/HANDOFF.md` to document the new request contract and verification commands.

### Task 1: Materialize And Record The Baseline

**Files:**
- Create: `soundfinder/**` from the supplied archive
- Create: `soundfinder/package.json`

- [ ] **Step 1: Extract the user-supplied archive into the project directory**

Run:

```bash
mkdir -p soundfinder
unzip -q '/Users/liangzhonghan/Library/Containers/at.EternalStorms.Yoink/Data/Documents/YoinkPromisedFiles.noIndex/yoinkFilePromiseCreationFolderAB4732DB-5D9E-4FDD-87C8-519FFD7C49C4/addAB4732DB-5D9E-4FDD-87C8-519FFD7C49C4/等待压缩包上传记录.zip' -d soundfinder
```

Expected: `soundfinder/server.js`, `soundfinder/public/index.html`, `HANDOFF.md`, PRD, notes, and media assets exist.

- [ ] **Step 2: Add dependency-free project scripts**

Create `soundfinder/package.json`:

```json
{
  "name": "soundfinder",
  "version": "0.2.0",
  "private": true,
  "scripts": {
    "start": "node server.js",
    "test": "node --test test/*.test.js",
    "check": "node --check server.js && node --check lib/recommendation.js && node --check lib/runtime.js && node --check public/ui-state.js"
  },
  "engines": {
    "node": ">=18"
  }
}
```

- [ ] **Step 3: Verify the imported baseline**

Run:

```bash
cd soundfinder
node --check server.js
node -e "const fs=require('fs');const s=fs.readFileSync('public/index.html','utf8');const m=s.match(/<script>([\s\S]*)<\/script>/);new Function(m[1]);console.log('frontend syntax ok')"
```

Expected: exit 0 and `frontend syntax ok`.

- [ ] **Step 4: Commit the baseline separately**

```bash
git add soundfinder
git commit -m "chore: import SoundFinder baseline"
```

### Task 2: Make Recommendation Selection Correct And Deterministic

**Files:**
- Create: `soundfinder/test/recommendation.test.js`
- Create: `soundfinder/lib/recommendation.js`
- Modify: `soundfinder/server.js`

- [ ] **Step 1: Write failing recommendation tests**

Create `soundfinder/test/recommendation.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isTrackMatch,
  mergeCandidates,
  selectCandidates,
  trackKey,
} = require('../lib/recommendation');

const track = (name, artist, src, match = 50) => ({ name, artist, src, match });

test('iTunes match requires both artist and track compatibility', () => {
  assert.equal(isTrackMatch({ name: '晴天', artist: '周杰伦' }, '周杰伦', '晴天'), true);
  assert.equal(isTrackMatch({ name: '花海', artist: '周杰伦' }, '周杰伦', '晴天'), false);
  assert.equal(isTrackMatch({ name: '晴天', artist: '酷客音乐' }, '周杰伦', '晴天'), false);
  assert.equal(isTrackMatch({ name: '晴天 (Live)', artist: '周杰伦' }, '周杰伦', '晴天'), true);
  assert.equal(isTrackMatch({ name: '晴天', artist: '周杰伦' }, '', '晴天'), false);
});

test('blocked tracks never return during starvation backfill', () => {
  const pool = [
    track('A', 'Artist', 'seed|artist', 90),
    track('B', 'Artist', 'seed|artist', 80),
  ];
  const result = selectCandidates({
    pool,
    seedKeys: ['seed|artist'],
    seen: new Set(['a|artist', 'b|artist']),
    blocked: new Set(['a|artist']),
    limit: 4,
    minimumFresh: 4,
  });
  assert.deepEqual(result.map((item) => trackKey(item)), ['b|artist']);
});

test('duplicate candidates merge support without depending on arrival order', () => {
  const a = track('Song', 'Artist', 'seed-a', 60);
  const b = track('Song', 'Artist', 'seed-b', 85);
  assert.deepEqual(
    mergeCandidates([b, a], ['seed-a', 'seed-b']),
    mergeCandidates([a, b], ['seed-a', 'seed-b'])
  );
  assert.deepEqual(mergeCandidates([a, b], ['seed-a', 'seed-b'])[0].sources, ['seed-a', 'seed-b']);
});
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `cd soundfinder && node --test test/recommendation.test.js`

Expected: FAIL with `Cannot find module '../lib/recommendation'`.

- [ ] **Step 3: Implement recommendation helpers**

Create `soundfinder/lib/recommendation.js` exporting these complete behaviors:

```js
const VARIANT_SUFFIX_RE = /[（(].*$/;
const PUNCTUATION_RE = /[\s,，、.·'’"“”_-]/g;

function normalize(value) {
  return String(value || '').toLowerCase().replace(PUNCTUATION_RE, '');
}

function baseTrackName(value) {
  return normalize(String(value || '').replace(VARIANT_SUFFIX_RE, ''));
}

function compatible(actual, expected) {
  const a = normalize(actual);
  const e = normalize(expected);
  return Boolean(a && e && (a === e || a.includes(e) || e.includes(a)));
}

function isTrackMatch(candidate, expectedArtist, expectedTrack) {
  if (!candidate || !normalize(expectedArtist) || !baseTrackName(expectedTrack)) return false;
  return compatible(candidate.artist, expectedArtist)
    && compatible(baseTrackName(candidate.name), baseTrackName(expectedTrack));
}

function trackKey(item) {
  return `${String(item?.name || '').toLowerCase().trim()}|${String(item?.artist || '').toLowerCase().trim()}`;
}

function mergeCandidates(pool, seedOrder) {
  const sourceIndex = new Map(seedOrder.map((source, index) => [source, index]));
  const merged = new Map();
  for (const item of pool) {
    const key = trackKey(item);
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { ...item, sources: [item.src].filter(Boolean) });
      continue;
    }
    const sources = [...current.sources];
    if (item.src && !sources.includes(item.src)) sources.push(item.src);
    const best = (item.match || 0) > (current.match || 0) ? item : current;
    merged.set(key, { ...best, match: Math.max(current.match || 0, item.match || 0), sources });
  }
  return [...merged.values()]
    .map((item) => {
      const sources = item.sources.sort((a, b) => (sourceIndex.get(a) ?? 999) - (sourceIndex.get(b) ?? 999));
      return { ...item, src: sources[0] || '', sources };
    })
    .sort((a, b) => (b.match || 0) - (a.match || 0) || trackKey(a).localeCompare(trackKey(b)));
}

function interleave(candidates, seedKeys, used, cap) {
  const groups = new Map(seedKeys.map((source) => [source, []]));
  for (const item of candidates) {
    const source = item.sources?.[0] || item.src || '';
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(item);
  }
  const queues = [...groups.values()].map((queue) => queue.sort((a, b) => (b.match || 0) - (a.match || 0)));
  const result = [];
  while (result.length < cap) {
    let progressed = false;
    for (const queue of queues) {
      while (queue.length && used.has(trackKey(queue[0]))) queue.shift();
      if (!queue.length) continue;
      const item = queue.shift();
      used.add(trackKey(item));
      result.push(item);
      progressed = true;
      if (result.length === cap) break;
    }
    if (!progressed) break;
  }
  return result;
}

function selectCandidates({ pool, seedKeys, seen, blocked, limit, minimumFresh }) {
  const merged = mergeCandidates(pool, seedKeys);
  const seedSet = new Set(seedKeys);
  const used = new Set();
  const allowed = (item) => !blocked.has(trackKey(item)) && !seedSet.has(trackKey(item));
  const fresh = merged.filter((item) => allowed(item) && !seen.has(trackKey(item)));
  const result = interleave(fresh, seedKeys, used, limit);
  if (result.length < Math.min(minimumFresh, limit)) {
    result.push(...interleave(merged.filter((item) => allowed(item)), seedKeys, used, limit - result.length));
  }
  return result;
}

module.exports = { baseTrackName, isTrackMatch, mergeCandidates, normalize, selectCandidates, trackKey };
```

Modify `soundfinder/server.js` to import these functions, replace the local `key`, `norm`, `baseName`, OR-based matcher, and local `interleave`, and change `recommend` to accept `blocked` and call `selectCandidates`.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `cd soundfinder && node --test test/recommendation.test.js`

Expected: 3 tests pass, 0 fail.

- [ ] **Step 5: Commit recommendation correctness**

```bash
git add soundfinder/lib/recommendation.js soundfinder/test/recommendation.test.js soundfinder/server.js
git commit -m "fix: make recommendation matching feedback aware"
```

### Task 3: Make Frontend Feedback And Playback State Atomic

**Files:**
- Create: `soundfinder/test/ui-state.test.js`
- Create: `soundfinder/public/ui-state.js`
- Modify: `soundfinder/public/index.html`

- [ ] **Step 1: Write failing UI-state tests**

Create `soundfinder/test/ui-state.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextFeedback, feedbackEffects, setProgress } = require('../public/ui-state');

test('feedback selection is a single mutually exclusive state', () => {
  assert.equal(nextFeedback(null, 'liked'), 'liked');
  assert.equal(nextFeedback('liked', 'neutral'), 'neutral');
  assert.equal(nextFeedback('neutral', 'skipped'), 'skipped');
  assert.equal(nextFeedback('skipped', 'skipped'), null);
});

test('feedback effects keep liked and blocked collections consistent', () => {
  assert.deepEqual(feedbackEffects('liked', 'neutral'), { likedDelta: -1, blocked: true });
  assert.deepEqual(feedbackEffects('neutral', 'liked'), { likedDelta: 1, blocked: false });
  assert.deepEqual(feedbackEffects('skipped', null), { likedDelta: 0, blocked: false });
});

test('progress updates tolerate result rows without a progress element', () => {
  assert.equal(setProgress(null, 0.5), false);
  const bar = { style: {} };
  assert.equal(setProgress(bar, 0.5), true);
  assert.equal(bar.style.width, '50%');
});
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `cd soundfinder && node --test test/ui-state.test.js`

Expected: FAIL with `Cannot find module '../public/ui-state'`.

- [ ] **Step 3: Implement the browser-compatible helper**

Create `soundfinder/public/ui-state.js`:

```js
(function expose(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SoundFinderUI = api;
}(typeof globalThis === 'object' ? globalThis : this, function createUIState() {
  const STATES = new Set(['liked', 'neutral', 'skipped']);

  function nextFeedback(current, action) {
    if (!STATES.has(action)) throw new TypeError('invalid feedback action');
    return current === action ? null : action;
  }

  function feedbackEffects(previous, next) {
    return {
      likedDelta: Number(next === 'liked') - Number(previous === 'liked'),
      blocked: next === 'neutral' || next === 'skipped',
    };
  }

  function setProgress(bar, ratio) {
    if (!bar) return false;
    const safeRatio = Math.max(0, Math.min(1, Number(ratio) || 0));
    bar.style.width = `${safeRatio * 100}%`;
    return true;
  }

  return { feedbackEffects, nextFeedback, setProgress };
}));
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `cd soundfinder && node --test test/ui-state.test.js`

Expected: 3 tests pass, 0 fail.

- [ ] **Step 5: Integrate one-source-of-truth feedback rendering**

Modify `soundfinder/public/index.html` to load `/ui-state.js` before the main script and add `blocked: new Set()` plus a per-round `feedback` map. Replace the three independent click handlers with one `applyFeedback(card, track, action)` function that:

```js
function applyFeedback(card, track, action) {
  const id = key(track);
  const previous = state.feedback.get(id) || null;
  const next = SoundFinderUI.nextFeedback(previous, action);
  const effects = SoundFinderUI.feedbackEffects(previous, next);
  state.feedback.set(id, next);
  state.roundLiked += effects.likedDelta;
  state.liked = state.liked.filter((item) => key(item) !== id);
  if (next === 'liked') state.liked.push(track);
  if (effects.blocked) state.blocked.add(id);
  else state.blocked.delete(id);
  card.dataset.feedback = next || '';
  card.classList.toggle('liked', next === 'liked');
  card.classList.toggle('skipped', next === 'skipped');
  card.querySelector('.like').classList.toggle('sel', next === 'liked');
  card.querySelector('.meh').classList.toggle('sel', next === 'neutral');
  card.querySelector('.skip').classList.toggle('sel', next === 'skipped');
  updateNext();
}
```

Send `blocked: [...state.blocked]` in both round and final recommendation requests. Reset `blocked` and `feedback` in “再来一轮”.

Replace direct progress style writes with `SoundFinderUI.setProgress(bar, ratio)`. Make pause, ended, page transitions, and restart call a single cleanup function that clears the interval and resets play buttons.

- [ ] **Step 6: Run UI tests and syntax checks**

Run:

```bash
cd soundfinder
node --test test/ui-state.test.js
node --check public/ui-state.js
node -e "const fs=require('fs');const s=fs.readFileSync('public/index.html','utf8');const m=s.match(/<script>([\s\S]*)<\/script>/);new Function(m[1]);console.log('frontend syntax ok')"
```

Expected: tests pass and both syntax checks exit 0.

- [ ] **Step 7: Commit frontend state fixes**

```bash
git add soundfinder/public/index.html soundfinder/public/ui-state.js soundfinder/test/ui-state.test.js
git commit -m "fix: keep feedback and player state consistent"
```

### Task 4: Add Bounded Runtime Primitives

**Files:**
- Create: `soundfinder/test/runtime.test.js`
- Create: `soundfinder/lib/runtime.js`

- [ ] **Step 1: Write failing runtime tests**

Create `soundfinder/test/runtime.test.js` with focused tests:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { BoundedCache, FixedWindowLimiter, Semaphore, readJsonBody } = require('../lib/runtime');

test('bounded cache expires entries and evicts least recently used', () => {
  let now = 0;
  const cache = new BoundedCache({ max: 2, ttlMs: 10, now: () => now });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  now = 11;
  assert.equal(cache.get('a'), undefined);
});

test('fixed window limiter returns retry timing and bounds client records', () => {
  let now = 0;
  const limiter = new FixedWindowLimiter({ limit: 2, windowMs: 1000, maxClients: 2, now: () => now });
  assert.equal(limiter.consume('a').allowed, true);
  assert.equal(limiter.consume('a').allowed, true);
  assert.equal(limiter.consume('a').allowed, false);
  now = 1001;
  assert.equal(limiter.consume('a').allowed, true);
});

test('JSON body reader rejects payloads larger than 64 KiB', async () => {
  const request = Readable.from([Buffer.alloc(65537, 97)]);
  await assert.rejects(readJsonBody(request, 65536), (error) => error.statusCode === 413);
});

test('semaphore never runs more than its configured concurrency', async () => {
  const semaphore = new Semaphore(2);
  let active = 0;
  let peak = 0;
  await Promise.all(Array.from({ length: 6 }, () => semaphore.run(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
  })));
  assert.equal(peak, 2);
});
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `cd soundfinder && node --test test/runtime.test.js`

Expected: FAIL with `Cannot find module '../lib/runtime'`.

- [ ] **Step 3: Implement runtime primitives**

Create `soundfinder/lib/runtime.js` with:

- `AppError(statusCode, message, headers = {})`.
- `readJsonBody(req, maxBytes)` that counts buffer bytes, throws 413 above the limit, parses UTF-8 JSON, and throws 400 for invalid JSON.
- `BoundedCache({ max, ttlMs, now })` whose `get` refreshes recency, deletes expired entries, and whose `set` evicts oldest keys until size is at most `max`.
- `FixedWindowLimiter({ limit, windowMs, maxClients, now })` whose `consume(key)` returns `{ allowed, retryAfterSeconds }` and evicts expired/oldest client records.
- `Semaphore(limit)` whose `run(operation)` queues callers and always releases the slot in `finally`.

Use this implementation and export all five symbols with CommonJS:

```js
class AppError extends Error {
  constructor(statusCode, message, headers = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

async function readJsonBody(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      if (typeof request.resume === 'function') request.resume();
      throw new AppError(413, 'request body too large');
    }
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid JSON body');
  }
}

class BoundedCache {
  constructor({ max, ttlMs, now = Date.now }) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.now = now;
    this.entries = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value);
    return value;
  }
}

class FixedWindowLimiter {
  constructor({ limit, windowMs, maxClients, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxClients = maxClients;
    this.now = now;
    this.clients = new Map();
  }

  consume(key) {
    const currentTime = this.now();
    for (const [client, record] of this.clients) {
      if (record.startedAt + this.windowMs <= currentTime) this.clients.delete(client);
    }
    let record = this.clients.get(key);
    if (!record) {
      while (this.clients.size >= this.maxClients) this.clients.delete(this.clients.keys().next().value);
      record = { count: 0, startedAt: currentTime };
      this.clients.set(key, record);
    }
    record.count += 1;
    const retryAfterSeconds = Math.max(1, Math.ceil((record.startedAt + this.windowMs - currentTime) / 1000));
    return { allowed: record.count <= this.limit, retryAfterSeconds };
  }
}

class Semaphore {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.queue = [];
  }

  async run(operation) {
    if (this.active >= this.limit) await new Promise((resolve) => this.queue.push(resolve));
    this.active += 1;
    try {
      return await operation();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

module.exports = { AppError, BoundedCache, FixedWindowLimiter, Semaphore, readJsonBody };
```

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run: `cd soundfinder && node --test test/runtime.test.js`

Expected: 4 tests pass, 0 fail.

- [ ] **Step 5: Commit runtime protection primitives**

```bash
git add soundfinder/lib/runtime.js soundfinder/test/runtime.test.js
git commit -m "feat: add bounded server runtime primitives"
```

### Task 5: Enforce HTTP Validation, Limits, Caching, And Timeouts

**Files:**
- Create: `soundfinder/test/server.test.js`
- Modify: `soundfinder/server.js`
- Modify: `soundfinder/HANDOFF.md`

- [ ] **Step 1: Write failing HTTP integration tests**

Create `soundfinder/test/server.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

async function withServer(options, operation) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await operation(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('malformed recommendation input returns 400', async () => {
  await withServer({}, async (base) => {
    const response = await fetch(`${base}/api/recommend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seeds: 'not-an-array' }),
    });
    assert.equal(response.status, 400);
  });
});

test('oversized request body returns 413', async () => {
  await withServer({}, async (base) => {
    const response = await fetch(`${base}/api/profile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tracks: [], padding: 'x'.repeat(70000) }),
    });
    assert.equal(response.status, 413);
  });
});

test('rate limited requests return 429 and Retry-After', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ results: [] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  await withServer({ fetchImpl, rateLimits: { search: 2, recommendation: 2 } }, async (base) => {
    await fetch(`${base}/api/search?q=a`);
    await fetch(`${base}/api/search?q=b`);
    const response = await fetch(`${base}/api/search?q=c`);
    assert.equal(response.status, 429);
    assert.equal(response.headers.has('retry-after'), true);
  });
});
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `cd soundfinder && node --test test/server.test.js`

Expected: FAIL because `createServer` is not exported and the old body parser has no 413 behavior.

- [ ] **Step 3: Refactor the server into a testable factory**

Change `soundfinder/server.js` to export `createServer(options = {})`, and only call `listen` inside:

```js
if (require.main === module) {
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`[demo] listening on :${PORT}, engine=${LASTFM_KEY ? 'lastfm' : 'fallback'}`);
  });
}

module.exports = { createServer };
```

Inside the factory:

- Accept `options.fetchImpl` with a default of `globalThis.fetch` so integration tests never call live upstream services.
- Instantiate separate search and recommendation `FixedWindowLimiter` objects using defaults 60 and 20 per minute, 10,000 tracked clients, and values overridable by `options.rateLimits`.
- Read POST payloads with `readJsonBody(req, 64 * 1024)`.
- Limit search terms to 120 characters, names/artists to 160 characters, genres to 80 characters, and normalized keys to 321 characters.
- Require arrays for `seeds`, `tracks`, `exclude`, and `blocked`; allow at most 6 seeds, 10 profile tracks, 500 exclude keys, and 500 blocked keys.
- Require `limit` to be an integer from 1 through 8 when supplied; trim string fields and reject empty required names/artists.
- Pass `blocked` into `recommend`.
- Return `AppError.statusCode` and headers; map unknown upstream failures to 502 and recommendation deadline expiration to 504.
- Apply `Retry-After` on 429.

- [ ] **Step 4: Route all upstream calls through bounded concurrency and caches**

Instantiate one `Semaphore(8)` and three caches: iTunes search with 500 entries/5-minute TTL, Last.fm tags with 1,000 entries/24-hour TTL, and resolved tracks with 1,000 entries/6-hour TTL. Cache failed resolutions for 5 minutes. Wrap `fetchJSON` calls in `semaphore.run`, cache iTunes searches, Last.fm tags, and resolved tracks, and add a 30-second recommendation deadline signal. Cache keys must include `COUNTRY` where iTunes results depend on storefront.

- [ ] **Step 5: Add browser request cancellation and round retry**

In `public/index.html`:

- Give `api(path, opts, timeoutMs)` an `AbortController`, compose the timeout with an optional caller signal, and turn timeout aborts into `请求超时，请重试`.
- Abort the previous search before starting a new one and ignore stale completions.
- Increment `state.round` only after successful recommendations are ready, or restore it on failure.
- Render a `重试本轮` button inside the recommendation error state; it calls `nextRound()` without changing seeds or feedback.

- [ ] **Step 6: Update the handoff contract**

Document in `soundfinder/HANDOFF.md`:

```text
POST /api/recommend additionally accepts blocked: ["歌名|艺人"].
exclude means previously displayed; blocked means explicit neutral/skip and is never backfilled.
Request bodies are limited to 64 KiB. Public endpoints return 429 with Retry-After when rate limited.
Run npm test for regressions and npm run check for syntax validation.
```

- [ ] **Step 7: Run integration and full automated tests**

Run:

```bash
cd soundfinder
npm test
npm run check
```

Expected: all tests pass, 0 fail; all syntax checks exit 0.

- [ ] **Step 8: Commit HTTP hardening**

```bash
git add soundfinder/server.js soundfinder/public/index.html soundfinder/test/server.test.js soundfinder/HANDOFF.md
git commit -m "fix: bound SoundFinder API resources"
```

### Task 6: Verify The Complete Product Flow

**Files:**
- Modify: `soundfinder-review/report.md`
- Create: `soundfinder-review/screenshots/fixed-*.png`

- [ ] **Step 1: Run the complete verification suite fresh**

Run:

```bash
cd soundfinder
npm test
npm run check
```

Expected: exit 0, all tests pass, and no syntax errors.

- [ ] **Step 2: Start the application without a Last.fm key**

Run: `cd soundfinder && PORT=8432 node server.js`

Expected: `[demo] listening on :8432, engine=fallback`.

- [ ] **Step 3: Run desktop browser acceptance**

Using agent-browser at `http://127.0.0.1:8432`:

1. Search `周杰伦 晴天` and select the studio result.
2. Start recommendations.
3. Click Like then Neutral on one card; verify only Neutral is selected and the next button remains disabled unless another card is liked.
4. Mark one card Skipped, advance after liking another, and verify the skipped key is present in the request `blocked` list and does not reappear.
5. Enter results and play both a final recommendation and a liked track.
6. Verify browser errors are empty and save annotated screenshots.

- [ ] **Step 4: Run mobile browser acceptance**

Set viewport to 390x844, repeat search and one recommendation round, and assert:

```js
({
  overflow: document.body.scrollWidth > innerWidth,
  selectedPerCard: [...document.querySelectorAll('.card')].map(
    (card) => card.querySelectorAll('.fb .sel').length
  ),
})
```

Expected: `overflow` is `false` and every `selectedPerCard` value is at most 1.

- [ ] **Step 5: Recheck public API boundaries**

Use `curl` or Node fetch to confirm malformed JSON returns 400, a body over 64 KiB returns 413, and an exhausted test limiter returns 429 with `Retry-After`.

- [ ] **Step 6: Update the review report with resolved status and evidence**

For each ISSUE-001 through ISSUE-005, add a `状态：已修复` line and reference the matching automated test or fixed screenshot. Preserve the original descriptions and evidence as regression history.

- [ ] **Step 7: Commit final verification artifacts**

```bash
git add soundfinder-review/report.md soundfinder-review/screenshots
git commit -m "docs: record SoundFinder fix verification"
```

- [ ] **Step 8: Inspect the final diff and commit history**

Run:

```bash
git status --short
git log --oneline --decorate -6
git diff HEAD~6..HEAD --check
```

Expected: no unintended files, six implementation commits after the design commit, and no whitespace errors.
