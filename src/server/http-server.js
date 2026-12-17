'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { IMAGE_FILE_PATTERN, ROUTE_PREFIX } = require('./services/problem-images');
const { StudyQuizError, extractEbookMaterial, extractVideoMaterial } = require('./services/study-quiz');
const { VideoError, parseRangeHeader } = require('./services/videos');
const { isAllowedHostHeader, isTrustedBrowserRequest } = require('./utils/request-origin');

// 全局安全响应头：禁止被第三方站点 iframe 嵌入（防点击劫持），并收紧可连接来源。
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: http: https:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const MIME_TYPES = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};

function writeJson(response, statusCode, payload, extraHeaders = {}, headOnly = false) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end(headOnly ? undefined : body);
}

function readRequestBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        const error = new Error('请求内容过大');
        error.statusCode = 413;
        fail(error);
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    request.on('error', fail);
  });
}

function ebookErrorStatus(error) {
  return Number.isInteger(error?.statusCode) ? error.statusCode : 500;
}

async function handleEbookRequest(request, response, requestUrl, library) {
  const method = request.method;
  const pathname = requestUrl.pathname;
  const headOnly = method === 'HEAD';
  const sendJson = (statusCode, payload, extraHeaders) =>
    writeJson(response, statusCode, payload, extraHeaders, headOnly);
  if (!library) {
    sendJson(503, { ok: false, error: '电子书服务不可用' });
    return;
  }
  try {
    if (pathname === '/api/ebooks') {
      if (method === 'GET' || method === 'HEAD') {
        sendJson(200, { ok: true, ebooks: library.list() });
        return;
      }
      if (method === 'POST') {
        let fileName = requestUrl.searchParams.get('name') || '';
        if (!fileName) {
          try {
            fileName = decodeURIComponent(String(request.headers['x-file-name'] || ''));
          } catch {
            fileName = '';
          }
        }
        if (!fileName) fileName = '未命名电子书';
        const limit = (library.limits?.maxUploadBytes || 80 * 1024 * 1024) + 1024 * 1024;
        const buffer = await readRequestBody(request, limit);
        const ebook = await library.importFile({ fileName, buffer });
        sendJson(201, { ok: true, ebook });
        return;
      }
      sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD, POST' });
      return;
    }

    const assetMatch = /^\/api\/ebooks\/([a-z0-9]{8,32})\/assets\/([^/]+)$/.exec(pathname);
    if (assetMatch) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD' });
        return;
      }
      let fileName;
      try {
        fileName = decodeURIComponent(assetMatch[2]);
      } catch {
        sendJson(400, { ok: false, error: 'Bad Request' });
        return;
      }
      const assetPath = library.assetFilePath(assetMatch[1], fileName);
      if (!assetPath) {
        sendJson(404, { ok: false, error: '资源不存在' });
        return;
      }
      fs.stat(assetPath, (statError, stats) => {
        if (statError || !stats.isFile()) {
          sendJson(404, { ok: false, error: '资源不存在' });
          return;
        }
        response.writeHead(200, {
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Content-Length': stats.size,
          'Content-Type': MIME_TYPES[path.extname(assetPath).toLowerCase()] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        });
        if (request.method === 'HEAD') {
          response.end();
          return;
        }
        const stream = fs.createReadStream(assetPath);
        stream.on('error', () => response.destroy());
        stream.pipe(response);
      });
      return;
    }

    const bookMatch = /^\/api\/ebooks\/([a-z0-9]{8,32})$/.exec(pathname);
    if (bookMatch) {
      const id = bookMatch[1];
      if (method === 'GET' || method === 'HEAD') {
        const book = library.get(id);
        sendJson(200, { ok: true, meta: book.meta, chapters: book.chapters });
        return;
      }
      if (method === 'DELETE') {
        library.remove(id);
        sendJson(200, { ok: true });
        return;
      }
      sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD, DELETE' });
      return;
    }

    sendJson(404, { ok: false, error: 'Not Found' });
  } catch (error) {
    const status = ebookErrorStatus(error);
    // 5xx 默认隐藏内部细节；只透出显式标记 expose 的可操作提示（例如缺少解析组件时的安装指引）。
    const message = status >= 500 && !error?.expose ? '电子书操作失败，请稍后重试' : error.message || '电子书操作失败';
    sendJson(status, { ok: false, error: message });
  }
}

