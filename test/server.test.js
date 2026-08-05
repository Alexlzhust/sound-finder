const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHandler, createServer } = require('../server');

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

test('malformed JSON returns 400', async () => {
  await withServer({}, async (base) => {
    const response = await fetch(`${base}/api/recommend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(response.status, 400);
  });
});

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

test('partial Last.fm results are backfilled with diverse same-genre artists', async () => {
  const jsonResponse = (body) => new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const itunesTrack = (id, name, artist, artistId) => ({
    trackId: id,
    trackName: name,
    artistName: artist,
    artistId,
    collectionName: 'Album',
    artworkUrl100: 'https://example.com/100x100bb.jpg',
    previewUrl: `https://example.com/${id}.m4a`,
    primaryGenreName: 'Pop',
  });
  const discoveryTracks = Array.from({ length: 8 }, (_, index) =>
    itunesTrack(index + 10, `Candidate ${index}`, `Artist ${index}`, index + 100)
  );
  const requestedTerms = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.hostname.includes('audioscrobbler')) {
      if (url.searchParams.get('method') === 'track.getsimilar') {
        return jsonResponse({
          similartracks: { track: [{ name: 'Similar', artist: { name: 'Seed Artist' }, match: '0.9' }] },
        });
      }
      return jsonResponse({ similarartists: { artist: [] } });
    }
    const term = url.searchParams.get('term');
    requestedTerms.push(term);
    if (term === 'Pop') return jsonResponse({ results: discoveryTracks });
    if (term === 'Seed Artist Similar' || term === 'Similar') {
      return jsonResponse({ results: [itunesTrack(2, 'Similar', 'Seed Artist', 1)] });
    }
    return jsonResponse({ results: [] });
  };

  await withServer({ lastfmKey: 'configured', fetchImpl }, async (base) => {
    const response = await fetch(`${base}/api/recommend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        seeds: [{ name: 'Seed', artist: 'Seed Artist', artistId: 1, genre: 'Pop' }],
        exclude: [],
        blocked: [],
        limit: 8,
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.results.length, 8, `iTunes terms: ${requestedTerms.join(', ')}`);
    assert.equal(new Set(body.results.map((track) => track.artist)).size >= 7, true);
    assert.equal(body.results.some((track) => track.artist === 'Seed Artist'), true);
  });
});
