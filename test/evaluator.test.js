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
    assert.equal(
      result.results.every((item) => item.pass),
      true,
    );
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('resolveRunLimits maps problem time_limit and memory_limit with safe clamps', () => {
  assert.deepEqual(evaluator.resolveRunLimits({ time_limit: 1000, memory_limit: 512 }), {
    timeoutMs: 1000,
    memoryLimitMB: 512,
  });
  assert.deepEqual(evaluator.resolveRunLimits({}), {
    timeoutMs: evaluator.DEFAULT_RUN_TIMEOUT_MS,
    memoryLimitMB: evaluator.DEFAULT_MEMORY_LIMIT_MB,
  });
  assert.equal(evaluator.normalizeRunTimeout(50), evaluator.MIN_RUN_TIMEOUT_MS);
  assert.equal(evaluator.normalizeRunTimeout(999999), evaluator.MAX_RUN_TIMEOUT_MS);
  assert.equal(evaluator.normalizeRunTimeout('bad'), evaluator.DEFAULT_RUN_TIMEOUT_MS);
  assert.equal(evaluator.normalizeMemoryLimit(8), evaluator.MIN_MEMORY_LIMIT_MB);
  assert.equal(evaluator.normalizeMemoryLimit(99999), evaluator.MAX_MEMORY_LIMIT_MB);
});

test('buildLimitedRunInvocation uses POSIX ulimit wrapper only where supported', () => {
  const limits = { timeoutMs: 2500, memoryLimitMB: 256 };
  const invocation = evaluator.buildLimitedRunInvocation('g++', ['a.cpp'], limits);
  if (process.platform === 'win32') {
    assert.deepEqual(invocation, { command: 'g++', args: ['a.cpp'] });
    return;
  }
  assert.equal(invocation.command, '/bin/sh');
  assert.equal(invocation.args[0], '-c');
  assert.match(invocation.args[1], /ulimit -t 3/);
  assert.match(invocation.args[1], /ulimit -f \d+/);
  assert.match(invocation.args[1], /exec "\$@"/);
  assert.deepEqual(invocation.args.slice(-2), ['g++', 'a.cpp']);
  if (evaluator.supportsMemoryUlimit()) assert.match(invocation.args[1], /ulimit -v 262144/);
});

test(
  'judge runs each case with the problem time_limit instead of a fixed 5s timeout',
  { skip: !pythonAvailable },
  async () => {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-evaluator-limit-'));
    evaluator.setTmpDirectory(tempDirectory);
    try {
      const startedAt = Date.now();
      const result = await evaluator.handleJudge(
        { time_limit: 300, memory_limit: 256, tests: [{ input: '', output: 'done' }] },
        'python',
        'import time\ntime.sleep(3)\nprint("done")\n',
      );
      const elapsed = Date.now() - startedAt;
      assert.equal(result.error, undefined);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].timeOut, true);
      assert.equal(result.results[0].pass, false);
      assert.ok(elapsed < 2500, `judge should stop near the declared 300ms limit, took ${elapsed}ms`);
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  },
);

test(
  'judge rejects a solution that exceeds the declared memory_limit where RLIMIT_AS is available',
  { skip: !pythonAvailable || !evaluator.supportsMemoryUlimit() },
  async () => {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-evaluator-mem-'));
    evaluator.setTmpDirectory(tempDirectory);
    try {
      const result = await evaluator.handleJudge(
        { time_limit: 5000, memory_limit: 64, tests: [{ input: '', output: 'ok' }] },
        'python',
        'buf = bytearray(200 * 1024 * 1024)\nprint("ok")\n',
      );
      assert.equal(result.error, undefined);
      assert.equal(result.results[0].pass, false);
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  },
);
