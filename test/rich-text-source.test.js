'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { htmlToMarkdown } = require('../src/server/utils/rich-text-source');
const { normalizeLuoguFields } = require('../src/server/services/luogu');

test('htmlToMarkdown keeps Markdown and LaTeX while converting basic HTML', () => {
  const html =
    '<p>输入 <b>$a$</b> 和 <code>b</code><br>约束 \\(1 &lt;= a &lt;= 10^9\\)</p>' +
    '<ul><li>第一条</li><li>第二条</li></ul>' +
    '<p><img src="https://cdn.example.com/a.png" alt="示意图"></p>';
  const md = htmlToMarkdown(html);

  assert.match(md, /输入 \$a\$ 和 b/);
  assert.match(md, /\\\(1 <= a <= 10\^9\\\)/);
  assert.match(md, /- 第一条/);
  assert.match(md, /- 第二条/);
  assert.match(md, /!\[\]\(https:\/\/cdn\.example\.com\/a\.png\)/);
  assert.equal(md.includes('<b>'), false);
  assert.equal(md.includes('<p>'), false);
});

test('htmlToMarkdown does not swallow comparisons that look like tags', () => {
  const source = '给定 $a < b$ 且 $b > c$，满足 a < b and c > d。';
  assert.equal(htmlToMarkdown(source), source);
});

test('htmlToMarkdown leaves plain Markdown untouched and decodes numeric entities', () => {
  const source = '**不熟悉算法竞赛的选手请看这里：**\n\n1. Pascal 使用 `integer` 会爆掉哦！\n2. 有负数哦！&#160;\\le';
  assert.equal(
    htmlToMarkdown(source),
    '**不熟悉算法竞赛的选手请看这里：**\n\n1. Pascal 使用 `integer` 会爆掉哦！\n2. 有负数哦！ \\le',
  );
});

test('normalizeLuoguFields merges background and description and keeps format fields', () => {
  const fields = normalizeLuoguFields(
    {
      difficulty: 1,
      content: {
        background: '**背景** 有一个公式 $x$。',
        description: '输入两个整数 $a,b$，输出它们的和。',
        formatI: '输入两个以空格分隔的整数 $a,b$。',
        formatO: '输出一个整数，表示 $a+b$。',
      },
      limits: { time: [1000], memory: [524288] },
    },
    'P1001',
  );

  assert.equal(fields.description, '**背景** 有一个公式 $x$。\n\n输入两个整数 $a,b$，输出它们的和。');
  assert.equal(fields.input_format, '输入两个以空格分隔的整数 $a,b$。');
  assert.equal(fields.output_format, '输出一个整数，表示 $a+b$。');
  assert.equal(fields.time_limit, 1000);
  assert.equal(fields.memory_limit, 512);
  assert.match(fields.constraints, /来源: 洛谷 P1001/);
  assert.match(fields.constraints, /时间限制: 1000ms/);
  assert.match(fields.constraints, /内存限制: 512MB/);
});

test('normalizeLuoguFields falls back when content is missing', () => {
  const fields = normalizeLuoguFields({ name: 'P1000' }, 'P1000');
  assert.equal(fields.description, '请参考原题页面');
  assert.equal(fields.input_format, '请参考原题页面');
  assert.equal(fields.output_format, '请参考原题页面');
  assert.equal(fields.time_limit, 1000);
  assert.equal(fields.memory_limit, 256);
});