async function handleVideoRequest(request, response, requestUrl, library) {
  const method = request.method;
  const pathname = requestUrl.pathname;
  const headOnly = method === 'HEAD';
  const sendJson = (statusCode, payload, extraHeaders) =>
    writeJson(response, statusCode, payload, extraHeaders, headOnly);
  if (!library) {
    sendJson(503, { ok: false, error: '视频服务不可用' });
    return;
  }
  try {
    if (pathname === '/api/videos') {
      if (method === 'GET' || method === 'HEAD') {
        sendJson(200, { ok: true, videos: library.list() });
        return;
      }
      if (method === 'POST') {
        let fileName = requestUrl.searchParams.get('name') || '';
        if (!fileName) {
          try {
            fileName = decodeURIComponent(String(request.headers['x-file-name'] || ''));
          } catch {
            fileName = '';
          }
        }
        if (!fileName) fileName = '未命名视频';
        const video = await library.importStream({ fileName, stream: request });
        sendJson(201, { ok: true, video });
        return;
      }
      sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD, POST' });
      return;
    }

    const streamMatch = /^\/api\/videos\/([a-z0-9]{8,32})\/stream$/.exec(pathname);
    if (streamMatch) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD' });
        return;
      }
      let info;
      try {
        info = library.fileInfo(streamMatch[1]);
      } catch (error) {
        const status = error instanceof VideoError ? error.statusCode : 404;
        sendJson(status, { ok: false, error: error.message || '视频不存在' });
        return;
      }
      fs.stat(info.filePath, (statError, stats) => {
        if (statError || !stats.isFile()) {
          sendJson(404, { ok: false, error: '视频不存在' });
          return;
        }
        const size = stats.size;
        const range = parseRangeHeader(request.headers.range, size);
        if (!range) {
          response.writeHead(416, {
            'Content-Range': `bytes */${size}`,
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          });
          response.end(headOnly ? undefined : JSON.stringify({ ok: false, error: 'Range Not Satisfiable' }));
          return;
        }
        const { start, end, partial } = range;
        const headers = {
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=3600',
          'Content-Length': end - start + 1,
          'Content-Type': info.mime,
          'X-Content-Type-Options': 'nosniff',
        };
        if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        response.writeHead(partial ? 206 : 200, headers);
        if (method === 'HEAD') {
          response.end();
          return;
        }
        const stream = fs.createReadStream(info.filePath, { start, end });
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      });
      return;
    }

    const itemMatch = /^\/api\/videos\/([a-z0-9]{8,32})$/.exec(pathname);
    if (itemMatch) {
      const id = itemMatch[1];
      if (method === 'GET' || method === 'HEAD') {
        sendJson(200, { ok: true, video: library.get(id) });
        return;
      }
      if (method === 'PATCH') {
        const raw = await readRequestBody(request, 64 * 1024);
        let patch;
        try {
          patch = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          sendJson(400, { ok: false, error: '请求内容不是有效的 JSON' });
          return;
        }
        const video = library.update(id, patch);
        sendJson(200, { ok: true, video });
        return;
      }
      if (method === 'DELETE') {
        library.remove(id);
        sendJson(200, { ok: true });
        return;
      }
      sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD, PATCH, DELETE' });
      return;
    }

    sendJson(404, { ok: false, error: 'Not Found' });
  } catch (error) {
    const status = error instanceof VideoError ? error.statusCode : 500;
    const message = error instanceof VideoError ? error.message : '视频操作失败，请稍后重试';
    sendJson(status, { ok: false, error: message });
  }
}

