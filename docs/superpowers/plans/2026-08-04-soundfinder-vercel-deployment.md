# SoundFinder Vercel Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy SoundFinder to a stable Vercel HTTPS URL while preserving its local Node.js server and Last.fm behavior.

**Architecture:** Extract a reusable request handler from `server.js` and export it through a Vercel catch-all Node Function. Vercel serves `public/` as static assets, while Preview and Production use `LASTFM_API_KEY` environment variables.

**Tech Stack:** Node.js 22 built-ins, Vercel Node Functions, Node test runner, Vercel CLI, agent-browser.

---

### Task 1: Export A Reusable Request Handler

**Files:**
- Modify: `soundfinder/test/server.test.js`
- Modify: `soundfinder/server.js`

- [ ] **Step 1: Write the failing handler test**

Add the Node HTTP import and `createHandler` import to `soundfinder/test/server.test.js`, then add:

```js
const http = require('node:http');
const { createHandler, createServer } = require('../server');

test('serverless handler serves the health API without a listen side effect', async () => {
  const server = http.createServer(createHandler({ lastfmKey: 'configured' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, engine: 'lastfm' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run: `cd soundfinder && node --test test/server.test.js`

Expected: FAIL with `createHandler is not a function`.

- [ ] **Step 3: Implement the reusable handler**

Replace the bottom-level server factory in `soundfinder/server.js` with:

```js
function createHandler(options = {}) {
  const runtime = createRuntime(options);
  return (req, res) => handleRequest(runtime, req, res);
}

function createServer(options = {}) {
  return http.createServer(createHandler(options));
}
```

Export both factories:

```js
module.exports = { createHandler, createServer };
```

- [ ] **Step 4: Run focused and full tests**

Run: `cd soundfinder && node --test test/server.test.js && npm test`

Expected: server tests PASS; full suite PASS with 20 tests and 0 failures.

- [ ] **Step 5: Commit**

```bash
git add soundfinder/server.js soundfinder/test/server.test.js
git commit -m "feat: export SoundFinder request handler"
```

### Task 2: Add The Vercel Function And Deployment Configuration

**Files:**
- Create: `soundfinder/test/vercel.test.js`
- Create: `soundfinder/api/[...path].js`
- Create: `soundfinder/vercel.json`
- Create: `soundfinder/.vercelignore`
- Modify: `.gitignore`
- Modify: `soundfinder/package.json`
- Modify: `soundfinder/HANDOFF.md`

- [ ] **Step 1: Write failing deployment-contract tests**

Create `soundfinder/test/vercel.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.join(__dirname, '..');

test('Vercel catch-all API exports the shared request handler', () => {
  const handler = require('../api/[...path].js');
  assert.equal(typeof handler, 'function');
});

test('Vercel function duration covers the recommendation deadline', () => {
  const config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'vercel.json'), 'utf8'));
  assert.equal(config.functions['api/[...path].js'].maxDuration, 60);
});

test('Vercel upload excludes the local credential file', () => {
  const ignored = fs.readFileSync(path.join(projectRoot, '.vercelignore'), 'utf8');
  assert.match(ignored, /^config\.local\.json$/m);
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run: `cd soundfinder && node --test test/vercel.test.js`

Expected: FAIL with `Cannot find module '../api/[...path].js'`.

- [ ] **Step 3: Add the Vercel runtime files**

Create `soundfinder/api/[...path].js`:

```js
const { createHandler } = require('../server');

module.exports = createHandler();
```

Create `soundfinder/vercel.json`:

```json
{
  "functions": {
    "api/[...path].js": {
      "maxDuration": 60
    }
  }
}
```

Create `soundfinder/.vercelignore`:

```text
config.local.json
test
document
*.md
```

- [ ] **Step 4: Update ignored paths, checks, and deployment docs**

Append `soundfinder/.vercel/` to the repository `.gitignore`.

Add `node --check "api/[...path].js"` to the `check` script in `soundfinder/package.json`.

Update `soundfinder/HANDOFF.md` with these exact deployment facts:

- Vercel project root is `soundfinder/`.
- `public/` is served statically.
- `/api/*` is handled by `api/[...path].js`.
- Preview and Production require `LASTFM_API_KEY` in Vercel environment variables.
- `config.local.json` is never uploaded to Vercel.

- [ ] **Step 5: Run deployment-contract and full tests**

Run: `cd soundfinder && node --test test/vercel.test.js && npm test && npm run check`

Expected: 23 tests PASS, 0 failures; syntax checks exit 0.

- [ ] **Step 6: Commit**

```bash
git add .gitignore soundfinder/api soundfinder/test/vercel.test.js soundfinder/vercel.json soundfinder/.vercelignore soundfinder/package.json soundfinder/HANDOFF.md
git commit -m "feat: add Vercel deployment adapter"
```

### Task 3: Link Vercel And Configure Environments

**Files:**
- Create ignored metadata: `soundfinder/.vercel/project.json`

- [ ] **Step 1: Authenticate the Vercel CLI**

Run from `soundfinder/`: `npx --yes vercel login`.

Expected: the user completes Vercel authentication in the opened browser and the CLI reports a successful login.

- [ ] **Step 2: Link a new Vercel project**

Run from `soundfinder/`: `npx --yes vercel link --yes`.

Expected: `.vercel/project.json` is created and the project is linked without modifying tracked source.

- [ ] **Step 3: Add the Last.fm Key without printing it**

Run once for Preview and once for Production:

```bash
node -p "require('./config.local.json').lastfmApiKey" | npx --yes vercel env add LASTFM_API_KEY preview
node -p "require('./config.local.json').lastfmApiKey" | npx --yes vercel env add LASTFM_API_KEY production
```

Expected: Vercel confirms `LASTFM_API_KEY` was added to both environments and does not echo its value.

### Task 4: Deploy Preview And Production

**Files:**
- Modify: `soundfinder-review/report.md`

- [ ] **Step 1: Deploy Preview**

Run from `soundfinder/`: `npx --yes vercel --yes`.

Expected: Vercel returns an HTTPS Preview URL and the deployment reaches Ready state.

- [ ] **Step 2: Verify Preview APIs and browser workflow**

Verify on the Preview URL:

- `/api/health` returns `engine: "lastfm"`.
- search returns playable iTunes results.
- recommendation returns track-similarity and artist-similarity candidates.
- profile returns non-empty Last.fm tags.
- the desktop and 390px mobile browser workflows complete without console errors, overflow, or credential exposure.

- [ ] **Step 3: Deploy Production**

Run from `soundfinder/`: `npx --yes vercel --prod --yes`.

Expected: Vercel returns the stable Production HTTPS URL and the deployment reaches Ready state.

- [ ] **Step 4: Verify Production and record evidence**

Repeat health, search, recommendation, profile, desktop, mobile, console, and network checks on the Production URL. Add the URL, deployment time, test count, and results to `soundfinder-review/report.md`.

- [ ] **Step 5: Commit the final deployment report**

```bash
git add soundfinder-review/report.md
git commit -m "docs: record Vercel production deployment"
```
