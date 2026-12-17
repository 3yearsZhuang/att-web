'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_TITLE_LENGTH = 160;
const ID_PATTERN = /^[a-z0-9]{8,32}$/;

const VIDEO_FORMATS = new Map([
  ['.mp4', { ext: 'mp4', mime: 'video/mp4' }],
  ['.m4v', { ext: 'mp4', mime: 'video/mp4' }],
  ['.webm', { ext: 'webm', mime: 'video/webm' }],
  ['.ogv', { ext: 'ogv', mime: 'video/ogg' }],
  ['.ogg', { ext: 'ogv', mime: 'video/ogg' }],
  ['.mov', { ext: 'mov', mime: 'video/quicktime' }],
]);
const MIME_BY_FORMAT = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
};

class VideoError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'VideoError';
    this.statusCode = statusCode;
  }
}

function sanitizeBaseName(fileName) {
  const base = path.basename(String(fileName || '未命名视频').replace(/[\\/]+/g, '/'));
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .trim()
    .slice(0, 200);
  return cleaned || '未命名视频';
}

/**
 * 解析单段 Range 请求头。返回 { start, end, partial }，无效或越界时返回 null。
 */
function parseRangeHeader(header, size) {
  if (!Number.isFinite(size) || size <= 0) return null;
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  let start;
  let end;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
    if (start > end || start >= size) return null;
    end = Math.min(end, size - 1);
  }
  return { start, end, partial: true };
}

function normalizeMeta(item) {
  const format = MIME_BY_FORMAT[item.format] ? item.format : null;
  if (!item || !ID_PATTERN.test(String(item.id || '')) || !format) return null;
  const size = Number(item.size);
  const duration = Number(item.duration);
  return {
    id: item.id,
    title:
      String(item.title || item.fileName || '未命名视频')
        .trim()
        .slice(0, MAX_TITLE_LENGTH) || '未命名视频',
    fileName: String(item.fileName || `${item.id}.${format}`).slice(0, 200),
    format,
    mime: MIME_BY_FORMAT[format],
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
  };
}

