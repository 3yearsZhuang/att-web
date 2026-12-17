'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const WebSocket = require('ws');

const { startApplication } = require('../src/server/app');

test('serves oral-mode assets and completes a WebSocket generation request', { timeout: 10000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-kouhu-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));

  const calls = [];
  const application = await startApplication({
    dataDir: dataDirectory,
    host: '127.0.0.1',
    httpPort: 0,
    kouhu: {
      async generate(request) {
        calls.push(request);
        request.onProgress({ stage: 'generating', message: '正在生成代码…' });
        request.onProgress({ stage: 'auditing', message: '正在审查代码…' });
        return {
          language: request.language,
          explicitSteps: [{ id: 'S1', text: '读取输入' }],
          ambiguities: [],
          omissions: [],
          code: 'print(input())',
          implementedSteps: ['S1'],
          pendingDecisions: [],
          audit: { passed: true, violations: [], reviewedOmissions: [] },
          applyable: true,
          skillVersion: 'test-skill-1',
        };
      },
    },
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.join(root, 'public'),
    tmpDir: path.join(dataDirectory, 'tmp'),
    wsPort: 0,
  });

  try {
    for (const asset of ['/js/kouhu.js', '/css/kouhu.css', '/skills/kouhu-mode/SKILL.md']) {
      const response = await fetch(application.urls.http + asset);
      if (asset.includes('/skills/')) {
        assert.equal(response.status, 404);
      } else {
        assert.equal(response.status, 200, asset);
      }
    }

    const messages = await new Promise((resolve, reject) => {
      const received = [];
      const socket = new WebSocket(application.urls.ws);
      socket.once('open', () => {
        socket.send(
          JSON.stringify({
            type: 'kouhu-generate',
            id: 41,
            problem: {
              id: 3,
              title: '奇偶判断',
              description: '判断奇偶',
              input_format: '一个整数',
              output_format: 'even 或 odd',
              constraints: '|n| <= 10^9',
              tests: [{ input: '4', output: 'even' }],
            },
            language: 'python',
            narration: '读取输入后直接输出。',
            llmConfig: {
              provider: 'custom',
              apiKey: '',
              baseUrl: 'http://127.0.0.1:1/v1',
              model: 'mock',
            },
          }),
        );
      });
      socket.on('message', (data) => {
        const message = JSON.parse(data.toString());
        received.push(message);
        if (message.type === 'kouhu-result') {
          socket.close();
          resolve(received);
        }
      });
      socket.once('error', reject);
      setTimeout(() => reject(new Error('WebSocket oral-mode request timed out')), 5000).unref();
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].problem.id, 3);
    assert.equal(calls[0].language, 'python');
    assert.equal(calls[0].narration, '读取输入后直接输出。');
    assert.deepEqual(
      messages.map((message) => message.type),
      ['kouhu-progress', 'kouhu-progress', 'kouhu-result'],
    );
    assert.equal(messages[2].applyable, true);
    assert.equal(messages[2].code, 'print(input())');
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
