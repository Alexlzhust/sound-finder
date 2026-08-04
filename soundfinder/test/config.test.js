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

test('file-backed key resolution uses local config and honors environment override', () => {
  withTempFile('{"lastfmApiKey":"local-key"}', (file) => {
    assert.equal(loadLastfmKey({ filePath: file, environment: '' }), 'local-key');
    assert.equal(loadLastfmKey({ filePath: file, environment: 'env-key' }), 'env-key');
  });
});
