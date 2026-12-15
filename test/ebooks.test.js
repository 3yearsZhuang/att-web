'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const AdmZip = require('adm-zip');

const { startApplication } = require('../src/server/app');
const {
  createEbookLibrary,
  parsePlainOrMarkdown,
  sanitizeHtml,
  splitTextChapters,
} = require('../src/server/services/ebooks');

function buildEpubBuffer() {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip'));
  zip.addFile('META-INF/container.xml', Buffer.from(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`));
  zip.addFile('OEBPS/content.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>算法笔记 EPUB</dc:title>
    <dc:creator>测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="images/pic.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>`));
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>ch1</title><style>body{color:red}</style></head>
<body>
  <h1>第一章 基础</h1>
  <p onclick="alert(1)">正文内容 <strong>重点</strong></p>
  <script>alert('xss')</script>
  <img src="images/pic.png" alt="示意图" onerror="alert(2)"/>
  <a href="javascript:alert(3)">坏链接</a>
  <a href="https://example.com/doc">好链接</a>
</body></html>`));
  zip.addFile('OEBPS/text/ch2.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>第二章 进阶</h2><p>第二章内容</p></body></html>`));
  zip.addFile('OEBPS/images/pic.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]));
  return zip.toBuffer();
}

test('splitTextChapters splits Chinese chapter headings', () => {
  const chapters = splitTextChapters('前言内容\n\n第一章 开始\n正文一\n\n第二章 继续\n正文二');
  assert.equal(chapters.length, 3);
  assert.equal(chapters[1].title, '第一章 开始');
  assert.match(chapters[1].lines.join('\n'), /正文一/);
  assert.equal(chapters[2].title, '第二章 继续');
});

test('sanitizeHtml removes scripts, event handlers and unsafe links while keeping safe content', () => {
  const html = sanitizeHtml(
    '<h1>标题</h1><script>alert(1)</script><p onclick="x()">内容<img src="https://evil/x.png" onerror="y()"></p>' +
    '<a href="javascript:alert(1)">bad</a><a href="https://example.com">good</a>',
    { resolveImage: () => '/api/ebooks/abcdef12/assets/a.png' },
  );
  assert.match(html, /<h1>标题<\/h1>/);
  assert.doesNotMatch(html, /script|onclick|onerror|javascript:/i);
  assert.match(html, /src="\/api\/ebooks\/abcdef12\/assets\/a\.png"/);
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.match(html, /target="_blank"/);
});

test('parsePlainOrMarkdown renders markdown and escapes raw HTML', () => {
  const parsed = parsePlainOrMarkdown('md', Buffer.from('# 第一章\n\n**加粗** <script>alert(1)</script>\n\n## 第二章\n\n内容'));
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[0].title, '第一章');
  assert.match(parsed.chapters[0].html, /<strong>加粗<\/strong>/);
  assert.doesNotMatch(parsed.chapters[0].html, /<script>/);
  assert.match(parsed.chapters[0].html, /&lt;script&gt;/);
});

