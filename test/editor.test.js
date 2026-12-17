'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// 在无 DOM 的模拟环境中加载纯函数模块（只导出 API，不触发 DOM 绑定）
function loadModule(file) {
  const context = { console, setTimeout, clearTimeout };
  context.window = context;
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', file), 'utf8');
  vm.runInContext(source, context, { filename: file });
  return context;
}

test('语法高亮：C++ 关键字、类型、注释、预处理与转义', () => {
  const { ATTSyntax } = loadModule('syntax-highlight.js');
  const code = [
    '#include <bits/stdc++.h>',
    '// 单调栈',
    'vector<int> st;',
    'int main() { if (a < 2) cout << "x<y"; return 0; }',
  ].join('\n');
  const html = ATTSyntax.highlightToHtml(code, 'cpp');
  assert.match(html, /<span class="tok-preproc">#include &lt;bits\/stdc\+\+\.h&gt;<\/span>/);
  assert.match(html, /<span class="tok-comment">\/\/ 单调栈<\/span>/);
  assert.match(html, /<span class="tok-type">vector<\/span>&lt;<span class="tok-type">int<\/span>&gt;/);
  assert.match(html, /<span class="tok-keyword">if<\/span>/);
  assert.match(html, /<span class="tok-keyword">return<\/span>/);
  assert.match(html, /<span class="tok-string">&quot;x&lt;y&quot;<\/span>/);
  assert.equal(html.includes('<bits'), false, '尖括号必须被转义');
  assert.equal(html.includes('x<y'), false, '字符串里的 < 必须被转义');
});

test('语法高亮：Python 内置函数与三引号字符串', () => {
  const { ATTSyntax } = loadModule('syntax-highlight.js');
  const html = ATTSyntax.highlightToHtml(
    'def solve(n):\n    """文档"""\n    return [x for x in range(n)] # ok',
    'python',
  );
  assert.match(html, /<span class="tok-keyword">def<\/span>/);
  assert.match(html, /<span class="tok-function">solve<\/span>/);
  assert.match(html, /<span class="tok-string">&quot;&quot;&quot;文档&quot;&quot;&quot;<\/span>/);
  assert.match(html, /<span class="tok-keyword">for<\/span>/);
  assert.match(html, /<span class="tok-builtin">range<\/span>/);
  assert.match(html, /<span class="tok-comment"># ok<\/span>/);
});

test('代码补全：vec 优先补全为 vector，前缀过滤与去重', () => {
  const { ATTAutoComplete } = loadModule('autocomplete.js');
  assert.equal(ATTAutoComplete.getCandidates('cpp', 'vec')[0], 'vector');
  assert.deepEqual([...ATTAutoComplete.getCandidates('cpp', 'zzzzz')], []);
  const py = [...ATTAutoComplete.getCandidates('python', 'enum')];
  assert.ok(py.includes('enumerate'));
  const java = [...ATTAutoComplete.getCandidates('java', 'print')];
  assert.ok(java.includes('println'));
  const all = ATTAutoComplete.getCandidates('cpp', 's');
  assert.equal(new Set(all).size, all.length, '候选不应重复');
  assert.ok(all.length <= 8);
});

test('页面已接入语法高亮层、补全脚本且 core.js 最先加载', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.match(html, /<pre class="code-highlight" id="codeHighlight"[^>]*><\/pre>/);
  assert.match(html, /id="btnBgImagePick"/);
  assert.match(html, /id="bgImageInput"/);
  const scriptOrder = [...html.matchAll(/<script[^>]*src="(js\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(scriptOrder[0], 'js/core.js');
  const syntaxIndex = scriptOrder.indexOf('js/syntax-highlight.js');
  const autoIndex = scriptOrder.indexOf('js/autocomplete.js');
  const appIndex = scriptOrder.indexOf('js/app.js');
  assert.ok(syntaxIndex > 0 && autoIndex > 0 && appIndex > syntaxIndex && appIndex > autoIndex);

  const appJs = fs.readFileSync(path.join(root, 'public', 'js', 'app.js'), 'utf8');
  const appRenderJs = fs.readFileSync(path.join(root, 'public', 'js', 'app-render.js'), 'utf8');
  assert.match(appJs, /ATTAutoComplete\?\.handleKeyDown/);
  assert.match(appRenderJs, /ATTSyntax\?\.refresh/);

  const themes = fs.readFileSync(path.join(root, 'public', 'css', 'themes.css'), 'utf8');
  assert.match(themes, /body\.has-custom-bg\[data-theme\]/);
  assert.match(themes, /--syn-keyword/);
  assert.match(themes, /--custom-bg-mask-rgb: 255, 255, 255/);
});

test('口胡 Skill 允许补全常规框架代码，仅限制编造关键算法步骤', () => {
  const root = path.join(__dirname, '..');
  const skill = fs.readFileSync(path.join(root, 'skills', 'kouhu-mode', 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\r?\nname: kouhu-mode\r?\ndescription: .+/);
  assert.match(skill, /Allowed And Expected Completions/);
  assert.match(skill, /Never Invent/);
  assert.match(skill, /routine|boilerplate/i);
});
