'use strict';

const http = require('node:http');
const https = require('node:https');

// ===== HTTP 请求工具（带 cookie 和重定向处理） =====
function fetch(url, opts = {}, cookies = {}, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) return reject(new Error('Too many redirects'));
        const mod = url.startsWith('https') ? https : http;
        const cookieStr = Object.entries(cookies).map(([k,v]) => `${k}=${v}`).join('; ');
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            ...(cookieStr ? { 'Cookie': cookieStr } : {}),
            ...opts.headers,
        };
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
        const req = mod.get(url, { headers, timeout: timeoutMs }, (res) => {
            // 收集 Set-Cookie
            (res.headers['set-cookie'] || []).forEach(sc => {
                const [pair] = sc.split(';');
                const eqIdx = pair.indexOf('=');
                if (eqIdx > 0) {
                    cookies[pair.substring(0, eqIdx).trim()] = pair.substring(eqIdx + 1).trim();
                }
            });
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                let loc = res.headers.location;
                if (loc.startsWith('/')) {
                    const u = new URL(url);
                    loc = `${u.protocol}//${u.host}${loc}`;
                }
                res.resume();
                return resolve(fetch(loc, opts, cookies, redirectCount + 1));
            }
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => resolve({ status: res.statusCode, data, headers: res.headers }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
    });
}

// 下载二进制资源（图片等），返回 Buffer，超过 maxBytes 时中断
function fetchBuffer(url, opts = {}, cookies = {}, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) return reject(new Error('Too many redirects'));
        const mod = url.startsWith('https') ? https : http;
        const cookieStr = Object.entries(cookies).map(([k,v]) => `${k}=${v}`).join('; ');
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            ...(cookieStr ? { 'Cookie': cookieStr } : {}),
            ...opts.headers,
        };
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
        const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : 20 * 1024 * 1024;
        let settled = false;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            fn(value);
        };
        const req = mod.get(url, { headers, timeout: timeoutMs }, (res) => {
            (res.headers['set-cookie'] || []).forEach(sc => {
                const [pair] = sc.split(';');
                const eqIdx = pair.indexOf('=');
                if (eqIdx > 0) {
                    cookies[pair.substring(0, eqIdx).trim()] = pair.substring(eqIdx + 1).trim();
                }
            });
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                let loc = res.headers.location;
                if (loc.startsWith('//')) {
                    loc = `${new URL(url).protocol}${loc}`;
                } else if (loc.startsWith('/')) {
                    const u = new URL(url);
                    loc = `${u.protocol}//${u.host}${loc}`;
                }
                res.resume();
                return fetchBuffer(loc, opts, cookies, redirectCount + 1).then(
                    value => finish(resolve, value),
                    error => finish(reject, error),
                );
            }
            const chunks = [];
            let size = 0;
            res.on('data', (chunk) => {
                size += chunk.length;
                if (size > maxBytes) {
                    const error = new Error('Response too large');
                    error.code = 'REQUEST_TOO_LARGE';
                    res.destroy();
                    req.destroy();
                    finish(reject, error);
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => finish(resolve, { status: res.statusCode, data: Buffer.concat(chunks), headers: res.headers }));
            res.on('error', error => finish(reject, error));
        });
        req.on('error', error => finish(reject, error));
        req.on('timeout', () => {
            req.destroy();
            const error = new Error('Request timeout');
            finish(reject, error);
        });
    });
}

function fetchJSON(url, opts = {}) {
    return fetch(url, opts).then(r => {
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        try { return JSON.parse(r.data); }
        catch { throw new Error('Response is not JSON'); }
    });
}

// 从 HTML 中提取洛谷嵌入的 JSON 数据
function extractLuoguData(html) {
    // 洛谷数据在 <script id="lentille-context" type="application/json"> 中
    const match = html.match(/<script[^>]*id="lentille-context"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/);
    if (match) {
        try { return JSON.parse(match[1]); } catch {}
    }
    // 尝试其他可能的嵌入位置
    const altMatch = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});/);
    if (altMatch) {
        try { return JSON.parse(altMatch[1]); } catch {}
    }
    return null;
}

// HTML 转纯文本
function htmlToText(html) {
    return html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

module.exports = {
  fetch,
  fetchBuffer,
  fetchJSON,
  extractLuoguData,
  htmlToText,
};
