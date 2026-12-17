'use strict';

(() => {
  const STORAGE_PROGRESS = 'att-reader-progress';
  const STORAGE_SETTINGS = 'att-reader-settings';
  const FONT_MIN = 13;
  const FONT_MAX = 30;
  const ZOOM_VALUES = ['fit', '75', '100', '125', '150', '200'];
  const WIDTH_VALUES = ['narrow', 'normal', 'wide'];
  const THEME_VALUES = ['dark', 'sepia', 'light'];

  let current = null;
  let chapterIndex = 0;
  let pdfMode = false;
  let pdfPageEls = [];
  let pdfPageCount = 0;
  let currentPage = 1;
  let pageToChapter = [];
  let lastTocIndex = -1;
  let loadToken = 0;
  let scrollTimer = null;
  let scrollRaf = 0;
  let progressMap = {};
  let settings = { fontSize: 17, tocVisible: true, theme: 'dark', width: 'normal', pdfZoom: 'fit' };

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  const toast = window.ATTUtil.toast;

  function loadStorage() {
    try {
      const savedProgress = JSON.parse(localStorage.getItem(STORAGE_PROGRESS) || '{}');
      if (savedProgress && typeof savedProgress === 'object') progressMap = savedProgress;
    } catch {
      progressMap = {};
    }
    try {
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || '{}');
      if (savedSettings && typeof savedSettings === 'object') {
        if (Number.isFinite(savedSettings.fontSize)) settings.fontSize = savedSettings.fontSize;
        if (typeof savedSettings.tocVisible === 'boolean') settings.tocVisible = savedSettings.tocVisible;
        if (THEME_VALUES.includes(savedSettings.theme)) settings.theme = savedSettings.theme;
        if (WIDTH_VALUES.includes(savedSettings.width)) settings.width = savedSettings.width;
        if (ZOOM_VALUES.includes(String(savedSettings.pdfZoom))) settings.pdfZoom = String(savedSettings.pdfZoom);
      }
    } catch {
      /* ignore */
    }
    settings.fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, settings.fontSize));
  }

  function saveProgress() {
    if (!current) return;
    const scrollEl = $('readerScroll');
    const maxScroll = scrollEl ? Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight) : 1;
    const ratio = scrollEl ? Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll)) : 0;
    const entry = {
      chapter: chapterIndex,
      scroll: Number.isFinite(ratio) ? Number(ratio.toFixed(4)) : 0,
      updatedAt: Date.now(),
    };
    if (pdfMode) {
      entry.pdfPage = Math.max(0, currentPage - 1);
      entry.ratio = entry.scroll;
      entry.chapter = pageToChapter[currentPage - 1] ?? chapterIndex;
    }
    progressMap[current.meta.id] = entry;
    try {
      localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progressMap));
    } catch {
      /* ignore */
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }

  function isOpen() {
    const view = $('readerView');
    return Boolean(view && !view.hidden);
  }

  function activateProblemTab() {
    const tab = document.querySelector('.tab[data-tab="problem"]');
    if (tab && !tab.classList.contains('active')) tab.click();
  }

  function applySettings() {
    const content = $('readerContent');
    const view = $('readerView');
    if (content) {
      content.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
      content.dataset.width = settings.width;
      content.dataset.zoom = settings.pdfZoom;
      content.classList.toggle('pdf-mode', pdfMode);
    }
    if (view) {
      THEME_VALUES.forEach((theme) => view.classList.remove(`reader-theme-${theme}`));
      view.classList.add(`reader-theme-${settings.theme}`);
    }
    const scrollEl = $('readerScroll');
    if (scrollEl) scrollEl.classList.toggle('pdf-mode', pdfMode);
  }

  function applyTocVisibility() {
    const panel = $('readerTocPanel');
    if (panel) panel.classList.toggle('collapsed', !settings.tocVisible);
  }

  function applyModeControls() {
    const pdfControls = $('readerPdfControls');
    const textControls = $('readerTextControls');
    if (pdfControls) pdfControls.hidden = !pdfMode;
    if (textControls) textControls.hidden = pdfMode;
    const prev = $('btnReaderPrev');
    const next = $('btnReaderNext');
    if (prev) prev.textContent = pdfMode ? '上一页' : '上一章';
    if (next) next.textContent = pdfMode ? '下一页' : '下一章';
    const zoomSelect = $('readerZoomSelect');
    if (zoomSelect) zoomSelect.value = settings.pdfZoom;
    const themeSelect = $('readerThemeSelect');
    if (themeSelect) themeSelect.value = settings.theme;
    const widthSelect = $('readerWidthSelect');
    if (widthSelect) widthSelect.value = settings.width;
    const total = $('readerPageTotal');
    if (total) total.textContent = String(pdfPageCount || current?.meta?.pageCount || 0);
    const input = $('readerPageInput');
    if (input) {
      input.max = String(Math.max(1, pdfPageCount || 1));
      input.value = String(currentPage);
    }
  }

  const escapeHtml = window.ATTUtil.escapeHtml;

  function updateHeader() {
    if (!current) return;
    const meta = current.meta;
    const title = $('mainTitle');
    if (title) title.textContent = meta.title || '电子书';
    const badges = $('mainBadges');
    if (badges) {
      const parts = [`<span class="badge src">${escapeHtml(String(meta.format || 'ebook').toUpperCase())}</span>`];
      if (meta.author) parts.push(`<span class="badge tag">${escapeHtml(meta.author)}</span>`);
      if (meta.format === 'pdf') {
        const pages = pdfPageCount || meta.pageCount || current.chapters.length;
        parts.push(`<span class="badge tag">${pages} 页</span>`);
        parts.push(
          `<span class="badge tag" title="${pdfMode ? '按原版式渲染每一页' : '渲染不可用，以文字方式显示'}">${pdfMode ? '原版渲染' : '文字模式'}</span>`,
        );
      } else {
        parts.push(`<span class="badge tag">${current.chapters.length} 章</span>`);
      }
      const folderInfo = window.ATTLibrary?.getEbookFolder?.(meta.id);
      parts.push(
        `<span class="badge folder-badge" title="所属文件夹">📁 ${escapeHtml(folderInfo?.path || '未分类')}</span>`,
      );
      badges.innerHTML = parts.join('');
    }
  }

  function updateProgressText() {
    if (!current) return;
    const progressEl = $('readerProgress');
    if (!progressEl) return;
    const scrollEl = $('readerScroll');
    const maxScroll = scrollEl ? Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight) : 1;
    const ratio = scrollEl ? Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll)) : 0;
    if (pdfMode) {
      progressEl.textContent = `第 ${currentPage} / ${pdfPageCount} 页 · ${Math.round(ratio * 100)}%`;
    } else {
      const overall = ((chapterIndex + ratio) / Math.max(1, current.chapters.length)) * 100;
      progressEl.textContent = `第 ${chapterIndex + 1} / ${current.chapters.length} 章 · ${Math.min(100, Math.round(overall))}%`;
    }
  }

  function updateChrome() {
    if (!current) return;
    const chapters = current.chapters;
    const select = $('readerChapterSelect');
    if (select) {
      if (select.dataset.book !== current.meta.id) {
        select.innerHTML = chapters
          .map(
            (chapter, index) =>
              `<option value="${index}">${index + 1}. ${escapeHtml(chapter.title || `第 ${index + 1} 章`)}</option>`,
          )
          .join('');
        select.dataset.book = current.meta.id;
      }
      if (document.activeElement !== select) select.value = String(chapterIndex);
    }
    const tocItems = document.querySelectorAll('.reader-toc-item');
    tocItems.forEach((item) => {
      const active = Number(item.dataset.index) === chapterIndex;
      item.classList.toggle('active', active);
    });
    if (lastTocIndex !== chapterIndex) {
      lastTocIndex = chapterIndex;
      const activeItem = document.querySelector('.reader-toc-item.active');
      activeItem?.scrollIntoView?.({ block: 'nearest' });
    }
    const prev = $('btnReaderPrev');
    const next = $('btnReaderNext');
    if (pdfMode) {
      if (prev) prev.disabled = currentPage <= 1;
      if (next) next.disabled = currentPage >= pdfPageCount;
      const input = $('readerPageInput');
      if (input && document.activeElement !== input) input.value = String(currentPage);
    } else {
      if (prev) prev.disabled = chapterIndex <= 0;
      if (next) next.disabled = chapterIndex >= chapters.length - 1;
    }
    updateProgressText();
  }

  function renderToc() {
    const list = $('readerTocList');
    const count = $('readerTocCount');
    if (count) count.textContent = pdfMode ? `${pdfPageCount} 页` : `${current.chapters.length} 章`;
    if (!list) return;
    lastTocIndex = -1;
    list.innerHTML = current.chapters
      .map(
        (chapter, index) =>
          `<button type="button" class="reader-toc-item" data-index="${index}" title="${escapeHtml(chapter.title || '')}">${escapeHtml(chapter.title || `第 ${index + 1} 章`)}</button>`,
      )
      .join('');
  }

  function prepareContent() {
    const content = $('readerContent');
    if (!content) return;
    content.querySelectorAll('img').forEach((img, index) => {
      img.loading = pdfMode && index < 2 ? 'eager' : 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
    });
    content.querySelectorAll('a[href]').forEach((link) => {
      const href = link.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } else if (href.startsWith('#')) {
        link.removeAttribute('href');
      }
    });
  }

  function setScrollTop(top, smooth) {
    const scrollEl = $('readerScroll');
    if (!scrollEl) return;
    const value = Math.max(0, Math.round(top));
    if (smooth) {
      scrollEl.scrollTo({ top: value, behavior: 'smooth' });
    } else {
      const previous = scrollEl.style.scrollBehavior;
      scrollEl.style.scrollBehavior = 'auto';
      scrollEl.scrollTop = value;
      scrollEl.style.scrollBehavior = previous;
    }
  }

  function firstPageOfChapter(index) {
    const html = current?.chapters?.[index]?.html || '';
    const match = /data-page="(\d+)"/.exec(html);
    return match ? Math.max(1, Number(match[1])) : 1;
  }

  function pageOffsetTop(page) {
    const scrollEl = $('readerScroll');
    const el = pdfPageEls[page - 1];
    if (!scrollEl || !el) return 0;
    return Math.max(0, el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - 14);
  }

  function scrollToPdfPage(page, options = {}) {
    if (!pdfMode || !pdfPageEls.length) return;
    const target = Math.min(pdfPageCount, Math.max(1, Math.round(Number(page) || 1)));
    currentPage = target;
    chapterIndex = pageToChapter[target - 1] ?? chapterIndex;
    setScrollTop(pageOffsetTop(target), Boolean(options.smooth));
    updateChrome();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(saveProgress, 220);
  }

  function detectPdfPage() {
    if (!pdfMode || !pdfPageEls.length) return currentPage;
    const scrollEl = $('readerScroll');
    if (!scrollEl) return currentPage;
    const threshold = scrollEl.getBoundingClientRect().top + 80;
    let page = currentPage;
    for (const el of pdfPageEls) {
      if (el.getBoundingClientRect().top <= threshold) page = Number(el.dataset.page) || page;
      else break;
    }
    return page;
  }

  function buildPdfBook() {
    const content = $('readerContent');
    if (!content) return;
    content.innerHTML = current.chapters.map((chapter) => chapter.html || '').join('\n');
    applySettings();
    prepareContent();
    pdfPageEls = Array.from(content.querySelectorAll('.pdf-page[data-page]'));
    pdfPageCount = pdfPageEls.length;
    pageToChapter = [];
    current.chapters.forEach((chapter, index) => {
      const matches = String(chapter.html || '').match(/data-page="(\d+)"/g) || [];
      matches.forEach((token) => {
        const page = Number(/(\d+)/.exec(token)?.[1]);
        if (Number.isInteger(page) && page >= 1) pageToChapter[page - 1] = index;
      });
    });
    for (let i = 0; i < pdfPageCount; i += 1) {
      if (!Number.isInteger(pageToChapter[i])) pageToChapter[i] = pageToChapter[i - 1] ?? 0;
    }
  }

  function renderChapter(index, options = {}) {
    if (!current) return;
    const chapters = current.chapters;
    chapterIndex = Math.min(chapters.length - 1, Math.max(0, Number(index) || 0));
    const chapter = chapters[chapterIndex] || { title: '', html: '' };
    const content = $('readerContent');
    if (content) {
      const notice =
        current.meta.format === 'pdf' && !pdfMode
          ? '<div class="reader-notice">此 PDF 以文字模式显示（原版页面渲染不可用），插图与排版可能不完整。</div>'
          : '';
      content.innerHTML = notice + (chapter.html || '<p class="reader-empty">本章暂无内容</p>');
      applySettings();
      prepareContent();
    }
    updateChrome();
    const scrollEl = $('readerScroll');
    if (scrollEl) {
      if (Number.isFinite(options.restoreScroll) && options.restoreScroll > 0) {
        requestAnimationFrame(() => {
          const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
          setScrollTop(maxScroll * options.restoreScroll, false);
          updateProgressText();
        });
      } else {
        setScrollTop(0, false);
      }
    }
    saveProgress();
  }

  function goChapter(index) {
    if (!current) return;
    if (pdfMode) {
      const target = Math.min(current.chapters.length - 1, Math.max(0, Number(index) || 0));
      scrollToPdfPage(firstPageOfChapter(target), { smooth: true });
      return;
    }
    saveProgress();
    renderChapter(index);
  }

  function stepChapter(delta) {
    if (!current) return;
    if (pdfMode) {
      const target = currentPage + delta;
      if (target < 1 || target > pdfPageCount) return;
      scrollToPdfPage(target, { smooth: true });
      return;
    }
    const target = chapterIndex + delta;
    if (target < 0 || target >= current.chapters.length) return;
    goChapter(target);
  }

  function handleScroll() {
    if (!current || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!current) return;
      if (pdfMode) {
        const page = detectPdfPage();
        if (page !== currentPage) {
          currentPage = page;
          chapterIndex = pageToChapter[page - 1] ?? chapterIndex;
          updateChrome();
        }
      }
      updateProgressText();
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(saveProgress, 220);
    });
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
    window.ATTStudyQuiz?.hide?.();
    current = { meta: data.meta || meta, chapters };
    pdfMode =
      current.meta.format === 'pdf' && chapters.some((chapter) => /class="pdf-page"/.test(String(chapter.html || '')));
    pdfPageEls = [];
    pdfPageCount = 0;
    currentPage = 1;
    pageToChapter = [];
    lastTocIndex = -1;
    chapterIndex = 0;

    window.ATTVideoPlayer?.hide?.();
    activateProblemTab();
    const welcome = $('welcome');
    const problemTab = $('problemTab');
    const kouhu = $('kouhuWorkspace');
    const readerView = $('readerView');
    if (welcome) welcome.style.display = 'none';
    if (problemTab) problemTab.style.display = 'none';
    if (kouhu) kouhu.hidden = true;
    if (readerView) readerView.hidden = false;

    if (pdfMode) buildPdfBook();
    applySettings();
    applyModeControls();
    applyTocVisibility();
    renderToc();
    updateHeader();

    const saved = progressMap[current.meta.id];
    if (pdfMode) {
      updateChrome();
      requestAnimationFrame(() => {
        if (!current || !pdfMode) return;
        const scrollEl = $('readerScroll');
        if (saved && Number.isInteger(saved.pdfPage)) {
          if (Number.isFinite(saved.ratio) && saved.ratio > 0 && scrollEl) {
            const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
            setScrollTop(maxScroll * saved.ratio, false);
            const detected = detectPdfPage();
            currentPage = detected;
            chapterIndex = pageToChapter[detected - 1] ?? 0;
            updateChrome();
          } else {
            scrollToPdfPage(saved.pdfPage + 1, { smooth: false });
          }
        } else if (saved && Number.isInteger(saved.chapter)) {
          const page = firstPageOfChapter(saved.chapter);
          scrollToPdfPage(page, { smooth: false });
          if (Number.isFinite(saved.scroll) && saved.scroll > 0 && scrollEl) {
            const pageEl = pdfPageEls[page - 1];
            const extra = pageEl ? pageEl.getBoundingClientRect().height * saved.scroll : 0;
            setScrollTop(pageOffsetTop(page) + extra, false);
            const detected = detectPdfPage();
            currentPage = detected;
            chapterIndex = pageToChapter[detected - 1] ?? 0;
            updateChrome();
          }
        } else {
          scrollToPdfPage(1, { smooth: false });
        }
      });
    } else {
      const startChapter =
        saved && Number.isInteger(saved.chapter) ? Math.max(0, Math.min(chapters.length - 1, saved.chapter)) : 0;
      renderChapter(startChapter, { restoreScroll: saved?.scroll || 0 });
    }
    window.ATTLibrary?.render?.();
  }

  function hide() {
    if (!isOpen()) return;
    window.ATTStudyQuiz?.hide?.();
    saveProgress();
    const readerView = $('readerView');
    if (readerView) readerView.hidden = true;
    current = null;
    pdfMode = false;
    pdfPageEls = [];
    pdfPageCount = 0;
    currentPage = 1;
    pageToChapter = [];
    chapterIndex = 0;
    lastTocIndex = -1;
    const content = $('readerContent');
    if (content) content.innerHTML = '';
  }

  function close() {
    hide();
    bridge()?.showWelcomeView?.();
    window.ATTLibrary?.render?.();
  }

  function jumpToPageInput() {
    const input = $('readerPageInput');
    if (!input || !pdfMode) return;
    const value = Math.round(Number(input.value));
    if (!Number.isFinite(value)) {
      input.value = String(currentPage);
      return;
    }
    scrollToPdfPage(value, { smooth: true });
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
      applySettings();
      saveSettings();
      updateProgressText();
    });
    $('btnReaderFontUp')?.addEventListener('click', () => {
      settings.fontSize = Math.min(FONT_MAX, settings.fontSize + 1);
      applySettings();
      saveSettings();
      updateProgressText();
    });
    $('readerThemeSelect')?.addEventListener('change', (event) => {
      settings.theme = THEME_VALUES.includes(event.target.value) ? event.target.value : 'dark';
      applySettings();
      saveSettings();
    });
    $('readerWidthSelect')?.addEventListener('change', (event) => {
      settings.width = WIDTH_VALUES.includes(event.target.value) ? event.target.value : 'normal';
      applySettings();
      saveSettings();
      updateProgressText();
    });
    $('readerZoomSelect')?.addEventListener('change', (event) => {
      settings.pdfZoom = ZOOM_VALUES.includes(event.target.value) ? event.target.value : 'fit';
      applySettings();
      saveSettings();
      if (pdfMode) {
        const page = currentPage;
        requestAnimationFrame(() => scrollToPdfPage(page, { smooth: false }));
      }
    });
    const pageInput = $('readerPageInput');
    pageInput?.addEventListener('change', jumpToPageInput);
    pageInput?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      jumpToPageInput();
      pageInput.blur();
    });
    $('readerScroll')?.addEventListener('scroll', handleScroll);
    const content = $('readerContent');
    content?.addEventListener(
      'error',
      (event) => {
        const img = event.target;
        if (img && img.tagName === 'IMG' && img.closest?.('.pdf-page')) {
          img.closest('.pdf-page').classList.add('pdf-page-failed');
        }
      },
      true,
    );
    content?.addEventListener('click', (event) => {
      const page = event.target.closest?.('.pdf-page-failed');
      if (!page) return;
      const img = page.querySelector('img');
      if (!img) return;
      const base = (img.dataset.retrySrc || img.getAttribute('src') || '').split('?')[0];
      img.dataset.retrySrc = base;
      page.classList.remove('pdf-page-failed');
      img.src = `${base}?retry=${Date.now()}`;
    });
    document.addEventListener('keydown', (event) => {
      if (!isOpen()) return;
      if (window.ATTStudyQuiz?.isOpen?.()) return;
      const target = event.target;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      )
        return;
      if (document.querySelector('.modal-overlay.show')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepChapter(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepChapter(1);
      }
    });
    window.addEventListener('pagehide', saveProgress);
  }

  loadStorage();

  window.ATTEbookReader = Object.freeze({
    open,
    close,
    hide,
    refreshHeader: () => {
      if (current) updateHeader();
    },
    getCurrentId: () => current?.meta?.id || null,
    getMode: () => (pdfMode ? 'pdf' : 'text'),
    getContext: () => {
      if (!current) return null;
      const meta = current.meta || {};
      const chapters = current.chapters || [];
      return {
        id: meta.id,
        title: meta.title || '电子书',
        format: meta.format || 'txt',
        pdfMode,
        page: currentPage,
        pageCount: Math.max(pdfPageCount || Number(meta.pageCount) || 0, chapters.length),
        chapter: Math.min(chapters.length, Math.max(1, chapterIndex + 1)),
        chapterCount: chapters.length,
        chapters: chapters.map((chapter, index) => ({
          index: index + 1,
          title: chapter.title || `第 ${index + 1} 章`,
        })),
      };
    },
    isOpen,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents);
  else bindEvents();
})();
