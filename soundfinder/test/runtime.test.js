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

test('fixed window limiter returns retry timing and resets expired windows', () => {
  let now = 0;
  const limiter = new FixedWindowLimiter({ limit: 2, windowMs: 1000, maxClients: 2, now: () => now });
  assert.deepEqual(limiter.consume('a'), { allowed: true, retryAfterSeconds: 1 });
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
