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

    const imageName = `${'a'.repeat(32)}.png`;
    const imageDirectory = path.join(dataDirectory, 'problem-images');
    fs.mkdirSync(imageDirectory, { recursive: true });
    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    fs.writeFileSync(path.join(imageDirectory, imageName), imageBytes);
    const imageResponse = await fetch(`${application.urls.http}/api/problem-images/${imageName}`);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get('content-type'), 'image/png');
    assert.equal(imageResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), imageBytes);
    const missingImage = await fetch(`${application.urls.http}/api/problem-images/${'b'.repeat(32)}.png`);
    assert.equal(missingImage.status, 404);
    const traversalImage = await fetch(`${application.urls.http}/api/problem-images/..%2Fproblems.json`);
    assert.equal(traversalImage.status, 404);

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
