'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function listJavaScriptFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listJavaScriptFiles(fullPath);
    return entry.isFile() && entry.name.endsWith('.js') ? [fullPath] : [];
  });
}

const javascriptFiles = [
  path.join(root, 'server.js'),
  ...listJavaScriptFiles(path.join(root, 'src')),
  ...listJavaScriptFiles(path.join(root, 'public', 'js')),
  ...listJavaScriptFiles(path.join(root, 'scripts')),
  ...listJavaScriptFiles(path.join(root, 'test')),
];

for (const file of javascriptFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}

const requiredFiles = [
  'public/index.html',
  'public/css/app.css',
  'public/js/app.js',
  'data/problems.json',
  'src/desktop/main.js',
  'src/server/index.js',
];
for (const relativePath of requiredFiles) {
  if (!fs.existsSync(path.join(root, relativePath))) {
    throw new Error(`Missing required file: ${relativePath}`);
  }
}

const problems = JSON.parse(fs.readFileSync(path.join(root, 'data', 'problems.json'), 'utf8'));
if (!Array.isArray(problems) || problems.length === 0) {
  throw new Error('data/problems.json must contain a non-empty array');
}
const ids = new Set();
for (const problem of problems) {
  if (!Number.isSafeInteger(problem.id) || problem.id <= 0) {
    throw new Error(`Invalid problem id: ${problem.id}`);
  }
  if (ids.has(problem.id)) {
    throw new Error(`Duplicate problem id: ${problem.id}`);
  }
  ids.add(problem.id);
}

const indexHtml = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(indexHtml)) {
  throw new Error('Inline scripts are not allowed in public/index.html');
}

console.log(`Static checks passed: ${javascriptFiles.length} JavaScript files, ${problems.length} problems.`);
