'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 在模拟的浏览器环境中加载 core.js，暴露 window.ATTUtil 与全局纯函数
function loadCore() {
  const context = {
    window: {},
    document: {
      getElementById: () => ({
        classList: { add() {}, remove() {} },
        set textContent(_v) {},
      }),
    },
    console,
    setTimeout,
    clearTimeout,
  };
  context.window = context;
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8');
  vm.runInContext(source, context, { filename: 'core.js' });
  return context;
}

test('core.js 暴露 window.ATTUtil 及全局纯函数', () => {
  const ctx = loadCore();
  const util = ctx.window.ATTUtil;
  assert.ok(util, 'window.ATTUtil 已暴露');
  for (const key of [
    'escapeHtml',
    'escapeAttr',
    'safeJsonParse',
    'safeHttpUrl',
    'formatTime',
    'formatSize',
    'showToast',
    'toast',
  ]) {
    assert.equal(typeof util[key], 'function', `ATTUtil.${key} 应为函数`);
  }
  assert.equal(typeof ctx.escapeHtml, 'function', '全局 escapeHtml 存在');
  assert.equal(typeof ctx.safeJsonParse, 'function', '全局 safeJsonParse 存在');
});

test('escapeHtml 转义 HTML 特殊字符', () => {
  const { escapeHtml } = loadCore();
  assert.equal(escapeHtml('<a href="x">A&B\'C</a>'), '&lt;a href=&quot;x&quot;&gt;A&amp;B&#39;C&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
});

test('safeJsonParse 安全解析并回退默认值', () => {
  const { safeJsonParse } = loadCore();
  // vm 上下文中的对象跨 realm，用 JSON 序列化比较
  assert.equal(JSON.stringify(safeJsonParse('{"a":1}')), '{"a":1}');
  assert.equal(safeJsonParse('', 'fb'), 'fb');
  assert.equal(safeJsonParse(null, 'fb'), 'fb');
  assert.equal(safeJsonParse(undefined, 'fb'), 'fb');
  assert.equal(safeJsonParse('not-json', 'fb'), 'fb');
  assert.equal(safeJsonParse('null', 'fb'), 'fb');
});

test('safeHttpUrl 只接受 http(s) 地址', () => {
  const { safeHttpUrl } = loadCore();
  assert.equal(safeHttpUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeHttpUrl('http://example.com'), 'http://example.com');
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl('ftp://x'), '');
  assert.equal(safeHttpUrl(''), '');
});

test('formatTime 将秒格式化为 mm:ss 或 h:mm:ss', () => {
  const { formatTime } = loadCore();
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(5), '00:05');
  assert.equal(formatTime(65), '01:05');
  assert.equal(formatTime(3600), '1:00:00');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(-10), '00:00');
  assert.equal(formatTime('90.7'), '01:30');
});

test('formatSize 将字节数格式化为人类可读体积', () => {
  const { formatSize } = loadCore();
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(2048), '2 KB');
  assert.equal(formatSize(3 * 1024 * 1024), '3.0 MB');
  assert.equal(formatSize(2 * 1024 * 1024 * 1024), '2.00 GB');
  assert.equal(formatSize('abc'), '0 B');
});

test('html 模板默认转义插值，raw / 嵌套 html 结果原样输出', () => {
  const ctx = loadCore();
  const { html, raw } = ctx;
  const hostileTitle = 'a" onmouseover="alert(1)';
  const hostileText = '<img src=x onerror=alert(1)>';
  assert.equal(
    String(html`<button title="${hostileTitle}">${hostileText}</button>`),
    '<button title="a&quot; onmouseover=&quot;alert(1)">&lt;img src=x onerror=alert(1)&gt;</button>',
  );

  const list = [1, 2, 3].map((n) => html`<li>${n}</li>`);
  assert.equal(String(html`<ul>${list}</ul>`), '<ul><li>1</li><li>2</li><li>3</li></ul>');

  assert.equal(String(html`<p>${null}${undefined}${false}${0}</p>`), '<p>0</p>');
  const trusted = raw('<b>受信任</b>');
  assert.equal(String(html`<div>${trusted}</div>`), '<div><b>受信任</b></div>');
  const safe = html`<em>${'<x>'}</em>`;
  assert.equal(String(html`<p>${safe}</p>`), '<p><em>&lt;x&gt;</em></p>');
});
