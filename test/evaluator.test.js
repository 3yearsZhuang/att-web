'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const evaluator = require('../src/server/services/evaluator');

const pythonCommand = process.platform === 'win32' ? 'python' : 'python3';
const pythonAvailable = spawnSync(pythonCommand, ['--version']).status === 0;

test('rejects unsupported languages', async () => {
  const result = await evaluator.withCompiledProgram('javascript', 'console.log(1)');
  assert.equal(result.error, '不支持的语言');
  assert.equal(result.compiled, false);
});

test('compiles once and judges multiple Python cases', { skip: !pythonAvailable }, async () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-evaluator-'));
  evaluator.setTmpDirectory(tempDirectory);
  try {
    const result = await evaluator.handleJudge(
      {
        tests: [
          { input: '1 2\n', output: '3\n' },
          { input: '-5 8\n', output: '3\n' },
        ],
      },
      'python',
      'a, b = map(int, input().split())\nprint(a + b)\n',
    );
    assert.equal(result.error, undefined);
    assert.equal(result.results.length, 2);
    assert.equal(result.results.every((item) => item.pass), true);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