function createVideoLibrary({ dataDir, logger = console, maxBytes = MAX_VIDEO_BYTES } = {}) {
  if (!dataDir) throw new Error('createVideoLibrary requires dataDir');
  const rootDir = path.join(path.resolve(dataDir), 'videos');
  const indexFile = path.join(rootDir, 'index.json');
  const limitBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : MAX_VIDEO_BYTES;

  function ensureRoot() {
    fs.mkdirSync(rootDir, { recursive: true });
  }

  function atomicWrite(filePath, content) {
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content);
    fs.renameSync(tempPath, filePath);
  }

  function videoPath(meta) {
    return path.join(rootDir, `${meta.id}.${meta.format}`);
  }

  function rebuildIndex() {
    const rebuilt = [];
    let names = [];
    try {
      names = fs.readdirSync(rootDir);
    } catch {
      return rebuilt;
    }
    for (const name of names) {
      const match = /^([a-z0-9]{8,32})\.(mp4|webm|ogv|mov)$/.exec(name);
      if (!match) continue;
      try {
        const stats = fs.statSync(path.join(rootDir, name));
        if (!stats.isFile()) continue;
        rebuilt.push({
          id: match[1],
          title: name,
          fileName: name,
          format: match[2],
          mime: MIME_BY_FORMAT[match[2]],
          size: stats.size,
          duration: 0,
          createdAt: stats.mtime.toISOString(),
        });
      } catch {
        // 跳过无法读取的文件
      }
    }
    rebuilt.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return rebuilt;
  }

  function readIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeMeta).filter(Boolean);
      }
    } catch {
      // 索引缺失或损坏时按目录中的视频文件重建
    }
    return rebuildIndex();
  }

  function saveIndex(list) {
    ensureRoot();
    atomicWrite(indexFile, JSON.stringify(list, null, 2));
  }

  function list() {
    ensureRoot();
    const index = readIndex();
    const existing = index.filter((item) => fs.existsSync(videoPath(item)));
    if (existing.length !== index.length) {
      try {
        saveIndex(existing);
      } catch {
        /* ignore */
      }
    }
    return existing.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  function findEntry(id) {
    if (!ID_PATTERN.test(String(id || ''))) throw new VideoError('视频不存在', 404);
    const index = readIndex();
    const meta = index.find((item) => item.id === id);
    if (!meta || !fs.existsSync(videoPath(meta))) throw new VideoError('视频不存在', 404);
    return { meta, index };
  }

  function get(id) {
    return findEntry(id).meta;
  }

  function fileInfo(id) {
    const { meta } = findEntry(id);
    return { meta, filePath: videoPath(meta), mime: meta.mime || MIME_BY_FORMAT[meta.format] };
  }

  function importStream({ fileName, stream }) {
    const baseName = sanitizeBaseName(fileName);
    const extension = path.extname(baseName).toLowerCase();
    const format = VIDEO_FORMATS.get(extension);
    if (!format) {
      return Promise.reject(new VideoError('仅支持导入 MP4、WebM、OGV、MOV 视频', 415));
    }
    if (!stream || typeof stream.on !== 'function') {
      return Promise.reject(new VideoError('上传内容为空', 400));
    }
    ensureRoot();
    const id = crypto.randomBytes(8).toString('hex');
    const tempPath = path.join(rootDir, `.upload-${id}.tmp`);
    const finalPath = path.join(rootDir, `${id}.${format.ext}`);
    const fallbackTitle = baseName.slice(0, Math.max(1, baseName.length - extension.length)).trim() || '未命名视频';
    const limitLabel =
      limitBytes >= 1024 * 1024 * 1024
        ? `${Math.round(limitBytes / (1024 * 1024 * 1024))}GB`
        : `${Math.round(limitBytes / (1024 * 1024))}MB`;
    const cleanup = () => {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        /* ignore */
      }
    };

    return new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tempPath);
      let size = 0;
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        stream.removeListener('data', onData);
        stream.removeListener('end', onEnd);
        stream.removeListener('error', onError);
        stream.removeListener('aborted', onAborted);
        try {
          out.destroy();
        } catch {
          /* ignore */
        }
        cleanup();
        reject(error);
      };
      const onData = (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > limitBytes) {
          // 不再写入磁盘；继续消费剩余数据，避免直接断开连接导致客户端拿不到 413
          fail(new VideoError(`视频文件超过 ${limitLabel} 上限`, 413));
          stream.resume();
          return;
        }
        if (!out.write(chunk)) {
          stream.pause();
          out.once('drain', () => {
            if (!settled) stream.resume();
          });
        }
      };
      const onEnd = () => {
        if (settled) return;
        out.end(() => {
          if (settled) return;
          settled = true;
          resolve(size);
        });
      };
      const onError = () => fail(new VideoError('上传视频失败，请重试', 500));
      const onAborted = () => fail(new VideoError('上传已中断', 400));
      out.on('error', () => fail(new VideoError('保存视频失败，请检查磁盘空间', 500)));
      stream.on('data', onData);
      stream.on('end', onEnd);
      stream.on('error', onError);
      stream.on('aborted', onAborted);
    }).then((finalSize) => {
      if (!finalSize) {
        cleanup();
        throw new VideoError('文件内容为空', 400);
      }
      const meta = {
        id,
        title: fallbackTitle.slice(0, MAX_TITLE_LENGTH),
        fileName: baseName,
        format: format.ext,
        mime: format.mime,
        size: finalSize,
        duration: 0,
        createdAt: new Date().toISOString(),
      };
      try {
        fs.renameSync(tempPath, finalPath);
        const index = readIndex().filter((item) => item.id !== id);
        index.unshift(meta);
        saveIndex(index);
      } catch (error) {
        cleanup();
        try {
          fs.rmSync(finalPath, { force: true });
        } catch {
          /* ignore */
        }
        logger.error?.('[videos] 保存失败', error?.message || error);
        throw new VideoError('保存视频失败，请检查磁盘空间', 500);
      }
      return meta;
    });
  }

  function update(id, patch = {}) {
    const { meta, index } = findEntry(id);
    let changed = false;
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'title')) {
      const title = String(patch.title || '').trim();
      if (!title) throw new VideoError('视频标题不能为空', 400);
      meta.title = title.slice(0, MAX_TITLE_LENGTH);
      changed = true;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'duration')) {
      const duration = Number(patch.duration);
      if (!Number.isFinite(duration) || duration < 0 || duration > 7 * 86400) {
        throw new VideoError('视频时长无效', 400);
      }
      meta.duration = Math.round(duration * 100) / 100;
      changed = true;
    }
    if (changed) {
      saveIndex(index.map((item) => (item.id === id ? meta : item)));
    }
    return meta;
  }

  function remove(id) {
    const { meta, index } = findEntry(id);
    try {
      fs.rmSync(videoPath(meta), { force: true });
    } catch {
      /* ignore */
    }
    saveIndex(index.filter((item) => item.id !== id));
    return { ok: true };
  }

  return {
    directory: rootDir,
    limits: { maxBytes: limitBytes },
    list,
    get,
    fileInfo,
    importStream,
    update,
    remove,
  };
}

module.exports = {
  MAX_VIDEO_BYTES,
  VIDEO_FORMATS,
  VideoError,
  createVideoLibrary,
  parseRangeHeader,
  sanitizeBaseName,
};
