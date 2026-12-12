'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const WebSocket = require('ws');

const { startApplication } = require('../src/server/app');
const packageMetadata = require('../package.json');

test('serves the UI and data and accepts WebSocket pings', { timeout: 10000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-application-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));

  const application = await startApplication({
    dataDir: dataDirectory,
    host: '127.0.0.1',
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.join(root, 'public'),
    tmpDir: path.join(dataDirectory, 'tmp'),
    wsPort: 0,
  });

  try {
    const healthResponse = await fetch(`${application.urls.http}/health`);
    assert.equal(healthResponse.status, 200);
    assert.deepEqual(await healthResponse.json(), {
      ok: true,
      service: 'algorithm-training-tool',
      version: packageMetadata.version,
    });

    const problemsResponse = await fetch(`${application.urls.http}/problems.json`);
    assert.equal(problemsResponse.status, 200);
    const problems = await problemsResponse.json();
    assert.equal(Array.isArray(problems), true);
    assert.equal(problems.length, 133);

    const pong = await new Promise((resolve, reject) => {
      const socket = new WebSocket(application.urls.ws);
      socket.once('open', () => socket.send(JSON.stringify({ type: 'ping' })));
      socket.once('message', (data) => {
        socket.close();
        resolve(JSON.parse(data.toString()));
      });
      socket.once('error', reject);
    });
    assert.deepEqual(pong, { type: 'pong' });
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
