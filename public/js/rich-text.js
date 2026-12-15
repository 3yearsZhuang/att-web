'use strict';

// 题面富文本渲染：Markdown（markdown-it）+ LaTeX 数学公式（KaTeX）。
// 两个库都来自 public/vendor，离线可用；缺少任一库时自动降级为纯文本。
(function (root) {
  const MATH_START = '\uE000';
  const MATH_END = '\uE001';
  const MATH_PATTERN = /\uE000(\d+)\uE001/g;

  let markdownInstance;
  let markdownChecked = false;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getMarkdown() {
    if (markdownChecked) return markdownInstance;
    markdownChecked = true;
    if (typeof root.markdownit !== 'function') return null;
    const md = root.markdownit({
      html: false, // 题面里的原始 HTML 一律转义，避免注入；爬虫侧只保留 Markdown/LaTeX
      linkify: true,
      breaks: true,
      typographer: false,
    });
    const renderLinkOpen = md.renderer.rules.link_open
      || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
      tokens[idx].attrSet('target', '_blank');
      tokens[idx].attrSet('rel', 'noopener noreferrer');
      return renderLinkOpen(tokens, idx, options, env, self);
    };
    markdownInstance = md;
    return md;
  }

  function renderMath(tex, displayMode) {
    const source = String(tex ?? '').trim();
    if (!source) return null;
    if (!root.katex || typeof root.katex.renderToString !== 'function') return null;
    try {
      const html = root.katex.renderToString(source, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      // 解析失败时 KaTeX 会输出 katex-error，交回原文显示更便于排查
      return html.includes('katex-error') ? null : html;
    } catch {
      return null;
    }
  }

  function countBackslashesBefore(text, index) {
    let count = 0;
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++;
    return count;
  }

  function findUnescaped(text, sequence, from) {
    let index = from;
    while (index < text.length) {
      const found = text.indexOf(sequence, index);
      if (found === -1) return -1;
      if (countBackslashesBefore(text, found) % 2 === 0) return found;
      index = found + 1;
    }
    return -1;
  }

  function findBacktickClose(text, from, runLength) {
    let index = from;
    while (index < text.length) {
      const found = text.indexOf('`', index);
      if (found === -1) return -1;
      let end = found;
      while (end < text.length && text[end] === '`') end++;
      if (end - found === runLength) return found;
      index = end;
    }
    return -1;
  }

  // 行内 $...$：同一行内闭合，首尾不能是空白，避免把 "$5 和 $10" 当成公式
  function findInlineMathClose(text, from) {
    const first = text[from];
    if (!first || /\s/.test(first) || first === '$') return -1;
    let index = from;
    while (index < text.length) {
      const ch = text[index];
      if (ch === '\n') return -1;
      if (ch === '\\') {
        index += 2;
        continue;
      }
      if (ch === '$') {
        const prev = text[index - 1];
        if (prev && !/\s/.test(prev) && prev !== '$' && text[index - 1] !== '\\') return index;
      }
      index++;
    }
    return -1;
  }

  function findFenceEnd(text, openStart, marker, runLength) {
    const lineEndIndex = text.indexOf('\n', openStart);
    if (lineEndIndex === -1) return -1;
    let lineStart = lineEndIndex + 1;
    while (lineStart <= text.length) {
      const nextBreak = text.indexOf('\n', lineStart);
      const lineEnd = nextBreak === -1 ? text.length : nextBreak;
      const line = text.slice(lineStart, lineEnd);
      const match = line.match(/^\s*(`+|~+)\s*$/);
      if (match && match[1][0] === marker && match[1].length >= runLength) {
        return nextBreak === -1 ? text.length : nextBreak + 1;
      }
      if (nextBreak === -1) return -1;
      lineStart = nextBreak + 1;
    }
    return -1;
  }

  // 把数学公式替换成占位符，避免 markdown-it 改写公式里的下划线、星号与反斜杠。
  // 代码块和行内代码里的 $...$ 保持原样。
  function extractMath(source) {
    const text = String(source ?? '').replace(/\r\n?/g, '\n');
    const formulas = [];
    let output = '';
    let index = 0;
    const length = text.length;

    const pushFormula = (html) => {
      formulas.push(html);
      output += MATH_START + (formulas.length - 1) + MATH_END;
    };

    while (index < length) {
      const ch = text[index];
      const atLineStart = index === 0 || text[index - 1] === '\n';

      if ((ch === '`' || ch === '~') && atLineStart) {
        let runEnd = index;
        while (runEnd < length && text[runEnd] === ch) runEnd++;
        const runLength = runEnd - index;
        if (runLength >= 3) {
          const fenceEnd = findFenceEnd(text, runEnd, ch, runLength);
          if (fenceEnd !== -1) {
            output += text.slice(index, fenceEnd);
            index = fenceEnd;
            continue;
          }
        }
      }

      if (ch === '`') {
        let runEnd = index;
        while (runEnd < length && text[runEnd] === '`') runEnd++;
        const runLength = runEnd - index;
        const close = findBacktickClose(text, runEnd, runLength);
        if (close !== -1) {
          const end = close + runLength;
          output += text.slice(index, end);
          index = end;
          continue;
        }
      }

      if (ch === '\\') {
        const next = text[index + 1];
        if (next === '(' || next === '[') {
          const closeSeq = next === '(' ? '\\)' : '\\]';
          const close = findUnescaped(text, closeSeq, index + 2);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 2, close), next === '[');
            if (html) {
              pushFormula(html);
              index = close + 2;
              continue;
            }
          }
        }
        output += text.slice(index, Math.min(length, index + 2));
        index += 2;
        continue;
      }

      if (ch === '$') {
        if (text[index + 1] === '$') {
          const close = findUnescaped(text, '$$', index + 2);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 2, close), true);
            if (html) {
              pushFormula(html);
              index = close + 2;
              continue;
            }
          }
        } else {
          const close = findInlineMathClose(text, index + 1);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 1, close), false);
            if (html) {
              pushFormula(html);
              index = close + 1;
              continue;
            }
          }
        }
        output += ch;
        index++;
        continue;
      }

      output += ch;
      index++;
    }

    return { markdownText: output, formulas };
  }

  function render(source) {
    const input = String(source ?? '').replace(/\r\n?/g, '\n');
    if (!input.trim()) return '';
    const { markdownText, formulas } = extractMath(input);
    const md = getMarkdown();
    let html;
    if (md) {
      html = md.render(markdownText);
    } else {
      html = '<p>' + escapeHtml(markdownText).replace(/\n/g, '<br>') + '</p>';
    }
    return html.replace(MATH_PATTERN, (match, index) => formulas[Number(index)] ?? '');
  }

  root.ATTRichText = Object.freeze({ render });
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).ATTRichText;
}
