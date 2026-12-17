'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { startApplication } = require('../src/server/app');
const llm = require('../src/server/services/llm');
const {
  StudyQuizError,
  buildQuizMessages,
  createStudyQuizService,
  extractEbookMaterial,
  extractPdfPageTextsFromChapters,
  extractVideoMaterial,
  htmlToText,
  parseQuizResponse,
} = require('../src/server/services/study-quiz');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('extractEbookMaterial handles text chapters, PDF text layers and legacy PDF fallback', () => {
  const textBook = {
    meta: { title: '算法笔记', format: 'epub' },
    chapters: [
      { title: '第一章 基础', html: '<h1>复杂度</h1><p>时间复杂度描述增长趋势。</p>' },
      { title: '第二章 排序', html: '<p>快速排序平均复杂度为 O(n log n)。</p>' },
      { title: '第三章 图论', html: '<p>最短路算法。</p>' },
    ],
  };
  const range = extractEbookMaterial(textBook, { chapterStart: 2, chapterEnd: 2 });
  assert.equal(range.label, '《算法笔记》第 2 章');
  assert.match(range.text, /快速排序/);
  assert.doesNotMatch(range.text, /时间复杂度描述/);
  assert.equal(range.meta.total, 3);
  assert.throws(() => extractEbookMaterial(textBook, { chapterStart: 3, chapterEnd: 2 }), /起始章节不能大于结束章节/);
  assert.throws(() => extractEbookMaterial(textBook, { chapterStart: 1, chapterEnd: 9 }), /章节范围需在 1–3/);

  const pdfBook = {
    meta: { title: 'PDF 讲义', format: 'pdf', pageCount: 3 },
    chapters: [{ title: '第 1 页', html: '<div class="pdf-page" data-page="1"><img src="/x.png"></div>' }],
    textPages: ['第一页：定义', '第二页：定理与证明', '第三页：例题'],
  };
  const pages = extractEbookMaterial(pdfBook, { pageStart: 2, pageEnd: 3 });
  assert.equal(pages.label, '《PDF 讲义》第 2–3 页');
  assert.match(pages.text, /\[第 2 页\]\n第二页：定理与证明/);
  assert.match(pages.text, /\[第 3 页\]\n第三页：例题/);
  assert.doesNotMatch(pages.text, /第一页/);
  assert.throws(() => extractEbookMaterial(pdfBook, { pageStart: 1, pageEnd: 4 }), /页码范围需在 1–3/);

  const legacyTextPdf = {
    meta: { title: '旧文字 PDF', format: 'pdf', pageCount: 2 },
    chapters: [
      {
        title: '第 1 页',
        html: '<div class="pdf-page pdf-page-text" data-page="1"><div class="pdf-page-note">第 1 页 · 本页以文字方式显示</div><p>旧版文字一</p></div><div class="pdf-page pdf-page-text" data-page="2"><div class="pdf-page-note">第 2 页 · 本页以文字方式显示</div><p>旧版文字二</p></div>',
      },
    ],
  };
  const legacyPages = extractPdfPageTextsFromChapters(legacyTextPdf.chapters);
  assert.deepEqual(legacyPages, ['旧版文字一', '旧版文字二']);
  assert.equal(extractEbookMaterial(legacyTextPdf, { pageStart: 2, pageEnd: 2 }).text, '[第 2 页]\n旧版文字二');

  // 文字模式 PDF（无 .pdf-page 分页视图）：阅读器按章节选择，服务端应回退为章节提取
  const textModePdf = {
    meta: { title: '文字版 PDF', format: 'pdf', pageCount: 4 },
    chapters: [
      { title: '第 1 页', html: '<p>文字模式第一页内容。</p>' },
      { title: '第 2–3 页', html: '<p>文字模式第二页与第三页内容。</p>' },
      { title: '第 4 页', html: '<p>文字模式第四页内容。</p>' },
    ],
  };
  const textModeRange = extractEbookMaterial(textModePdf, { chapterStart: 2, chapterEnd: 2 });
  assert.equal(textModeRange.label, '《文字版 PDF》第 2 章');
  assert.match(textModeRange.text, /文字模式第二页与第三页内容/);
  assert.doesNotMatch(textModeRange.text, /文字模式第一页内容/);
  assert.equal(textModeRange.meta.unit, 'chapter');
  assert.throws(() => extractEbookMaterial(textModePdf, { chapterStart: 1, chapterEnd: 4 }), /章节范围需在 1–3/);
  assert.throws(() => extractEbookMaterial(textModePdf, {}), /页码范围/);

  const imageOnlyPdf = {
    meta: { title: '扫描版', format: 'pdf', pageCount: 2 },
    chapters: [
      { title: '第 1 页', html: '<div class="pdf-page" data-page="1"><img src="/a.png"></div>' },
      { title: '第 2 页', html: '<div class="pdf-page" data-page="2"><img src="/b.png"></div>' },
    ],
  };
  assert.throws(() => extractEbookMaterial(imageOnlyPdf, { pageStart: 1, pageEnd: 1 }), /没有可提取的文字/);

  const longBook = {
    meta: { title: '长书', format: 'txt' },
    chapters: [{ title: '正文', html: `<p>${'算法'.repeat(9000)}</p>` }],
  };
  const longRange = extractEbookMaterial(longBook, { chapterStart: 1, chapterEnd: 1 });
  assert.equal(longRange.meta.truncated, true);
  assert.ok(longRange.text.length <= 10080);
  assert.match(longRange.text, /材料较长/);
});

