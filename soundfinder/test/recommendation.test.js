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
