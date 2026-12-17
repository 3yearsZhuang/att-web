'use strict';

const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const packageMetadata = require('../../package.json');

function parsePort(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : fallback;
}

function loadConfig(overrides = {}) {
  return {
    host: overrides.host || process.env.ATT_HOST || '127.0.0.1',
    httpPort: parsePort(overrides.httpPort ?? process.env.ATT_HTTP_PORT, 9877),
    wsPort: parsePort(overrides.wsPort ?? process.env.ATT_PORT, 9876),
    publicDir: path.resolve(overrides.publicDir || path.join(PROJECT_ROOT, 'public')),
    dataDir: path.resolve(overrides.dataDir || path.join(PROJECT_ROOT, 'data')),
    tmpDir: path.resolve(
      overrides.tmpDir || process.env.ATT_TMP_DIR || path.join(PROJECT_ROOT, '.temp', 'evaluations'),
    ),
    version: overrides.version || packageMetadata.version,
  };
}

module.exports = { PROJECT_ROOT, loadConfig };
