# SoundFinder Profile Tag Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Limit the final preference summary and `/api/profile` response to the four highest-scoring style tags.

**Architecture:** Keep the existing Last.fm aggregation and ranking in `server.js`, but stop after four unique display labels. Add a small pure frontend helper in `public/ui-state.js` so the result page independently renders no more than four tags even if the API contract changes later.

**Tech Stack:** Node.js 18+, CommonJS, Node test runner, browser JavaScript, Vercel Functions

---

### Task 1: Limit the profile API to four tags

**Files:**
- Modify: `soundfinder/test/server.test.js`
- Modify: `soundfinder/server.js:449-459`

- [ ] **Step 1: Write the failing API test**

Append this test to `soundfinder/test/server.test.js`:

```js
test('profile API returns at most four highest-scoring tags', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    toptags: {
      tag: [
        { name: 'pop' },
        { name: 'rock' },
        { name: 'jazz' },
        { name: 'folk' },
        { name: 'blues' },
      ],
    },
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

  await withServer({ lastfmKey: 'configured', fetchImpl }, async (base) => {
    const response = await fetch(`${base}/api/profile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tracks: [{ name: 'Seed', artist: 'Artist' }] }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.tags.map((tag) => tag.label), ['流行', '摇滚', '爵士', '民谣']);
  });
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `cd soundfinder && node --test test/server.test.js`

Expected: FAIL because the response currently includes the fifth label `蓝调`.

- [ ] **Step 3: Implement the service limit**

In `soundfinder/server.js`, declare the limit near the other request constants:

```js
const PROFILE_TAG_LIMIT = 4;
```

Replace the hard-coded profile loop boundary:

```js
if (tags.length >= PROFILE_TAG_LIMIT) break;
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `cd soundfinder && node --test test/server.test.js`

Expected: all server tests PASS.

- [ ] **Step 5: Commit the API change**

```bash
git add soundfinder/server.js soundfinder/test/server.test.js
git commit -m "fix: limit profile API to four tags"
```

### Task 2: Defensively limit final-page rendering

**Files:**
- Modify: `soundfinder/test/ui-state.test.js`
- Modify: `soundfinder/public/ui-state.js`
- Modify: `soundfinder/public/index.html:476-485`

- [ ] **Step 1: Write the failing frontend helper test**

Update the import in `soundfinder/test/ui-state.test.js`:

```js
const {
  nextFeedback,
  feedbackEffects,
  limitProfileTags,
  setProgress,
} = require('../public/ui-state');
```

Append:

```js
test('profile summary keeps at most the first four ranked tags', () => {
  const tags = ['pop', 'rock', 'jazz', 'folk', 'blues'].map((label) => ({ label }));
  assert.deepEqual(limitProfileTags(tags).map((tag) => tag.label), ['pop', 'rock', 'jazz', 'folk']);
  assert.deepEqual(limitProfileTags(tags.slice(0, 2)), tags.slice(0, 2));
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `cd soundfinder && node --test test/ui-state.test.js`

Expected: FAIL because `limitProfileTags` is not exported.

- [ ] **Step 3: Implement the pure frontend limit helper**

Add this function in `soundfinder/public/ui-state.js`:

```js
function limitProfileTags(tags) {
  return Array.isArray(tags) ? tags.slice(0, 4) : [];
}
```

Include it in the returned API:

```js
return { feedbackEffects, limitProfileTags, nextFeedback, setProgress };
```

- [ ] **Step 4: Apply the helper at the rendering boundary**

In `fillProfile()` in `soundfinder/public/index.html`, replace direct use of `tags` with:

```js
const profileTags = SoundFinderUI.limitProfileTags(tags);
if (!profileTags.length) throw new Error('no tags');
```

Render `profileTags` instead of `tags`:

```js
<div>🎼 你偏爱的风格：${profileTags.map((t) => `<span class="ptag">${esc(t.label)}</span>`).join('')}</div>
```

- [ ] **Step 5: Run the focused test and syntax check**

Run: `cd soundfinder && node --test test/ui-state.test.js && npm run check`

Expected: all UI-state tests PASS and syntax checks exit 0.

- [ ] **Step 6: Commit the frontend change**

```bash
git add soundfinder/public/index.html soundfinder/public/ui-state.js soundfinder/test/ui-state.test.js
git commit -m "fix: cap profile summary at four styles"
```

### Task 3: Verify, deploy, and refresh release artifacts

**Files:**
- Modify: `soundfinder-review/report.md`
- Regenerate ignored artifact: `dist/soundfinder-0.2.0-lastfm.zip`

- [ ] **Step 1: Run complete local verification**

Run:

```bash
cd soundfinder
npm test
npm run check
```

Expected: every test passes with 0 failures and syntax checks exit 0.

- [ ] **Step 2: Deploy the verified tree to Vercel Production**

Run: `cd soundfinder && npx vercel --prod --yes`

Expected: deployment state `READY` and alias `https://soundfinder.vercel.app`.

- [ ] **Step 3: Verify the production API contract**

POST at least one liked track to `/api/profile`, then assert:

```js
body.tags.length <= 4
```

Also run: `curl --fail-with-body --max-time 20 -sS https://soundfinder.vercel.app/api/health`

Expected: `{"ok":true,"engine":"lastfm"}`.

- [ ] **Step 4: Verify the final page in desktop and 390px browsers**

Run the existing flow “搜索 -> 选择种子 -> 推荐 -> 喜欢 -> 结果” in browser sessions. Confirm “你偏爱的风格” shows at most four `.ptag` elements, the console has no errors, and the mobile layout has no overlap or horizontal overflow.

- [ ] **Step 5: Regenerate and verify the release archive**

Run from the repository root:

```bash
zip -FS -r dist/soundfinder-0.2.0-lastfm.zip soundfinder/server.js soundfinder/public soundfinder/package.json soundfinder/lib soundfinder/HANDOFF.md soundfinder/config.local.example.json soundfinder/api soundfinder/vercel.json soundfinder/.vercelignore
unzip -t dist/soundfinder-0.2.0-lastfm.zip
shasum -a 256 dist/soundfinder-0.2.0-lastfm.zip
```

Expected: archive integrity reports no errors and prints a new SHA-256.

- [ ] **Step 6: Update and commit the review report**

Record the new production deployment, 4-tag API/UI evidence, complete test count, mobile/desktop checks, and archive SHA-256 in `soundfinder-review/report.md`.

```bash
git add soundfinder-review/report.md
git commit -m "docs: record profile tag limit release"
```

- [ ] **Step 7: Confirm the final repository state**

Run: `git status --short --branch`

Expected: no tracked changes remain on `codex/soundfinder-review-fixes`; ignored local credentials and release artifacts remain untracked.
