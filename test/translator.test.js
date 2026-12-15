'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createTranslator,
  parseTranslationObject,
  parseStringArray,
  cleanTranslationText,
  splitForTranslate,
  protectMathTokens,
  restoreMathTokens,
  crawledFieldNeedsChinese,
} = require('../src/server/services/translator');

test('parses translation JSON from fences and surrounding text', () => {
  assert.deepEqual(parseTranslationObject('{"title":"A","description":"B"}'), { title: 'A', description: 'B' });
  assert.deepEqual(
    parseTranslationObject('说明：\n```json\n{"title":"标题","description":"含 } 的描述"}\n```'),
    { title: '标题', description: '含 } 的描述' },
  );
  assert.equal(parseTranslationObject('no json here'), null);
  assert.equal(parseTranslationObject(null), null);
});

test('parses translated string arrays in direct, fenced and wrapped forms', () => {
  assert.deepEqual(parseStringArray('["一","二"]'), ['一', '二']);
  assert.deepEqual(parseStringArray('```json\n["one","two"]\n```'), ['one', 'two']);
  assert.deepEqual(parseStringArray('{"translations":["a","b"]}'), ['a', 'b']);
  assert.equal(parseStringArray('[1,2]'), null);
  assert.equal(parseStringArray('nope'), null);
});

test('cleans model text translation formatting', () => {
  assert.equal(cleanTranslationText('```text\nHello\nWorld\n```'), 'Hello\nWorld');
  assert.equal(cleanTranslationText('"你好"'), '你好');
  assert.equal(cleanTranslationText("'你好'"), '你好');
  assert.equal(cleanTranslationText('  普通文本  '), '普通文本');
});

test('protects math tokens and restores them after translation', () => {
  const source = 'Given n <= 10^9 and O(n log n) time, compute A+B.';
  const { protectedText, tokens } = protectMathTokens(source);
  assert.ok(tokens.length >= 3);
  const translated = protectedText.replace('Given', '给定').replace('time', '时间');
  assert.equal(restoreMathTokens(translated, tokens), '给定 n <= 10^9 and O(n log n) 时间, compute A+B.');
  // 纯连字符单词不应被保护
  assert.equal(protectMathTokens('well-known').tokens.length, 0);
});

test('protects markdown images so local image paths survive translation', () => {
  const source = 'As shown below:\n\n![grid diagram](/api/problem-images/0123456789abcdef0123456789abcdef.png)\n\nColor the cells.';
  const { protectedText, tokens } = protectMathTokens(source);
  assert.ok(tokens.includes('![grid diagram](/api/problem-images/0123456789abcdef0123456789abcdef.png)'));
  assert.ok(!protectedText.includes('/api/problem-images/'));
  const translated = protectedText.replace('As shown below', '如下图所示').replace('Color the cells', '给格子染色');
  assert.equal(
    restoreMathTokens(translated, tokens),
    '如下图所示:\n\n![grid diagram](/api/problem-images/0123456789abcdef0123456789abcdef.png)\n\n给格子染色.',
  );
});

test('protects complete math delimiters before tokenizing identifiers', () => {
  const source = 'Given $a_i + b_j$ and $$\\sum_{i=1}^{n} a_i$$ plus \\(x + y\\), compute $O(n)$ time.';
  const { protectedText, tokens } = protectMathTokens(source);
  assert.ok(tokens.includes('$a_i + b_j$'));
  assert.ok(tokens.includes('$$\\sum_{i=1}^{n} a_i$$'));
  assert.ok(tokens.includes('\\(x + y\\)'));
  assert.ok(!protectedText.includes('$a_i'));
  assert.equal(restoreMathTokens(protectedText, tokens), source);
  // 行内 $...$ 首尾有空白时不视为公式（如货币写法）
  assert.equal(protectMathTokens('costs $5 and $10').tokens.length, 0);
});

test('splits long text near sentence boundaries without losing content', () => {
  const text = '第一句话。'.repeat(80);
  const chunks = splitForTranslate(text, 60);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 60));
  assert.equal(chunks.join(''), text);
  assert.deepEqual(splitForTranslate('short', 60), ['short']);
});

