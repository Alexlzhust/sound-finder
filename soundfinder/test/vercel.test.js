const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.join(__dirname, '..');

test('Vercel root entry exports a request handler', () => {
  const handler = require('../server');
  assert.equal(typeof handler, 'function');
  assert.equal(typeof handler.createHandler, 'function');
  assert.equal(typeof handler.createServer, 'function');
});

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
  assert.match(ignored, /^\.env\*$/m);
});
