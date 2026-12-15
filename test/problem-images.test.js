'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  createProblemImageCache,
  sniffImageType,
} = require('../src/server/services/problem-images');

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00', 'binary');
const WEBP_BYTES = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

function makeTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'att-images-'));
}

const silentLogger = { info() {}, warn() {}, error() {} };

test('sniffImageType detects supported raster formats and rejects non-images', () => {
  assert.equal(sniffImageType(PNG_BYTES), 'png');
  assert.equal(sniffImageType(JPG_BYTES), 'jpg');
  assert.equal(sniffImageType(GIF_BYTES), 'gif');
  assert.equal(sniffImageType(WEBP_BYTES), 'webp');
  assert.equal(sniffImageType(Buffer.from('BM123456')), 'bmp');
  assert.equal(sniffImageType(Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01])), 'ico');
  assert.equal(sniffImageType(Buffer.concat([
    Buffer.from([0, 0, 0, 0x1c]),
    Buffer.from('ftypavif'),
  ])), 'avif');
  assert.equal(sniffImageType(Buffer.from('<html>Just a moment...</html>')), null);
  assert.equal(sniffImageType(Buffer.alloc(0)), null);
  assert.equal(sniffImageType(null), null);
});

test('localizeMarkdown downloads images to data/problem-images and rewrites links', async () => {
  const dataDir = makeTempDataDir();
  try {
    const calls = [];
    const cache = createProblemImageCache({
      dataDir,
      logger: silentLogger,
      fetchImpl: async (url) => {
        calls.push(url);
        return { status: 200, data: PNG_BYTES };
      },
    });
    const remote = 'https://espresso.codeforces.com/abc123.png';
    const markdown = `Before\n\n![](${remote})\n\n![](${remote})\n\nAfter`;
    const localized = await cache.localizeMarkdown(markdown);

    const hash = crypto.createHash('sha256').update(remote).digest('hex').slice(0, 32);
    const expectedUrl = `/api/problem-images/${hash}.png`;
    assert.equal(localized, `Before\n\n![](${expectedUrl})\n\n![](${expectedUrl})\n\nAfter`);
    assert.deepEqual(calls, [remote]);
    const saved = path.join(dataDir, 'problem-images', `${hash}.png`);
    assert.deepEqual(fs.readFileSync(saved), PNG_BYTES);

    // 已存在的本地文件不会重复下载，且不残留临时文件
    const secondCalls = [];
    const secondCache = createProblemImageCache({
      dataDir,
      logger: silentLogger,
      fetchImpl: async (url) => {
        secondCalls.push(url);
        return { status: 500, data: Buffer.alloc(0) };
      },
    });
    const again = await secondCache.localizeMarkdown(`![](${remote})`);
    assert.equal(again, `![](${expectedUrl})`);
    assert.deepEqual(secondCalls, []);
    assert.deepEqual(
      fs.readdirSync(path.join(dataDir, 'problem-images')).filter((name) => name.includes('.tmp-')),
      [],
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('localizeMarkdown keeps remote links when download fails or file is not an image', async () => {
  const dataDir = makeTempDataDir();
  try {
    const warnings = [];
    const cache = createProblemImageCache({
      dataDir,
      logger: { ...silentLogger, warn: (message) => warnings.push(message) },
      fetchImpl: async (url) => {
        if (url.includes('not-image')) {
          return { status: 200, data: Buffer.from('<html>blocked</html>') };
        }
        return { status: 404, data: Buffer.alloc(0) };
      },
    });
    const markdown = [
      '![a](https://cdn.example.com/missing.png)',
      '![b](https://cdn.example.com/not-image.png)',
      '![c](/already/local.png)',
    ].join('\n');
    const localized = await cache.localizeMarkdown(markdown);
    assert.equal(localized, markdown);
    assert.equal(warnings.length, 2);
    assert.equal(fs.existsSync(path.join(dataDir, 'problem-images')), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('localizeProblem rewrites images across fields and respects the per-problem limit', async () => {
  const dataDir = makeTempDataDir();
  try {
    const seen = [];
    const cache = createProblemImageCache({
      dataDir,
      logger: silentLogger,
      maxImagesPerProblem: 1,
      fetchImpl: async (url) => {
        seen.push(url);
        return { status: 200, data: url.endsWith('.jpg') ? JPG_BYTES : PNG_BYTES };
      },
    });
    const problem = {
      title: 'Image Problem',
      description: '![](' + 'https://cdn.example.com/one.png' + ')',
      input_format: '![](https://cdn.example.com/two.jpg)',
      output_format: 'plain text',
      tests: [{ input: '1', output: '1' }],
    };
    const localized = await cache.localizeProblem(problem);
    assert.match(localized.description, /^!\[\]\(\/api\/problem-images\/[a-f0-9]{32}\.png\)$/);
    assert.equal(localized.input_format, '![](https://cdn.example.com/two.jpg)');
    assert.equal(localized.output_format, 'plain text');
    assert.deepEqual(localized.tests, problem.tests);
    assert.deepEqual(seen, ['https://cdn.example.com/one.png']);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
