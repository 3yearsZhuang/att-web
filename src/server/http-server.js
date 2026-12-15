'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};

function writeJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function startHttpServer(options) {
  const publicDirectory = path.resolve(options.publicDir);
  const problemFile = path.resolve(options.dataDir, 'problems.json');
  const server = http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end('Method Not Allowed');
      return;
    }

    let requestUrl;
    try {
      requestUrl = new URL(request.url, 'http://127.0.0.1');
    } catch {
      response.writeHead(400);
      response.end('Bad Request');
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
    if (requestUrl.pathname === '/problems.json' || requestUrl.pathname === '/api/problems') {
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
        'Cache-Control': isDocument || isProblemsFile ? 'no-cache' : 'public, max-age=3600',
        'Content-Length': stats.size,
        'Content-Security-Policy': [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: http: https:",
          "font-src 'self' data:",
          "connect-src 'self' ws: wss: http: https:",
        ].join('; '),
        'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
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

module.exports = { startHttpServer };
