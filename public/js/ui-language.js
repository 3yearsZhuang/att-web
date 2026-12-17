'use strict';

(() => {
  const UI_LANG_NAMES = {
    'zh-CN': '简体中文',
    en: 'English',
    ja: '日本語',
    fr: 'Français',
    de: 'Deutsch',
    es: 'Español',
  };

  const uiLang = {
    currentLang: localStorage.getItem('att-ui-lang') || 'zh-CN',
    engine: 'free',
    dictionaries: new Map(),
    originalTexts: new Map(),
    pendingRequests: new Map(),
    pendingStrings: new Set(),
    applying: false,
    observer: null,
    debounceTimer: null,
    switching: false,
    initialized: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  // 界面译文字典持久化：刷新页面后无需重新请求翻译，直接恢复
  function saveUILangDict(lang, dictionary) {
    try {
      const obj = {};
      for (const [key, value] of dictionary) obj[key] = value;
      localStorage.setItem('att-ui-dict-' + lang, JSON.stringify(obj));
    } catch {}
  }

  function loadUILangDict(lang) {
    try {
      const raw = localStorage.getItem('att-ui-dict-' + lang);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
      const map = new Map();
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string' && value) map.set(key, value);
      }
      return map;
    } catch {
      return null;
    }
  }

  function setLangStatus(text, tone = 'fg3') {
    const el = $('langStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = `var(--${tone})`;
  }

  // 语言按钮实时进度：让用户在弹窗关闭后也能看到翻译正在进行
  function setLangButtonProgress(text) {
    const btn = $('btnUiLanguage');
    if (!btn) return;
    btn.textContent = text || '🈶 界面语言';
  }

  function syncLangOptionState() {
    document.querySelectorAll('.lang-option').forEach((button) => {
      button.classList.toggle('active', button.dataset.lang === uiLang.currentLang);
    });
  }

  function toggleLangOverlay(force) {
    const overlay = $('langOverlay');
    if (!overlay) return;
    const show = typeof force === 'boolean' ? force : !overlay.classList.contains('show');
    overlay.classList.toggle('show', show);
    if (show) setLangStatus('');
  }

  function collectTextNodes(root = document.body) {
    const result = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest('script, style, textarea, code, .katex')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) result.push(node);
    return result;
  }

  function collectAttrItems(root = document.body) {
    const items = [];
    root.querySelectorAll('[placeholder], [title], [aria-label]').forEach((el) => {
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        const value = el.getAttribute(attr);
        if (value && value.trim()) items.push({ el, attr, value });
      }
    });
    return items;
  }

  function collectAllUIStrings() {
    const values = [
      ...collectTextNodes().map((node) => node.nodeValue),
      ...collectAttrItems().map((item) => item.value),
    ];
    return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  }

  function preserveWhitespace(original, translated) {
    const match = String(original).match(/^(\s*)([\s\S]*?)(\s*)$/);
    return match ? match[1] + translated + match[3] : translated;
  }

  function translateNodeText(node) {
    const current = node.nodeValue;
    let original = uiLang.originalTexts.get(node);
    if (original === undefined) {
      original = current;
      uiLang.originalTexts.set(node, original);
    }
    const dictionary = uiLang.dictionaries.get(uiLang.currentLang);
    const translated = dictionary?.get(original.trim());
    if (translated && current !== translated) node.nodeValue = preserveWhitespace(original, translated);
  }

  function translateNodeAttr(el, attr, currentValue) {
    if (!el.__attOriginalAttrs) el.__attOriginalAttrs = {};
    if (el.__attOriginalAttrs[attr] === undefined) el.__attOriginalAttrs[attr] = currentValue;
    const original = el.__attOriginalAttrs[attr];
    const dictionary = uiLang.dictionaries.get(uiLang.currentLang);
    const translated = dictionary?.get(original.trim());
    if (translated && el.getAttribute(attr) !== translated) {
      el.setAttribute(attr, preserveWhitespace(original, translated));
    }
  }

  // 丢弃自身改写 DOM 产生的变更记录，避免 MutationObserver 再把这些文案当作新字符串送去翻译
  function discardOwnMutations() {
    uiLang.observer?.takeRecords?.();
  }

  function applyDictionaryToDOM() {
    if (uiLang.currentLang === 'zh-CN') return;
    uiLang.applying = true;
    try {
      collectTextNodes().forEach(translateNodeText);
      collectAttrItems().forEach(({ el, attr, value }) => translateNodeAttr(el, attr, value));
      discardOwnMutations();
    } finally {
      uiLang.applying = false;
    }
  }

  function restoreOriginalUI() {
    uiLang.applying = true;
    try {
      for (const [node, original] of uiLang.originalTexts) {
        if (node.isConnected) node.nodeValue = original;
      }
      uiLang.originalTexts.clear();
      document.querySelectorAll('*').forEach((el) => {
        const saved = el.__attOriginalAttrs;
        if (!saved) return;
        for (const [attr, value] of Object.entries(saved)) el.setAttribute(attr, value);
        delete el.__attOriginalAttrs;
      });
      discardOwnMutations();
    } finally {
      uiLang.applying = false;
    }
  }

  function requestPageTranslation(strings, lang) {
    return new Promise((resolve) => {
      const engine = uiLang.engine === 'ai' ? 'ai' : 'free';
      let message;
      if (engine === 'ai') {
        const config = bridge().getLLMConfig();
        const useForm = !!(config.apiKey || config.provider === 'custom');
        if (useForm) {
          const error = bridge().validateLLMConfig(config);
          if (error) {
            resolve({ error });
            return;
          }
          message = {
            type: 'translate-page',
            id: bridge().nextMessageId(),
            strings,
            targetLang: lang,
            llmConfig: config,
          };
        } else {
          message = { type: 'translate-page', id: bridge().nextMessageId(), strings, targetLang: lang };
        }
      } else {
        message = { type: 'translate-page-free', id: bridge().nextMessageId(), strings, targetLang: lang };
      }
      if (!bridge().sendMessage(message)) {
        resolve({ error: '评测服务未连接，无法翻译界面' });
        return;
      }
      // 批次超时保护：避免服务端无响应时翻译流程永久卡住
      const timer = setTimeout(() => {
        if (uiLang.pendingRequests.delete(message.id)) resolve({ error: '翻译请求超时，请重试' });
      }, 120000);
      const finish = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      uiLang.pendingRequests.set(message.id, finish);
    });
  }

  async function translateStringsInto(strings, lang) {
    const dictionary = uiLang.dictionaries.get(lang);
    if (!dictionary) return;
    const list = [...new Set(strings.filter(Boolean))];
    // 未知字符串才需要请求，已缓存的直接入字典
    const todo = list.filter((value) => !dictionary.has(value));
    if (!todo.length) {
      applyDictionaryToDOM();
      return;
    }
    const chunks = [];
    for (let i = 0; i < todo.length; i += 60) chunks.push(todo.slice(i, i + 60));
    let done = 0;
    const total = todo.length;
    const runChunk = async (chunk) => {
      const response = await requestPageTranslation(chunk, lang);
      if (response.error) throw new Error(response.error);
      const translations = Array.isArray(response.translations) ? response.translations : [];
      chunk.forEach((source, index) => {
        const translated = translations[index];
        if (typeof translated === 'string' && translated.trim()) dictionary.set(source, translated);
      });
      saveUILangDict(lang, dictionary);
      // 用户已切回其他语言时，只入缓存不应用，避免覆盖界面
      if (uiLang.currentLang !== lang) return;
      done += chunk.length;
      setLangButtonProgress(`🈶 翻译中 ${Math.min(done, total)}/${total}`);
      setLangStatus(`正在翻译界面… ${Math.min(done, total)} / ${total}`, 'yellow');
      applyDictionaryToDOM();
    };
    // 多批次并行（同时最多 3 批），不再串行等待
    let cursor = 0;
    const worker = async () => {
      while (cursor < chunks.length) {
        const chunk = chunks[cursor++];
        await runChunk(chunk);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, chunks.length)) }, worker));
  }

  function queueUnknownUIStrings(strings) {
    const dictionary = uiLang.dictionaries.get(uiLang.currentLang);
    if (!dictionary) return;
    const unknown = [...new Set(strings.map((value) => value.trim()).filter(Boolean))].filter(
      (value) => !dictionary.has(value) && !uiLang.pendingStrings.has(value),
    );
    if (!unknown.length) return;
    unknown.forEach((value) => uiLang.pendingStrings.add(value));
    clearTimeout(uiLang.debounceTimer);
    uiLang.debounceTimer = setTimeout(async () => {
      const lang = uiLang.currentLang;
      try {
        await translateStringsInto(unknown, lang);
      } catch (e) {
        console.warn('界面增量翻译失败', e);
      } finally {
        unknown.forEach((value) => uiLang.pendingStrings.delete(value));
      }
      if (lang === uiLang.currentLang) {
        applyDictionaryToDOM();
        setLangButtonProgress('');
      }
    }, 600);
  }

  function startUILanguageObserver() {
    if (uiLang.observer) return;
    uiLang.observer = new MutationObserver((mutations) => {
      if (uiLang.applying || uiLang.currentLang === 'zh-CN') return;
      const nodes = new Set();
      for (const mutation of mutations) {
        if (mutation.type === 'characterData') {
          if (mutation.target.nodeValue?.trim()) nodes.add(mutation.target);
          continue;
        }
        for (const added of mutation.addedNodes) {
          if (added.nodeType === Node.TEXT_NODE && added.nodeValue?.trim()) nodes.add(added);
          else if (added.nodeType === Node.ELEMENT_NODE) collectTextNodes(added).forEach((node) => nodes.add(node));
        }
      }
      if (!nodes.size) return;
      uiLang.applying = true;
      try {
        nodes.forEach(translateNodeText);
      } finally {
        uiLang.applying = false;
      }
      queueUnknownUIStrings([...nodes].map((node) => uiLang.originalTexts.get(node) ?? node.nodeValue));
    });
    uiLang.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  async function switchUILanguage(lang, silent = false) {
    if (!UI_LANG_NAMES[lang]) return;
    // 防重入：翻译进行中不允许切换到其他语言（切回简体中文作为取消手段除外）
    if (uiLang.switching && lang !== 'zh-CN') {
      if (!silent) bridge().showToast('正在翻译界面，请稍候…', 'error');
      return;
    }
    toggleLangOverlay(false);
    uiLang.switching = true;
    try {
      uiLang.currentLang = lang;
      syncLangOptionState();
      if (lang === 'zh-CN') {
        restoreOriginalUI();
        localStorage.setItem('att-ui-lang', lang);
        setLangButtonProgress('');
        setLangStatus('已恢复简体中文', 'green');
        if (!silent) bridge().showToast('界面已切换为简体中文', 'success');
        return;
      }
      setLangStatus('正在翻译界面…', 'yellow');
      setLangButtonProgress('🈶 翻译中…');
      restoreOriginalUI();
      localStorage.setItem('att-ui-lang', lang);
      let existing = uiLang.dictionaries.get(lang);
      // 优先从本地缓存恢复译文（上次翻译结果），刷新页面无需重新请求
      if (!existing || existing.size === 0) {
        const cached = loadUILangDict(lang);
        if (cached && cached.size) {
          uiLang.dictionaries.set(lang, cached);
          existing = cached;
        }
      }
      if (!existing) uiLang.dictionaries.set(lang, new Map());
      if (!existing || existing.size === 0) {
        await translateStringsInto(collectAllUIStrings(), lang);
      }
      // 翻译期间用户可能已切回其他语言，此时不再应用与提示
      if (uiLang.currentLang !== lang) return;
      applyDictionaryToDOM();
      startUILanguageObserver();
      // 缓存未覆盖的新界面文案（如程序更新新增的按钮）走增量补翻
      queueUnknownUIStrings(collectAllUIStrings());
      setLangButtonProgress('');
      setLangStatus(`已切换为 ${UI_LANG_NAMES[lang]}`, 'green');
      if (!silent) bridge().showToast(`界面已切换为 ${UI_LANG_NAMES[lang]}`, 'success');
    } catch (e) {
      // 切换失败后清掉字典，下次重试时重新翻译；恢复原文避免半翻译状态
      uiLang.dictionaries.delete(lang);
      if (uiLang.currentLang === lang) {
        restoreOriginalUI();
        uiLang.currentLang = 'zh-CN';
        localStorage.setItem('att-ui-lang', 'zh-CN');
        syncLangOptionState();
        setLangButtonProgress('');
        setLangStatus('切换失败：' + e.message, 'red');
        if (!silent) bridge().showToast('界面翻译失败：' + e.message, 'error');
      }
    } finally {
      uiLang.switching = false;
    }
  }

  function setupUILanguageSwitch() {
    if (uiLang.initialized) return;
    uiLang.initialized = true;
    $('btnUiLanguage').onclick = () => toggleLangOverlay();
    $('btnCloseLangOverlay').onclick = () => toggleLangOverlay(false);
    $('langOverlay').onclick = (event) => {
      if (event.target.id === 'langOverlay') toggleLangOverlay(false);
    };
    const engineSelect = $('langEngine');
    engineSelect.value = uiLang.engine;
    engineSelect.onchange = (event) => {
      uiLang.engine = event.target.value === 'ai' ? 'ai' : 'free';
    };
    document.querySelectorAll('.lang-option').forEach((button) => {
      button.onclick = () => switchUILanguage(button.dataset.lang);
      button.classList.toggle('active', button.dataset.lang === uiLang.currentLang);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && $('langOverlay').classList.contains('show')) toggleLangOverlay(false);
    });
  }

  function init() {
    setupUILanguageSwitch();
    if (uiLang.currentLang !== 'zh-CN' && UI_LANG_NAMES[uiLang.currentLang]) {
      switchUILanguage(uiLang.currentLang, true);
    }
  }

  function handleMessage(msg) {
    if (msg.type !== 'translate-page-result') return;
    const resolve = uiLang.pendingRequests.get(msg.id);
    if (resolve) {
      uiLang.pendingRequests.delete(msg.id);
      resolve(msg);
    }
  }

  function onDisconnected() {
    if (!uiLang.pendingRequests.size) return;
    for (const [id, finish] of uiLang.pendingRequests) {
      uiLang.pendingRequests.delete(id);
      finish({ error: '与评测服务的连接已断开，请重连后重试' });
    }
  }

  window.UILanguage = Object.freeze({ init, handleMessage, onDisconnected });

  // 脚本加载时先绑定语言切换弹窗，恢复上次界面语言在 init() 中执行。
  setupUILanguageSwitch();
})();
