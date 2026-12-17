'use strict';

// 编辑器错误标注：在代码区叠加行高亮与波浪线，并把对应行号标红。
// 只负责展示与跳转，报错文本的解析由 window.ATTDiagnostics 完成。
(function (root) {
  const TAB_SIZE = 4;
  const IDENTIFIER = /[A-Za-z0-9_$]/;

  let els = null;
  let resizeWatched = false;
  let diagnostics = [];
  let snapshotLines = [];
  let metricsCache = null;
  let lineNodes = [];

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function ensureElements() {
    if (els) return els;
    if (typeof document === 'undefined') return null;
    const textarea = document.getElementById('codeInput');
    if (!textarea) return null;
    els = {
      textarea,
      overlay: document.getElementById('editorAnnotations'),
      lineNumbers: document.getElementById('lineNumbers'),
    };
    textarea.addEventListener('scroll', () => {
      syncGutterScroll();
      layoutOverlay();
    });
    if (!resizeWatched && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      resizeWatched = true;
      window.addEventListener('resize', () => {
        metricsCache = null;
        layoutOverlay();
      });
      if (typeof ResizeObserver === 'function' && textarea.parentElement) {
        const observer = new ResizeObserver(() => {
          metricsCache = null;
          layoutOverlay();
        });
        observer.observe(textarea);
      }
    }
    return els;
  }

  function measureCharWidth(textarea, style) {
    if (typeof document === 'undefined' || !textarea.parentElement) return 0;
    const probe = document.createElement('span');
    probe.textContent = '0'.repeat(40);
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;pointer-events:none;left:-9999px;top:0';
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.style.fontStyle = style.fontStyle;
    probe.style.letterSpacing = style.letterSpacing;
    textarea.parentElement.appendChild(probe);
    let width = 0;
    try {
      const rect = probe.getBoundingClientRect();
      width = (rect && rect.width) || probe.offsetWidth || 0;
    } finally {
      probe.remove();
    }
    return width / 40;
  }

  function measure() {
    if (metricsCache) return metricsCache;
    const { textarea } = els;
    const style = window.getComputedStyle(textarea);
    const fontSize = parseFloat(style.fontSize) || 13;
    let lineHeight = parseFloat(style.lineHeight);
    if (!Number.isFinite(lineHeight)) lineHeight = fontSize * 1.5;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const charWidth = measureCharWidth(textarea, style) || fontSize * 0.6;
    metricsCache = { fontSize, lineHeight, paddingTop, paddingLeft, charWidth };
    return metricsCache;
  }

  function isWideChar(code) {
    return (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6)
    );
  }

  // 把源码列号换算成显示列宽：Tab 对齐到 4 列，中文等全角字符占 2 列
  function displayColumn(lineText, rawIndex) {
    const text = lineText || '';
    const end = clamp(rawIndex, 0, text.length);
    let column = 0;
    for (let i = 0; i < end; i++) {
      const code = text.charCodeAt(i);
      if (code === 9) column += TAB_SIZE - (column % TAB_SIZE);
      else column += isWideChar(code) ? 2 : 1;
    }
    return column;
  }

  // 计算需要画波浪线的源码区间 [start, end)，end 可能等于 len + 1（指向行尾之后）
  function computeRawRange(lineText, diag) {
    const text = lineText || '';
    const len = text.length;
    if (Number.isInteger(diag.column) && diag.column >= 1) {
      const start = Math.min(diag.column - 1, len);
      if (start >= len) return { start: len, end: len + 1 };
      let end;
      if (Number.isInteger(diag.endColumn) && diag.endColumn >= diag.column) {
        end = Math.min(diag.endColumn, len);
      } else {
        end = start + 1;
        if (IDENTIFIER.test(text[start])) {
          while (end < len && IDENTIFIER.test(text[end])) end++;
        }
      }
      if (end <= start) end = start + 1;
      return { start, end };
    }
    if (!len) return { start: 0, end: 1 };
    const first = text.search(/\S/);
    if (first < 0) return { start: 0, end: 1 };
    const end = text.replace(/\s+$/, '').length;
    return { start: first, end: Math.max(first + 1, end) };
  }

  function layoutOverlay() {
    const bound = ensureElements();
    if (!bound || !bound.overlay || !lineNodes.length) return;
    const { textarea } = bound;
    const metrics = measure();
    const scrollTop = textarea.scrollTop || 0;
    const scrollLeft = textarea.scrollLeft || 0;
    const viewHeight = textarea.clientHeight || 0;
    for (const node of lineNodes) {
      const top = metrics.paddingTop + (node.line - 1) * metrics.lineHeight - scrollTop;
      if (viewHeight > 0 && (top + metrics.lineHeight < 0 || top > viewHeight)) {
        node.el.style.display = 'none';
        continue;
      }
      node.el.style.display = '';
      node.el.style.top = top + 'px';
      node.el.style.height = metrics.lineHeight + 'px';
      for (const squiggle of node.squiggles) {
        const range = computeRawRange(node.lineText, squiggle.diag);
        const len = node.lineText.length;
        const startDisp = displayColumn(node.lineText, Math.min(range.start, len));
        let endDisp = displayColumn(node.lineText, Math.min(range.end, len));
        if (range.end > len) endDisp += range.end - len;
        if (endDisp <= startDisp) endDisp = startDisp + 1;
        squiggle.el.style.left = metrics.paddingLeft + startDisp * metrics.charWidth - scrollLeft + 'px';
        squiggle.el.style.width = Math.max(metrics.charWidth, (endDisp - startDisp) * metrics.charWidth) + 'px';
      }
    }
  }

  function renderOverlay() {
    const bound = ensureElements();
    lineNodes = [];
    if (!bound || !bound.overlay) return;
    bound.overlay.replaceChildren();
    const byLine = new Map();
    for (const diag of diagnostics) {
      if (!Number.isInteger(diag.line) || diag.line < 1) continue;
      let entry = byLine.get(diag.line);
      if (!entry) {
        entry = { line: diag.line, lineText: snapshotLines[diag.line - 1] ?? '', diags: [] };
        byLine.set(diag.line, entry);
      }
      entry.diags.push(diag);
    }
    const fragment = document.createDocumentFragment();
    for (const entry of [...byLine.values()].sort((a, b) => a.line - b.line)) {
      const lineEl = document.createElement('div');
      const runtime = entry.diags.some((diag) => diag.stage === 'runtime');
      lineEl.className = 'ea-line' + (runtime ? ' runtime' : '');
      const band = document.createElement('div');
      band.className = 'ea-band';
      lineEl.appendChild(band);
      const squiggles = entry.diags.map((diag) => {
        const el = document.createElement('span');
        el.className = 'ea-squiggle' + (diag.stage === 'runtime' ? ' runtime' : '');
        lineEl.appendChild(el);
        return { el, diag };
      });
      fragment.appendChild(lineEl);
      lineNodes.push({ el: lineEl, line: entry.line, lineText: entry.lineText, squiggles });
    }
    bound.overlay.appendChild(fragment);
    layoutOverlay();
  }

  function lineSeverity(line) {
    let severity = null;
    for (const diag of diagnostics) {
      if (diag.line !== line) continue;
      if (diag.stage === 'runtime') return 'runtime';
      severity = 'error';
    }
    return severity;
  }

  function syncGutterScroll() {
    if (!els || !els.lineNumbers) return;
    els.lineNumbers.scrollTop = els.textarea.scrollTop || 0;
  }

  function refreshGutter() {
    const bound = ensureElements();
    if (!bound || !bound.lineNumbers) return;
    const { textarea, lineNumbers } = bound;
    const count = textarea.value.split('\n').length;
    const fragment = document.createDocumentFragment();
    for (let line = 1; line <= count; line++) {
      const row = document.createElement('div');
      row.className = 'ln';
      const severity = lineSeverity(line);
      if (severity === 'runtime') row.classList.add('runtime');
      else if (severity === 'error') row.classList.add('error');
      row.textContent = String(line);
      fragment.appendChild(row);
    }
    lineNumbers.replaceChildren(fragment);
    syncGutterScroll();
  }

  function revealFirstError() {
    const bound = ensureElements();
    if (!bound) return;
    const diag = diagnostics.find((item) => Number.isInteger(item.line));
    if (!diag) return;
    const { textarea } = bound;
    const viewHeight = textarea.clientHeight || 0;
    if (viewHeight <= 0) return;
    const metrics = measure();
    const lineTop = metrics.paddingTop + (diag.line - 1) * metrics.lineHeight;
    const lineBottom = lineTop + metrics.lineHeight;
    const viewTop = textarea.scrollTop || 0;
    const viewBottom = viewTop + viewHeight;
    if (lineTop < viewTop || lineBottom > viewBottom) {
      textarea.scrollTop = Math.max(0, lineTop - Math.max(16, viewHeight / 3));
      syncGutterScroll();
      layoutOverlay();
    }
  }

  function setDiagnostics(list) {
    const bound = ensureElements();
    const source = Array.isArray(list) ? list : [];
    const text = bound ? bound.textarea.value : '';
    snapshotLines = String(text).split('\n');
    diagnostics = [];
    for (const item of source) {
      if (!item || typeof item !== 'object') continue;
      const message = typeof item.message === 'string' ? item.message.trim() : '';
      if (!message) continue;
      const line = Number.isInteger(item.line) && item.line > 0 ? item.line : null;
      const column = line && Number.isInteger(item.column) && item.column > 0 ? item.column : null;
      const endColumn =
        line && column && Number.isInteger(item.endColumn) && item.endColumn >= column ? item.endColumn : null;
      diagnostics.push({
        severity: 'error',
        stage: item.stage === 'runtime' ? 'runtime' : 'compile',
        line,
        column,
        endColumn,
        message,
        _lineText: line ? (snapshotLines[line - 1] ?? '') : null,
      });
    }
    metricsCache = null;
    renderOverlay();
    refreshGutter();
    revealFirstError();
    return diagnostics.length;
  }

  // 代码编辑后，把已经改动或越界的那一行诊断移除，其余行继续保留标注
  function handleInput() {
    const bound = ensureElements();
    if (!bound || !diagnostics.length) return false;
    const lines = bound.textarea.value.split('\n');
    const kept = diagnostics.filter((diag) => {
      if (!Number.isInteger(diag.line) || diag.line < 1 || diag.line > lines.length) return false;
      if (typeof diag._lineText !== 'string') return false;
      return lines[diag.line - 1] === diag._lineText;
    });
    if (kept.length === diagnostics.length) return false;
    diagnostics = kept;
    renderOverlay();
    return true;
  }

  function clear() {
    diagnostics = [];
    snapshotLines = [];
    renderOverlay();
    refreshGutter();
  }

  function jumpTo(index) {
    const bound = ensureElements();
    if (!bound) return false;
    const diag = diagnostics[index];
    if (!diag || !Number.isInteger(diag.line)) return false;
    const { textarea } = bound;
    const metrics = measure();
    const lines = textarea.value.split('\n');
    const lineIndex = clamp(diag.line - 1, 0, lines.length - 1);
    const lineText = lines[lineIndex] ?? '';
    const range = computeRawRange(lineText, diag);
    let lineStart = 0;
    for (let i = 0; i < lineIndex; i++) lineStart += lines[i].length + 1;
    const start = lineStart + clamp(range.start, 0, lineText.length);
    const end = lineStart + clamp(range.end, 0, lineText.length);
    textarea.focus({ preventScroll: true });
    if (typeof textarea.setSelectionRange === 'function') {
      textarea.setSelectionRange(start, Math.max(start, end));
    }
    const viewHeight = textarea.clientHeight || 0;
    if (viewHeight > 0) {
      const lineTop = metrics.paddingTop + lineIndex * metrics.lineHeight;
      textarea.scrollTop = Math.max(0, lineTop - viewHeight / 3);
    }
    const viewWidth = textarea.clientWidth || 0;
    if (viewWidth > 0) {
      const col = displayColumn(lineText, clamp(range.start, 0, lineText.length));
      const x = metrics.paddingLeft + col * metrics.charWidth;
      const currentLeft = textarea.scrollLeft || 0;
      if (x < currentLeft + metrics.paddingLeft || x > currentLeft + viewWidth - 48) {
        textarea.scrollLeft = Math.max(0, x - viewWidth / 3);
      }
    }
    syncGutterScroll();
    layoutOverlay();
    return true;
  }

  function getDiagnostics() {
    return diagnostics.map(({ _lineText, ...rest }) => ({ ...rest }));
  }

  root.ATTCodeErrors = Object.freeze({
    setDiagnostics,
    clear,
    handleInput,
    refreshGutter,
    jumpTo,
    getDiagnostics,
    getLineSeverity: lineSeverity,
  });
})(typeof window !== 'undefined' ? window : globalThis);
