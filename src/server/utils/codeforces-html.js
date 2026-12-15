'use strict';

// ===== Codeforces 题面 HTML 解析 =====
// 只解析题目页里的 problem-statement 区块，输出与其它爬虫一致的字段结构。
// 页面结构参考 Codeforces 标准模板：header / 正文 / input-specification /
// output-specification / sample-tests / note，内部 div 可能多层嵌套，因此按标签配对提取。

const { htmlToMarkdown, decodeHtmlEntities } = require('./rich-text-source');

function findTagEnd(html, startIndex) {
  let quote = null;
  for (let index = startIndex; index < html.length; index++) {
    const ch = html[index];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return index + 1;
    }
  }
  return -1;
}

function readClassTokens(openTag) {
  const match = openTag.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const raw = match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
  return raw.split(/\s+/).filter(Boolean);
}

// 从 fromIndex 起寻找满足 matcher(classes) 的 <div>，返回配对 </div> 之后的位置与内部 HTML
function findDiv(html, matcher, fromIndex = 0) {
  const re = /<div\b/gi;
  re.lastIndex = fromIndex;
  let match;
  while ((match = re.exec(html))) {
    const openEnd = findTagEnd(html, match.index);
    if (openEnd === -1) return null;
    const openTag = html.slice(match.index, openEnd);
    const classes = readClassTokens(openTag);
    if (!matcher(classes)) {
      re.lastIndex = openEnd;
      continue;
    }
    const depthRe = /<\/?div\b/gi;
    depthRe.lastIndex = openEnd;
    let depth = 1;
    let close;
    while ((close = depthRe.exec(html))) {
      if (close[0][1] === '/') depth--;
      else depth++;
      if (depth === 0) {
        const closeEnd = html.indexOf('>', close.index);
        const end = closeEnd === -1 ? html.length : closeEnd + 1;
        return {
          start: match.index,
          openEnd,
          inner: html.slice(openEnd, close.index),
          end,
          classes,
          openTag,
        };
      }
    }
    return {
      start: match.index,
      openEnd,
      inner: html.slice(openEnd),
      end: html.length,
      classes,
      openTag,
    };
  }
  return null;
}

function removeTitleDivs(html) {
  const title = findDiv(html, (classes) => classes.includes('section-title') || classes.includes('property-title'));
  if (!title) return html;
  return html.slice(0, title.start) + html.slice(title.end);
}

