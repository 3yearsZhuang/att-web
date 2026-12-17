'use strict';

// 服务端唯一的 HTML 转义实现；浏览器端对应 public/js/core.js 中的 escapeHtml（用于文本节点与双引号属性值）。
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { escapeHtml };
