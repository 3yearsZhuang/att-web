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
  'public/css/kouhu.css',
  'public/css/translate.css',
  'public/css/rich-text.css',
  'public/css/library.css',
  'public/js/core.js',
  'public/js/app-state.js',
  'public/js/app-store.js',
  'public/js/app-render.js',
  'public/js/app-eval.js',
  'public/js/app-layout.js',
  'public/js/app.js',
  'public/js/settings.js',
  'public/js/stats.js',
  'public/js/crawl.js',
  'public/js/library.js',
  'public/js/ebook-reader.js',
  'public/js/video-player.js',
  'public/js/study-quiz.js',
  'public/js/kouhu.js',
  'public/js/translate.js',
  'public/js/ui-language.js',
  'public/js/rich-text.js',
  'public/js/diagnostics.js',
  'public/js/code-errors.js',
  'public/js/syntax-highlight.js',
  'public/js/autocomplete.js',
  'public/js/update-check.js',
  'public/vendor/markdown-it/markdown-it.min.js',
  'public/vendor/katex/katex.min.js',
  'public/vendor/katex/katex.min.css',
  'public/vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  'data/problems.json',
  'src/desktop/main.js',
  'src/desktop/preload.js',
  'src/server/index.js',
  'src/server/services/translator.js',
  'src/server/services/codeforces.js',
  'src/server/services/ebooks.js',
  'src/server/services/videos.js',
  'src/server/services/study-quiz.js',
  'src/server/services/problem-images.js',
  'src/server/services/update-checker.js',
  'src/server/utils/codeforces-html.js',
  'src/server/utils/rich-text-source.js',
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

const skillPath = path.join(root, 'skills', 'kouhu-mode', 'SKILL.md');
const skillText = fs.readFileSync(skillPath, 'utf8');
if (!/^---\r?\nname: kouhu-mode\r?\ndescription: .+\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(skillText)) {
  throw new Error('kouhu-mode skill frontmatter is invalid');
}
if (/\[TODO:/.test(skillText)) {
  throw new Error('kouhu-mode skill still contains scaffold placeholders');
}
const packageMetadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!packageMetadata.build?.files?.includes('skills/**/*')) {
  throw new Error('Electron build must include skills/**/*');
}
const indexHtml = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(indexHtml)) {
  throw new Error('Inline scripts are not allowed in public/index.html');
}

// index.html 引用的脚本必须全部存在，且 core.js 必须先于其它自定义脚本加载
const scriptSrcs = [...indexHtml.matchAll(/<script[^>]*\bsrc="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
for (const src of scriptSrcs) {
  const filePath = path.join(root, 'public', src.replace(/^\//, ''));
  if (!fs.existsSync(filePath)) {
    throw new Error(`index.html references missing script: ${src}`);
  }
}
const customScripts = scriptSrcs.filter((src) => /^js\//.test(src));
if (customScripts.length > 0 && customScripts[0] !== 'js/core.js') {
  throw new Error('js/core.js must be the first custom script in index.html (shared utilities load first)');
}

console.log(`Static checks passed: ${javascriptFiles.length} JavaScript files, ${problems.length} problems.`);