async function handleStudyQuizRequest(request, response, requestUrl, options) {
  const sendJson = (statusCode, payload, extraHeaders) =>
    writeJson(response, statusCode, payload, extraHeaders, request.method === 'HEAD');
  if (requestUrl.pathname !== '/api/study-quiz') {
    sendJson(404, { ok: false, error: 'Not Found' });
    return;
  }
  if (request.method !== 'POST') {
    sendJson(405, { ok: false, error: 'Method Not Allowed' }, { Allow: 'POST' });
    return;
  }
  if (!options.studyQuiz) {
    sendJson(503, { ok: false, error: 'AI 问答服务不可用' });
    return;
  }
  let body;
  try {
    const raw = await readRequestBody(request, 16 * 1024 * 1024);
    body = JSON.parse(raw.toString('utf8') || '{}');
  } catch (error) {
    const tooLarge = error?.statusCode === 413;
    sendJson(tooLarge ? 413 : 400, {
      ok: false,
      error: tooLarge ? '请求内容过大：请减少抽取的画面数量后重试' : '请求内容不是有效的 JSON',
    });
    return;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(400, { ok: false, error: '请求参数无效' });
    return;
  }
  const kind = body.kind;
  if (kind !== 'ebook' && kind !== 'video') {
    sendJson(400, { ok: false, error: '请求参数无效：kind 必须为 ebook 或 video' });
    return;
  }
  try {
    let prepared;
    if (kind === 'ebook') {
      const id = String(body.ebookId || '');
      if (!/^[a-z0-9]{8,32}$/.test(id)) {
        sendJson(400, { ok: false, error: '电子书 ID 无效' });
        return;
      }
      if (!options.ebookLibrary) {
        sendJson(503, { ok: false, error: '电子书服务不可用' });
        return;
      }
      const book = options.ebookLibrary.get(id);
      const material = extractEbookMaterial(book, body);
      prepared = { kind, title: book.meta?.title || '电子书', ...material };
    } else {
      const material = extractVideoMaterial(body);
      prepared = { kind, ...material };
    }
    const result = await options.studyQuiz.generate({
      ...prepared,
      count: body.count,
      llmConfig: body.llmConfig && typeof body.llmConfig === 'object' ? body.llmConfig : null,
    });
    sendJson(200, {
      ok: true,
      questions: result.questions,
      label: prepared.label,
      meta: prepared.meta || {},
    });
  } catch (error) {
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    let message = 'AI 问答生成失败，请稍后重试';
    if (error instanceof StudyQuizError || error?.name === 'EbookError') message = error.message;
    sendJson(status, { ok: false, error: message });
  }
}

