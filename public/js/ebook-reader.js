'use strict';

(() => {
  const STORAGE_PROGRESS = 'att-reader-progress';
  const STORAGE_SETTINGS = 'att-reader-settings';
  const FONT_MIN = 13;
  const FONT_MAX = 30;

  let current = null;
  let chapterIndex = 0;
  let loadToken = 0;
  let scrollTimer = null;
  let progressMap = {};
  let settings = { fontSize: 17, tocVisible: true };

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  function toast(message, type) {
    bridge()?.showToast?.(message, type);
  }

  function loadStorage() {
    try {
      const savedProgress = JSON.parse(localStorage.getItem(STORAGE_PROGRESS) || '{}');
      if (savedProgress && typeof savedProgress === 'object') progressMap = savedProgress;
    } catch { progressMap = {}; }
    try {
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || '{}');
      if (savedSettings && typeof savedSettings === 'object') {
        if (Number.isFinite(savedSettings.fontSize)) settings.fontSize = savedSettings.fontSize;
        if (typeof savedSettings.tocVisible === 'boolean') settings.tocVisible = savedSettings.tocVisible;
      }
    } catch { /* ignore */ }
    settings.fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, settings.fontSize));
  }

  function saveProgress() {
    if (!current) return;
    const scrollEl = $('readerScroll');
    const maxScroll = scrollEl ? Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight) : 1;
    const ratio = scrollEl ? Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll)) : 0;
    progressMap[current.meta.id] = {
      chapter: chapterIndex,
      scroll: Number.isFinite(ratio) ? Number(ratio.toFixed(4)) : 0,
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progressMap));
    } catch { /* ignore */ }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch { /* ignore */ }
  }

  function isOpen() {
    const view = $('readerView');
    return Boolean(view && !view.hidden);
  }

  function activateProblemTab() {
    const tab = document.querySelector('.tab[data-tab="problem"]');
    if (tab && !tab.classList.contains('active')) tab.click();
  }

  function applyFontSize() {
    const content = $('readerContent');
    if (content) content.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
  }

  function applyTocVisibility() {
    const panel = $('readerTocPanel');
    if (panel) panel.classList.toggle('collapsed', !settings.tocVisible);
  }

  function updateHeader() {
    const meta = current.meta;
    const title = $('mainTitle');
    if (title) title.textContent = meta.title || '电子书';
    const badges = $('mainBadges');
    if (badges) {
      const parts = [`<span class="badge src">${String(meta.format || 'ebook').toUpperCase()}</span>`];
      if (meta.author) parts.push(`<span class="badge tag">${escapeHtml(meta.author)}</span>`);
      parts.push(`<span class="badge tag">${current.chapters.length} ${meta.format === 'pdf' ? '节' : '章'}</span>`);
      const folderInfo = window.ATTLibrary?.getEbookFolder?.(meta.id);
      parts.push(`<span class="badge folder-badge" title="所属文件夹">📁 ${escapeHtml(folderInfo?.path || '未分类')}</span>`);
      badges.innerHTML = parts.join('');
    }
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function updateChapterChrome() {
    const chapters = current.chapters;
    const select = $('readerChapterSelect');
    if (select) {
      select.innerHTML = chapters.map((chapter, index) =>
        `<option value="${index}">${index + 1}. ${escapeHtml(chapter.title || `第 ${index + 1} 章`)}</option>`
      ).join('');
      select.value = String(chapterIndex);
    }
    const tocItems = document.querySelectorAll('.reader-toc-item');
    tocItems.forEach(item => {
      const active = Number(item.dataset.index) === chapterIndex;
      item.classList.toggle('active', active);
      if (active && item.scrollIntoView) item.scrollIntoView({ block: 'nearest' });
    });
    const prev = $('btnReaderPrev');
    const next = $('btnReaderNext');
    if (prev) prev.disabled = chapterIndex <= 0;
    if (next) next.disabled = chapterIndex >= chapters.length - 1;
    updateProgressText();
  }

  function updateProgressText() {
    if (!current) return;
    const progressEl = $('readerProgress');
    if (!progressEl) return;
    const scrollEl = $('readerScroll');
    const maxScroll = scrollEl ? Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight) : 1;
    const percent = scrollEl ? Math.round(Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll)) * 100) : 0;
    progressEl.textContent = `第 ${chapterIndex + 1} / ${current.chapters.length} 章 · ${percent}%`;
  }

  function renderToc() {
    const list = $('readerTocList');
    const count = $('readerTocCount');
    if (count) count.textContent = `${current.chapters.length} 章`;
    if (!list) return;
    list.innerHTML = current.chapters.map((chapter, index) =>
      `<button type="button" class="reader-toc-item" data-index="${index}" title="${escapeHtml(chapter.title || '')}">${escapeHtml(chapter.title || `第 ${index + 1} 章`)}</button>`
    ).join('');
  }

  function renderChapter(index, options = {}) {
    if (!current) return;
    const chapters = current.chapters;
    chapterIndex = Math.min(chapters.length - 1, Math.max(0, Number(index) || 0));
    const chapter = chapters[chapterIndex] || { title: '', html: '' };
    const content = $('readerContent');
    if (content) {
      content.innerHTML = chapter.html || '<p class="reader-empty">本章暂无内容</p>';
      content.querySelectorAll('img').forEach(img => {
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
      });
      content.querySelectorAll('a[href]').forEach(link => {
        const href = link.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        } else if (href.startsWith('#')) {
          link.removeAttribute('href');
        }
      });
    }
    applyFontSize();
    updateChapterChrome();
    const scrollEl = $('readerScroll');
    if (scrollEl) {
      if (Number.isFinite(options.restoreScroll) && options.restoreScroll > 0) {
        requestAnimationFrame(() => {
          const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
          scrollEl.scrollTop = Math.round(maxScroll * options.restoreScroll);
          updateProgressText();
        });
      } else {
        scrollEl.scrollTop = 0;
      }
    }
    saveProgress();
  }

  function goChapter(index) {
    if (!current) return;
    saveProgress();
    renderChapter(index);
  }

  function stepChapter(delta) {
    if (!current) return;
    const target = chapterIndex + delta;
    if (target < 0 || target >= current.chapters.length) return;
    goChapter(target);
  }

  async function open(meta) {
    if (!meta || !meta.id) return;
    const token = ++loadToken;
    let data;
    try {
      const response = await fetch(`/api/ebooks/${encodeURIComponent(meta.id)}`, { cache: 'no-store' });
      data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
    } catch (error) {
      if (token === loadToken) toast(`打开电子书失败：${error.message || '未知错误'}`, 'error');
      return;
    }
    if (token !== loadToken) return;
    const chapters = Array.isArray(data.chapters) ? data.chapters : [];
    if (!chapters.length) {
      toast('这本电子书没有可显示的章节', 'error');
      return;
    }
    saveProgress();
    current = { meta: data.meta || meta, chapters };

    activateProblemTab();
    const welcome = $('welcome');
    const problemTab = $('problemTab');
    const kouhu = $('kouhuWorkspace');
    const readerView = $('readerView');
    if (welcome) welcome.style.display = 'none';
    if (problemTab) problemTab.style.display = 'none';
    if (kouhu) kouhu.hidden = true;
    if (readerView) readerView.hidden = false;

    updateHeader();
    applyTocVisibility();
    renderToc();
    const saved = progressMap[current.meta.id];
    const startChapter = saved && Number.isInteger(saved.chapter) ? saved.chapter : 0;
    renderChapter(startChapter, { restoreScroll: saved?.scroll || 0 });
    window.ATTLibrary?.render?.();
  }

  function hide() {
    if (!isOpen()) return;
    saveProgress();
    const readerView = $('readerView');
    if (readerView) readerView.hidden = true;
    current = null;
  }

  function close() {
    hide();
    bridge()?.showWelcomeView?.();
    window.ATTLibrary?.render?.();
  }

  function bindEvents() {
    $('readerTocList')?.addEventListener('click', (event) => {
      const item = event.target.closest?.('.reader-toc-item');
      if (!item) return;
      const index = Number(item.dataset.index);
      if (Number.isInteger(index)) goChapter(index);
    });
    $('readerChapterSelect')?.addEventListener('change', (event) => {
      goChapter(Number(event.target.value));
    });
    $('btnReaderPrev')?.addEventListener('click', () => stepChapter(-1));
    $('btnReaderNext')?.addEventListener('click', () => stepChapter(1));
    $('btnReaderClose')?.addEventListener('click', close);
    $('btnReaderLocate')?.addEventListener('click', () => {
      const id = current?.meta?.id;
      if (!id) return;
      hide();
      bridge()?.showWelcomeView?.();
      window.ATTLibrary?.revealEbook?.(id);
    });
    $('btnReaderToc')?.addEventListener('click', () => {
      settings.tocVisible = !settings.tocVisible;
      applyTocVisibility();
      saveSettings();
    });
    $('btnReaderFontDown')?.addEventListener('click', () => {
      settings.fontSize = Math.max(FONT_MIN, settings.fontSize - 1);
      applyFontSize();
      saveSettings();
    });
    $('btnReaderFontUp')?.addEventListener('click', () => {
      settings.fontSize = Math.min(FONT_MAX, settings.fontSize + 1);
      applyFontSize();
      saveSettings();
    });
    $('readerScroll')?.addEventListener('scroll', () => {
      updateProgressText();
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(saveProgress, 220);
    });
    document.addEventListener('keydown', (event) => {
      if (!isOpen()) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (document.querySelector('.modal-overlay.show')) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); stepChapter(-1); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); stepChapter(1); }
    });
    window.addEventListener('pagehide', saveProgress);
  }

  loadStorage();

  window.ATTEbookReader = Object.freeze({
    open,
    close,
    hide,
    refreshHeader: () => { if (current) updateHeader(); },
    getCurrentId: () => current?.meta?.id || null,
    isOpen,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents);
  else bindEvents();
})();
