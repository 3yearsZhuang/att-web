'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeOneTest } = require('./test-cases');

function createTestStore(directory) {
  const testdataDirectory = path.resolve(directory);
  fs.mkdirSync(testdataDirectory, { recursive: true });

  function localTestPath(id) {
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error('题号必须是正安全整数');
    }
    return path.join(testdataDirectory, `${id}.json`);
  }

  function saveLocalTests(problem, aiTests, model) {
    const official = (Array.isArray(problem.tests) ? problem.tests : [])
      .map(normalizeOneTest)
      .filter(Boolean);
    const record = {
      id: problem.id,
      title: problem.title || '',
      model: model || '',
      savedAt: new Date().toISOString(),
      officialCount: official.length,
      tests: [...official, ...aiTests],
    };
    const file = localTestPath(problem.id);
    const pendingFile = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(pendingFile, JSON.stringify(record, null, 2), 'utf8');
      fs.renameSync(pendingFile, file);
    } catch (error) {
      try {
        fs.rmSync(pendingFile, { force: true });
      } catch {}
      throw new Error(`模型已生成用例，但写入 testdata 目录失败（${error.code || '写入失败'}）`);
    }
    return { savedTo: file, judgeTests: record.tests };
  }

  function loadLocalTests(id) {
    if (!Number.isSafeInteger(id) || id <= 0) {
      return null;
    }
    try {
      const record = JSON.parse(fs.readFileSync(localTestPath(id), 'utf8'));
      return Array.isArray(record.tests) && record.tests.length ? record.tests : null;
    } catch {
      return null;
    }
  }

  return {
    directory: testdataDirectory,
    localTestPath,
    saveLocalTests,
    loadLocalTests,
  };
}

module.exports = { createTestStore };
