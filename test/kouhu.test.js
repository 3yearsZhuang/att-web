'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');

const { createKouhuService, parseJsonObject, sanitizeProblem } = require('../src/server/services/kouhu');
const llm = require('../src/server/services/llm');

const problem = {
  id: 3,
  title: '奇偶判断',
  difficulty: 'easy',
  tags: ['基础'],
  description: '给定整数 n，输出奇偶。',
  input_format: '一个整数 n',
  output_format: '偶数输出 even，否则输出 odd',
  constraints: '|n| <= 10^9',
  time_limit: 500,
  memory_limit: 256,
  tests: [
    { input: '4', output: 'even' },
    { input: '7', output: 'odd' },
    { input: 'HIDDEN-INPUT', output: 'HIDDEN-OUTPUT' },
  ],
};

test('parses JSON returned in a Markdown code block', () => {
  assert.deepEqual(parseJsonObject('说明\n```json\n{"passed":true}\n```'), { passed: true });
  assert.deepEqual(parseJsonObject('前缀 {"code":"int main(){}"} 后缀'), { code: 'int main(){}' });
  assert.throws(() => parseJsonObject('没有 JSON'), /不是有效 JSON/);
});

test('removes hidden tests from the oral-mode problem context', () => {
  const safe = sanitizeProblem(problem);
  assert.equal(safe.samples.length, 2);
  assert.equal(JSON.stringify(safe).includes('HIDDEN'), false);
  assert.equal(safe.id, 3);
});

test('generates code only after the independent audit passes', async () => {
  const captured = [];
  const responses = [
    {
      explicitSteps: [{ id: 'S1', text: '读取整数并用取模判断奇偶' }],
      ambiguities: [],
      omissions: [{ topic: '没有说明负数取模的实现细节', problemReference: '|n| <= 10^9' }],
      code: 'int main() { return 0; }',
      implementedSteps: ['S1'],
      pendingDecisions: [{ topic: '负数取模', reason: '口述没有指定实现方式' }],
    },
    { passed: true, violations: [], reviewedOmissions: [] },
  ];
  const service = createKouhuService({
    llmChat: async (_config, messages) => {
      captured.push(messages);
      return { text: JSON.stringify(responses.shift()), stopReason: 'stop' };
    },
  });

  const result = await service.generate({
    config: { model: 'mock' },
    problem,
    language: 'cpp',
    narration: '读取 n，如果 n 对 2 取模等于 0 输出 even，否则输出 odd。',
  });

  assert.equal(result.applyable, true);
  assert.equal(result.code, 'int main() { return 0; }');
  assert.equal(result.audit.passed, true);
  assert.match(result.skillVersion, /^[a-f0-9]{12}$/);
  assert.equal(captured.length, 2);
  assert.equal(
    captured
      .flat()
      .map((message) => message.content)
      .join('\n')
      .includes('HIDDEN-INPUT'),
    false,
  );
  assert.equal(JSON.parse(captured[0][1].content).task, 'generate');
  assert.equal(JSON.parse(captured[1][1].content).task, 'audit');
});

test('blocks code when the audit reports invented logic', async () => {
  const responses = [
    {
      explicitSteps: [{ id: 'S1', text: '读取 n' }],
      omissions: [],
      ambiguities: [],
      code: 'if (n < 0) n = -n; return n % 2;',
      implementedSteps: ['S1'],
      pendingDecisions: [],
    },
    {
      passed: false,
      violations: [{ kind: 'invented_logic', evidence: 'n < 0', reason: '口述没有说明负数处理' }],
    },
  ];
  const service = createKouhuService({
    llmChat: async () => ({ text: JSON.stringify(responses.shift()), stopReason: 'stop' }),
  });

  const result = await service.generate({
    config: { model: 'mock' },
    problem,
    language: 'cpp',
    narration: '读取 n，然后输出 n 对 2 取模。',
  });

  assert.equal(result.applyable, false);
  assert.equal(result.audit.passed, false);
  assert.equal(result.audit.violations.length, 1);
});

test('rejects empty narration and unsupported languages', async () => {
  const service = createKouhuService({
    llmChat: async () => ({ text: '{}' }),
  });
  await assert.rejects(
    () =>
      service.generate({
        config: { model: 'mock' },
        problem,
        language: 'cpp',
        narration: '   ',
      }),
    /请先口述/,
  );
  await assert.rejects(
    () =>
      service.generate({
        config: { model: 'mock' },
        problem,
        language: 'rust',
        narration: '读取 n',
      }),
    /不支持该编程语言/,
  );
});
test('completes generation and audit through an OpenAI-compatible endpoint', async () => {
  let calls = 0;
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      calls++;
      const payload = JSON.parse(body);
      const task = JSON.parse(payload.messages[1].content).task;
      const content =
        task === 'generate'
          ? {
              explicitSteps: [{ id: 'S1', text: '输出 42' }],
              ambiguities: [],
              omissions: [],
              code: 'print(42)',
              implementedSteps: ['S1'],
              pendingDecisions: [],
            }
          : { passed: true, violations: [], reviewedOmissions: [] };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }],
        }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const service = createKouhuService({ llmChat: llm.llmChat });
    const result = await service.generate({
      config: {
        provider: 'custom',
        apiKey: '',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'mock-model',
        temperature: 0,
      },
      problem,
      language: 'python',
      narration: '直接输出 42。',
    });
    assert.equal(calls, 2);
    assert.equal(result.code, 'print(42)');
    assert.equal(result.applyable, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
