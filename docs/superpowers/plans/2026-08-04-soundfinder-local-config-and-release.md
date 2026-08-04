# SoundFinder Local Config And Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make SoundFinder load the Last.fm API Key automatically from a Git-ignored local file, fully verify the application, produce a self-contained release ZIP, and publish it to the existing public site.

**Architecture:** A focused `lib/config.js` module reads and validates `config.local.json` and resolves configuration precedence. `server.js` consumes the resolved key without exposing it to browser responses or logs. The release archive includes the ignored local config for controlled distribution, while Git only stores an example file.

**Tech Stack:** Node.js 22 built-ins, Node test runner, native HTTP server, agent-browser, ZIP archive tooling.

---

### Task 1: Add A Tested Local Config Loader

**Files:**
- Create: `soundfinder/test/config.test.js`
- Create: `soundfinder/lib/config.js`

- [ ] **Step 1: Write failing loader and precedence tests**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadLastfmKey, loadLocalConfig, resolveLastfmKey } = require('../lib/config');

function withTempFile(contents, operation) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soundfinder-config-'));
  const file = path.join(dir, 'config.local.json');
  if (contents !== undefined) fs.writeFileSync(file, contents);
  try {
    return operation(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('missing local config returns an empty object', () => {
  withTempFile(undefined, (file) => assert.deepEqual(loadLocalConfig(file), {}));
});

test('local config loads and trims the Last.fm API key', () => {
  withTempFile('{"lastfmApiKey":"  local-key  "}', (file) => {
    assert.deepEqual(loadLocalConfig(file), { lastfmApiKey: 'local-key' });
  });
});

test('local config rejects invalid JSON and invalid key types', () => {
  withTempFile('{', (file) => assert.throws(() => loadLocalConfig(file), /Invalid local config/));
  withTempFile('[]', (file) => assert.throws(() => loadLocalConfig(file), /JSON object/));
  withTempFile('{"lastfmApiKey":42}', (file) => {
    assert.throws(() => loadLocalConfig(file), /lastfmApiKey must be a string/);
  });
});

test('explicit key overrides environment and environment overrides local config', () => {
  assert.equal(resolveLastfmKey({ explicit: 'explicit', environment: 'env', local: 'local' }), 'explicit');
  assert.equal(resolveLastfmKey({ environment: ' env ', local: 'local' }), 'env');
  assert.equal(resolveLastfmKey({ environment: '', local: ' local ' }), 'local');
  assert.equal(resolveLastfmKey({ explicit: '', environment: 'env', local: 'local' }), '');
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run: `cd soundfinder && node --test test/config.test.js`

Expected: FAIL with `Cannot find module '../lib/config'`.

- [ ] **Step 3: Implement the minimal config module**

```js
const fs = require('fs');

function invalidConfig(filePath, detail) {
  return new Error(`Invalid local config at ${filePath}: ${detail}`);
}

function loadLocalConfig(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw invalidConfig(filePath, error.message);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalidConfig(filePath, 'expected valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw invalidConfig(filePath, 'expected a JSON object');
  }
  if (parsed.lastfmApiKey !== undefined && typeof parsed.lastfmApiKey !== 'string') {
    throw invalidConfig(filePath, 'lastfmApiKey must be a string');
  }
  return parsed.lastfmApiKey === undefined
    ? {}
    : { lastfmApiKey: parsed.lastfmApiKey.trim() };
}

function resolveLastfmKey({ explicit, environment, local }) {
  if (explicit !== undefined) return explicit;
  if (typeof environment === 'string' && environment.trim()) return environment.trim();
  return typeof local === 'string' ? local.trim() : '';
}

module.exports = { loadLocalConfig, resolveLastfmKey };
```

- [ ] **Step 4: Run the focused test and full suite**

Run: `cd soundfinder && node --test test/config.test.js && npm test`

Expected: config tests PASS; full suite PASS with 18 tests and 0 failures.

- [ ] **Step 5: Commit**

```bash
git add soundfinder/lib/config.js soundfinder/test/config.test.js
git commit -m "feat: load validated local configuration"
```

### Task 2: Integrate Automatic Last.fm Configuration

**Files:**
- Modify: `.gitignore`
- Modify: `soundfinder/server.js`
- Modify: `soundfinder/package.json`
- Modify: `soundfinder/HANDOFF.md`
- Create: `soundfinder/config.local.example.json`
- Create locally, never stage: `soundfinder/config.local.json`

- [ ] **Step 1: Extend the config test to prove file-backed resolution**

Add to `soundfinder/test/config.test.js`:

```js
test('file-backed key resolution uses local config and honors environment override', () => {
  withTempFile('{"lastfmApiKey":"local-key"}', (file) => {
    assert.equal(loadLastfmKey({ filePath: file, environment: '' }), 'local-key');
    assert.equal(loadLastfmKey({ filePath: file, environment: 'env-key' }), 'env-key');
  });
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `cd soundfinder && node --test test/config.test.js`

Expected: FAIL because `loadLastfmKey` is not exported.

- [ ] **Step 3: Add ignored config paths and the tracked example**

Append to the repository `.gitignore`:

```gitignore
soundfinder/config.local.json
dist/
```

Create `soundfinder/config.local.example.json`:

```json
{
  "lastfmApiKey": "replace-with-your-lastfm-api-key"
}
```

Create `soundfinder/config.local.json` with the user-provided API Key. Do not print its contents or stage the file.

- [ ] **Step 4: Add file-backed resolution and integrate it into the server**

Add to `soundfinder/lib/config.js`:

```js
function loadLastfmKey({ explicit, environment, filePath }) {
  const localConfig = loadLocalConfig(filePath);
  return resolveLastfmKey({
    explicit,
    environment,
    local: localConfig.lastfmApiKey,
  });
}

module.exports = { loadLastfmKey, loadLocalConfig, resolveLastfmKey };
```

In `soundfinder/server.js`, import `loadLastfmKey` and replace the environment-only constant:

```js
const { loadLastfmKey } = require('./lib/config');

const ENV_LASTFM_KEY = loadLastfmKey({
  environment: process.env.LASTFM_API_KEY,
  filePath: path.join(__dirname, 'config.local.json'),
});
```

Keep `createRuntime()` precedence as `options.lastfmKey ?? ENV_LASTFM_KEY`, so explicit test configuration can disable or replace the resolved default.

- [ ] **Step 5: Update checks and operator documentation**

Add `node --check lib/config.js` to the `check` script. Update `HANDOFF.md` so the default command is `npm start`, document the precedence `explicit option > environment > config.local.json`, and state that `Shared Secret` is unused.

- [ ] **Step 6: Run focused and full tests**

Run: `cd soundfinder && node --test test/config.test.js && npm test && npm run check`

Expected: 19 tests PASS, 0 failures; syntax checks exit 0.

- [ ] **Step 7: Verify the credential is ignored and commit only safe files**

Run:

```bash
git check-ignore -v soundfinder/config.local.json
git status --short --ignored
git diff --check
```

Expected: `config.local.json` is ignored and does not appear as a staged or untracked file.

Commit:

```bash
git add .gitignore soundfinder/server.js soundfinder/package.json soundfinder/HANDOFF.md soundfinder/config.local.example.json soundfinder/test/config.test.js
git commit -m "feat: enable automatic local Last.fm configuration"
```

### Task 3: Run Comprehensive Local And Live API Verification

**Files:**
- Modify: `soundfinder-review/report.md`

- [ ] **Step 1: Start without a Last.fm environment variable**

Run `cd soundfinder && env -u LASTFM_API_KEY PORT=8435 node server.js`.

Expected startup log: `engine=lastfm`.

- [ ] **Step 2: Verify live server APIs**

Verify:

- `GET /api/health` returns 200 and `engine: "lastfm"`.
- `GET /api/search?q=Coldplay%20Yellow` returns playable iTunes results.
- `POST /api/recommend` with `Yellow|Coldplay` returns 1-8 resolved tracks and both track-similarity and artist-similarity reasons.
- `POST /api/profile` returns non-empty Last.fm tags.
- An invalid Last.fm key causes real HTTP 403 responses and falls back to non-empty iTunes recommendations.
- Malformed JSON, malformed fields, oversized bodies, and rate limits retain 400, 413, and 429 behavior.

- [ ] **Step 3: Verify the desktop browser workflow**

At `http://127.0.0.1:8435`, use agent-browser to run:

`search -> select seed -> recommend -> play/pause -> like -> neutral -> skip -> next round -> result -> profile -> final recommendations -> result playback`.

Expected: no feedback overlap, no blocked-track recurrence, no progress-bar exception, no console errors, and no Last.fm Key in browser requests.

- [ ] **Step 4: Verify the 390px mobile viewport**

Repeat the primary workflow at 390px width. Confirm no horizontal overflow, card controls fit, text does not overlap, and the result page remains usable.

- [ ] **Step 5: Update and commit the verification report**

Record exact test counts, live API evidence, desktop/mobile browser evidence, and credential scan results in `soundfinder-review/report.md`.

```bash
git add soundfinder-review/report.md
git commit -m "docs: record automatic Last.fm release verification"
```

### Task 4: Build And Smoke-Test The Release Archive

**Files:**
- Create ignored artifact: `dist/soundfinder-0.2.0-lastfm.zip`

- [ ] **Step 1: Assemble the runtime directory**

Run from the repository root:

```bash
mkdir -p dist/release-staging/soundfinder
cp soundfinder/server.js soundfinder/package.json soundfinder/HANDOFF.md soundfinder/config.local.example.json soundfinder/config.local.json dist/release-staging/soundfinder/
cp -R soundfinder/lib soundfinder/public dist/release-staging/soundfinder/
```

Expected: `dist/release-staging/soundfinder` contains `server.js`, `lib/`, `public/`, `package.json`, `HANDOFF.md`, `config.local.example.json`, and `config.local.json`.

- [ ] **Step 2: Create the ZIP**

Run:

```bash
mkdir -p dist
ditto -c -k --sequesterRsrc --keepParent dist/release-staging/soundfinder dist/soundfinder-0.2.0-lastfm.zip
unzip -l dist/soundfinder-0.2.0-lastfm.zip
```

Expected: archive exists, is non-empty, and lists exactly one top-level `soundfinder/` directory.

- [ ] **Step 3: Smoke-test from an extracted copy**

Run:

```bash
release_smoke_dir=$(mktemp -d)
ditto -x -k dist/soundfinder-0.2.0-lastfm.zip "$release_smoke_dir"
cd "$release_smoke_dir/soundfinder"
env -u LASTFM_API_KEY PORT=8436 npm start
```

From another shell, verify:

- health reports `engine: "lastfm"`;
- one search succeeds;
- one recommendation returns non-empty results;
- the root page and `ui-state.js` return 200.

- [ ] **Step 4: Record checksums**

Run `shasum -a 256 dist/soundfinder-0.2.0-lastfm.zip` and save the checksum in the verification report without printing configuration contents.

### Task 5: Publish And Verify The Public Site

**Files:**
- Deploy artifact: `dist/soundfinder-0.2.0-lastfm.zip`
- Modify: `soundfinder-review/report.md`

- [ ] **Step 1: Open the existing hosting project**

Use the user's authenticated browser session for the Nami AI / Zhaomi project behind `https://peb57beb8.zhaomi.cn/`. If no authenticated project-management session exists, pause and ask the user to sign in and open the project; do not create an unrelated temporary deployment.

- [ ] **Step 2: Upload and publish the release**

Upload the release archive or its extracted runtime files using the hosting project's visible deployment control. Preserve the existing public hostname and configure the start command as `npm start`.

- [ ] **Step 3: Verify public behavior**

From a fresh browser session, verify:

- `https://peb57beb8.zhaomi.cn/api/health` reports `engine: "lastfm"`;
- deployed HTML contains the fixed feedback behavior and loads `ui-state.js`;
- search, recommendation, profile, final result, and playback work;
- desktop and 390px mobile layouts have no overlap or horizontal overflow;
- console errors are empty and browser requests do not expose the Last.fm Key.

- [ ] **Step 4: Update the final report**

Add the release checksum, deployment timestamp, public URL, and public smoke-test evidence to `soundfinder-review/report.md`, then commit:

```bash
git add soundfinder-review/report.md
git commit -m "docs: record SoundFinder public release"
```