function plainText(html) {
  return decodeHtmlEntities(String(html ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

// Codeforces 用 $$$...$$$ 表示行内公式、$$$$...$$$$ 表示独立公式，
// 转成前端富文本渲染器支持的 $...$ 与 $$...$$；两侧空白会阻止行内公式识别，一并去掉。
function convertCodeforcesMath(text) {
  return String(text ?? '')
    .replace(/\$\$\$\$([\s\S]*?)\$\$\$\$/g, (match, tex) => `$$${tex.trim()}$$`)
    .replace(/\$\$\$([\s\S]*?)\$\$\$/g, (match, tex) => `$${tex.trim()}$`);
}

function cfHtmlToMarkdown(html) {
  if (!html) return '';
  const source = String(html)
    // 题面图片多为协议相对或站内相对地址，补全成 https 链接
    .replace(/(<img\b[^>]*?\bsrc\s*=\s*["'])\/\//gi, '$1https://')
    .replace(/(<img\b[^>]*?\bsrc\s*=\s*["'])\/(?!\/)/gi, '$1https://codeforces.com/');
  return convertCodeforcesMath(htmlToMarkdown(source));
}

function parseTimeLimitMs(text) {
  const match = plainText(text).match(/([\d.]+)\s*(milliseconds?|ms|seconds?|secs?|s)\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2].toLowerCase();
  if (unit.startsWith('m')) return Math.round(value);
  return Math.round(value * 1000);
}

function parseMemoryLimitMb(text) {
  const match = plainText(text).match(/([\d.]+)\s*(gigabytes?|gb|megabytes?|mb|kilobytes?|kb|bytes?|b)\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2].toLowerCase();
  let megabytes;
  if (unit.startsWith('g')) megabytes = value * 1024;
  else if (unit.startsWith('m')) megabytes = value;
  else if (unit.startsWith('k')) megabytes = value / 1024;
  else megabytes = value / (1024 * 1024);
  return Math.max(1, Math.round(megabytes));
}

function normalizeSampleText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\n+$/, '');
}

// 样例输入输出在 <div class="input|output"><pre>...</pre></div> 里。
// 新版页面把原文放在 pre 的 data-content 属性中，并在 pre 内用逐行 div 展示；
// 旧版页面直接是文本 + <br>，两种格式都要兼容。
function extractPreText(html) {
  const source = String(html ?? '');
  const preStart = source.search(/<pre\b/i);
  if (preStart === -1) return '';
  const openEnd = findTagEnd(source, preStart);
  if (openEnd === -1) return '';
  const openTag = source.slice(preStart, openEnd);
  const dataMatch = openTag.match(/\bdata-content\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')/i);
  if (dataMatch) {
    return normalizeSampleText(decodeHtmlEntities(dataMatch[1] ?? dataMatch[2] ?? ''));
  }
  const rest = source.slice(openEnd);
  const closeMatch = rest.match(/<\/pre\s*>/i);
  const raw = closeMatch ? rest.slice(0, closeMatch.index) : rest;
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:div|p)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return normalizeSampleText(decodeHtmlEntities(text));
}

function parseSamples(sampleTestsInner) {
  const holder = findDiv(sampleTestsInner, (classes) => classes.includes('sample-test'));
  const container = holder ? holder.inner : sampleTestsInner;
  const tests = [];
  let cursor = 0;
  let pendingInput = null;
  while (cursor < container.length) {
    const block = findDiv(
      container,
      (classes) => classes.includes('input') || classes.includes('output'),
      cursor,
    );
    if (!block) break;
    const value = extractPreText(block.inner);
    if (block.classes.includes('input')) {
      pendingInput = value;
    } else if (pendingInput !== null) {
      tests.push({ input: pendingInput, output: value });
      pendingInput = null;
    }
    cursor = block.end;
  }
  return tests;
}

function parseCodeforcesProblemHtml(html) {
  const source = String(html ?? '');
  if (!source) return null;
  const statement = findDiv(source, (classes) => classes.includes('problem-statement'));
  if (!statement) return null;
  const body = statement.inner;

  const header = findDiv(body, (classes) => classes.includes('header'));
  const inputSpec = findDiv(body, (classes) => classes.includes('input-specification'));
  const outputSpec = findDiv(body, (classes) => classes.includes('output-specification'));
  const sampleTests = findDiv(body, (classes) => classes.includes('sample-tests'));
  const note = findDiv(body, (classes) => classes.includes('note'));
  const interaction = findDiv(body, (classes) => classes.includes('interaction'));

  // 正文位于 header 之后、第一个具名小节之前
  const bodyStart = header ? header.end : 0;
  const sectionStarts = [inputSpec, outputSpec, sampleTests, note, interaction]
    .filter((block) => block && block.start >= bodyStart)
    .map((block) => block.start);
  const bodyEnd = sectionStarts.length ? Math.min(...sectionStarts) : body.length;

  const descriptionBody = cfHtmlToMarkdown(body.slice(bodyStart, bodyEnd));
  const noteMarkdown = note ? cfHtmlToMarkdown(removeTitleDivs(note.inner)) : '';
  const description = [descriptionBody, noteMarkdown ? `### Note\n${noteMarkdown}` : '']
    .filter(Boolean)
    .join('\n\n');

  const timeBlock = header ? findDiv(header.inner, (classes) => classes.includes('time-limit')) : null;
  const memoryBlock = header ? findDiv(header.inner, (classes) => classes.includes('memory-limit')) : null;
  const timeLimit = timeBlock ? parseTimeLimitMs(removeTitleDivs(timeBlock.inner)) : null;
  const memoryLimit = memoryBlock ? parseMemoryLimitMb(removeTitleDivs(memoryBlock.inner)) : null;

  return {
    title: header ? plainText((findDiv(header.inner, (classes) => classes.includes('title')) || {}).inner ?? '') : '',
    description,
    inputFormat: inputSpec ? cfHtmlToMarkdown(removeTitleDivs(inputSpec.inner)) : '',
    outputFormat: outputSpec ? cfHtmlToMarkdown(removeTitleDivs(outputSpec.inner)) : '',
    note: noteMarkdown,
    timeLimit,
    memoryLimit,
    tests: sampleTests ? parseSamples(sampleTests.inner) : [],
  };
}

module.exports = {
  convertCodeforcesMath,
  parseCodeforcesProblemHtml,
  parseMemoryLimitMb,
  parseTimeLimitMs,
  extractPreText,
};