test('ebook library imports TXT, lists, reads and removes books', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-ebooks-'));
  try {
    const library = createEbookLibrary({ dataDir, logger: { warn() {}, error() {} } });
    assert.deepEqual(library.list(), []);
    const meta = library.importFile({
      fileName: '我的笔记.txt',
      buffer: Buffer.from('第一章 开始\n第一段内容\n\n第二章 继续\n第二段内容', 'utf8'),
    });
    assert.equal(meta.format, 'txt');
    assert.equal(meta.title, '我的笔记');
    assert.equal(meta.chapterCount, 2);
    assert.equal(library.list().length, 1);
    const book = library.get(meta.id);
    assert.equal(book.chapters.length, 2);
    assert.match(book.chapters[0].html, /第一段内容/);
    assert.equal(library.assetFilePath(meta.id, '../../problems.json'), null);
    assert.equal(library.assetFilePath('bad-id', 'a.png'), null);
    library.remove(meta.id);
    assert.equal(library.list().length, 0);
    assert.throws(() => library.get(meta.id), /不存在/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ebook library parses EPUB chapters, metadata and local images safely', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-epub-'));
  try {
    const library = createEbookLibrary({ dataDir, logger: { warn() {}, error() {} } });
    const meta = library.importFile({ fileName: 'sample.epub', buffer: buildEpubBuffer() });
    assert.equal(meta.format, 'epub');
    assert.equal(meta.title, '算法笔记 EPUB');
    assert.equal(meta.author, '测试作者');
    assert.equal(meta.chapterCount, 2);

    const book = library.get(meta.id);
    assert.equal(book.chapters[0].title, '第一章 基础');
    assert.equal(book.chapters[1].title, '第二章 进阶');
    assert.doesNotMatch(book.chapters[0].html, /script|onclick|onerror|javascript:/i);
    const imageMatch = /src="(\/api\/ebooks\/[a-z0-9]+\/assets\/[a-f0-9]{32}\.png)"/.exec(book.chapters[0].html);
    assert.ok(imageMatch, 'EPUB image should be rewritten to local asset URL');
    const fileName = imageMatch[1].split('/').pop();
    const assetPath = library.assetFilePath(meta.id, fileName);
    assert.ok(assetPath && fs.existsSync(assetPath));
    assert.deepEqual(fs.readFileSync(assetPath), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]));
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ebook library rejects EPUB entries that would expand beyond the size limit', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-epub-bomb-'));
  try {
    const library = createEbookLibrary({ dataDir, logger: { warn() {}, error() {} } });
    const zip = new AdmZip();
    zip.addFile('huge.txt', Buffer.alloc(65 * 1024 * 1024, 0x61));
    assert.throws(
      () => library.importFile({ fileName: 'bomb.epub', buffer: zip.toBuffer() }),
      /过大/,
    );
    assert.deepEqual(library.list(), []);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('HTTP ebooks API supports upload, list, read, assets and delete', { timeout: 15000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-ebook-http-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));
  const application = await startApplication({
    dataDir: dataDirectory,
    host: '127.0.0.1',
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.join(root, 'public'),
    tmpDir: path.join(dataDirectory, 'tmp'),
    wsPort: 0,
  });
  try {
    const base = application.urls.http;
    const empty = await (await fetch(`${base}/api/ebooks`)).json();
    assert.equal(empty.ok, true);
    assert.deepEqual(empty.ebooks, []);

    const upload = await fetch(`${base}/api/ebooks?name=${encodeURIComponent('算法笔记.md')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: '# 第一章\n\n内容 **重点**',
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    assert.equal(uploaded.ok, true);
    const id = uploaded.ebook.id;
    assert.equal(uploaded.ebook.chapterCount, 1);

    const list = await (await fetch(`${base}/api/ebooks`)).json();
    assert.equal(list.ebooks.length, 1);
    assert.equal(list.ebooks[0].id, id);

    const headList = await fetch(`${base}/api/ebooks`, { method: 'HEAD' });
    assert.equal(headList.status, 200);
    assert.ok(Number(headList.headers.get('content-length')) > 0);
    assert.equal(await headList.text(), '');

    const headBook = await fetch(`${base}/api/ebooks/${id}`, { method: 'HEAD' });
    assert.equal(headBook.status, 200);
    assert.equal(await headBook.text(), '');

    const content = await (await fetch(`${base}/api/ebooks/${id}`)).json();
    assert.equal(content.ok, true);
    assert.match(content.chapters[0].html, /<strong>重点<\/strong>/);

    const epubUpload = await fetch(`${base}/api/ebooks?name=${encodeURIComponent('book.epub')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buildEpubBuffer(),
    });
    assert.equal(epubUpload.status, 201);
    const epubMeta = (await epubUpload.json()).ebook;
    const epubContent = await (await fetch(`${base}/api/ebooks/${epubMeta.id}`)).json();
    const imagePath = /src="(\/api\/ebooks\/[^"]+\.png)"/.exec(epubContent.chapters[0].html)[1];
    const imageResponse = await fetch(`${base}${imagePath}`);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/api/ebooks/${epubMeta.id}/assets/..%2F..%2Fproblems.json`)).status, 404);

    const unsupported = await fetch(`${base}/api/ebooks?name=doc.pdf`, { method: 'POST', body: 'x' });
    assert.equal(unsupported.status, 415);

    const deleted = await fetch(`${base}/api/ebooks/${id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    assert.equal((await fetch(`${base}/api/ebooks/${id}`)).status, 404);

    const problems = await fetch(`${base}/problems.json`);
    assert.equal(problems.status, 200);
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
