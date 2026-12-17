'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const SCRIPTS = [
  'public/vendor/markdown-it/markdown-it.min.js',
  'public/vendor/katex/katex.min.js',
  'public/js/core.js',
  'public/js/rich-text.js',
];

function createSandbox(files = SCRIPTS) {
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const relativePath of files) {
    const file = path.join(root, relativePath);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: relativePath });
  }
  return sandbox;
}

test('renders Markdown structure and inline / display LaTeX formulas', () => {
  const { ATTRichText } = createSandbox();
  const html = ATTRichText.render(
    [
      '输入两个整数 $a,b$，输出它们的和。',
      '',
      '**注意**：',
      '',
      '1. 使用 `integer` 会爆掉',
      '2. 行内代码 `$x$` 不解析',
      '',
      '$$\\sum_{i=1}^{n} a_i \\le 10^9$$',
      '',
      '- 列表项 \\(x^2\\)',
    ].join('\n'),
  );

  assert.match(html, /<strong>注意<\/strong>/);
  assert.match(html, /<ol>/);
  assert.match(html, /<code>\$x\$<\/code>/);
  assert.match(html, /<li>列表项 <span class="katex">/);
  assert.match(html, /class="katex-display"/);
  // 公式里的下划线、反斜杠不能被 Markdown 改写
  assert.match(html, /a_i/);
  assert.match(html, /\\sum/);
  assert.match(html, /\\le/);
});

test('keeps currency, code fences and raw HTML safe', () => {
  const { ATTRichText } = createSandbox();
  const currency = ATTRichText.render('价格 $5 和 $10');
  assert.equal(currency.includes('katex'), false);
  assert.match(currency, /\$5 和 \$10/);

  const fenced = ATTRichText.render('```cpp\na[i] = $x$;\n```');
  assert.match(fenced, /<code class="language-cpp">a\[i\] = \$x\$;/);
  assert.equal(fenced.includes('katex'), false);

  const hostile = ATTRichText.render('<script>alert(1)</script> $x$');
  assert.equal(hostile.includes('<script>'), false);
  assert.match(hostile, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(hostile, /class="katex"/);

  const link = ATTRichText.render('[链接](https://example.com)');
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
});

test('falls back to plain text when vendor libraries are unavailable', () => {
  const { ATTRichText } = createSandbox(['public/js/core.js', 'public/js/rich-text.js']);
  const html = ATTRichText.render('第一行 $a$ <b>x</b>\n第二行');
  assert.equal(html, '<p>第一行 $a$ &lt;b&gt;x&lt;/b&gt;<br>第二行</p>');
});

test('leaves invalid LaTeX as source text instead of throwing', () => {
  const { ATTRichText } = createSandbox();
  const html = ATTRichText.render('公式 $\\notacommand{$ 结束');
  assert.match(html, /公式/);
  assert.match(html, /结束/);
});