function startHttpServer(options) {
  const publicDirectory = path.resolve(options.publicDir);
  const problemFile = path.resolve(options.dataDir, 'problems.json');
  const imageDirectory = path.resolve(options.imageDirectory || path.join(options.dataDir, 'problem-images'));
  const server = http.createServer((request, response) => {
    const hostHeader = request.headers.host;
    // 防 DNS 重绑定：Host 必须是本机回环 / 配置绑定地址
    if (!isAllowedHostHeader(hostHeader, options.host)) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Forbidden');
      return;
    }
    response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');

    let requestUrl;
    try {
      requestUrl = new URL(request.url, 'http://127.0.0.1');
    } catch {
      response.writeHead(400);
      response.end('Bad Request');
      return;
    }

    // 防 CSRF / 跨站调用：状态变更请求与全部 API 只接受同源浏览器或本地无 Origin 客户端
    const isMutation = request.method !== 'GET' && request.method !== 'HEAD';
    const isApiRequest =
      requestUrl.pathname === '/api' ||
      requestUrl.pathname.startsWith('/api/') ||
      requestUrl.pathname === '/problems.json' ||
      requestUrl.pathname === '/health';
    if ((isMutation || isApiRequest) && !isTrustedBrowserRequest(request, hostHeader)) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Forbidden');
      return;
    }

    if (requestUrl.pathname === '/api/study-quiz') {
      handleStudyQuizRequest(request, response, requestUrl, options).catch(() => {
        if (!response.headersSent)
          writeJson(response, 500, { ok: false, error: 'AI 问答生成失败，请稍后重试' }, {}, request.method === 'HEAD');
        else response.destroy();
      });
      return;
    }

    if (requestUrl.pathname === '/api/ebooks' || requestUrl.pathname.startsWith('/api/ebooks/')) {
      handleEbookRequest(request, response, requestUrl, options.ebookLibrary).catch(() => {
        if (!response.headersSent)
          writeJson(response, 500, { ok: false, error: '电子书操作失败' }, {}, request.method === 'HEAD');
        else response.destroy();
      });
      return;
    }

    if (requestUrl.pathname === '/api/videos' || requestUrl.pathname.startsWith('/api/videos/')) {
      handleVideoRequest(request, response, requestUrl, options.videoLibrary).catch(() => {
        if (!response.headersSent)
          writeJson(response, 500, { ok: false, error: '视频操作失败' }, {}, request.method === 'HEAD');
        else response.destroy();
      });
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end('Method Not Allowed');
      return;
    }

    if (requestUrl.pathname === '/health' || requestUrl.pathname === '/api/health') {
      writeJson(response, 200, { ok: true, service: 'algorithm-training-tool', version: options.version });
      return;
    }

    if (requestUrl.pathname === '/api/update-check') {
      if (typeof options.checkForUpdates !== 'function') {
        writeJson(response, 200, { ok: false, error: '更新检查服务不可用' });
        return;
      }
      const force = requestUrl.searchParams.get('force') === '1';
      Promise.resolve()
        .then(() => options.checkForUpdates({ force }))
        .then((payload) => writeJson(response, 200, payload))
        .catch(() => writeJson(response, 200, { ok: false, error: '更新检查失败，请稍后重试' }));
      return;
    }

    let filePath;
    let isProblemsFile = false;
    let isProblemImage = false;
    if (requestUrl.pathname.startsWith(ROUTE_PREFIX)) {
      let filename;
      try {
        filename = decodeURIComponent(requestUrl.pathname.slice(ROUTE_PREFIX.length));
      } catch {
        response.writeHead(400);
        response.end('Bad Request');
        return;
      }
      if (!IMAGE_FILE_PATTERN.test(filename)) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Not Found');
        return;
      }
      filePath = path.resolve(imageDirectory, filename);
      const relativeToImages = path.relative(imageDirectory, filePath);
      if (relativeToImages.startsWith('..') || path.isAbsolute(relativeToImages)) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }
      isProblemImage = true;
    } else if (requestUrl.pathname === '/problems.json' || requestUrl.pathname === '/api/problems') {
      filePath = problemFile;
      isProblemsFile = true;
    } else {
      let pathname;
      try {
        pathname = decodeURIComponent(requestUrl.pathname);
      } catch {
        response.writeHead(400);
        response.end('Bad Request');
        return;
      }
      const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      filePath = path.resolve(publicDirectory, relativePath);
      const relativeToPublic = path.relative(publicDirectory, filePath);
      if (relativeToPublic.startsWith('..') || path.isAbsolute(relativeToPublic)) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }
    }

    fs.stat(filePath, (statError, stats) => {
      if (statError || !stats.isFile()) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Not Found');
        return;
      }
      const isDocument = path.extname(filePath) === '.html';
      response.writeHead(200, {
        'Cache-Control': isProblemImage
          ? 'public, max-age=31536000, immutable'
          : isDocument || isProblemsFile
            ? 'no-cache'
            : 'public, max-age=3600',
        'Content-Length': stats.size,
        'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      });
      if (request.method === 'HEAD') {
        response.end();
        return;
      }
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      const address = server.address();
      resolve({
        server,
        port: address.port,
        host: address.address,
        close: () => new Promise((closeResolve) => server.close(() => closeResolve())),
      });
    });
  });
}

module.exports = { startHttpServer, readRequestBody };
