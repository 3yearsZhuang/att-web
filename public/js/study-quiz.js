'use strict';

(() => {
  const STORAGE_KEY = 'att-quiz-v1';
  const MAX_SETS_PER_SOURCE = 12;
  const MAX_VIDEO_FRAMES = 8;

  let store = {};
  let current = null; // { kind, id, title, ctx }
  let generating = false;
  let generateToken = 0;
  let activeAbort = null;
  const collapsedSets = new Set();
  const revealed = new Set();

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  const toast = window.ATTUtil.toast;
  const esc = window.ATTUtil.escapeHtml;

  function panelEl() {
    return $('quizPanel');
  }

  function isOpen() {
    const panel = panelEl();
    return Boolean(panel && !panel.hidden);
  }

  function sourceKey() {
    return current ? `${current.kind}:${current.id}` : '';
  }

  function sanitizeStore(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    for (const [key, sets] of Object.entries(raw)) {
      if (!/^(ebook|video):[A-Za-z0-9_-]+$/.test(key) || !Array.isArray(sets)) continue;
      const cleanSets = [];
      for (const set of sets) {
        if (!set || typeof set !== 'object' || typeof set.id !== 'string' || !set.id || !Array.isArray(set.questions))
          continue;
        const questions = [];
        for (const question of set.questions) {
          if (!question || typeof question !== 'object') continue;
          const text = String(question.question ?? '').trim();
          if (!text) continue;
          questions.push({
            id: typeof question.id === 'string' && question.id ? question.id : `q${questions.length + 1}`,
            question: text.slice(0, 1200),
            answer: String(question.answer ?? '')
              .trim()
              .slice(0, 5000),
            hint: String(question.hint ?? '')
              .trim()
              .slice(0, 500),
            mastered: Boolean(question.mastered),
          });
        }
        if (!questions.length) continue;
        const createdAt = Number(set.createdAt);
        cleanSets.push({
          id: set.id,
          createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
          kind: set.kind === 'video' ? 'video' : 'ebook',
          label: String(set.label || 'AI 问答').slice(0, 240),
          meta: { truncated: Boolean(set.meta?.truncated) },
          questions,
        });
        if (cleanSets.length >= MAX_SETS_PER_SOURCE) break;
      }
      if (cleanSets.length) clean[key] = cleanSets;
    }
    return clean;
  }

  function loadStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      store = sanitizeStore(parsed);
    } catch {
      store = {};
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch {
      toast('问答保存失败：浏览器本地存储空间不足', 'error');
      return false;
    }
  }

  const formatTime = window.ATTUtil.formatTime;

  function parseTimeInput(raw) {
    const text = String(raw || '').trim();
    if (!text) return NaN;
    if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
    const parts = text.split(':');
    if (parts.length < 2 || parts.length > 3) return NaN;
    if (parts.some((part) => !/^\d+(\.\d+)?$/.test(part.trim()))) return NaN;
    let seconds = 0;
    for (const part of parts) seconds = seconds * 60 + Number(part);
    return seconds;
  }

  function formatDateTime(ts) {
    const date = new Date(Number(ts) || Date.now());
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function readSavedLLMConfig() {
    try {
      const config =
        bridge()?.getLLMConfig?.(true) ||
        (typeof window.getLLMConfig === 'function' ? window.getLLMConfig(true) : null);
      if (config && (config.apiKey || config.provider === 'custom')) return config;
    } catch {
      // 忽略读取失败，交给服务端提示
    }
    return null;
  }

  function setStatus(message, tone = '', action = null) {
    const el = $('quizStatus');
    if (!el) return;
    el.className = `quiz-status${tone ? ' ' + tone : ''}`;
    el.innerHTML =
      esc(message).replace(/\n/g, '<br>') +
      (action
        ? ` <button type="button" class="quiz-status-link" data-quiz-action="${esc(action)}">去设置</button>`
        : '');
  }

  function setBusy(busy) {
    generating = busy;
    const button = $('btnQuizGenerate');
    if (button) {
      button.disabled = busy;
      button.textContent = busy ? '生成中…' : '✨ 生成问答';
    }
    panelEl()?.classList.toggle('busy', busy);
  }

  function defaultVideoRange(ctx) {
    const duration = Number(ctx.duration) || 0;
    const position = Math.max(0, Number(ctx.currentTime) || 0);
    if (duration > 0) {
      let start = Math.floor(position);
      if (duration - start < 10) start = Math.max(0, Math.floor(duration - 120));
      start = Math.min(start, Math.max(0, Math.floor(duration - 1)));
      let end = Math.min(duration, start + 120);
      if (end <= start) end = duration;
      return { start, end };
    }
    return { start: 0, end: 120 };
  }

  function renderScopeFields() {
    const fields = $('quizScopeFields');
    const videoOptions = $('quizVideoOptions');
    const hint = $('quizRangeHint');
    if (!fields || !current) return;
    const ctx = current.ctx || {};
    if (current.kind === 'ebook') {
      if (videoOptions) videoOptions.hidden = true;
      if (ctx.pdfMode) {
        const total = Math.max(1, Number(ctx.pageCount) || 1);
        const currentPage = Math.min(total, Math.max(1, Number(ctx.page) || 1));
        const end = Math.min(total, currentPage + 3);
        fields.innerHTML = `<div class="quiz-field-row">
          <label class="quiz-label" for="quizPageStart">页码范围</label>
          <input type="number" class="quiz-input quiz-num" id="quizPageStart" min="1" max="${total}" value="${currentPage}" inputmode="numeric">
          <span class="quiz-range-sep">–</span>
          <input type="number" class="quiz-input quiz-num" id="quizPageEnd" min="1" max="${total}" value="${end}" inputmode="numeric">
          <span class="quiz-unit">/ 共 ${total} 页</span>
        </div>`;
        if (hint)
          hint.textContent = `当前位于第 ${currentPage} 页。默认选中当前页起 4 页，可自行修改起始页和结束页；AI 会读取所选页面的文字内容出题。`;
      } else {
        const chapters = Array.isArray(ctx.chapters) ? ctx.chapters : [];
        const total = Math.max(1, chapters.length || Number(ctx.chapterCount) || 1);
        const currentChapter = Math.min(total, Math.max(1, Number(ctx.chapter) || 1));
        const end = Math.min(total, currentChapter + 1);
        const options = (selected) =>
          chapters
            .map((chapter, index) => {
              const value = index + 1;
              return `<option value="${value}" ${value === selected ? 'selected' : ''}>${esc(value + '. ' + (chapter.title || `第 ${value} 章`))}</option>`;
            })
            .join('');
        fields.innerHTML = `<div class="quiz-field-row quiz-field-stack">
          <label class="quiz-label" for="quizChapterStart">章节范围</label>
          <div class="quiz-chapter-row">
            <select id="quizChapterStart" class="quiz-select quiz-chapter-select" aria-label="起始章节">${options(currentChapter)}</select>
            <span class="quiz-range-sep">–</span>
            <select id="quizChapterEnd" class="quiz-select quiz-chapter-select" aria-label="结束章节">${options(end)}</select>
          </div>
          <span class="quiz-unit">共 ${total} 章</span>
        </div>`;
        if (hint)
          hint.textContent = `默认从当前第 ${currentChapter} 章起选 2 章；电子书按章节出题，章节太长时会自动截取前部分文字。`;
      }
    } else {
      if (videoOptions) videoOptions.hidden = false;
      const range = defaultVideoRange(ctx);
      fields.innerHTML = `<div class="quiz-field-row">
        <label class="quiz-label" for="quizTimeStart">视频时间段</label>
        <input type="text" class="quiz-input quiz-time" id="quizTimeStart" value="${formatTime(range.start)}" inputmode="numeric" placeholder="mm:ss" aria-label="开始时间">
        <span class="quiz-range-sep">–</span>
        <input type="text" class="quiz-input quiz-time" id="quizTimeEnd" value="${formatTime(range.end)}" inputmode="numeric" placeholder="mm:ss" aria-label="结束时间">
      </div>
      <div class="quiz-quick-row">
        <button type="button" class="quiz-chip-btn" data-quiz-action="start-at-current">起点设为当前播放位置</button>
        <button type="button" class="quiz-chip-btn" data-quiz-action="end-at-video-end">终点设为视频结尾</button>
      </div>`;
      const durationText = Number(ctx.duration) > 0 ? formatTime(ctx.duration) : '未知（播放器尚未读取到元数据）';
      if (hint)
        hint.textContent = `当前播放位置 ${formatTime(ctx.currentTime)} · 视频时长 ${durationText}。支持秒数或 mm:ss / h:mm:ss；每段最多抽取 ${MAX_VIDEO_FRAMES} 张画面（约每 15 秒 1 张，长视频会稀疏采样）。`;
    }
  }

  function setSourceLabel() {
    const label = $('quizSourceLabel');
    if (!label || !current) return;
    label.textContent = current.kind === 'ebook' ? `电子书《${current.title}》` : `视频《${current.title}》`;
  }

  function setSummary(sets) {
    const summary = $('quizMasterySummary');
    if (!summary) return;
    let total = 0;
    let mastered = 0;
    for (const set of sets) {
      for (const question of set.questions || []) {
        total += 1;
        if (question.mastered) mastered += 1;
      }
    }
    summary.textContent = total ? `已记住 ${mastered} / ${total} 题` : '';
  }

  function renderSets() {
    const container = $('quizSets');
    if (!container) return;
    const sets = current ? store[sourceKey()] || [] : [];
    setSummary(sets);
    if (!sets.length) {
      const noun = current?.kind === 'ebook' ? '这本电子书' : '这个视频';
      container.innerHTML = `<div class="quiz-empty">还没有为${noun}生成过问答。<br>选择范围后点击「✨ 生成问答」，生成的题目会保存在这里，方便随时回来复习。</div>`;
      return;
    }
    container.innerHTML = sets
      .map((set) => {
        const collapsed = collapsedSets.has(set.id);
        const questions = Array.isArray(set.questions) ? set.questions : [];
        const masteredCount = questions.filter((question) => question.mastered).length;
        const allRevealed = questions.length > 0 && questions.every((_, index) => revealed.has(`${set.id}:${index}`));
        const cards = questions
          .map((question, index) => {
            const key = `${set.id}:${index}`;
            const answerShown = revealed.has(key);
            return `<div class="quiz-card${question.mastered ? ' mastered' : ''}" data-question-index="${index}">
          <div class="quiz-q"><span class="quiz-q-num">${index + 1}</span><span class="quiz-q-text">${esc(question.question)}</span></div>
          <div class="quiz-a-wrap${answerShown ? ' show' : ''}">
            <div class="quiz-a"><b>答案</b><span>${esc(question.answer)}</span></div>
            ${question.hint ? `<div class="quiz-hint-line">💡 提示：${esc(question.hint)}</div>` : ''}
          </div>
          <div class="quiz-card-actions">
            <button type="button" class="quiz-chip-btn" data-quiz-action="reveal-answer" data-set-id="${esc(set.id)}" data-question-index="${index}">${answerShown ? '收起答案' : '显示答案'}</button>
            <button type="button" class="quiz-chip-btn${question.mastered ? ' on' : ''}" data-quiz-action="toggle-mastered" data-set-id="${esc(set.id)}" data-question-index="${index}">${question.mastered ? '✓ 已记住' : '记住了'}</button>
          </div>
        </div>`;
          })
          .join('');
        return `<div class="quiz-set${collapsed ? ' collapsed' : ''}" data-set-id="${esc(set.id)}">
        <div class="quiz-set-head">
          <button type="button" class="quiz-set-toggle" data-quiz-action="toggle-set" data-set-id="${esc(set.id)}" aria-expanded="${!collapsed}" title="${collapsed ? '展开' : '收起'}">${collapsed ? '▸' : '▾'}</button>
          <div class="quiz-set-meta">
            <div class="quiz-set-label">${esc(set.label || 'AI 问答')}</div>
            <div class="quiz-set-sub">${formatDateTime(set.createdAt)} · ${questions.length} 题 · 已记住 ${masteredCount}/${questions.length}</div>
          </div>
          <button type="button" class="quiz-set-delete" data-quiz-action="delete-set" data-set-id="${esc(set.id)}" title="删除这组问答" aria-label="删除这组问答">🗑</button>
        </div>
        <div class="quiz-set-body">
          ${
            collapsed
              ? ''
              : `<div class="quiz-set-tools">
            <button type="button" class="quiz-chip-btn" data-quiz-action="toggle-answers" data-set-id="${esc(set.id)}">${allRevealed ? '收起全部答案' : '显示全部答案'}</button>
            <button type="button" class="quiz-chip-btn" data-quiz-action="reset-mastery" data-set-id="${esc(set.id)}">重置记忆进度</button>
          </div>${cards}`
          }
        </div>
      </div>`;
      })
      .join('');
  }

  function renderPanel() {
    if (!current) return;
    setSourceLabel();
    renderScopeFields();
    renderSets();
  }

  function openPanel() {
    const panel = panelEl();
    if (!panel) return;
    panel.hidden = false;
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
  }

  function openForEbook() {
    const ctx = window.ATTEbookReader?.getContext?.();
    if (!ctx) {
      toast('请先打开一本电子书，再使用 AI 出题', 'error');
      return;
    }
    const id = ctx.id;
    activeAbort?.abort();
    activeAbort = null;
    current = { kind: 'ebook', id, title: ctx.title || '电子书', ctx };
    generateToken += 1;
    setBusy(false);
    const notes = $('quizNotesInput');
    if (notes) notes.value = '';
    const useFrames = $('quizUseFrames');
    if (useFrames) useFrames.checked = true;
    setStatus('');
    openPanel();
    renderPanel();
  }

  function openForVideo() {
    const ctx = window.ATTVideoPlayer?.getContext?.();
    if (!ctx) {
      toast('请先打开一个视频，再使用 AI 出题', 'error');
      return;
    }
    const id = ctx.id;
    activeAbort?.abort();
    activeAbort = null;
    current = { kind: 'video', id, title: ctx.title || '视频', ctx };
    generateToken += 1;
    setBusy(false);
    const notes = $('quizNotesInput');
    if (notes) notes.value = '';
    const useFrames = $('quizUseFrames');
    if (useFrames) useFrames.checked = true;
    setStatus('');
    openPanel();
    renderPanel();
    if (!(Number(ctx.duration) > 0)) waitForVideoDuration(id);
  }

  // 打开抽屉时播放器可能还没读到时长，元数据就绪后刷新默认时间段
  function waitForVideoDuration(id) {
    let attempts = 0;
    const tick = () => {
      if (!current || current.kind !== 'video' || current.id !== id || !isOpen()) return;
      const fresh = window.ATTVideoPlayer?.getContext?.();
      if (fresh && fresh.id === id && Number(fresh.duration) > 0) {
        if (Number(current.ctx?.duration) > 0) return;
        current.ctx = fresh;
        renderScopeFields();
        return;
      }
      attempts += 1;
      if (attempts < 20) setTimeout(tick, 300);
    };
    setTimeout(tick, 300);
  }

  function hide() {
    const panel = panelEl();
    if (!panel) return;
    generateToken += 1;
    activeAbort?.abort();
    activeAbort = null;
    generating = false;
    setBusy(false);
    panel.hidden = true;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    current = null;
    const status = $('quizStatus');
    if (status) {
      status.textContent = '';
      status.className = 'quiz-status';
    }
  }

  function readInt(id) {
    const value = $(id)?.value;
    if (value === undefined || value === null || String(value).trim() === '') return NaN;
    return Number(value);
  }

  function readChapterInt(id) {
    const value = $(id)?.value;
    if (value === undefined || value === null || String(value).trim() === '') return NaN;
    return Number.parseInt(value, 10);
  }

  function waitForMediaEvent(video, eventName, timeoutMs) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener(eventName, onEvent);
        video.removeEventListener('error', onError);
      };
      const onEvent = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('视频无法解码或加载失败，无法抽取画面'));
      };
      timer = setTimeout(() => {
        cleanup();
        reject(new Error('读取视频超时，请检查视频文件是否完整'));
      }, timeoutMs);
      video.addEventListener(eventName, onEvent, { once: true });
      video.addEventListener('error', onError, { once: true });
    });
  }

  async function sampleVideoFrames(videoId, start, end, onProgress, shouldStop) {
    const cancelled = () => Boolean(shouldStop?.());
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    const cleanup = () => {
      try {
        video.pause();
      } catch {
        /* ignore */
      }
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        /* ignore */
      }
    };
    try {
      const ready = waitForMediaEvent(video, 'loadeddata', 20000);
      video.src = `/api/videos/${encodeURIComponent(videoId)}/stream`;
      video.load();
      await ready;
      if (cancelled()) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : end;
      const from = Math.max(0, Math.min(Number(start) || 0, duration));
      const to = Math.min(Number(end) || 0, duration);
      if (!(to > from)) throw new Error(`所选时间段超出视频时长（${formatTime(duration)}）`);
      const span = to - from;
      const frameCount = Math.max(1, Math.min(MAX_VIDEO_FRAMES, Math.ceil(span / 15)));
      const usableTo = Math.max(from, to - Math.min(0.5, span * 0.05));
      const canvas = document.createElement('canvas');
      const context2d = canvas.getContext('2d');
      if (!context2d) throw new Error('无法创建画布来抽取视频画面');
      const frames = [];
      for (let index = 0; index < frameCount; index += 1) {
        if (cancelled()) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
        const target = frameCount === 1 ? from + span / 2 : from + (usableTo - from) * (index / (frameCount - 1));
        if (Math.abs((video.currentTime || 0) - target) > 0.05) {
          const seeked = waitForMediaEvent(video, 'seeked', 10000);
          video.currentTime = target;
          await seeked;
          if (cancelled()) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
        }
        const videoWidth = video.videoWidth || 0;
        const videoHeight = video.videoHeight || 0;
        if (!videoWidth || !videoHeight) throw new Error('视频尺寸无效，无法抽取画面');
        const width = Math.min(640, videoWidth);
        const height = Math.max(1, Math.round((width * videoHeight) / videoWidth));
        canvas.width = width;
        canvas.height = height;
        context2d.drawImage(video, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        const base64 = String(dataUrl).split(',')[1] || '';
        if (base64) frames.push({ time: Math.round(target * 10) / 10, mime: 'image/jpeg', data: base64 });
        onProgress?.(index + 1, frameCount);
      }
      return frames;
    } finally {
      cleanup();
    }
  }

  function createSet(questions, label, meta) {
    return {
      id: `qs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      kind: current?.kind || 'ebook',
      label: String(label || 'AI 问答').slice(0, 240),
      meta: { truncated: Boolean(meta?.truncated) },
      questions: questions.map((question, index) => ({
        id: `q${index + 1}`,
        question: String(question.question || '')
          .trim()
          .slice(0, 1200),
        answer: String(question.answer || '')
          .trim()
          .slice(0, 5000),
        hint: String(question.hint || '')
          .trim()
          .slice(0, 500),
        mastered: false,
      })),
    };
  }

  function saveSet(set) {
    const key = sourceKey();
    if (!key) return;
    const list = Array.isArray(store[key]) ? store[key] : [];
    list.unshift(set);
    const kept = list.slice(0, MAX_SETS_PER_SOURCE);
    for (const dropped of list.slice(MAX_SETS_PER_SOURCE)) {
      if (!dropped?.id) continue;
      collapsedSets.delete(dropped.id);
      for (const revealedKey of [...revealed]) {
        if (revealedKey.startsWith(`${dropped.id}:`)) revealed.delete(revealedKey);
      }
    }
    store[key] = kept;
    collapsedSets.delete(set.id);
    saveStore();
    renderSets();
    $('quizSets')?.scrollIntoView?.({ block: 'nearest' });
  }

  function removeSource(kind, id) {
    const key = `${kind}:${id}`;
    const sets = Array.isArray(store[key]) ? store[key] : [];
    if (current && current.kind === kind && current.id === id) hide();
    for (const set of sets) {
      if (!set?.id) continue;
      collapsedSets.delete(set.id);
      for (const revealedKey of [...revealed]) {
        if (revealedKey.startsWith(`${set.id}:`)) revealed.delete(revealedKey);
      }
    }
    if (Object.prototype.hasOwnProperty.call(store, key)) {
      delete store[key];
      saveStore();
    }
  }

  function findSet(setId) {
    const sets = current ? store[sourceKey()] || [] : [];
    const set = sets.find((item) => item.id === setId);
    return { sets, set };
  }

  async function handleGenerate() {
    if (generating || !current) return;
    const source = current;
    const token = ++generateToken;
    setBusy(true);
    let payload = null;
    let localLabel = '';
    try {
      const count = Number($('quizCountSelect')?.value) || 5;
      if (source.kind === 'ebook') {
        const ctx = source.ctx || {};
        if (ctx.pdfMode) {
          const total = Math.max(1, Number(ctx.pageCount) || 1);
          const start = readInt('quizPageStart');
          const end = readInt('quizPageEnd');
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > total || start > end) {
            throw new Error(`页码范围需在 1–${total} 之间，且起始页不能大于结束页`);
          }
          payload = { kind: 'ebook', ebookId: source.id, pageStart: start, pageEnd: end, count };
          localLabel = start === end ? `《${source.title}》第 ${start} 页` : `《${source.title}》第 ${start}–${end} 页`;
        } else {
          const total = Math.max(1, Number(ctx.chapterCount) || 1);
          const start = readChapterInt('quizChapterStart');
          const end = readChapterInt('quizChapterEnd');
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > total || start > end) {
            throw new Error(`章节范围需在 1–${total} 之间，且起始章节不能大于结束章节`);
          }
          payload = { kind: 'ebook', ebookId: source.id, chapterStart: start, chapterEnd: end, count };
          localLabel = start === end ? `《${source.title}》第 ${start} 章` : `《${source.title}》第 ${start}–${end} 章`;
        }
      } else {
        const liveCtx = window.ATTVideoPlayer?.getContext?.();
        const ctx = liveCtx && liveCtx.id === source.id ? liveCtx : source.ctx || {};
        const start = parseTimeInput($('quizTimeStart')?.value);
        const end = parseTimeInput($('quizTimeEnd')?.value);
        if (!Number.isFinite(start) || start < 0) throw new Error('开始时间格式无效：请输入秒数或 mm:ss（例如 1:30）');
        if (!Number.isFinite(end) || end <= start) throw new Error('结束时间格式无效：需大于开始时间，例如 mm:ss');
        const duration = Number(ctx.duration) || 0;
        if (duration > 0 && start >= duration) throw new Error(`开始时间需小于视频时长（${formatTime(duration)}）`);
        if (duration > 0 && end > duration + 0.5)
          throw new Error(`结束时间不能超过视频时长（${formatTime(duration)}）`);
        const notes = String($('quizNotesInput')?.value || '').trim();
        const useFrames = Boolean($('quizUseFrames')?.checked);
        let frames = [];
        let frameWarning = '';
        if (useFrames) {
          setStatus('正在抽取视频画面…', 'info');
          try {
            frames = await sampleVideoFrames(
              source.id,
              start,
              end,
              (done, totalFrames) => {
                if (current === source) setStatus(`正在抽取视频画面 ${done}/${totalFrames}…`, 'info');
              },
              () => current !== source,
            );
          } catch (error) {
            frameWarning = error?.message || '未知错误';
            if (!notes) throw new Error(`画面抽取失败：${frameWarning}；也可以填写补充文字后仅用文字出题`);
          }
        }
        if (current !== source) return;
        if (!frames.length && !notes)
          throw new Error('请勾选自动抽取视频画面，或在「补充文字 / 字幕 / 笔记」中填写内容');
        payload = { kind: 'video', videoTitle: source.title, timeStart: start, timeEnd: end, notes, frames, count };
        localLabel = `视频《${source.title}》${formatTime(start)}–${formatTime(end)}`;
        if (frameWarning) setStatus(`画面抽取失败：${frameWarning}，将仅根据补充文字生成…`, 'warn');
      }
      if (current !== source) return;
      setStatus('正在请求 AI 生成问答，请稍候（通常需要 10–60 秒）…', 'info');
      activeAbort = new AbortController();
      const response = await fetch('/api/study-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, llmConfig: readSavedLLMConfig() }),
        signal: activeAbort.signal,
      });
      const data = await response.json().catch(() => null);
      if (current !== source) return;
      if (!response.ok || !data?.ok) {
        let message = data?.error || `AI 生成失败（HTTP ${response.status}）`;
        if (source.kind === 'video' && payload.frames?.length && /(image|vision|multimodal|图片|视觉)/i.test(message)) {
          message +=
            '\n当前模型可能不支持图片输入：可取消勾选「自动抽取视频画面」，在补充文字中粘贴字幕 / 笔记后再试。';
        }
        throw new Error(message);
      }
      const questions = Array.isArray(data.questions) ? data.questions : [];
      if (!questions.length) throw new Error('模型没有返回问答题目，请重试');
      const set = createSet(questions, data.label || localLabel, data.meta || {});
      saveSet(set);
      setStatus(
        `已生成 ${questions.length} 道问答${data.meta?.truncated ? '（材料较长，已自动截取前部分内容）' : ''}`,
        'ok',
      );
      toast(`已生成 ${questions.length} 道记忆问答`, 'success');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (current !== source) return;
      const message = error?.message || '生成失败，请稍后重试';
      const needSettings = /API Key|设置|模型 ID|Base URL/i.test(message);
      setStatus(message, 'err', needSettings ? 'open-settings' : null);
      if (!/^画面抽取失败/.test(message)) toast('AI 出题失败', 'error');
    } finally {
      if (token === generateToken) {
        activeAbort = null;
        setBusy(false);
      }
    }
  }

  function handlePanelClick(event) {
    const target = event.target.closest?.('[data-quiz-action]');
    if (!target || !current) return;
    const action = target.dataset.quizAction;
    if (action === 'open-settings') {
      hide();
      document.querySelector('.tab[data-tab="settings"]')?.click();
      toast('请在「设置 → LLM 接口」填写并保存 API Key / 模型后，再打开 AI 出题');
      return;
    }
    if (action === 'start-at-current' || action === 'end-at-video-end') {
      const ctx = window.ATTVideoPlayer?.getContext?.() || current.ctx || {};
      const startInput = $('quizTimeStart');
      const endInput = $('quizTimeEnd');
      if (!startInput || !endInput) return;
      if (action === 'start-at-current') {
        const start = Math.max(0, Math.floor(Number(ctx.currentTime) || 0));
        startInput.value = formatTime(start);
        const currentEnd = parseTimeInput(endInput.value);
        if (!Number.isFinite(currentEnd) || currentEnd <= start) {
          const duration = Number(ctx.duration) || 0;
          const end = duration > 0 ? Math.min(duration, start + 120) : start + 120;
          endInput.value = formatTime(end);
        }
      } else {
        const duration = Number(ctx.duration) || 0;
        if (duration > 0) {
          endInput.value = formatTime(Math.floor(duration));
          const start = parseTimeInput(startInput.value);
          if (!Number.isFinite(start) || start >= duration)
            startInput.value = formatTime(Math.max(0, Math.floor(duration - 120)));
        } else {
          setStatus('播放器尚未读取到视频时长，请先让视频加载完成或手动填写结束时间', 'warn');
        }
      }
      return;
    }
    const setId = target.dataset.setId;
    if (action === 'toggle-set') {
      if (collapsedSets.has(setId)) collapsedSets.delete(setId);
      else collapsedSets.add(setId);
      renderSets();
      return;
    }
    if (action === 'delete-set') {
      const { sets, set } = findSet(setId);
      if (!set) return;
      if (!confirm(`确定删除这组问答（${set.questions?.length || 0} 题）吗？`)) return;
      const remaining = sets.filter((item) => item.id !== setId);
      if (remaining.length) store[sourceKey()] = remaining;
      else delete store[sourceKey()];
      collapsedSets.delete(setId);
      for (const revealedKey of [...revealed]) {
        if (revealedKey.startsWith(`${setId}:`)) revealed.delete(revealedKey);
      }
      saveStore();
      renderSets();
      toast('已删除这组问答', 'success');
      return;
    }
    if (action === 'reveal-answer') {
      const index = Number(target.dataset.questionIndex);
      const key = `${setId}:${index}`;
      if (revealed.has(key)) revealed.delete(key);
      else revealed.add(key);
      renderSets();
      return;
    }
    if (action === 'toggle-mastered') {
      const { set } = findSet(setId);
      const index = Number(target.dataset.questionIndex);
      const question = set?.questions?.[index];
      if (!question) return;
      question.mastered = !question.mastered;
      saveStore();
      renderSets();
      return;
    }
    if (action === 'toggle-answers') {
      const { set } = findSet(setId);
      if (!set) return;
      const questions = set.questions || [];
      const allRevealed = questions.length > 0 && questions.every((_, index) => revealed.has(`${setId}:${index}`));
      questions.forEach((_, index) => {
        const key = `${setId}:${index}`;
        if (allRevealed) revealed.delete(key);
        else revealed.add(key);
      });
      renderSets();
      return;
    }
    if (action === 'reset-mastery') {
      const { set } = findSet(setId);
      if (!set) return;
      for (const question of set.questions || []) question.mastered = false;
      saveStore();
      renderSets();
      toast('已重置这组问答的记忆进度', 'success');
    }
  }

  function bindEvents() {
    $('btnReaderQuiz')?.addEventListener('click', openForEbook);
    $('btnVideoQuiz')?.addEventListener('click', openForVideo);
    $('btnQuizClose')?.addEventListener('click', hide);
    $('btnQuizGenerate')?.addEventListener('click', handleGenerate);
    panelEl()?.addEventListener('click', handlePanelClick);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !isOpen()) return;
      if (document.querySelector('.modal-overlay.show')) return;
      hide();
    });
    window.addEventListener('pagehide', () => {
      if (current) saveStore();
    });
  }

  loadStore();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents);
  else bindEvents();

  window.ATTStudyQuiz = Object.freeze({
    openForEbook,
    openForVideo,
    close: hide,
    hide,
    isOpen,
    removeSource,
    getCurrentSource: () => (current ? { kind: current.kind, id: current.id } : null),
  });
})();