test('extractVideoMaterial validates ranges, notes and frames', () => {
  const material = extractVideoMaterial({
    videoTitle: '树状数组讲解',
    timeStart: 10,
    timeEnd: 130,
    notes: '  树状数组用 lowbit 维护前缀和。 ',
    frames: [
      { time: 12, mime: 'image/jpeg', data: 'data:image/jpeg;base64,QUJD' },
      { time: 60, mime: 'image/png', data: 'REVG' },
    ],
  });
  assert.equal(material.title, '树状数组讲解');
  assert.equal(material.label, '视频《树状数组讲解》00:10–02:10');
  assert.equal(material.frames.length, 2);
  assert.equal(material.frames[0].data, 'QUJD');
  assert.equal(material.frames[1].mime, 'image/png');
  assert.equal(material.meta.frameCount, 2);

  assert.throws(() => extractVideoMaterial({ videoTitle: 'x', timeStart: 10, timeEnd: 5 }), /时间段无效/);
  assert.throws(
    () => extractVideoMaterial({ videoTitle: 'x', timeStart: 0, timeEnd: 10 }),
    /至少抽取视频画面|补充文字/,
  );
  assert.throws(
    () => extractVideoMaterial({ videoTitle: 'x', timeStart: 0, timeEnd: 10, frames: [{ data: '***' }] }),
    /base64/,
  );
  assert.throws(
    () =>
      extractVideoMaterial({
        videoTitle: 'x',
        timeStart: 0,
        timeEnd: 10,
        frames: [{ mime: 'image/gif', data: 'QUJD' }],
      }),
    /JPEG/,
  );
  const notesOnly = extractVideoMaterial({ title: '只文字', timeStart: 0, timeEnd: 30, notes: '字幕内容' });
  assert.equal(notesOnly.frames.length, 0);
  assert.deepEqual(notesOnly.meta, { frameCount: 0, notesLength: 4, notesTruncated: false });
});

