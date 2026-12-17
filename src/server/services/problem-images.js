'use strict';

// ===== 题面图片本地缓存 =====
// 爬取带图题目时把题面图片下载到 data/problem-images/，
// 并把 Markdown 中的远程图片地址改写为站内地址 /api/problem-images/<hash>.<ext>。
// 这样断网后题库题面里的图片仍可显示；下载失败则保留原链接，不影响题目入库。

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { fetchBuffer } = require('../utils/http-client');

const ROUTE_PREFIX = '/api/problem-images/';
const HASH_LENGTH = 32;
const IMAGE_FILE_PATTERN = /^[a-f0-9]{32}\.(png|jpg|gif|webp|bmp|ico|avif)$/;
const IMAGE_MARKDOWN_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+("[^"]*"|'[^']*'))?\s*\)/g;
const REMOTE_IMAGE_PATTERN = /^https?:\/\//i;
const PROBLEM_IMAGE_FIELDS = ['description', 'input_format', 'output_format', 'constraints'];
const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_IMAGES_PER_PROBLEM = 30;
const DEFAULT_CONCURRENCY = 4;

const IMAGE_MIME_TYPES = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

// 通过文件头识别图片格式，避免把 HTML 错误页当成图片保存
function sniffImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 2) return null;
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (buffer.length >= 6) {
    const gifHeader = buffer.toString('ascii', 0, 6);
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') return 'gif';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'bmp';
  }
  if (buffer.length >= 4 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return 'ico';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'avif';
  }
  return null;
}

function hashUrl(url) {
  return crypto.createHash('sha256').update(url).digest('hex').slice(0, HASH_LENGTH);
}

function localUrlFor(filename) {
  return `${ROUTE_PREFIX}${filename}`;
}

async function mapWithConcurrency(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

function createProblemImageCache(options = {}) {
  if (!options.dataDir) throw new Error('createProblemImageCache 需要 dataDir');
  const directory = path.resolve(options.dataDir, 'problem-images');
  const fetchImpl = options.fetchImpl || fetchBuffer;
  const timeoutMs = options.timeoutMs || 12000;
  const maxBytes = options.maxBytes || DEFAULT_MAX_IMAGE_BYTES;
  const maxImagesPerProblem = options.maxImagesPerProblem || DEFAULT_MAX_IMAGES_PER_PROBLEM;
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const logger = options.logger || console;

  const knownFiles = new Map();
  const inflight = new Map();
  let indexed = false;
  let indexingPromise = null;

  async function ensureIndexed() {
    if (indexed) return;
    if (!indexingPromise) {
      indexingPromise = fs.promises
        .readdir(directory)
        .then((entries) => {
          for (const name of entries) {
            const match = name.match(/^([a-f0-9]{32})\.(png|jpg|gif|webp|bmp|ico|avif)$/);
            if (match) knownFiles.set(match[1], name);
          }
        })
        .catch((error) => {
          if (error.code !== 'ENOENT') logger.warn?.(`[Image] 读取图片目录失败: ${error.message}`);
        })
        .finally(() => {
          indexed = true;
          indexingPromise = null;
        });
    }
    await indexingPromise;
  }

  async function downloadImage(url) {
    const response = await fetchImpl(url, {
      timeoutMs,
      maxBytes,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: 'https://codeforces.com/',
      },
    });
    if (!response || response.status !== 200) {
      throw new Error(`HTTP ${response?.status ?? 'unknown'}`);
    }
    const buffer = Buffer.isBuffer(response.data) ? response.data : Buffer.from(response.data ?? '');
    if (!buffer.length) throw new Error('响应为空');
    const extension = sniffImageType(buffer);
    if (!extension) throw new Error('响应不是受支持的图片格式');

    await fs.promises.mkdir(directory, { recursive: true });
    const hash = hashUrl(url);
    const filename = `${hash}.${extension}`;
    const target = path.join(directory, filename);
    const temp = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await fs.promises.writeFile(temp, buffer);
      await fs.promises.rename(temp, target);
    } catch (error) {
      await fs.promises.unlink(temp).catch(() => {});
      throw error;
    }
    knownFiles.set(hash, filename);
    return filename;
  }

  // 返回本地地址；下载失败返回 null（调用方保留原始远程链接）
  async function ensureLocal(url) {
    await ensureIndexed();
    const hash = hashUrl(url);
    const existing = knownFiles.get(hash);
    if (existing) return localUrlFor(existing);

    if (!inflight.has(url)) {
      const task = downloadImage(url)
        .catch((error) => {
          logger.warn?.(`[Image] 图片下载失败，保留原链接: ${url}（${error.message}）`);
          return null;
        })
        .finally(() => {
          inflight.delete(url);
        });
      inflight.set(url, task);
    }
    const filename = await inflight.get(url);
    return filename ? localUrlFor(filename) : null;
  }

  function createContext() {
    return { mapping: new Map(), remaining: maxImagesPerProblem };
  }

  async function applyMarkdown(markdown, context) {
    const source = String(markdown ?? '');
    if (!source.includes('![')) return source;
    const matches = [...source.matchAll(IMAGE_MARKDOWN_PATTERN)];
    if (!matches.length) return source;

    const pending = [];
    const seen = new Set();
    for (const match of matches) {
      const url = match[2];
      if (!REMOTE_IMAGE_PATTERN.test(url) || seen.has(url) || context.mapping.has(url)) continue;
      seen.add(url);
      pending.push(url);
    }
    await mapWithConcurrency(pending, concurrency, async (url) => {
      if (context.remaining <= 0) {
        context.mapping.set(url, null);
        return;
      }
      context.remaining -= 1;
      context.mapping.set(url, await ensureLocal(url));
    });

    let output = '';
    let cursor = 0;
    for (const match of matches) {
      const local = context.mapping.get(match[2]);
      if (!local) continue;
      output += source.slice(cursor, match.index);
      output += `![${match[1]}](${local}${match[3] ? ` ${match[3]}` : ''})`;
      cursor = match.index + match[0].length;
    }
    if (cursor === 0) return source;
    return output + source.slice(cursor);
  }

  async function localizeMarkdown(markdown) {
    return applyMarkdown(markdown, createContext());
  }

  async function localizeProblem(problem) {
    if (!problem || typeof problem !== 'object') return problem;
    const context = createContext();
    const localized = { ...problem };
    for (const field of PROBLEM_IMAGE_FIELDS) {
      if (typeof localized[field] === 'string' && localized[field].includes('![')) {
        localized[field] = await applyMarkdown(localized[field], context);
      }
    }
    return localized;
  }

  return {
    directory,
    localizeMarkdown,
    localizeProblem,
  };
}

module.exports = {
  HASH_LENGTH,
  IMAGE_FILE_PATTERN,
  IMAGE_MIME_TYPES,
  ROUTE_PREFIX,
  createProblemImageCache,
  sniffImageType,
};
