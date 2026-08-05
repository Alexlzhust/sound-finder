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

function loadLastfmKey({ explicit, environment, filePath }) {
  const localConfig = loadLocalConfig(filePath);
  return resolveLastfmKey({
    explicit,
    environment,
    local: localConfig.lastfmApiKey,
  });
}

module.exports = { loadLastfmKey, loadLocalConfig, resolveLastfmKey };
