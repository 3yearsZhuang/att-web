'use strict';

// 编辑器代码补全：输入单词前缀时弹出候选，Tab / Enter 采用当前候选，↑↓ 切换，Esc 关闭。
// 单词表覆盖 C++ / C / Python / Java 的常用关键字、类型、容器与标准库函数。
(function (root) {
  const DICTIONARIES = {
    cpp: [
      'alignas',
      'alignof',
      'auto',
      'bool',
      'break',
      'case',
      'catch',
      'char',
      'char16_t',
      'char32_t',
      'class',
      'const',
      'constexpr',
      'const_cast',
      'continue',
      'decltype',
      'default',
      'delete',
      'do',
      'double',
      'else',
      'enum',
      'explicit',
      'extern',
      'false',
      'float',
      'for',
      'friend',
      'goto',
      'if',
      'inline',
      'int',
      'long',
      'mutable',
      'namespace',
      'new',
      'noexcept',
      'nullptr',
      'operator',
      'private',
      'protected',
      'public',
      'register',
      'reinterpret_cast',
      'return',
      'short',
      'signed',
      'sizeof',
      'static',
      'static_assert',
      'static_cast',
      'struct',
      'switch',
      'template',
      'this',
      'throw',
      'true',
      'try',
      'typedef',
      'typename',
      'union',
      'unsigned',
      'using',
      'virtual',
      'void',
      'volatile',
      'while',
      'vector',
      'string',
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
      'size_t',
      'int64_t',
      'uint64_t',
      'stringstream',
      'long',
      'sort',
      'stable_sort',
      'reverse',
      'unique',
      'lower_bound',
      'upper_bound',
      'binary_search',
      'max',
      'min',
      'abs',
      'swap',
      'memset',
      'memcpy',
      'fill',
      'accumulate',
      'next_permutation',
      'prev_permutation',
      'gcd',
      'lcm',
      'iota',
      'count',
      'find',
      'erase',
      'insert',
      'push_back',
      'pop_back',
      'emplace_back',
      'size',
      'empty',
      'clear',
      'begin',
      'end',
      'rbegin',
      'rend',
      'front',
      'back',
      'first',
      'second',
      'length',
      'substr',
      'c_str',
      'to_string',
      'stoi',
      'stoll',
      'ios',
      'sync_with_stdio',
      'cin',
      'cout',
      'cerr',
      'endl',
      'printf',
      'scanf',
      'INT_MAX',
      'INT_MIN',
      'LLONG_MAX',
      'LLONG_MIN',
      'INF',
      'MOD',
      'std',
    ],
    c: [
      'auto',
      'bool',
      'break',
      'case',
      'char',
      'const',
      'continue',
      'default',
      'do',
      'double',
      'else',
      'enum',
      'extern',
      'false',
      'float',
      'for',
      'goto',
      'if',
      'inline',
      'int',
      'long',
      'register',
      'restrict',
      'return',
      'short',
      'signed',
      'sizeof',
      'static',
      'struct',
      'switch',
      'true',
      'typedef',
      'union',
      'unsigned',
      'void',
      'volatile',
      'while',
      'size_t',
      'int64_t',
      'uint64_t',
      'int32_t',
      'uint32_t',
      'NULL',
      'EOF',
      'INT_MAX',
      'INT_MIN',
      'LLONG_MAX',
      'LLONG_MIN',
      'INF',
      'MOD',
      'scanf',
      'printf',
      'puts',
      'getchar',
      'putchar',
      'memset',
      'memcpy',
      'strlen',
      'strcmp',
      'strcpy',
      'qsort',
      'malloc',
      'calloc',
      'realloc',
      'free',
      'abs',
      'max',
      'min',
      'sizeof',
      'FILE',
    ],
    python: [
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
      'True',
      'False',
      'None',
      'print',
      'input',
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
      'append',
      'extend',
      'pop',
      'insert',
      'remove',
      'index',
      'count',
      'sort',
      'reverse',
      'copy',
      'split',
      'join',
      'strip',
      'lstrip',
      'rstrip',
      'replace',
      'startswith',
      'endswith',
      'lower',
      'upper',
      'isdigit',
      'isalpha',
      'find',
      'get',
      'keys',
      'values',
      'items',
      'update',
      'deque',
      'defaultdict',
      'Counter',
      'heapq',
      'heappush',
      'heappop',
      'bisect',
      'bisect_left',
      'bisect_right',
      'sys',
      'stdin',
      'stdout',
      'math',
      'gcd',
      'sqrt',
      'ceil',
      'floor',
      'inf',
      'exit',
    ],
    java: [
      'abstract',
      'assert',
      'boolean',
      'break',
      'byte',
      'case',
      'catch',
      'char',
      'class',
      'const',
      'continue',
      'default',
      'do',
      'double',
      'else',
      'enum',
      'extends',
      'final',
      'finally',
      'float',
      'for',
      'goto',
      'if',
      'implements',
      'import',
      'instanceof',
      'int',
      'interface',
      'long',
      'native',
      'new',
      'package',
      'private',
      'protected',
      'public',
      'return',
      'short',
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
      'void',
      'volatile',
      'while',
      'var',
      'record',
      'yield',
      'true',
      'false',
      'null',
      'String',
      'StringBuilder',
      'Integer',
      'Long',
      'Double',
      'Float',
      'Boolean',
      'Character',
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
      'BigInteger',
      'Comparator',
      'Iterator',
      'Pair',
      'main',
      'args',
      'out',
      'println',
      'print',
      'printf',
      'nextInt',
      'nextLong',
      'nextDouble',
      'nextLine',
      'next',
      'hasNextInt',
      'hasNext',
      'length',
      'size',
      'add',
      'get',
      'set',
      'put',
      'containsKey',
      'contains',
      'entrySet',
      'keySet',
      'values',
      'sort',
      'reverse',
      'equals',
      'compareTo',
      'compare',
      'trim',
      'split',
      'toCharArray',
      'charAt',
      'substring',
      'append',
      'toString',
    ],
  };

  function normalizeLanguage(language) {
    const normalized = String(language || '').toLowerCase();
    if (normalized === 'c' || normalized === 'cpp' || normalized === 'python' || normalized === 'java')
      return normalized;
    if (normalized === 'c++' || normalized === 'cc' || normalized === 'g++') return 'cpp';
    return 'cpp';
  }

  function getCandidates(language, prefix, limit = 8) {
    const lang = normalizeLanguage(language);
    const word = String(prefix || '');
    if (!word) return [];
    const lower = word.toLowerCase();
    const seen = new Set();
    const matches = [];
    for (const item of DICTIONARIES[lang] || []) {
      if (seen.has(item)) continue;
      if (!item.toLowerCase().startsWith(lower)) continue;
      seen.add(item);
      matches.push(item);
    }
    matches.sort((a, b) => {
      const aExact = a.startsWith(word) ? 0 : 1;
      const bExact = b.startsWith(word) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      if (a.length !== b.length) return a.length - b.length;
      return a.localeCompare(b);
    });
    return matches.slice(0, limit);
  }

  // ===== 浏览器端交互 =====
  const state = {
    bound: false,
    open: false,
    items: [],
    index: 0,
    start: 0,
    end: 0,
    prefix: '',
    popup: null,
    textarea: null,
    skipInput: false,
  };

  const MIN_PREFIX = 2;

  function escapeText(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function getTextarea() {
    if (typeof document === 'undefined') return null;
    return document.getElementById('codeInput');
  }

  function getLanguage() {
    if (typeof document === 'undefined') return 'cpp';
    return document.getElementById('langSelect')?.value || 'cpp';
  }

  function ensurePopup() {
    if (state.popup && state.popup.isConnected) return state.popup;
    const textarea = getTextarea();
    if (!textarea) return null;
    const wrap = textarea.closest('.editor-input-wrap') || textarea.parentElement;
    if (!wrap) return null;
    const popup = document.createElement('div');
    popup.id = 'codeAutocomplete';
    popup.className = 'code-autocomplete';
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', '代码补全');
    popup.hidden = true;
    popup.style.left = '0px';
    popup.style.top = '0px';
    wrap.appendChild(popup);
    popup.addEventListener('mousedown', (event) => {
      // 保持 textarea 焦点
      event.preventDefault();
    });
    popup.addEventListener('click', (event) => {
      const item = event.target?.closest?.('.code-ac-item');
      if (!item) return;
      const index = Number(item.dataset.index);
      if (Number.isInteger(index)) accept(index);
    });
    state.popup = popup;
    return popup;
  }

  function currentWord() {
    const textarea = state.textarea || getTextarea();
    if (!textarea) return null;
    if (textarea.selectionStart !== textarea.selectionEnd) return null;
    const caret = textarea.selectionStart;
    const before = textarea.value.slice(0, caret);
    const match = /([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(before);
    if (!match) return null;
    return { word: match[1], start: caret - match[1].length, end: caret };
  }

  function close() {
    state.open = false;
    state.items = [];
    state.index = 0;
    if (state.popup) state.popup.hidden = true;
    const textarea = state.textarea || getTextarea();
    if (textarea) textarea.removeAttribute('aria-activedescendant');
  }

  function renderPopup() {
    const popup = state.popup;
    if (!popup) return;
    popup.innerHTML = state.items
      .map((item, index) => {
        const matchLen = state.prefix.length;
        const rest = item.slice(matchLen);
        const selected = index === state.index;
        return (
          `<div class="code-ac-item${selected ? ' active' : ''}" id="code-ac-${index}" role="option" aria-selected="${selected}" data-index="${index}">` +
          `<span class="code-ac-label"><b>${escapeText(item.slice(0, matchLen))}</b>${escapeText(rest)}</span>` +
          '</div>'
        );
      })
      .join('');
    popup.hidden = false;
    const textarea = state.textarea;
    if (textarea) textarea.setAttribute('aria-activedescendant', `code-ac-${state.index}`);
  }

  function caretCoordinates(textarea, position) {
    const style = window.getComputedStyle(textarea);
    const mirror = document.createElement('div');
    const props = [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'fontStyle',
      'letterSpacing',
      'lineHeight',
      'textTransform',
      'textIndent',
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'borderTopWidth',
      'borderRightWidth',
      'borderBottomWidth',
      'borderLeftWidth',
      'boxSizing',
      'tabSize',
    ];
    for (const prop of props) mirror.style[prop] = style[prop];
    mirror.style.position = 'absolute';
    mirror.style.visibility = 'hidden';
    mirror.style.whiteSpace = 'pre';
    mirror.style.overflow = 'hidden';
    mirror.style.left = '-9999px';
    mirror.style.top = '0';
    mirror.style.width = `${textarea.clientWidth}px`;
    mirror.style.height = 'auto';
    mirror.textContent = textarea.value.slice(0, position);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const left = marker.offsetLeft;
    const top = marker.offsetTop;
    const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 13) * 1.5;
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    mirror.remove();
    return {
      left: left - (textarea.scrollLeft || 0),
      top: top - (textarea.scrollTop || 0) + lineHeight,
      lineHeight,
      paddingLeft,
      paddingTop,
    };
  }

  function positionPopup() {
    const popup = state.popup;
    const textarea = state.textarea;
    if (!popup || !textarea || popup.hidden) return;
    const wrap = popup.parentElement;
    if (!wrap) return;
    const coords = caretCoordinates(textarea, state.end);
    const wrapWidth = wrap.clientWidth || 0;
    const wrapHeight = wrap.clientHeight || 0;
    const popupWidth = popup.offsetWidth || 160;
    const popupHeight = popup.offsetHeight || 120;
    let left = coords.left;
    let top = coords.top;
    if (wrapWidth > 0 && left + popupWidth > wrapWidth - 6) left = Math.max(4, wrapWidth - popupWidth - 6);
    if (wrapHeight > 0 && top + popupHeight > wrapHeight - 6)
      top = Math.max(4, coords.top - popupHeight - coords.lineHeight);
    popup.style.left = `${Math.max(4, left)}px`;
    popup.style.top = `${Math.max(4, top)}px`;
  }

  function show(force = false) {
    const textarea = state.textarea || getTextarea();
    if (!textarea || document.activeElement !== textarea) return;
    state.textarea = textarea;
    const info = currentWord();
    const prefix = info ? info.word : '';
    if (!info || (prefix.length < MIN_PREFIX && !force)) {
      close();
      return;
    }
    const items = getCandidates(getLanguage(), prefix, 8);
    if (!items.length) {
      close();
      return;
    }
    const popup = ensurePopup();
    if (!popup) return;
    state.open = true;
    state.items = items;
    state.index = 0;
    state.start = info.start;
    state.end = info.end;
    state.prefix = prefix;
    renderPopup();
    positionPopup();
  }

  function move(delta) {
    if (!state.open || !state.items.length) return;
    const len = state.items.length;
    state.index = (state.index + delta + len) % len;
    renderPopup();
    const active = state.popup?.querySelector('.code-ac-item.active');
    active?.scrollIntoView?.({ block: 'nearest' });
  }

  function accept(index = state.index) {
    if (!state.open) return false;
    const textarea = state.textarea;
    const item = state.items[index];
    if (!textarea || !item) return false;
    const value = textarea.value;
    const start = state.start;
    const end = state.end;
    textarea.value = value.slice(0, start) + item + value.slice(end);
    const caret = start + item.length;
    textarea.setSelectionRange(caret, caret);
    close();
    // 补全后触发一次 input 以同步高亮/保存，但不再立刻弹出候选
    state.skipInput = true;
    try {
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      state.skipInput = false;
    }
    return true;
  }

  function handleKeyDown(event) {
    if (!event || event.target?.id !== 'codeInput') return false;
    if ((event.ctrlKey || event.metaKey) && (event.key === ' ' || event.code === 'Space')) {
      event.preventDefault();
      show(true);
      return true;
    }
    if (!state.open) return false;
    if (event.isComposing) return false;
    switch (event.key) {
      case 'Tab':
        if (event.shiftKey) {
          close();
          return false;
        }
        event.preventDefault();
        accept();
        return true;
      case 'Enter':
        event.preventDefault();
        accept();
        return true;
      case 'ArrowDown':
        event.preventDefault();
        move(1);
        return true;
      case 'ArrowUp':
        event.preventDefault();
        move(-1);
        return true;
      case 'Escape':
        event.preventDefault();
        close();
        return true;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'Home':
      case 'End':
        close();
        return false;
      default:
        return false;
    }
  }

  function handleInput() {
    if (state.skipInput) return;
    if (!state.textarea) state.textarea = getTextarea();
    if (!state.textarea) return;
    show(false);
  }

  function bind() {
    if (state.bound || typeof document === 'undefined') return;
    const textarea = getTextarea();
    if (!textarea) return;
    state.bound = true;
    state.textarea = textarea;
    textarea.addEventListener('blur', () => close());
    textarea.addEventListener('mouseup', () => setTimeout(() => show(false), 0));
    if (typeof document.readyState === 'string' && document.readyState !== 'loading') ensurePopup();
    else document.addEventListener('DOMContentLoaded', ensurePopup, { once: true });
    document.addEventListener('DOMContentLoaded', ensurePopup, { once: true });
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
    else bind();
    document.addEventListener('DOMContentLoaded', bind, { once: true });
    window.addEventListener('resize', () => {
      if (state.open) positionPopup();
    });
  }

  root.ATTAutoComplete = Object.freeze({
    DICTIONARIES,
    getCandidates,
    handleKeyDown,
    handleInput,
    close,
    accept,
    show,
  });
})(typeof window !== 'undefined' ? window : globalThis);
