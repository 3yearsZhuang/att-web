'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const WebSocket = require('ws');

const { startApplication } = require('../src/server/app');
const { startWebSocketServer } = require('../src/server/websocket-server');
const { fetchBuffer, isPrivateIpAddress } = require('../src/server/utils/http-client');
const {
  isAllowedHostHeader,
  isAllowedHttpOrigin,
  isAllowedWsOrigin,
  isTrustedBrowserRequest,
} = require('../src/server/utils/request-origin');
const luogu = require('../src/server/services/luogu');
const codeforces = require('../src/server/services/codeforces');

test('request origin helpers validate host, origin and ws origin', () => {
  assert.equal(isAllowedHostHeader('127.0.0.1:9877', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('localhost:9877', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('evil.example:9877', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('192.168.1.8:9877', '0.0.0.0'), true);
  assert.equal(isAllowedHostHeader('evil.example:9877', '0.0.0.0'), false);

  assert.equal(isAllowedHttpOrigin(undefined, '127.0.0.1:9877'), true);
  assert.equal(isAllowedHttpOrigin('http://127.0.0.1:9877', '127.0.0.1:9877'), true);
  assert.equal(isAllowedHttpOrigin('http://evil.example', '127.0.0.1:9877'), false);
  assert.equal(isAllowedHttpOrigin('http://127.0.0.1:9999', '127.0.0.1:9877'), false);
  assert.equal(isAllowedHttpOrigin('null', '127.0.0.1:9877'), false);

  assert.equal(isAllowedWsOrigin(undefined, { httpPort: 9877, boundHost: '127.0.0.1' }), true);
  assert.equal(isAllowedWsOrigin('http://127.0.0.1:9877', { httpPort: 9877, boundHost: '127.0.0.1' }), true);
  assert.equal(isAllowedWsOrigin('http://evil.example', { httpPort: 9877, boundHost: '127.0.0.1' }), false);
  assert.equal(isAllowedWsOrigin('http://127.0.0.1:9999', { httpPort: 9877, boundHost: '127.0.0.1' }), false);

  assert.equal(isTrustedBrowserRequest({ headers: {} }, '127.0.0.1:9877'), true);
  assert.equal(isTrustedBrowserRequest({ headers: { 'sec-fetch-site': 'cross-site' } }, '127.0.0.1:9877'), false);
  assert.equal(isTrustedBrowserRequest({ headers: { 'sec-fetch-site': 'same-origin' } }, '127.0.0.1:9877'), true);
});

test('local HTTP server blocks cross-site API calls and DNS rebinding hosts', { timeout: 15000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-security-'));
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
    const base = application.urls.http;

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.match(health.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(health.headers.get('cross-origin-resource-policy'), 'same-origin');

    // 任意来源网页发起的跨站 POST（如上传电子书/视频）必须被拒绝
    const crossSiteUpload = await fetch(`${base}/api/ebooks?name=a.txt`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
      body: 'x',
    });
    assert.equal(crossSiteUpload.status, 403);

    const crossSiteFetch = await fetch(`${base}/api/ebooks`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSiteFetch.status, 403);

    // 同源页面自己的请求允许
    const sameOriginList = await fetch(`${base}/api/ebooks`, {
      headers: { Origin: base },
    });
    assert.equal(sameOriginList.status, 200);

    // DNS 重绑定：Host 不是本机回环地址必须被拒绝
    const rebound = await new Promise((resolve, reject) => {
      const http = require('node:http');
      const request = http.request(`${base}/api/ebooks`, { headers: { Host: 'evil.example' } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(rebound, 403);

    // 跨站页面尝试连接 WebSocket 必须被拒绝
    const wsUrl = application.urls.ws;
    const rejected = await new Promise((resolve) => {
      const socket = new WebSocket(wsUrl, { origin: 'https://evil.example' });
      socket.once('open', () => resolve(false));
      socket.once('unexpected-response', (_request, response) => resolve(response.statusCode === 403));
      socket.once('error', () => resolve(true));
    });
    assert.equal(rejected, true);

    // 同源页面（Origin 端口匹配 HTTP 端口）的连接允许
    const accepted = await new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl, { origin: base });
      socket.once('open', () => {
        socket.send(JSON.stringify({ type: 'ping' }));
      });
      socket.once('message', (data) => {
        socket.close();
        resolve(JSON.parse(data.toString()));
      });
      socket.once('error', reject);
    });
    assert.deepEqual(accepted, { type: 'pong' });

    // 无 Origin 的本地客户端（测试/命令行）保持兼容
    const plain = await new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      socket.once('open', () => socket.send(JSON.stringify({ type: 'ping' })));
      socket.once('message', (data) => {
        socket.close();
        resolve(JSON.parse(data.toString()));
      });
      socket.once('error', reject);
    });
    assert.deepEqual(plain, { type: 'pong' });
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});

test('WebSocket rejects non-object messages and oversized batches', { timeout: 15000 }, async () => {
  let hitJudge = false;
  const server = await startWebSocketServer({
    host: '127.0.0.1',
    port: 0,
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    evaluator: {
      handleJudge: async () => {
        hitJudge = true;
        return {};
      },
    },
    kouhu: {},
    llm: {},
    translator: {},
    testStore: { loadLocalTests: () => null },
  });
  try {
    const replies = await new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
      const got = [];
      socket.once('open', () => {
        socket.send(JSON.stringify(null));
        socket.send(
          JSON.stringify({ type: 'run-batch', language: 'python', sourceCode: 'x', inputs: new Array(501).fill('1') }),
        );
      });
      socket.on('message', (data) => {
        got.push(JSON.parse(data.toString()));
        if (got.length === 2) {
          socket.close();
          resolve(got);
        }
      });
      socket.once('error', reject);
    });
    assert.match(replies[0].message, /无效/);
    assert.match(replies[1].message, /样例数量过多/);
    assert.equal(hitJudge, false);
  } finally {
    await server.close();
  }
});

test('http-client blocks SSRF targets and private address ranges', async () => {
  assert.equal(isPrivateIpAddress('127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('10.0.0.5'), true);
  assert.equal(isPrivateIpAddress('169.254.169.254'), true);
  assert.equal(isPrivateIpAddress('::1'), true);
  assert.equal(isPrivateIpAddress('8.8.8.8'), false);

  await assert.rejects(() => fetchBuffer('http://127.0.0.1:9877/health'), /不允许访问/);
  await assert.rejects(() => fetchBuffer('http://169.254.169.254/latest/meta-data/'), /不允许访问/);
  await assert.rejects(() => fetchBuffer('file:///etc/passwd'), /仅支持 HTTP/);
});

test('crawl inputs reject malformed problem/contest ids', async () => {
  await assert.rejects(() => luogu.crawlLuoguSingle('../../etc'), /格式无效/);
  await assert.rejects(() => luogu.crawlLuoguProblemSet('1?x=1'), /格式无效/);
  await assert.rejects(() => codeforces.crawlCodeforcesContest('1/../../x'), /格式无效/);
});
