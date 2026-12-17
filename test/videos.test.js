'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');

const { startApplication } = require('../src/server/app');
const { createVideoLibrary, parseRangeHeader, sanitizeBaseName } = require('../src/server/services/videos');

const SAMPLE_BYTES = Buffer.from('fake-mp4-video-bytes-0123456789');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseRangeHeader handles full, open, bounded, suffix and invalid ranges', () => {
  assert.deepEqual(parseRangeHeader(undefined, 10), { start: 0, end: 9, partial: false });
  assert.deepEqual(parseRangeHeader('bytes=0-3', 10), { start: 0, end: 3, partial: true });
  assert.deepEqual(parseRangeHeader('bytes=5-', 10), { start: 5, end: 9, partial: true });
  assert.deepEqual(parseRangeHeader('bytes=-4', 10), { start: 6, end: 9, partial: true });
  assert.deepEqual(parseRangeHeader('bytes=0-999', 10), { start: 0, end: 9, partial: true });
  assert.equal(parseRangeHeader('bytes=10-12', 10), null);
  assert.equal(parseRangeHeader('bytes=5-2', 10), null);
  assert.equal(parseRangeHeader('bytes=0-1,4-5', 10), null);
  assert.equal(parseRangeHeader('items=0-1', 10), null);
  assert.equal(parseRangeHeader('bytes=-', 10), null);
  assert.equal(sanitizeBaseName('..\\..\\视频.mp4'), '视频.mp4');
});

test('video library stores uploads, updates metadata and removes files', async () => {
  const dataDir = tempDir('att-videos-');
  try {
    const library = createVideoLibrary({ dataDir, logger: { warn() {}, error() {} }, maxBytes: 1024 });
    const meta = await library.importStream({ fileName: '算法讲解.mp4', stream: Readable.from([SAMPLE_BYTES]) });
    assert.equal(meta.format, 'mp4');
    assert.equal(meta.mime, 'video/mp4');
    assert.equal(meta.title, '算法讲解');
    assert.equal(meta.size, SAMPLE_BYTES.length);
    assert.equal(meta.duration, 0);
    assert.deepEqual(
      library.list().map((video) => video.id),
      [meta.id],
    );

    const updated = library.update(meta.id, { duration: 125.4, title: '算法讲解（一）' });
    assert.equal(updated.duration, 125.4);
    assert.equal(updated.title, '算法讲解（一）');
    assert.equal(library.get(meta.id).title, '算法讲解（一）');

    const info = library.fileInfo(meta.id);
    assert.ok(fs.existsSync(info.filePath));
    assert.equal(info.mime, 'video/mp4');
    assert.deepEqual(fs.readFileSync(info.filePath), SAMPLE_BYTES);

    await assert.rejects(
      library.importStream({ fileName: 'doc.pdf', stream: Readable.from([SAMPLE_BYTES]) }),
      /仅支持导入/,
    );
    await assert.rejects(library.importStream({ fileName: 'empty.mp4', stream: Readable.from([]) }), /内容为空/);
    await assert.rejects(
      library.importStream({ fileName: 'big.mp4', stream: Readable.from([Buffer.alloc(2048)]) }),
      /超过/,
    );
    assert.equal(library.list().length, 1);

    library.remove(meta.id);
    assert.deepEqual(library.list(), []);
    assert.equal(fs.existsSync(info.filePath), false);
    assert.throws(() => library.get(meta.id), /不存在/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('video HTTP API supports upload, Range streaming, HEAD, PATCH and delete', async () => {
  const dataDir = tempDir('att-videos-http-');
  const application = await startApplication({
    dataDir,
    host: '127.0.0.1',
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.resolve(__dirname, '..', 'public'),
    tmpDir: path.join(dataDir, 'tmp'),
    wsPort: 0,
  });
  const base = application.urls.http;
  try {
    const listRes = await fetch(`${base}/api/videos`);
    assert.equal(listRes.status, 200);
    assert.deepEqual(await listRes.json(), { ok: true, videos: [] });

    const uploadRes = await fetch(`${base}/api/videos?name=${encodeURIComponent('讲课录像.webm')}`, {
      method: 'POST',
      body: SAMPLE_BYTES,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()).video;
    assert.equal(uploaded.format, 'webm');
    assert.equal(uploaded.mime, 'video/webm');
    assert.equal(uploaded.size, SAMPLE_BYTES.length);
    assert.equal(uploaded.title, '讲课录像');

    const badType = await fetch(`${base}/api/videos?name=notes.txt`, { method: 'POST', body: 'x' });
    assert.equal(badType.status, 415);

    const list2 = await (await fetch(`${base}/api/videos`)).json();
    assert.equal(list2.videos.length, 1);

    const metaRes = await fetch(`${base}/api/videos/${uploaded.id}`);
    assert.equal(metaRes.status, 200);
    assert.equal((await metaRes.json()).video.id, uploaded.id);

    const patchRes = await fetch(`${base}/api/videos/${uploaded.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration: 42.5 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).video.duration, 42.5);

    const fullRes = await fetch(`${base}/api/videos/${uploaded.id}/stream`);
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers.get('content-type'), 'video/webm');
    assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(fullRes.headers.get('content-length'), String(SAMPLE_BYTES.length));
    assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), SAMPLE_BYTES);

    const rangeRes = await fetch(`${base}/api/videos/${uploaded.id}/stream`, { headers: { Range: 'bytes=5-14' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), `bytes 5-14/${SAMPLE_BYTES.length}`);
    assert.equal(rangeRes.headers.get('content-length'), '10');
    assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), SAMPLE_BYTES.subarray(5, 15));

    const suffixRes = await fetch(`${base}/api/videos/${uploaded.id}/stream`, { headers: { Range: 'bytes=-4' } });
    assert.equal(suffixRes.status, 206);
    assert.deepEqual(Buffer.from(await suffixRes.arrayBuffer()), SAMPLE_BYTES.subarray(-4));

    const badRange = await fetch(`${base}/api/videos/${uploaded.id}/stream`, { headers: { Range: 'bytes=999-1000' } });
    assert.equal(badRange.status, 416);
    assert.equal(badRange.headers.get('content-range'), `bytes */${SAMPLE_BYTES.length}`);

    const headRes = await fetch(`${base}/api/videos/${uploaded.id}/stream`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-length'), String(SAMPLE_BYTES.length));
    assert.equal((await headRes.text()).length, 0);

    const headList = await fetch(`${base}/api/videos`, { method: 'HEAD' });
    assert.equal(headList.status, 200);
    assert.equal((await headList.text()).length, 0);

    const delRes = await fetch(`${base}/api/videos/${uploaded.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal((await fetch(`${base}/api/videos/${uploaded.id}`)).status, 404);
    assert.equal((await (await fetch(`${base}/api/videos`)).json()).videos.length, 0);
  } finally {
    await application.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