test('buildQuizMessages and LLM multimodal conversion build valid protocol payloads', () => {
  const messages = buildQuizMessages({
    kind: 'video',
    count: 3,
    title: '线段树',
    label: '视频《线段树》00:00–01:00',
    notes: '区间修改',
    frames: [{ time: 5, mime: 'image/jpeg', data: 'QUJD' }],
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].role, 'user');
  const blocks = messages[0].content;
  assert.ok(blocks.some((block) => block.type === 'text' && block.text.includes('生成 3 道')));
  assert.ok(blocks.some((block) => block.type === 'text' && block.text.includes('00:05')));
  assert.ok(blocks.some((block) => block.type === 'image' && block.data === 'QUJD'));

  const chat = llm.convertMessages('chat/completions', messages);
  assert.deepEqual(chat[0].content[chat[0].content.length - 1], {
    type: 'image_url',
    image_url: { url: 'data:image/jpeg;base64,QUJD' },
  });
  const anthropic = llm.convertMessages('messages', messages);
  assert.deepEqual(anthropic[0].content[anthropic[0].content.length - 1], {
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' },
  });
  const responses = llm.convertMessages('responses', messages);
  assert.deepEqual(responses[0].content[responses[0].content.length - 1], {
    type: 'input_image',
    image_url: 'data:image/jpeg;base64,QUJD',
  });
  // 纯字符串消息保持原样
  const plain = llm.convertMessages('chat/completions', [{ role: 'user', content: 'hello' }]);
  assert.equal(plain[0].content, 'hello');
});

test('parseQuizResponse accepts fenced objects, arrays, dedupes and rejects invalid output', () => {
  const questions = parseQuizResponse(
    '```json\n{"questions":[{"question":"什么是前缀和？","answer":"用于快速求区间和。","hint":"预处理"},{"question":"什么是前缀和？","answer":"重复"},{"question":"复杂度？","answer":"O(1)"}]}\n```',
    5,
  );
  assert.equal(questions.length, 2);
  assert.equal(questions[0].hint, '预处理');
  assert.equal(questions[1].hint, '');
  const arrayResult = parseQuizResponse('说明文字 [{"q":"Q1","a":"A1"}] 结束', 1);
  assert.deepEqual(arrayResult, [{ question: 'Q1', answer: 'A1', hint: '' }]);
  assert.throws(() => parseQuizResponse('没有题目', 5), /无法解析/);
  assert.throws(() => parseQuizResponse('{"questions":[{"question":"缺答案"}]}', 5), /无法解析/);
  assert.throws(() => parseQuizResponse(undefined, 5), /无法解析/);
});

test('study quiz service validates config, calls llmChat and wraps failures', async () => {
  let received = null;
  const service = createStudyQuizService({
    llmChat: async (config, messages, maxTokens) => {
      received = { config, messages, maxTokens };
      return {
        text: '```json\n{"questions":[{"question":"问题一","answer":"答案一"},{"question":"问题二","answer":"答案二","hint":"提示"}]}\n```',
      };
    },
  });
  const okConfig = {
    provider: 'openai',
    apiKey: 'sk-test',
    baseUrl: 'https://example.com/v1',
    model: 'mock',
    temperature: 0.2,
  };
  const result = await service.generate({
    kind: 'ebook',
    title: '书',
    label: '《书》第 1 章',
    text: '材料正文',
    count: 2,
    llmConfig: okConfig,
    meta: { truncated: false },
  });
  assert.equal(result.questions.length, 2);
  assert.equal(result.label, '《书》第 1 章');
  assert.equal(received.config.apiKey, 'sk-test');
  assert.equal(received.maxTokens, 2048);
  assert.match(received.messages[0].content[0].text, /材料正文/);

  await assert.rejects(
    service.generate({
      kind: 'ebook',
      text: 'x',
      llmConfig: { provider: 'openai', apiKey: '', baseUrl: 'https://example.com/v1', model: 'mock' },
    }),
    (error) => error instanceof StudyQuizError && error.statusCode === 400 && /API Key/.test(error.message),
  );
  await assert.rejects(
    service.generate({ kind: 'ebook', text: 'x', llmConfig: { ...okConfig, model: '' } }),
    (error) => error instanceof StudyQuizError && error.statusCode === 400 && /模型 ID/.test(error.message),
  );

  const failing = createStudyQuizService({
    llmChat: async () => {
      throw new Error('HTTP 401 · bad key');
    },
  });
  await assert.rejects(
    failing.generate({ kind: 'ebook', text: 'x', llmConfig: okConfig }),
    (error) => error instanceof StudyQuizError && error.statusCode === 502 && /AI 生成失败/.test(error.message),
  );
});