test('detects crawled fields that still need Chinese translation', () => {
  assert.equal(crawledFieldNeedsChinese('给定一个整数 n，输出它的两倍'), false);
  assert.equal(crawledFieldNeedsChinese('You are given an integer n.'), true);
  assert.equal(crawledFieldNeedsChinese('给定 n，计算 the maximum subarray sum of the array'), true);
  assert.equal(crawledFieldNeedsChinese('Watermelon'), true);
  assert.equal(crawledFieldNeedsChinese('n <= 10'), false);
  // 纯公式/约束条件不应被误判为英文题面
  assert.equal(crawledFieldNeedsChinese('|a|, |b| <= 10^9'), false);
  assert.equal(crawledFieldNeedsChinese('1 <= n, m <= 10^5'), false);
  assert.equal(crawledFieldNeedsChinese(''), false);
});

test('LLM problem translation returns fields with prompt in target language', async () => {
  const calls = [];
  const translator = createTranslator({
    async llmChat(config, messages, maxTokens) {
      calls.push({ config, messages, maxTokens });
      return {
        text: '```json\n{"title":"两数之和","description":"描述","input_format":"输入","output_format":"输出","constraints":"范围"}\n```',
        stopReason: 'stop',
      };
    },
  });
  const result = await translator.translateProblemWithLLM(
    { model: 'mock-model' },
    { title: 'A+B', description: 'desc', input_format: 'in', output_format: 'out', constraints: 'n <= 10' },
    'zh-CN',
  );
  assert.equal(result.model, 'mock-model');
  assert.equal(result.translation.title, '两数之和');
  assert.equal(result.translation.input_format, '输入');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 8192);
  assert.match(calls[0].messages[0].content, /Simplified Chinese/);
});

test('LLM problem translation rejects empty or non-JSON answers', async () => {
  const translator = createTranslator({
    llmChat: async () => ({ text: '抱歉，我无法翻译', stopReason: 'stop' }),
  });
  await assert.rejects(
    translator.translateProblemWithLLM({ model: 'mock' }, { title: 'T', description: 'D' }, 'zh-CN'),
    /模型未返回可用的翻译 JSON/,
  );
  await assert.rejects(
    translator.translateProblemWithLLM({ model: 'mock' }, { title: '', description: '' }, 'zh-CN'),
    /题目内容为空/,
  );
});

test('LLM text translation strips code fences and quotes', async () => {
  const translator = createTranslator({
    llmChat: async () => ({ text: '```text\n"Hello world"\n```', stopReason: 'stop' }),
  });
  const result = await translator.translateTextWithLLM({ model: 'mock' }, '你好世界', 'zh-CN', 'en');
  assert.equal(result.translation, 'Hello world');
  assert.equal(result.model, 'mock');
  await assert.rejects(
    translator.translateTextWithLLM({ model: 'mock' }, '   ', 'auto', 'en'),
    /请输入要翻译的文本/,
  );
});

test('LLM page translation requires a matching number of strings', async () => {
  const okTranslator = createTranslator({
    llmChat: async () => ({ text: '["设置","提交"]', stopReason: 'stop' }),
  });
  assert.deepEqual(
    await okTranslator.translatePageStringsWithLLM({ model: 'mock' }, ['设置', '提交'], 'en'),
    { translations: ['设置', '提交'], model: 'mock' },
  );

  const badTranslator = createTranslator({
    llmChat: async () => ({ text: '["only one"]', stopReason: 'stop' }),
  });
  await assert.rejects(
    badTranslator.translatePageStringsWithLLM({ model: 'mock' }, ['设置', '提交'], 'en'),
    /模型未返回数量匹配的翻译数组/,
  );
});

test('crawled results that are already Chinese skip free translation', async () => {
  const translator = createTranslator({
    llmChat: async () => { throw new Error('should not call LLM'); },
  });
  const problem = {
    id: 9001,
    title: '两数之和',
    description: '给定两个整数，输出它们的和。',
    input_format: '一行两个整数',
    output_format: '一个整数',
    constraints: '|a|, |b| <= 10^9',
    tests: [{ input: '1 2', output: '3' }],
  };
  const progress = [];
  const result = await translator.translateCrawledResultToChinese(problem, (...args) => progress.push(args));
  assert.deepEqual(result, problem);
  assert.equal(progress.length, 1);
  assert.equal(progress[0][0], 1);
  assert.equal(progress[0][1], 1);
  assert.equal(progress[0][2].title, '两数之和');

  const batch = { contestName: 'Test', problems: [problem] };
  const localized = await translator.translateCrawledResultToChinese(batch);
  assert.deepEqual(localized, batch);
});
