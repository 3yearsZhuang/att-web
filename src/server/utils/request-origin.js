'use strict';

// ===== 本地服务请求来源校验 =====
// 桌面端/本地模式的服务只监听本机回环地址，但浏览器访问的任意网页仍可向
// 127.0.0.1 发起跨站请求或 WebSocket 连接（CSRF / 跨站 WebSocket 劫持）。
// 这里统一校验 Host 头（防 DNS 重绑定）与 Origin / Sec-Fetch-Site 头（防跨站调用）。

const net = require('node:net');

function stripBrackets(hostname) {
  return String(hostname || '')
    .trim()
    .replace(/^\[|\]$/g, '');
}

function isLoopbackHostname(hostname) {
  const value = stripBrackets(hostname).toLowerCase();
  if (!value) return false;
  if (value === 'localhost' || value === '::1') return true;
  return /^127(?:\.\d{1,3}){3}$/.test(value);
}

function parseHostHeader(hostHeader) {
  const raw = String(hostHeader || '').trim();
  if (!raw || /[\s/\\]/.test(raw)) return null;
  try {
    const parsed = new URL(`http://${raw}`);
    return {
      hostname: stripBrackets(parsed.hostname).toLowerCase(),
      host: parsed.host.toLowerCase(),
      port: parsed.port,
    };
  } catch {
    return null;
  }
}

// Host 头只允许回环地址、配置的绑定地址，或在通配绑定（0.0.0.0 / ::）下的 IP 字面量。
// 这样 DNS 重绑定域名（Host: evil.example）会被拒绝。
function isAllowedHostHeader(hostHeader, boundHost) {
  const parsed = parseHostHeader(hostHeader);
  if (!parsed || !parsed.hostname) return false;
  if (isLoopbackHostname(parsed.hostname)) return true;
  const bound = stripBrackets(String(boundHost || '').toLowerCase());
  if (bound && bound !== '0.0.0.0' && bound !== '::') return parsed.hostname === bound;
  return net.isIP(parsed.hostname) !== 0;
}

// HTTP 同源校验：浏览器发来的 Origin 必须与请求的 Host 完全一致（含端口）。
function isAllowedHttpOrigin(origin, hostHeader) {
  if (origin === undefined) return true; // 非浏览器客户端（curl / 测试）不带 Origin
  if (!origin || origin === 'null') return false;
  let parsed;
  try {
    parsed = new URL(String(origin));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parseHostHeader(hostHeader);
  if (!host) return false;
  return parsed.host.toLowerCase() === host.host;
}

// 判断请求是否来自受信任的同源浏览器上下文（或无 Origin 的本地客户端）。
function isTrustedBrowserRequest(request, hostHeader) {
  if (!isAllowedHttpOrigin(request?.headers?.origin, hostHeader)) return false;
  const fetchSite = request?.headers?.['sec-fetch-site'];
  if (typeof fetchSite === 'string' && fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  return true;
}

// WebSocket 握手校验：浏览器 Origin 必须是本机回环地址（或配置的绑定地址），
// 且端口必须是本服务页面所在的 HTTP 端口；未携带 Origin 的本地客户端允许。
function isAllowedWsOrigin(origin, options = {}) {
  if (origin === undefined) return true;
  if (!origin || origin === 'null') return false;
  let parsed;
  try {
    parsed = new URL(String(origin));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const hostname = stripBrackets(parsed.hostname).toLowerCase();
  const expectedPort = Number(options.httpPort);
  const originPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  if (Number.isInteger(expectedPort) && expectedPort > 0 && originPort !== expectedPort) return false;
  if (isLoopbackHostname(hostname)) return true;
  const bound = stripBrackets(String(options.boundHost || '').toLowerCase());
  if (bound && bound !== '0.0.0.0' && bound !== '::') return hostname === bound;
  return net.isIP(hostname) !== 0;
}

module.exports = {
  isAllowedHostHeader,
  isAllowedHttpOrigin,
  isAllowedWsOrigin,
  isLoopbackHostname,
  isTrustedBrowserRequest,
  parseHostHeader,
};
