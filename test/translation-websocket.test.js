'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const WebSocket = require('ws');

const { startApplication } = require('../src/server/app');
const { handleMessage } = require('../src/server/websocket-handler');

function makeSocket() {
  const sent = [];
  return {
    sent,
    socket: {
      readyState: 1,
      send(raw) {
        sent.push(JSON.parse(raw));
      },
    },
  };
}

const logger = { info() {}, warn() {}, error() {} };

test('routes free problem, text and page translation messages', async () => {
  const { sent, socket } = makeSocket();
  const calls = [];
  const translator = {
    async translateProblemFree(problem, targetLang) {
      calls.push(['problem', problem.title, targetLang]);
      return { translation: { title: '两数之和', description: '描述' }, model: 'bing-free' };
    },
    async translateTextFree(text, sourceLang, targetLang) {
      calls.push(['text', text, sourceLang, targetLang]);
      return { translation: 'Hello', model: 'google-free' };
    },
    async translatePageStringsFree(strings, targetLang) {
      calls.push(['page', strings.length, targetLang]);
      return { translations: strings.map((s) => `EN:${s}`), model: 'bing-free' };
    },
  };
  const services = { translator, logger };

  await handleMessage(
    { type: 'translate-problem-free', id: 1, targetLang: 'zh-CN', problem: { title: 'A+B' } },
    socket,
    services,
    null,
  );
  await handleMessage(
    { type: 'translate-free', id: 2, text: '你好', sourceLang: 'zh-CN', targetLang: 'en' },
    socket,
    services,
    null,
  );
  await handleMessage(
    { type: 'translate-page-free', id: 3, strings: ['设置', '提交'], targetLang: 'en' },
    socket,
    services,
    null,
  );

  assert.deepEqual(sent, [
    {
      type: 'translate-result',
      id: 1,
      targetLang: 'zh-CN',
      translation: { title: '两数之和', description: '描述' },
      model: 'bing-free',
    },
    {
      type: 'translate-free-result',
      id: 2,
      sourceLang: 'zh-CN',
      targetLang: 'en',
      translation: 'Hello',
      model: 'google-free',
    },
    {
      type: 'translate-page-result',
      id: 3,
      targetLang: 'en',
      translations: ['EN:设置', 'EN:提交'],
      model: 'bing-free',
    },
  ]);
  assert.deepEqual(calls, [
    ['problem', 'A+B', 'zh-CN'],
    ['text', '你好', 'zh-CN', 'en'],
    ['page', 2, 'en'],
  ]);
});

test('routes AI translation messages with resolved LLM config', async () => {
  const { sent, socket } = makeSocket();
  const config = { provider: 'openai', apiKey: 'sk-test', model: 'mock' };
  const seen = [];
  const translator = {
    async translateProblemWithLLM(cfg, problem, targetLang) {
      seen.push([cfg, problem.title, targetLang]);
      return { translation: { title: 'Title' }, model: 'mock' };
    },
    async translateTextWithLLM(cfg, text) {
      seen.push([cfg, text]);
      return { translation: 'Translated', model: 'mock' };
    },
    async translatePageStringsWithLLM(cfg, strings) {
      seen.push([cfg, strings]);
      return { translations: ['A'], model: 'mock' };
    },
  };
  const services = {
    llm: { getLLMConfig: (requestConfig, socketConfig) => requestConfig || socketConfig || config },
    translator,
    logger,
  };

  await handleMessage(
    { type: 'translate-problem', id: 4, targetLang: 'en', problem: { title: '两数之和' } },
    socket,
    services,
    null,
  );
  await handleMessage(
    { type: 'translate-text', id: 5, text: '你好', sourceLang: 'auto', targetLang: 'en' },
    socket,
    services,
    null,
  );
  await handleMessage({ type: 'translate-page', id: 6, strings: ['设置'], targetLang: 'en' }, socket, services, null);

  assert.deepEqual(
    sent.map((m) => m.type),
    ['translate-result', 'translate-text-result', 'translate-page-result'],
  );
  assert.equal(sent[1].sourceLang, 'auto');
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0][0], config);
});

