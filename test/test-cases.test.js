'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { extractTestCaseArray, normalizeOneTest, parseTestCases } = require('../src/server/services/test-cases');

test('normalizes string, array, and empty test values', () => {
  assert.deepEqual(normalizeOneTest({ input: ['1', '2'], expected: 3 }), {
    input: '1\n2',
    output: '3',
  });
  assert.deepEqual(normalizeOneTest({ stdin: '', stdout: '' }), { input: '', output: '' });
  assert.equal(normalizeOneTest({ input: '1' }), null);
});

test('parses direct wrapper and fenced test arrays', () => {
  assert.deepEqual(parseTestCases('{"tests":[{"input":"1 2","output":"3"}]}'), [
    { input: '1 2', output: '3' },
  ]);
  assert.deepEqual(extractTestCaseArray('说明\n```json\n[{"input":"","output":"OK"}]\n```'), [
    { input: '', output: 'OK' },
  ]);
  assert.deepEqual(extractTestCaseArray('结果：[{"stdin":"4","stdout":"16"}]'), [
    { input: '4', output: '16' },
  ]);
});