test('study quiz HTTP API extracts ebook range, accepts video frames/notes and validates errors', async () => {
  const dataDir = tempDir('att-study-quiz-');
  let captured = null;
  const application = await startApplication({
    dataDir,
    host: '127.0.0.1',
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.resolve(__dirname, '..', 'public'),
    tmpDir: path.join(dataDir, 'tmp'),
    wsPort: 0,
    llmChat: async (config, messages) => {
      captured = { config, messages };
      return {
        text: JSON.stringify({
          questions: [
            { question: '第一章讲了什么？', answer: '算法复杂度。', hint: '增长趋势' },
            { question: '排序复杂度？', answer: 'O(n log n)。' },
          ],
        }),
      };
    },
  });
  const base = application.urls.http;
  const llmConfig = {
    provider: 'openai',
    apiKey: 'sk-test',
    baseUrl: 'https://example.com/v1',
    model: 'mock-model',
    temperature: 0.2,
  };
  try {
    const bookText =
      '第一章 基础\n复杂度描述算法随输入规模增长的趋势。\n\n第二章 排序\n快速排序平均复杂度 O(n log n)。\n';
    const upload = await fetch(`${base}/api/ebooks?name=${encodeURIComponent('笔记.txt')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from(bookText, 'utf8'),
    });
    const uploaded = await upload.json();
    assert.equal(upload.status, 201);
    const ebookId = uploaded.ebook.id;

    const ebookQuiz = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'ebook', ebookId, chapterStart: 1, chapterEnd: 1, count: 2, llmConfig }),
    });
    const ebookData = await ebookQuiz.json();
    assert.equal(ebookQuiz.status, 200);
    assert.equal(ebookData.ok, true);
    assert.equal(ebookData.questions.length, 2);
    assert.match(ebookData.label, /第 1 章/);
    assert.equal(captured.config.apiKey, 'sk-test');
    assert.match(captured.messages[0].content[0].text, /复杂度描述算法/);
    assert.doesNotMatch(captured.messages[0].content[0].text, /快速排序/);

    const videoQuiz = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'video',
        videoTitle: '树状数组',
        timeStart: 0,
        timeEnd: 90,
        notes: 'lowbit 取最低位 1',
        frames: [{ time: 5, mime: 'image/jpeg', data: 'QUJD' }],
        count: 3,
        llmConfig,
      }),
    });
    const videoData = await videoQuiz.json();
    assert.equal(videoQuiz.status, 200);
    assert.equal(videoData.ok, true);
    assert.match(videoData.label, /树状数组/);
    assert.equal(captured.messages[0].content.filter((block) => block.type === 'image').length, 1);

    const badKind = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'pdf' }),
    });
    assert.equal(badKind.status, 400);

    const badRange = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'ebook', ebookId, chapterStart: 2, chapterEnd: 1, count: 5, llmConfig }),
    });
    assert.equal(badRange.status, 400);
    assert.match((await badRange.json()).error, /章节范围/);

    const missingKey = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'ebook',
        ebookId,
        chapterStart: 1,
        chapterEnd: 1,
        count: 5,
        llmConfig: { ...llmConfig, apiKey: '' },
      }),
    });
    assert.equal(missingKey.status, 400);
    assert.match((await missingKey.json()).error, /API Key/);

    const noVideoMaterial = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'video', videoTitle: '空', timeStart: 0, timeEnd: 30, count: 5, llmConfig }),
    });
    assert.equal(noVideoMaterial.status, 400);

    const unknownBook = await fetch(`${base}/api/study-quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'ebook',
        ebookId: 'abcdef0123456789',
        chapterStart: 1,
        chapterEnd: 1,
        count: 5,
        llmConfig,
      }),
    });
    assert.equal(unknownBook.status, 404);

    const wrongMethod = await fetch(`${base}/api/study-quiz`, { method: 'GET' });
    assert.equal(wrongMethod.status, 405);
  } finally {
    await application.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('htmlToText strips HTML blocks into readable text', () => {
  assert.equal(htmlToText('<h2>标题</h2><p>第一段 &amp; 公式</p><div>第二段</div>'), '标题\n第一段 & 公式\n第二段');
});
