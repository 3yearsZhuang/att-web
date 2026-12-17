'use strict';

// ===== 爬取题面规范化 =====
// 把题站返回的 HTML 片段转成前端富文本渲染器（public/js/rich-text.js）可处理的文本：
// 保留 Markdown 语法与 $...$ / \(...\) / $$...$$ / \[...\] 数学定界符，
// 只转换常见块级标签、图片和换行，其余内联标签直接去掉。

const ATTRS_WITH_VALUES = '(?:\\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+))*';

function buildTagPattern(names) {
  const close = new RegExp(`<\\/(?:${names})\\s*>`, 'gi');
  const open = new RegExp(`<(?:${names})${ATTRS_WITH_VALUES}\\s*\\/?>`, 'gi');
  return { close, open };
}

const BLOCK_TAGS = buildTagPattern(
  'p|div|ul|ol|li|section|article|h[1-6]|blockquote|pre|table|thead|tbody|tfoot|tr|center|details|summary',
);
const INLINE_TAGS = buildTagPattern(
  'span|font|a|b|strong|i|em|u|s|sub|sup|code|small|big|mark|del|ins|abbr|time|var|kbd|samp|q|cite|td|th|caption',
);
const LIST_ITEM_OPEN = new RegExp(`<li${ATTRS_WITH_VALUES}\\s*\\/?>`, 'gi');
const IMAGE_TAG = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
const LINE_BREAK_TAG = /<br\s*\/?>/gi;
const HORIZONTAL_RULE_TAG = /<hr\b[^>]*\/?>/gi;

function decodeHtmlEntities(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\u00a0/g, ' ');
}

function htmlToMarkdown(html) {
  let text = String(html ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';

  text = text.replace(LINE_BREAK_TAG, '\n');
  text = text.replace(HORIZONTAL_RULE_TAG, '\n');
  text = text.replace(IMAGE_TAG, (match, doubleQuoted, singleQuoted, bare) => {
    const src = doubleQuoted || singleQuoted || bare || '';
    return src ? `\n![](${src})\n` : '\n';
  });
  text = text.replace(LIST_ITEM_OPEN, '\n- ');
  text = text.replace(BLOCK_TAGS.close, '\n').replace(BLOCK_TAGS.open, '\n');
  text = text.replace(INLINE_TAGS.close, '').replace(INLINE_TAGS.open, '');
  text = decodeHtmlEntities(text);

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = {
  decodeHtmlEntities,
  htmlToMarkdown,
};
