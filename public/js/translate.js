'use strict';

(() => {
  const state = {
    translationCache: new Map(),
    translateRequests: new Map(),
    textTranslateRequests: new Map(),
    translateTarget: 'zh-CN',
    translateEngine: 'free',
    ctDismissedProblem: null,
    showTranslation: false,
    translateStatus: '',
    translateTone: 'fg3',
  };

  const CT_LANG_NAMES = { zh: '中文', en: '英语', ja: '日语', fr: '法语', de: '德语', es: '西班牙语' };

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  const escapeHtml = window.ATTUtil.escapeHtml;

  // 题面可能是 Markdown / LaTeX：交给富文本模块渲染，模块缺失时退回纯文本
  function renderRich(value) {
    if (window.ATTRichText?.render) return window.ATTRichText.render(value);
    return escapeHtml(value).replace(/\n/g, '<br>');
  }

  // 原题链接：只接受 http(s) 地址
  function problemSourceHTML(problem, isEn) {
    const url = String(problem?.source_url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) return '';
    const label = isEn ? 'Original problem ↗' : '原题链接 ↗';
    return `<div class="problem-source"><a class="problem-source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(url)}">${label}</a></div>`;
  }

  // ===== 题面翻译器 =====
  function translationKey(problem, targetLang) {
    const signature = [
      problem.id,
      problem.source_url || '',
      problem.title,
      problem.description,
      problem.input_format,
      problem.output_format,
      problem.constraints,
    ].join('\u0001');
    return `${targetLang}\u0001${signature}`;
  }

  function currentProblem() {
    return bridge()?.getCurrentProblem?.() || null;
  }

  function currentTranslationView() {
    const problem = currentProblem();
    if (!problem) return null;
    if (!state.showTranslation) return problem;
    const translated = state.translationCache.get(translationKey(problem, state.translateTarget));
    return translated ? { ...problem, ...translated } : problem;
  }

  function updateMainTitle() {
    const problem = currentProblem();
    if (!problem) return;
    const view = currentTranslationView() || problem;
    $('mainTitle').textContent = `${String(problem.id).padStart(3, '0')}. ${view.title || problem.title}`;
  }

  function setTranslateStatus(text, tone = 'fg3') {
    state.translateStatus = text;
    state.translateTone = tone;
    const el = $('translateStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = `var(--${tone})`;
  }

  function updateTranslateControls() {
    const problem = currentProblem();
    if (!problem) return;
    const target = state.translateTarget;
    const busy = [...state.translateRequests.values()].some(
      (request) => request.problemId === problem.id && request.targetLang === target,
    );
    const cached = state.translationCache.has(translationKey(problem, target));
    const button = $('btnTranslateProblem');
    if (button) {
      button.disabled = busy;
      button.textContent = busy ? '翻译中…' : cached ? '重新翻译' : '翻译题面';
    }
  }

  function problemDescriptionHTML(problem, targetLang, translated) {
    const isEn = targetLang === 'en';
    const labels = isEn
      ? {
          desc: 'Description',
          input: 'Input Format',
          output: 'Output Format',
          constraints: 'Constraints',
          limits: 'Time / Memory Limit',
          tests: 'Test Cases',
          testsText: `${(problem.tests || []).length} cases. Edit them in the Samples panel on the right.`,
        }
      : {
          desc: '题目描述',
          input: '输入格式',
          output: '输出格式',
          constraints: '数据范围',
          limits: '时间/内存限制',
          tests: '测试用例',
          testsText: `共 ${(problem.tests || []).length} 组，可在右侧「样例」标签中编辑`,
        };
    const badge = translated ? `<span class="translate-badge">${isEn ? 'Translated' : '译文'}</span>` : '';
    return `
      <h2>${escapeHtml(problem.title || '')}${badge}</h2>
      ${problemSourceHTML(problem, isEn)}
      <div class="section"><h3>${labels.desc}</h3><div class="rich-text">${renderRich(problem.description)}</div></div>
      <div class="section"><h3>${labels.input}</h3><div class="rich-text">${renderRich(problem.input_format)}</div></div>
      <div class="section"><h3>${labels.output}</h3><div class="rich-text">${renderRich(problem.output_format)}</div></div>
      <div class="section"><h3>${labels.constraints}</h3><div class="rich-text">${renderRich(problem.constraints)}</div></div>
      <div class="section"><h3>${labels.limits}</h3><p>${escapeHtml(problem.time_limit ?? 1000)}ms / ${escapeHtml(problem.memory_limit ?? 256)}MB</p></div>
      <div class="section"><h3>${labels.tests}</h3><p>${escapeHtml(labels.testsText)}</p></div>
    `;
  }

  function renderProblemDescription() {
    const problem = currentProblem();
    if (!problem) return;
    const desc = $('problemDesc');
    const target = state.translateTarget === 'en' ? 'en' : 'zh-CN';
    state.translateTarget = target;
    const cached = state.translationCache.get(translationKey(problem, target));
    if (state.showTranslation && !cached) state.showTranslation = false;
    const view = currentTranslationView();
    const busy = [...state.translateRequests.values()].some(
      (request) => request.problemId === problem.id && request.targetLang === target,
    );
    const toggleText = state.showTranslation ? '查看原文' : '查看译文';

    desc.innerHTML = `
      <div class="translate-toolbar">
        <select id="translateEngine" title="翻译引擎">
          <option value="free">免费翻译</option>
          <option value="ai">AI 翻译</option>
        </select>
        <select id="translateTarget" title="翻译目标语言">
          <option value="zh-CN">翻译成中文</option>
          <option value="en">Translate to English</option>
        </select>
        <button class="btn btn-ghost btn-sm" id="btnTranslateProblem" ${busy ? 'disabled' : ''}>
          ${busy ? '翻译中…' : cached ? '重新翻译' : '翻译题面'}
        </button>
        ${cached ? `<button class="btn btn-ghost btn-sm" id="btnToggleTranslation">${toggleText}</button>` : ''}
        <span class="translate-status" id="translateStatus" style="color:var(--${state.translateTone})">${escapeHtml(state.translateStatus)}</span>
      </div>
      ${problemDescriptionHTML(view, target, state.showTranslation)}
    `;

    $('translateTarget').value = target;
    const engineSelect = $('translateEngine');
    engineSelect.value = state.translateEngine === 'ai' ? 'ai' : 'free';
    engineSelect.onchange = (event) => {
      state.translateEngine = event.target.value === 'ai' ? 'ai' : 'free';
    };
    $('translateTarget').onchange = (event) => {
      state.translateTarget = event.target.value === 'en' ? 'en' : 'zh-CN';
      state.showTranslation = state.translationCache.has(translationKey(problem, state.translateTarget));
      state.translateStatus = '';
      state.translateTone = 'fg3';
      renderProblemDescription();
    };
    $('btnTranslateProblem').onclick = translateCurrentProblem;
    $('btnToggleTranslation')?.addEventListener('click', () => {
      state.showTranslation = !state.showTranslation;
      if (!state.translateStatus || /翻译/.test(state.translateStatus)) {
        state.translateStatus = '';
        state.translateTone = 'fg3';
      }
      renderProblemDescription();
    });
    updateMainTitle();
  }

  function requestLLMConfig(message) {
    const config = bridge().getLLMConfig();
    const useForm = !!(config.apiKey || config.provider === 'custom');
    if (useForm) {
      const error = bridge().validateLLMConfig(config);
      if (error) return { error };
      message.llmConfig = config;
    }
    return { message };
  }

  function translateCurrentProblem() {
    const problem = currentProblem();
    if (!problem) return;
    const targetLang = state.translateTarget;
    const engine = state.translateEngine === 'ai' ? 'ai' : 'free';
    const message = {
      type: engine === 'ai' ? 'translate-problem' : 'translate-problem-free',
      id: bridge().nextMessageId(),
      targetLang,
      problem: {
        title: problem.title || '',
        description: problem.description || '',
        input_format: problem.input_format || '',
        output_format: problem.output_format || '',
        constraints: problem.constraints || '',
      },
    };
    if (engine === 'ai') {
      const prepared = requestLLMConfig(message);
      if (prepared.error) {
        setTranslateStatus(prepared.error, 'red');
        return;
      }
    }
    if (!bridge().sendMessage(message)) {
      setTranslateStatus('评测服务未连接，无法翻译', 'yellow');
      return;
    }
    state.translateRequests.set(message.id, {
      problemId: problem.id,
      targetLang,
      key: translationKey(problem, targetLang),
    });
    setTranslateStatus(engine === 'ai' ? 'AI 正在翻译题面…' : '正在翻译题面…', 'yellow');
    updateTranslateControls();
  }

  function handleTranslateResult(msg) {
    const request = state.translateRequests.get(msg.id);
    if (!request) return;
    state.translateRequests.delete(msg.id);
    const label = request.targetLang === 'en' ? '英文' : '中文';
    if (msg.error) {
      if (currentProblem()?.id === request.problemId) {
        setTranslateStatus('翻译失败：' + msg.error, 'red');
        updateTranslateControls();
      }
      bridge().showToast('翻译失败：' + msg.error, 'error');
      return;
    }
    if (!msg.translation) {
      if (currentProblem()?.id === request.problemId) {
        setTranslateStatus('翻译失败：模型没有返回译文', 'red');
        updateTranslateControls();
      }
      return;
    }
    state.translationCache.set(request.key, msg.translation);
    if (currentProblem()?.id !== request.problemId || state.translateTarget !== request.targetLang) {
      bridge().showToast(`题面已翻译为${label}，可切换题目或语言查看`, 'success');
      return;
    }
    state.showTranslation = true;
    state.translateStatus = `已翻译为${label}${msg.model ? '（' + msg.model + '）' : ''}`;
    state.translateTone = 'green';
    renderProblemDescription();
    bridge().showToast('题面翻译完成', 'success');
  }

  // ===== Chrome 风格页面翻译提示 =====
  function detectPageLanguage(problem) {
    const text = [problem.title, problem.description, problem.input_format, problem.output_format, problem.constraints]
      .filter(Boolean)
      .join(' ');
    const kana = (text.match(/[\u3040-\u30ff]/g) || []).length;
    const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    if (kana > 3) return 'ja';
    if (cjk > 0 && cjk * 2 >= latin) return 'zh';
    if (latin > 20 && cjk * 5 < latin) return 'en';
    return null;
  }

  function hideTranslateBubble(remember) {
    const bubble = $('ctBubble');
    if (bubble) bubble.classList.remove('show');
    if (remember && currentProblem()) state.ctDismissedProblem = currentProblem().id;
  }

  function showTranslateBubble(sourceLang) {
    const bubble = $('ctBubble');
    const name = CT_LANG_NAMES[sourceLang] || '该';
    $('ctTitle').textContent = `翻译${name}页面？`;
    $('ctAlwaysText').textContent = `始终翻译${name}页面`;
    $('ctAlways').checked = localStorage.getItem('att-auto-translate') === '1';
    $('ctTarget').value = 'zh-CN';
    bubble.classList.add('show');
  }

  function maybeShowTranslateBubble(problem) {
    if (!problem) return;
    hideTranslateBubble(false);
    const sourceLang = detectPageLanguage(problem);
    if (!sourceLang || sourceLang === 'zh') return; // 只对非中文题面提示
    if (state.translationCache.has(translationKey(problem, 'zh-CN'))) return;
    if (state.ctDismissedProblem === problem.id) return;
    state.translateTarget = 'zh-CN';
    state.translateEngine = 'free';
    if (localStorage.getItem('att-auto-translate') === '1') {
      translateCurrentProblem();
      return;
    }
    showTranslateBubble(sourceLang);
  }

  function setupTranslateBubble() {
    $('ctClose').onclick = () => hideTranslateBubble(true);
    $('ctLater').onclick = () => hideTranslateBubble(true);
    $('ctTranslate').onclick = () => {
      const target = $('ctTarget').value;
      state.translateTarget = target === 'en' ? 'en' : 'zh-CN';
      state.translateEngine = 'free';
      if ($('ctAlways').checked) {
        localStorage.setItem('att-auto-translate', '1');
      } else {
        localStorage.removeItem('att-auto-translate');
      }
      hideTranslateBubble(true);
      translateCurrentProblem();
    };
  }

  // ===== 通用语言翻译器 =====
  function setLTStatus(text, tone = 'fg3') {
    const el = $('ltStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = `var(--${tone})`;
  }

  function toggleLanguageTranslator(force) {
    const panel = $('langTranslator');
    if (!panel) return;
    const show = typeof force === 'boolean' ? force : !panel.classList.contains('show');
    panel.classList.toggle('show', show);
    if (show) $('ltInput').focus();
  }

  function updateTextTranslateButton() {
    const button = $('btnTranslateText');
    if (!button) return;
    const busy = state.textTranslateRequests.size > 0;
    button.disabled = busy;
    button.textContent = busy ? '翻译中…' : '翻译';
  }

  function setupLanguageTranslator() {
    $('btnLanguageTranslator').onclick = () => toggleLanguageTranslator();
    $('btnCloseTranslator').onclick = () => toggleLanguageTranslator(false);
    $('btnSwapLang').onclick = () => {
      const source = $('ltSource');
      const target = $('ltTarget');
      const oldSource = source.value;
      source.value = target.value;
      target.value = oldSource === 'auto' ? 'en' : oldSource;
    };
    $('btnPasteSelection').onclick = () => {
      const text = (window.getSelection()?.toString() || '').trim();
      if (!text) {
        setLTStatus('没有选中文本', 'yellow');
        return;
      }
      $('ltInput').value = text;
      setLTStatus('已粘贴选中文本', 'fg3');
      $('ltInput').focus();
      $('ltInput').dispatchEvent(new Event('input'));
    };
    $('btnClearTranslation').onclick = () => {
      $('ltInput').value = '';
      const result = $('ltResult');
      result.textContent = '译文会显示在这里';
      result.classList.add('placeholder');
      setLTStatus('', 'fg3');
    };
    $('btnCopyTranslation').onclick = copyTranslationResult;
    $('btnTranslateText').onclick = translateText;
    const ltInput = $('ltInput');
    ltInput.onkeydown = (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        translateText();
      }
    };
    // 自动翻译：输入停顿约 0.9 秒后触发，像浏览器翻译一样即时
    let ltAutoTimer = null;
    ltInput.addEventListener('input', () => {
      if (!$('ltAuto').checked) return;
      clearTimeout(ltAutoTimer);
      ltAutoTimer = setTimeout(() => {
        if (!ltInput.value.trim()) return;
        translateText();
      }, 900);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if ($('langTranslator').classList.contains('show')) toggleLanguageTranslator(false);
    });
  }

  function copyTranslationResult() {
    const result = $('ltResult');
    const text = result.textContent.trim();
    if (!text || result.classList.contains('placeholder')) {
      setLTStatus('暂无可复制的译文', 'yellow');
      return;
    }
    const done = () => setLTStatus('译文已复制', 'green');
    const fallback = () => {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        done();
      } catch (e) {
        setLTStatus('复制失败，请手动选中译文', 'red');
      }
      textarea.remove();
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback);
    else fallback();
  }

  function translateText() {
    const text = $('ltInput').value.trim();
    if (!text) {
      setLTStatus('请输入要翻译的文本', 'yellow');
      return;
    }
    const sourceLang = $('ltSource').value;
    const targetLang = $('ltTarget').value;
    const engine = $('ltEngine').value;
    const result = $('ltResult');
    let message;
    if (engine === 'ai') {
      message = { type: 'translate-text', id: bridge().nextMessageId(), text, sourceLang, targetLang };
      const prepared = requestLLMConfig(message);
      if (prepared.error) {
        setLTStatus(prepared.error, 'red');
        return;
      }
    } else {
      // 免费引擎：无需任何配置，服务端直连微软 / Google 翻译接口
      message = { type: 'translate-free', id: bridge().nextMessageId(), text, sourceLang, targetLang };
    }
    if (!bridge().sendMessage(message)) {
      setLTStatus('评测服务未连接，无法翻译', 'yellow');
      return;
    }
    state.textTranslateRequests.set(message.id, { targetLang });
    result.textContent = '翻译中…';
    result.classList.remove('placeholder');
    setLTStatus('正在翻译…', 'yellow');
    updateTextTranslateButton();
  }

  function handleTextTranslateResult(msg) {
    if (!state.textTranslateRequests.has(msg.id)) return;
    state.textTranslateRequests.delete(msg.id);
    updateTextTranslateButton();
    const result = $('ltResult');
    if (msg.error) {
      result.textContent = '译文会显示在这里';
      result.classList.add('placeholder');
      setLTStatus('翻译失败：' + msg.error, 'red');
      bridge().showToast('翻译失败：' + msg.error, 'error');
      return;
    }
    if (!msg.translation) {
      result.textContent = '译文会显示在这里';
      result.classList.add('placeholder');
      setLTStatus('翻译失败：模型没有返回译文', 'red');
      return;
    }
    result.textContent = msg.translation;
    result.classList.remove('placeholder');
    setLTStatus(`翻译完成${msg.model ? '（' + msg.model + '）' : ''}`, 'green');
    bridge().showToast('翻译完成', 'success');
  }

  function onProblemChanged(problem) {
    state.showTranslation = false;
    state.translateStatus = '';
    state.translateTone = 'fg3';
    renderProblemDescription();
    maybeShowTranslateBubble(problem);
  }

  function handleMessage(msg) {
    if (msg.type === 'translate-result') handleTranslateResult(msg);
    else if (msg.type === 'translate-text-result' || msg.type === 'translate-free-result') {
      handleTextTranslateResult(msg);
    }
  }

  function onDisconnected() {
    const hadProblemRequests = state.translateRequests.size > 0;
    const hadTextRequests = state.textTranslateRequests.size > 0;
    state.translateRequests.clear();
    state.textTranslateRequests.clear();
    if (hadProblemRequests) {
      setTranslateStatus('与评测服务的连接已断开，请重连后重试', 'yellow');
      updateTranslateControls();
    }
    if (hadTextRequests) {
      const result = $('ltResult');
      result.textContent = '译文会显示在这里';
      result.classList.add('placeholder');
      setLTStatus('与评测服务的连接已断开，请重连后重试', 'yellow');
      updateTextTranslateButton();
    }
  }

  window.TranslateMode = Object.freeze({ onProblemChanged, handleMessage, onDisconnected });

  setupLanguageTranslator();
  setupTranslateBubble();
})();
