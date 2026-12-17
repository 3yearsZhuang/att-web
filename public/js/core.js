'use strict';

// 前端公共基础工具：最先加载，供所有页面脚本共用。
// 通过全局函数与 window.ATTUtil 两种方式提供，避免各模块重复实现。

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s) {
  return escapeHtml(s);
}

// 安全 HTML 模板：html`...` 的插值默认按文本转义，只有 html`...` 返回值与 raw() 包装的受信任 HTML 才原样输出。
// 数组会被展开（元素逐个转义/保留），null / undefined / boolean 输出空字符串；属性值同样经过转义，可安全用于双引号属性。
class SafeHtml {
  constructor(value) {
    this.value = String(value);
  }

  toString() {
    return this.value;
  }
}

function raw(value) {
  return value instanceof SafeHtml ? value : new SafeHtml(value ?? '');
}

function renderHtmlValue(value) {
  if (value === null || value === undefined || value === false || value === true) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(renderHtmlValue).join('');
  return escapeHtml(value);
}

function html(strings, ...values) {
  let result = strings[0];
  for (let index = 0; index < values.length; index += 1) {
    result += renderHtmlValue(values[index]) + strings[index + 1];
  }
  return new SafeHtml(result);
}

function safeJsonParse(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (error) {
    console.warn('读取本地数据失败，已使用默认值', error);
    return fallback;
  }
}

function safeHttpUrl(value) {
  const url = String(value ?? '').trim();
  return /^https?:\/\//i.test(url) ? url : '';
}

// 秒 → mm:ss 或 h:mm:ss
function formatTime(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// 字节数 → 人类可读体积
function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

let toastTimer = null;

function showToast(message, type) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.className = 'toast show ' + (type || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function toast(message, type) {
  showToast(message, type);
}

window.ATTUtil = Object.freeze({
  escapeHtml,
  escapeAttr,
  html,
  raw,
  SafeHtml,
  safeJsonParse,
  safeHttpUrl,
  formatTime,
  formatSize,
  showToast,
  toast,
});
