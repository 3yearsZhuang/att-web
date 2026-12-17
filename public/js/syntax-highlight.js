'use strict';

// 编辑器语法高亮：在 textarea 下方叠加一层只读高亮代码（textarea 文字透明、光标可见）。
// 纯词法高亮，不改变代码内容；支持 C++ / C / Python / Java。
(function (root) {
  const IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]*/y;
  const NUMBER_RE = /(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[uUlLfF]*/y;

  const KEYWORDS = {
    cpp: new Set([
      'alignas',
      'alignof',
      'and',
      'and_eq',
      'asm',
      'auto',
      'bitand',
      'bitor',
      'break',
      'case',
      'catch',
      'class',
      'compl',
      'concept',
      'const',
      'consteval',
      'constexpr',
      'constinit',
      'const_cast',
      'continue',
      'co_await',
      'co_return',
      'co_yield',
      'decltype',
      'default',
      'delete',
      'do',
      'dynamic_cast',
      'else',
      'enum',
      'explicit',
      'export',
      'extern',
      'for',
      'friend',
      'goto',
      'if',
      'inline',
      'mutable',
      'namespace',
      'new',
      'noexcept',
      'not',
      'not_eq',
      'operator',
      'or',
      'or_eq',
      'private',
      'protected',
      'public',
      'register',
      'reinterpret_cast',
      'requires',
      'return',
      'sizeof',
      'static',
      'static_assert',
      'static_cast',
      'struct',
      'switch',
      'template',
      'this',
      'thread_local',
      'throw',
      'try',
      'typedef',
      'typeid',
      'typename',
      'union',
      'using',
      'virtual',
      'volatile',
      'while',
      'xor',
      'xor_eq',
      'define',
      'include',
      'ifdef',
      'ifndef',
      'endif',
      'pragma',
      'undef',
      'elif',
    ]),
    c: new Set([
      'auto',
      'break',
      'case',
      'const',
      'continue',
      'default',
      'do',
      'else',
      'enum',
      'extern',
      'for',
      'goto',
      'if',
      'inline',
      'register',
      'restrict',
      'return',
      'sizeof',
      'static',
      'struct',
      'switch',
      'typedef',
      'union',
      'volatile',
      'while',
      'define',
      'include',
      'ifdef',
      'ifndef',
      'endif',
      'pragma',
      'undef',
      'elif',
    ]),
    python: new Set([
      'and',
      'as',
      'assert',
      'async',
      'await',
      'break',
      'class',
      'continue',
      'def',
      'del',
      'elif',
      'else',
      'except',
      'finally',
      'for',
      'from',
      'global',
      'if',
      'import',
      'in',
      'is',
      'lambda',
      'nonlocal',
      'not',
      'or',
      'pass',
      'raise',
      'return',
      'try',
      'while',
      'with',
      'yield',
      'match',
      'case',
    ]),
    java: new Set([
      'abstract',
      'assert',
      'break',
      'case',
      'catch',
      'class',
      'const',
      'continue',
      'default',
      'do',
      'else',
      'enum',
      'extends',
      'final',
      'finally',
      'for',
      'goto',
      'if',
      'implements',
      'import',
      'instanceof',
      'interface',
      'native',
      'new',
      'package',
      'private',
      'protected',
      'public',
      'return',
      'static',
      'strictfp',
      'super',
      'switch',
      'synchronized',
      'this',
      'throw',
      'throws',
      'transient',
      'try',
      'volatile',
      'while',
      'var',
      'record',
      'sealed',
      'permits',
      'yield',
      'true',
      'false',
      'null',
    ]),
  };

  const TYPES = {
    cpp: new Set([
      'bool',
      'char',
      'char16_t',
      'char32_t',
      'char8_t',
      'double',
      'float',
      'int',
      'long',
      'short',
      'signed',
      'unsigned',
      'void',
      'wchar_t',
      'size_t',
      'ptrdiff_t',
      'int8_t',
      'int16_t',
      'int32_t',
      'int64_t',
      'uint8_t',
      'uint16_t',
      'uint32_t',
      'uint64_t',
      'string',
      'vector',
      'map',
      'set',
      'multiset',
      'multimap',
      'unordered_map',
      'unordered_set',
      'deque',
      'queue',
      'stack',
      'priority_queue',
      'pair',
      'tuple',
      'array',
      'bitset',
      'list',
      'iterator',
      'const_iterator',
      'stringstream',
      'istringstream',
      'ostringstream',
    ]),
    c: new Set([
      'bool',
      'char',
      'double',
      'float',
      'int',
      'long',
      'short',
      'signed',
      'unsigned',
      'void',
      'size_t',
      'ptrdiff_t',
      'int8_t',
      'int16_t',
      'int32_t',
      'int64_t',
      'uint8_t',
      'uint16_t',
      'uint32_t',
      'uint64_t',
      'FILE',
    ]),
    python: new Set([
      'int',
      'float',
      'str',
      'bool',
      'list',
      'dict',
      'set',
      'tuple',
      'bytes',
      'bytearray',
      'complex',
      'object',
      'type',
      'frozenset',
      'memoryview',
      'slice',
      'Exception',
      'ValueError',
      'TypeError',
      'IndexError',
      'KeyError',
      'RuntimeError',
      'StopIteration',
      'ZeroDivisionError',
    ]),
    java: new Set([
      'boolean',
      'byte',
      'char',
      'double',
      'float',
      'int',
      'long',
      'short',
      'void',
      'String',
      'StringBuilder',
      'Integer',
      'Long',
      'Double',
      'Float',
      'Boolean',
      'Character',
      'Byte',
      'Short',
      'Object',
      'List',
      'ArrayList',
      'LinkedList',
      'Map',
      'HashMap',
      'TreeMap',
      'Set',
      'HashSet',
      'TreeSet',
      'Queue',
      'Deque',
      'ArrayDeque',
      'PriorityQueue',
      'Stack',
      'Vector',
      'Collections',
      'Arrays',
      'Scanner',
      'System',
      'Math',
      'BufferedReader',
      'InputStreamReader',
      'StringTokenizer',
      'IOException',
      'BigInteger',
      'Comparator',
      'Iterator',
      'Pair',
    ]),
  };

  const LITERALS = {
    cpp: new Set(['true', 'false', 'nullptr', 'NULL', 'INT_MAX', 'INT_MIN', 'LLONG_MAX', 'LLONG_MIN', 'INF']),
    c: new Set(['true', 'false', 'NULL', 'EOF', 'INT_MAX', 'INT_MIN', 'LLONG_MAX', 'LLONG_MIN', 'INF']),
    python: new Set(['True', 'False', 'None']),
    java: new Set(['true', 'false', 'null']),
  };

  const BUILTINS = {
    python: new Set([
      'print',
      'len',
      'range',
      'enumerate',
      'zip',
      'map',
      'filter',
      'sorted',
      'reversed',
      'list',
      'dict',
      'set',
      'tuple',
      'sum',
      'min',
      'max',
      'abs',
      'pow',
      'divmod',
      'round',
      'int',
      'float',
      'str',
      'bool',
      'input',
      'open',
      'ord',
      'chr',
      'hex',
      'bin',
      'oct',
      'any',
      'all',
      'isinstance',
      'issubclass',
      'iter',
      'next',
      'super',
      'getattr',
      'setattr',
      'hasattr',
      'id',
      'hash',
      'repr',
      'format',
      'type',
      'callable',
      'staticmethod',
      'classmethod',
      'property',
      'Exception',
      'ValueError',
      'TypeError',
      'IndexError',
      'KeyError',
    ]),
    cpp: new Set(['printf', 'scanf', 'puts', 'getchar', 'putchar', 'memset', 'memcpy', 'strlen', 'sort']),
    c: new Set([
      'printf',
      'scanf',
      'puts',
      'getchar',
      'putchar',
      'memset',
      'memcpy',
      'strlen',
      'qsort',
      'malloc',
      'calloc',
      'free',
    ]),
    java: new Set(['System', 'Math', 'Scanner']),
  };

  const LINE_COMMENT = { cpp: '//', c: '//', python: '#', java: '//' };
  const HAS_BLOCK_COMMENT = new Set(['cpp', 'c', 'java']);
  const HAS_PREPROC = new Set(['cpp', 'c']);

  function normalizeLanguage(language) {
    const normalized = String(language || '').toLowerCase();
    if (normalized === 'c' || normalized === 'cpp' || normalized === 'python' || normalized === 'java')
      return normalized;
    if (normalized === 'c++' || normalized === 'cc' || normalized === 'g++') return 'cpp';
    return 'cpp';
  }

  function escapeHtml(value) {
    if (root.ATTUtil && typeof root.ATTUtil.escapeHtml === 'function') return root.ATTUtil.escapeHtml(value);
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isIdentChar(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      ch === '_' ||
      ch === '$'
    );
  }

  function isDigit(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return code >= 48 && code <= 57;
  }

  function readQuoted(code, start, quote) {
    let i = start + 1;
    while (i < code.length) {
      const ch = code[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) return i + 1;
      if (ch === '\n') return i;
      i++;
    }
    return code.length;
  }

  function readPythonString(code, start) {
    const triple = code.startsWith('"""', start) || code.startsWith("'''", start);
    if (triple) {
      const quote = code.slice(start, start + 3);
      const end = code.indexOf(quote, start + 3);
      return end < 0 ? code.length : end + 3;
    }
    const quote = code[start];
    let i = start + 1;
    while (i < code.length) {
      const ch = code[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) return i + 1;
      if (ch === '\n') return i;
      i++;
    }
    return code.length;
  }

  function tokenize(code, language) {
    const source = String(code ?? '');
    const lang = normalizeLanguage(language);
    const keywords = KEYWORDS[lang] || KEYWORDS.cpp;
    const types = TYPES[lang] || TYPES.cpp;
    const literals = LITERALS[lang] || LITERALS.cpp;
    const builtins = BUILTINS[lang] || new Set();
    const lineComment = LINE_COMMENT[lang] || '//';
    const blockComment = HAS_BLOCK_COMMENT.has(lang);
    const preproc = HAS_PREPROC.has(lang);
    const tokens = [];
    let i = 0;
    let lineStart = true;

    const push = (type, value) => {
      if (!value) return;
      const last = tokens[tokens.length - 1];
      if (last && last.type === type && type === 'plain') last.value += value;
      else tokens.push({ type, value });
    };

    while (i < source.length) {
      // 预处理指令（C/C++）：行首（允许前导空白）到行尾
      if (preproc && lineStart) {
        let j = i;
        while (j < source.length && (source[j] === ' ' || source[j] === '\t')) j++;
        if (source[j] === '#') {
          let end = source.indexOf('\n', j);
          if (end < 0) end = source.length;
          push('plain', source.slice(i, j));
          push('preproc', source.slice(j, end));
          i = end;
          continue;
        }
      }

      const ch = source[i];

      // 注释
      if (source.startsWith(lineComment, i)) {
        let end = source.indexOf('\n', i);
        if (end < 0) end = source.length;
        push('comment', source.slice(i, end));
        i = end;
        lineStart = false;
        continue;
      }
      if (blockComment && ch === '/' && source[i + 1] === '*') {
        let end = source.indexOf('*/', i + 2);
        end = end < 0 ? source.length : end + 2;
        push('comment', source.slice(i, end));
        i = end;
        lineStart = false;
        continue;
      }

      // 字符串
      if (lang === 'python' && (ch === '"' || ch === "'")) {
        const end = readPythonString(source, i);
        push('string', source.slice(i, end));
        i = end;
        lineStart = false;
        continue;
      }
      if (lang !== 'python' && (ch === '"' || ch === "'")) {
        const end = readQuoted(source, i, ch);
        push('string', source.slice(i, end));
        i = end;
        lineStart = false;
        continue;
      }

      // 数字
      if (isDigit(ch)) {
        NUMBER_RE.lastIndex = i;
        const m = NUMBER_RE.exec(source);
        if (m && m[0]) {
          push('number', m[0]);
          i += m[0].length;
          lineStart = false;
          continue;
        }
      }

      // 标识符 / 关键字 / 类型 / 函数调用
      if (/[A-Za-z_$]/.test(ch)) {
        IDENT_RE.lastIndex = i;
        const m = IDENT_RE.exec(source);
        const word = m ? m[0] : ch;
        let k = i + word.length;
        let look = k;
        while (look < source.length && (source[look] === ' ' || source[look] === '\t')) look++;
        const nextChar = source[look];
        let type = 'plain';
        if (keywords.has(word)) type = 'keyword';
        else if (literals.has(word)) type = 'literal';
        else if (types.has(word)) type = 'type';
        else if (builtins.has(word)) type = 'builtin';
        else if (nextChar === '(') type = 'function';
        push(type, word);
        i = k;
        lineStart = false;
        continue;
      }

      // 空白与其它字符
      if (ch === '\n') {
        push('plain', ch);
        i++;
        lineStart = true;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        let end = i + 1;
        while (end < source.length && (source[end] === ' ' || source[end] === '\t' || source[end] === '\r')) end++;
        push('plain', source.slice(i, end));
        i = end;
        continue;
      }
      push('plain', ch);
      i++;
      lineStart = false;
    }
    return tokens;
  }

  function highlightToHtml(code, language) {
    const tokens = tokenize(code, language);
    let html = '';
    for (const token of tokens) {
      const escaped = escapeHtml(token.value);
      html += token.type === 'plain' ? escaped : `<span class="tok-${token.type}">${escaped}</span>`;
    }
    return html;
  }

  // ===== DOM 层（浏览器环境） =====
  let bound = false;
  let queueScheduled = false;

  function getElements() {
    if (typeof document === 'undefined') return null;
    const textarea = document.getElementById('codeInput');
    const layer = document.getElementById('codeHighlight');
    if (!textarea || !layer) return null;
    return { textarea, layer };
  }

  function syncScroll() {
    const els = getElements();
    if (!els) return;
    els.layer.scrollTop = els.textarea.scrollTop;
    els.layer.scrollLeft = els.textarea.scrollLeft;
  }

  function renderNow() {
    const els = getElements();
    if (!els) return;
    const language = document.getElementById('langSelect')?.value || 'cpp';
    const code = els.textarea.value;
    els.layer.innerHTML = highlightToHtml(code, language) + (code.endsWith('\n') ? '\n' : '');
    document.body.classList.add('syntax-ready');
    syncScroll();
  }

  function refresh() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (queueScheduled) return;
    queueScheduled = true;
    const raf =
      typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame : (fn) => setTimeout(fn, 0);
    raf(() => {
      queueScheduled = false;
      renderNow();
    });
  }

  function bind() {
    if (bound || typeof document === 'undefined') return;
    const els = getElements();
    if (!els) return;
    bound = true;
    const { textarea } = els;
    textarea.addEventListener('scroll', syncScroll);
    textarea.addEventListener('compositionstart', () => {
      document.body.classList.add('syntax-composing');
    });
    textarea.addEventListener('compositionend', () => {
      document.body.classList.remove('syntax-composing');
      refresh();
    });
    if (typeof document.readyState === 'string' && document.readyState !== 'loading') renderNow();
    else document.addEventListener('DOMContentLoaded', renderNow, { once: true });
    window.addEventListener('resize', syncScroll);
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
    else bind();
    // 保险：即使 bind 时 DOM 尚未就绪，DOMContentLoaded 之后再绑定一次
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  }

  root.ATTSyntax = Object.freeze({
    tokenize,
    highlightToHtml,
    refresh,
    syncScroll,
  });
})(typeof window !== 'undefined' ? window : globalThis);