test('translation errors are returned with the matching result type', async () => {
  const { sent, socket } = makeSocket();
  const translator = {
    async translateProblemFree() {
      throw new Error('免费翻译不可用（需要网络）');
    },
    async translateTextFree() {
      throw new Error('请输入要翻译的文本');
    },
    async translatePageStringsFree() {
      throw new Error('免费翻译暂不可用');
    },
  };
  const services = { translator, logger };

  await handleMessage(
    { type: 'translate-problem-free', id: 7, targetLang: 'zh-CN', problem: { title: 'A' } },
    socket,
    services,
    null,
  );
  await handleMessage(
    { type: 'translate-free', id: 8, text: '', sourceLang: 'auto', targetLang: 'en' },
    socket,
    services,
    null,
  );
  await handleMessage({ type: 'translate-page-free', id: 9, strings: ['a'], targetLang: 'en' }, socket, services, null);

  assert.deepEqual(
    sent.map((m) => [m.type, m.id, m.error]),
    [
      ['translate-result', 7, '免费翻译不可用（需要网络）'],
      ['translate-free-result', 8, '请输入要翻译的文本'],
      ['translate-page-result', 9, '免费翻译暂不可用'],
    ],
  );
});

test('crawled problems are translated to Chinese before crawl-result is sent', async () => {
  const { sent, socket } = makeSocket();
  const translator = {
    async translateCrawledResultToChinese(result, onProgress) {
      onProgress(1, 1, { ...result, title: '两数之和' });
      return { ...result, title: '两数之和', description: '描述' };
    },
  };
  const services = {
    codeforces: {
      async crawlCodeforcesSingle(url) {
        return { id: 9001, title: 'A+B', description: 'desc', tests: [] };
      },
    },
    translator,
    logger,
  };

  await handleMessage(
    {
      type: 'crawl-cf',
      id: 10,
      url: 'https://codeforces.com/problemset/problem/1/A',
    },
    socket,
    services,
    null,
  );

  assert.deepEqual(
    sent.map((m) => m.type),
    ['crawl-progress', 'crawl-progress', 'crawl-progress', 'crawl-progress', 'crawl-result'],
  );
  assert.equal(sent[2].stage, 'translating');
  assert.match(sent[3].message, /1\/1/);
  assert.equal(sent[4].title, '两数之和');
  assert.equal(sent[4].requestId, 10);
});

test('serves translation assets and handles translate-problem-free over WebSocket', { timeout: 10000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-translate-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));

  const application = await startApplication({
    dataDir: dataDirectory,
    host: '127.0.0.1',
    httpPort: 0,
    logger,
    publicDir: path.join(root, 'public'),
    translator: {
      async translateProblemFree(problem, targetLang) {
        return { translation: { title: `[${targetLang}] ${problem.title}`, description: '译文' }, model: 'mock-free' };
      },
    },
    tmpDir: path.join(dataDirectory, 'tmp'),
    wsPort: 0,
  });

  try {
    for (const asset of ['/js/translate.js', '/js/ui-language.js', '/css/translate.css']) {
      const response = await fetch(application.urls.http + asset);
      assert.equal(response.status, 200, asset);
    }

    const response = await new Promise((resolve, reject) => {
      const socket = new WebSocket(application.urls.ws);
      socket.once('open', () => {
        socket.send(
          JSON.stringify({
            type: 'translate-problem-free',
            id: 77,
            targetLang: 'zh-CN',
            problem: { title: 'A+B', description: 'Add two numbers.' },
          }),
        );
      });
      socket.once('message', (data) => {
        socket.close();
        resolve(JSON.parse(data.toString()));
      });
      socket.once('error', reject);
    });
    assert.deepEqual(response, {
      type: 'translate-result',
      id: 77,
      targetLang: 'zh-CN',
      translation: { title: '[zh-CN] A+B', description: '译文' },
      model: 'mock-free',
    });
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
