'use strict';

// 解析 g++ / gcc、javac、Python 的报错文本，输出可定位到行列的诊断信息。
// 浏览器端挂到 window.ATTDiagnostics；Node 环境可直接 require 用于测试。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATTDiagnostics = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const MAIN_FILES = Object.freeze({
    cpp: 'solution.cpp',
    c: 'solution.c',
    python: 'solution.py',
    java: 'Main.java',
  });

  // 例：solution.cpp:5:5: error: expected ';' / Main.java:3: 错误: 需要';'
  // gcc 的 "fatal error" 必须排在 "error" 前面
  const FILE_HEADER =
    /^(.*?\.(?:cpp|cxx|cc|c\+\+|hpp|hh|h|java|py)):(\d+)(?::(\d+))?:\s*(fatal error|error|warning|错误|警告)\s*[:：]\s*(.*)$/i;
  // Python 报错中源码与 ^ 标记行固定带 4 个空格缩进前缀
  const PY_SOURCE_PREFIX = 4;

  function baseName(file) {
    const normalized = String(file || '').replace(/\\/g, '/');
    return normalized.slice(normalized.lastIndexOf('/') + 1);
  }

  function createFileMatcher(language, fileName) {
    const expected = fileName || MAIN_FILES[language] || null;
    if (!expected) return () => true;
    const expectedBase = baseName(expected);
    return (file) => baseName(file) === expectedBase;
  }

  function makeDiagnostic(fields) {
    const line = Number.isInteger(fields.line) && fields.line > 0 ? fields.line : null;
    const column = line && Number.isInteger(fields.column) && fields.column > 0 ? fields.column : null;
    const endColumn =
      line && column && Number.isInteger(fields.endColumn) && fields.endColumn >= column ? fields.endColumn : null;
    return {
      severity: 'error',
      stage: fields.stage === 'runtime' ? 'runtime' : 'compile',
      language: fields.language || null,
      line,
      column,
      endColumn,
      message: String(fields.message || '').trim() || '未知错误',
      file: fields.file || null,
    };
  }

  function dedupe(list) {
    const seen = new Set();
    const result = [];
    for (const item of list) {
      const key = [item.line, item.column, item.endColumn, item.message].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
    }
    return result;
  }

  // 查找 javac 在报错行下方打印的 "^" 行
  function findJavaCaret(lines, start) {
    for (let i = start; i < Math.min(lines.length, start + 4); i++) {
      const line = lines[i];
      if (FILE_HEADER.test(line)) return null;
      if (/^[ \t]*\^+[ \t]*$/.test(line)) return line;
    }
    return null;
  }

  // gcc 在报错下方打印源码与 ^~~~ 标记，用 ~ 的数量估算高亮范围
  function findGccCaretLength(lines, start, column) {
    if (column == null) return null;
    for (let i = start; i < Math.min(lines.length, start + 4); i++) {
      const line = lines[i];
      if (FILE_HEADER.test(line)) return null;
      const bar = line.indexOf('|');
      const segment = bar >= 0 ? line.slice(bar + 1) : line;
      const match = /^\s*(\^[~^]*)\s*$/.exec(segment);
      if (match) return match[1].length;
    }
    return null;
  }

  function parseHeaderDiagnostics(lines, options) {
    const { matchesFile, language } = options;
    const diagnostics = [];
    for (let i = 0; i < lines.length; i++) {
      const match = FILE_HEADER.exec(lines[i]);
      if (!match) continue;
      const kind = match[4].toLowerCase();
      if (kind === 'warning' || kind === '警告') continue; // 只收集错误
      const file = match[1];
      if (!matchesFile(file)) continue;
      const line = Number(match[2]);
      let column = match[3] ? Number(match[3]) : null;
      let endColumn = null;
      const message = match[5].trim();
      if (file.toLowerCase().endsWith('.java')) {
        const caretLine = findJavaCaret(lines, i + 1);
        if (caretLine) {
          const caretIndex = caretLine.indexOf('^');
          if (column == null && caretIndex >= 0) column = caretIndex + 1;
          const count = (caretLine.match(/\^/g) || []).length;
          if (column != null && count > 0) endColumn = column + count - 1;
        }
      } else {
        const length = findGccCaretLength(lines, i + 1, column);
        if (column != null && length) endColumn = column + length - 1;
      }
      diagnostics.push(
        makeDiagnostic({
          stage: 'compile',
          language: language || null,
          line,
          column,
          endColumn,
          message,
          file,
        }),
      );
    }
    return diagnostics;
  }

  function parsePythonCompile(lines, options) {
    const { matchesFile, language } = options;
    const diagnostics = [];
    for (let i = 0; i < lines.length; i++) {
      const header = /^\s*File "(.+?)", line (\d+)\s*$/.exec(lines[i]);
      if (header && matchesFile(header[1])) {
        const line = Number(header[2]);
        let column = null;
        let endColumn = null;
        let message = null;
        for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
          const raw = lines[j];
          const trimmed = raw.trim();
          if (!trimmed) continue;
          if (/^\s*File "/.test(raw)) break;
          if (/^[~^][~^ \t]*$/.test(trimmed)) {
            const markerIndex = raw.search(/[~^]/);
            if (markerIndex >= 0) {
              column = Math.max(1, markerIndex - PY_SOURCE_PREFIX + 1);
              const count = trimmed.replace(/\s+/g, '').length;
              endColumn = column + Math.max(1, count) - 1;
            }
            continue;
          }
          const err = /^([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s*(.*)$/.exec(trimmed);
          if (err) {
            message = trimmed;
            break;
          }
        }
        if (message) {
          diagnostics.push(
            makeDiagnostic({
              stage: 'compile',
              language: language || 'python',
              line,
              column,
              endColumn,
              message,
              file: header[1],
            }),
          );
        }
        continue;
      }

      // 旧版 / 部分 Python 只输出一行：Sorry: IndentationError: ... (solution.py, line 2)
      const sorry = /^(?:Sorry:\s*)?([A-Za-z_][\w.]*(?:Error|Exception)):\s*(.*?)\s*\((.+?),\s*line (\d+)\)\s*$/.exec(
        lines[i].trim(),
      );
      if (sorry && matchesFile(sorry[3])) {
        diagnostics.push(
          makeDiagnostic({
            stage: 'compile',
            language: language || 'python',
            line: Number(sorry[4]),
            message: `${sorry[1]}: ${sorry[2]}`,
            file: sorry[3],
          }),
        );
      }
    }
    return diagnostics;
  }

  function parsePythonRuntime(lines, options) {
    const { matchesFile, language } = options;
    let lastMainFrame = null;
    let lastFrame = null;
    let errorLine = null;

    for (let i = 0; i < lines.length; i++) {
      const frameMatch = /^\s*File "(.+?)", line (\d+)(?:, in .+)?\s*$/.exec(lines[i]);
      if (frameMatch) {
        const frame = {
          file: frameMatch[1],
          line: Number(frameMatch[2]),
          column: null,
          endColumn: null,
        };
        for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
          const raw = lines[j];
          const trimmed = raw.trim();
          if (!trimmed) break;
          if (/^\s*File "/.test(raw)) break;
          if (/^[~^][~^ \t]*$/.test(trimmed)) {
            const markerIndex = raw.search(/[~^]/);
            if (markerIndex >= 0) {
              frame.column = Math.max(1, markerIndex - PY_SOURCE_PREFIX + 1);
              const count = trimmed.replace(/\s+/g, '').length;
              frame.endColumn = frame.column + Math.max(1, count) - 1;
            }
            break;
          }
          if (/^[A-Za-z_][\w.]*(?:Error|Exception|Interrupt)\s*:/.test(trimmed)) break;
        }
        lastFrame = frame;
        if (matchesFile(frame.file)) lastMainFrame = frame;
        continue;
      }
      const err = /^([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s*(.*)$/.exec(lines[i].trim());
      if (err) errorLine = lines[i].trim();
    }

    if (!errorLine) return [];
    const frame = lastMainFrame || lastFrame;
    if (!frame) {
      return [
        makeDiagnostic({
          stage: 'runtime',
          language: language || 'python',
          message: errorLine,
        }),
      ];
    }
    return [
      makeDiagnostic({
        stage: 'runtime',
        language: language || 'python',
        line: lastMainFrame ? frame.line : null,
        column: lastMainFrame ? frame.column : null,
        endColumn: lastMainFrame ? frame.endColumn : null,
        message: errorLine,
        file: lastMainFrame ? frame.file : null,
      }),
    ];
  }

  function parseJavaRuntime(lines, options) {
    const { matchesFile, language } = options;
    let message = null;
    let line = null;
    let file = null;
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!message) {
        const header =
          /^(?:Exception in thread "[^"]*"\s+|Caused by:\s+)?((?:[\w$]+\.)*([\w$]+(?:Exception|Error)))(?::\s*(.*))?$/.exec(
            trimmed,
          );
        if (header) message = header[2] + (header[3] ? `: ${header[3]}` : '');
      }
      if (line == null) {
        const frame = /^\s*at\s+.*\((.+):(\d+)\)\s*$/.exec(raw);
        if (frame && matchesFile(frame[1])) {
          line = Number(frame[2]);
          file = frame[1];
        }
      }
    }
    if (!message) return [];
    return [
      makeDiagnostic({
        stage: 'runtime',
        language: language || 'java',
        line,
        message,
        file,
      }),
    ];
  }

  function parseRuntimeError(raw, options = {}) {
    const text = String(raw ?? '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return [];
    const lines = text.split('\n');
    const language = options.language || '';
    const matchesFile = createFileMatcher(language, options.fileName);
    const looksPython =
      language === 'python' ||
      /Traceback \(most recent call last\)/.test(text) ||
      /^\s*File ".+", line \d+/m.test(text);
    if (looksPython) {
      const python = parsePythonRuntime(lines, { matchesFile, language: 'python' });
      if (python.length) return python;
    }
    const looksJava = language === 'java' || /Exception in thread|Caused by:|\bat\s+[\w$.]+\([^()]+:\d+\)/.test(text);
    if (looksJava) {
      return parseJavaRuntime(lines, { matchesFile, language: 'java' });
    }
    return [];
  }

  function parseCompilerOutput(raw, options = {}) {
    const text = String(raw ?? '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return [];
    const lines = text.split('\n');
    const language = options.language || '';
    const matchesFile = createFileMatcher(language, options.fileName);
    let diagnostics = [];
    if (language === 'python') {
      diagnostics = parsePythonCompile(lines, { matchesFile, language: 'python' });
    } else {
      diagnostics = parseHeaderDiagnostics(lines, { matchesFile, language });
      if (!diagnostics.length && !Object.hasOwn(MAIN_FILES, language)) {
        diagnostics = parsePythonCompile(lines, { matchesFile, language: language || 'python' });
      }
    }
    return dedupe(diagnostics);
  }

  function parseError(raw, options = {}) {
    const text = String(raw ?? '');
    const stage = options.stage === 'runtime' ? 'runtime' : 'compile';
    if (stage === 'runtime' || /Traceback \(most recent call last\)/.test(text)) {
      return dedupe(parseRuntimeError(raw, options));
    }
    return parseCompilerOutput(raw, options);
  }

  return Object.freeze({
    MAIN_FILES,
    parseError,
    parseCompilerOutput,
    parseRuntimeError,
  });
});
