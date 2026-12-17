'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

test('start.bat installs full runtime dependencies and only stops ATT node servers', () => {
  const script = fs.readFileSync(path.join(root, 'start.bat'), 'utf8');
  assert.match(script, /npm ci --omit=dev --no-audit --no-fund/);
  assert.doesNotMatch(script, /npm install ws\b/);
  assert.match(script, /node_modules\\adm-zip/);
  assert.match(script, /Get-CimInstance Win32_Process/);
  assert.match(script, /CommandLine -match 'server\\\.js'/);
});

test('server boots without adm-zip and reports a clear EPUB dependency error', { timeout: 20000 }, async () => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-startup-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));
  const childScript = [
    "const Module = require('node:module');",
    'const originalLoad = Module._load;',
    'Module._load = function (request, parent, isMain) {',
    "  if (request === 'adm-zip') { const error = new Error(\"Cannot find module 'adm-zip'\"); error.code = 'MODULE_NOT_FOUND'; throw error; }",
    '  return originalLoad.call(this, request, parent, isMain);',
    '};',
    "const { startApplication } = require('./src/server/app');",
    'startApplication({ httpPort: 0, wsPort: 0, dataDir: process.argv[1], logger: { info() {}, warn() {}, error() {} } })',
    "  .then((application) => process.stdout.write('READY ' + application.urls.http + '\\n'))",
    '  .catch((error) => { console.error(error); process.exit(1); });',
  ].join('\n');
  const child = spawn(process.execPath, ['-e', childScript, dataDirectory], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  try {
    const baseUrl = await new Promise((resolve, reject) => {
      let stdout = '';
      const timer = setTimeout(() => reject(new Error('server did not become ready: ' + stderr)), 10000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
        const match = /READY (http:\/\/[^\s]+)/.exec(stdout);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error('server exited early with code ' + code + ': ' + stderr));
      });
    });

    const health = await fetch(baseUrl + '/health');
    assert.equal(health.status, 200);

    const response = await fetch(baseUrl + '/api/ebooks?name=test.epub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('not-an-epub'),
    });
    assert.equal(response.status, 500);
    const payload = await response.json();
    assert.equal(payload.ok, false);
    assert.match(payload.error, /EPUB 解析组件未安装/);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
