const test = require('node:test');
const assert = require('node:assert/strict');
const {
  nextFeedback,
  feedbackEffects,
  limitProfileTags,
  setProgress,
} = require('../public/ui-state');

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

test('profile summary keeps at most the first four ranked tags', () => {
  const tags = ['pop', 'rock', 'jazz', 'folk', 'blues'].map((label) => ({ label }));
  assert.deepEqual(limitProfileTags(tags).map((tag) => tag.label), ['pop', 'rock', 'jazz', 'folk']);
  assert.deepEqual(limitProfileTags(tags.slice(0, 2)), tags.slice(0, 2));
});
