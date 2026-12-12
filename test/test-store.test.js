'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createTestStore } = require('../src/server/services/test-store');

test('persists official and generated tests without leaving temporary files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-test-store-'));
  const store = createTestStore(directory);
  try {
    const result = store.saveLocalTests(
      { id: 7, title: 'A+B', tests: [{ input: '1 2', output: '3' }] },
      [{ input: '2 3', output: '5' }],
      'test-model',
    );
    assert.deepEqual(store.loadLocalTests(7), [
      { input: '1 2', output: '3' },
      { input: '2 3', output: '5' },
    ]);
    assert.equal(path.dirname(result.savedTo), directory);
    assert.deepEqual(fs.readdirSync(directory), ['7.json']);
    assert.equal(store.loadLocalTests(404), null);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
