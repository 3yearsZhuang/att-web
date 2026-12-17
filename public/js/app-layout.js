'use strict';

// ===== 布局与窗口：侧栏抽屉、无边框标题栏、快捷键、三栏拖动、右侧面板浮窗 / 独立窗口 =====

function isNarrowLayout() {
  return window.matchMedia('(max-width: 1024px)').matches;
}

function setSidebarOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const toggle = document.getElementById('btnSidebarToggle');
  if (!sidebar || !backdrop) return;
  const shouldOpen = Boolean(open) && isNarrowLayout();
  sidebar.classList.toggle('open', shouldOpen);
  backdrop.hidden = !shouldOpen;
  backdrop.classList.toggle('show', shouldOpen);
  toggle?.setAttribute('aria-expanded', String(shouldOpen || !sidebar.classList.contains('collapsed')));
}

function closeSidebar() {
  setSidebarOpen(false);
}

function toggleSidebarCollapsed() {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('btnSidebarToggle');
  if (!sidebar) return;
  if (isNarrowLayout()) {
    setSidebarOpen(!sidebar.classList.contains('open'));
    return;
  }
  const collapsed = sidebar.classList.toggle('collapsed');
  toggle?.classList.toggle('collapsed', collapsed);
  toggle?.setAttribute('aria-expanded', String(!collapsed));
  toggle?.setAttribute('aria-label', collapsed ? '展开资料库' : '收起资料库');
  toggle?.setAttribute('title', collapsed ? '展开资料库' : '收起资料库');
}

function setupSidebarDrawer() {
  const toggle = document.getElementById('btnSidebarToggle');
  const backdrop = document.getElementById('sidebarBackdrop');
  toggle?.addEventListener('click', toggleSidebarCollapsed);
  backdrop?.addEventListener('click', closeSidebar);
  window.addEventListener('resize', () => {
    if (!isNarrowLayout()) closeSidebar();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('sidebar')?.classList.contains('open')) closeSidebar();
  });
}

function setupTitlebarControls() {
  const desktop = window.attDesktop;
  const titlebar = document.getElementById('titlebar');
  if (!desktop || !desktop.windowControls) {
    // 网页版：隐藏自定义标题栏
    if (titlebar) titlebar.style.display = 'none';
    document.body.classList.remove('is-desktop');
    return;
  }
  document.body.classList.add('is-desktop');
  const maximizeBtn = document.getElementById('btnWinMax');

  function applyMaximizedState(maximized) {
    if (!maximizeBtn) return;
    maximizeBtn.classList.toggle('restore', Boolean(maximized));
    maximizeBtn.title = maximized ? '还原' : '最大化';
    maximizeBtn.setAttribute('aria-label', maximized ? '还原' : '最大化');
    if (maximized) {
      maximizeBtn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 11 11"><rect x="1.5" y="2.5" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 1.5 H8.5 A1 1 0 0 1 9.5 2.5 V7.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
    } else {
      maximizeBtn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 11 11"><rect x="1.5" y="1.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
    }
  }

  document.getElementById('btnWinMin')?.addEventListener('click', () => desktop.windowControls.minimize());
  document.getElementById('btnWinMax')?.addEventListener('click', async () => {
    const maximized = await desktop.windowControls.toggleMaximize();
    applyMaximizedState(maximized);
  });
  document.getElementById('btnWinClose')?.addEventListener('click', () => desktop.windowControls.close());

  desktop.windowControls.onState((state) => {
    if (typeof state.maximized === 'boolean') applyMaximizedState(state.maximized);
  });
  desktop.windowControls
    .isMaximized?.()
    .then(applyMaximizedState)
    .catch(() => {});
}

function hasOpenModal() {
  return Boolean(document.querySelector('.modal-overlay.show'));
}

function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function bindShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey) return;
    if (hasOpenModal()) return;
    const target = e.target;
    if (isTypingTarget(target) && target.id !== 'codeInput') return;
    const key = e.key.toLowerCase();
    if (key === 'enter') {
      e.preventDefault();
      if (state.currentProblem && !isReaderActive()) judge();
    } else if (key === 'b') {
      e.preventDefault();
      if (state.currentProblem && !isReaderActive()) runCode();
    } else if (key === 's') {
      if (target && target.id === 'codeInput') {
        e.preventDefault();
        saveCode();
        showToast('代码已保存', 'success');
      }
    }
  });
}

bindShortcuts();

function initSplitters() {
  const container = document.getElementById('problemTab');
  const s1 = document.getElementById('splitter1');
  const s2 = document.getElementById('splitter2');
  const left = document.getElementById('problemDesc'); // 题面
  const mid = document.querySelector('.code-area'); // 代码区
  const right = document.querySelector('.results-panel'); // 样例/结果/提交
  if (!container || !s1 || !s2 || !left || !mid || !right) return;

  const SW = 8; // 分割条宽度（与 .splitter CSS 同步）
  const MIN_L = 240,
    MIN_M = 320,
    MIN_R = 260; // 三栏最小可读宽度
  const LS_KEY = 'att-split';

  // 面板宽度：优先读内联 flex-basis（拖动冻结值），否则用渲染宽度
  function paneW(el) {
    const m = /0 0 ([\d.]+)px/.exec(el.style.flex || '');
    if (m) return parseFloat(m[1]);
    const r = el.getBoundingClientRect();
    return (r && r.width) || 0;
  }

  // 恢复上次的拖动布局
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (saved && typeof saved.l === 'number' && typeof saved.r === 'number' && saved.l >= MIN_L && saved.r >= MIN_R) {
      left.style.flex = `0 0 ${saved.l}px`;
      right.style.flex = `0 0 ${saved.r}px`;
      mid.style.flex = '1 1 0%';
    }
  } catch (e) {}

  let dragWhich = null; // 's1' | 's2'

  function beginDrag(which, e) {
    e.preventDefault();
    dragWhich = which;
    // 拖动开始瞬间：把左右两栏冻结为当前宽度（px 基数），本栏随鼠标变化，中栏吸收差值
    left.style.flex = `0 0 ${Math.max(paneW(left), MIN_L)}px`;
    right.style.flex = `0 0 ${Math.max(paneW(right), MIN_R)}px`;
    mid.style.flex = '1 1 0%';
    (which === 's1' ? s1 : s2).classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }

  s1.addEventListener('mousedown', (e) => beginDrag('s1', e));
  s2.addEventListener('mousedown', (e) => {
    // 面板已弹出为独立窗口（内嵌面板隐藏）时，右侧分隔条不响应
    if (document.body.classList.contains('panel-popped')) return;
    beginDrag('s2', e);
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragWhich) return;
    const rect = container.getBoundingClientRect();
    const T = rect.width;
    if (!T || T < 600) return; // 面板未显示或窗口过窄时不处理
    if (dragWhich === 's1') {
      // splitter1 拖动：题面栏宽跟随鼠标，代码区吸收，右栏冻结
      const maxL = Math.max(T - 2 * SW - MIN_M - paneW(right), MIN_L);
      const w = Math.min(Math.max(e.clientX - rect.left, MIN_L), maxL);
      left.style.flex = `0 0 ${w}px`;
    } else {
      // splitter2 拖动：右栏宽跟随鼠标（从容器右缘计算），代码区吸收，左栏冻结
      const maxR = Math.max(T - 2 * SW - MIN_M - paneW(left), MIN_R);
      const w = Math.min(Math.max(rect.right - e.clientX, MIN_R), maxR);
      right.style.flex = `0 0 ${w}px`;
    }
  });

  document.addEventListener('mouseup', () => {
    if (!dragWhich) return;
    s1.classList.remove('dragging');
    s2.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    dragWhich = null;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ l: paneW(left), r: paneW(right) }));
    } catch (e) {}
  });
}

setTimeout(initSplitters, 100);

const PANEL_FLOAT_KEY = 'att-panel-floated';

// 桌面端：面板是否已弹出为独立系统窗口（区别于网页端的 DOM 浮窗）
let panelWindowOpen = false;

function setPanelPopped(popped) {
  document.body.classList.toggle('panel-popped', Boolean(popped));
}

function syncPanelToWindow() {
  const panel = window.attDesktop?.panel;
  if (!panel || !panelWindowOpen) return;
  const passRate = document.getElementById('passRate');
  const activeTab = document.querySelector('.panel-tab.active')?.dataset?.ptab || 'samples';
  panel.sync({
    title: '样例 / 结果 / 提交',
    theme: window.ATTTheme?.get?.() || document.body.getAttribute('data-theme') || 'deep-black',
    samplesHtml: document.getElementById('samplesBody')?.innerHTML || '',
    resultsHtml: document.getElementById('resultsBody')?.innerHTML || '',
    subsHtml: document.getElementById('subsBody')?.innerHTML || '',
    sampleCount: document.getElementById('sampleCount')?.textContent || '',
    passRate: passRate
      ? { text: passRate.textContent || '- / -', cls: passRate.className.replace('pass-rate', '').trim() }
      : { text: '- / -', cls: '' },
    subStats: document.getElementById('subStats')?.textContent || '',
    activeTab,
  });
}

function openPanelWindow() {
  const panel = window.attDesktop?.panel;
  if (panel) {
    panelWindowOpen = true;
    setPanelPopped(true);
    panel
      .open()
      .then(() => {
        syncPanelToWindow();
      })
      .catch(() => {
        panelWindowOpen = false;
        setPanelPopped(false);
      });
  }
}

function initPanelFloat() {
  const panel = document.querySelector('.results-panel');
  const floatBtn = document.getElementById('btnPanelFloat');
  const embedBtn = document.getElementById('btnPanelEmbed');
  const closeBtn = document.getElementById('btnPanelClose');
  const handle = document.getElementById('panelFloatHandle');
  if (!panel || !floatBtn) return;
  const isDesktop = Boolean(window.attDesktop?.panel);

  // 恢复上次的浮窗状态与位置（仅网页端 DOM 浮窗）
  function restoreState() {
    if (isDesktop) return;
    try {
      const saved = JSON.parse(localStorage.getItem(PANEL_FLOAT_KEY) || 'null');
      if (!saved || !saved.floated) return;
      const problemTab = document.getElementById('problemTab');
      if (problemTab && problemTab.style.display === 'none') return;
      floatPanel();
      if (typeof saved.x === 'number' && typeof saved.y === 'number') {
        panel.style.left = `${Math.max(0, saved.x)}px`;
        panel.style.top = `${Math.max(0, saved.y)}px`;
      }
      if (typeof saved.w === 'number' && saved.w >= 320) panel.style.width = `${saved.w}px`;
      if (typeof saved.h === 'number' && saved.h >= 240) panel.style.height = `${saved.h}px`;
    } catch (e) {}
  }

  function saveState() {
    if (isDesktop) return;
    const floated = panel.classList.contains('floated');
    if (!floated) {
      try {
        localStorage.setItem(PANEL_FLOAT_KEY, JSON.stringify({ floated: false }));
      } catch (e) {}
      return;
    }
    const rect = panel.getBoundingClientRect();
    try {
      localStorage.setItem(
        PANEL_FLOAT_KEY,
        JSON.stringify({
          floated: true,
          x: rect.left,
          y: rect.top,
          w: rect.width,
          h: rect.height,
        }),
      );
    } catch (e) {}
  }

  function floatPanel() {
    if (panel.classList.contains('floated')) return;
    const rect = panel.getBoundingClientRect();
    panel.classList.add('floated');
    document.body.classList.add('panel-floated-dom');
    const w = 460,
      h = 420;
    const vw = window.innerWidth,
      vh = window.innerHeight;
    const left = Math.max(12, Math.min(vw - w - 24, vw - rect.width - 24));
    const top = Math.max(50, vh - h - 60);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${w}px`;
    panel.style.height = `${h}px`;
    floatBtn.classList.add('embedded');
    floatBtn.title = '还原嵌入到右侧栏';
    floatBtn.setAttribute('aria-label', '还原嵌入到右侧栏');
    saveState();
  }

  function embedPanel() {
    if (!panel.classList.contains('floated')) return;
    panel.classList.remove('floated');
    document.body.classList.remove('panel-floated-dom');
    panel.style.left = '';
    panel.style.top = '';
    panel.style.width = '';
    panel.style.height = '';
    floatBtn.classList.remove('embedded');
    floatBtn.title = '将面板弹出为独立可拖动的浮窗';
    floatBtn.setAttribute('aria-label', '弹出面板为独立浮窗');
    saveState();
  }

  // 桌面端：点击弹出 → 打开独立窗口（主窗口内嵌面板隐藏）；再点 → 关闭独立窗口并恢复内嵌
  function handleFloatClick() {
    if (isDesktop) {
      if (panelWindowOpen) {
        panelWindowOpen = false;
        setPanelPopped(false);
        window.attDesktop.panel.close();
        setFloatBtnEmbedded(false);
      } else {
        openPanelWindow();
        setFloatBtnEmbedded(true);
      }
      return;
    }
    // 网页端：DOM 浮窗
    if (panel.classList.contains('floated')) embedPanel();
    else floatPanel();
  }

  function setFloatBtnEmbedded(embedded) {
    floatBtn.classList.toggle('embedded', embedded);
    floatBtn.title = embedded ? '还原嵌入到右侧栏' : '将面板弹出为独立可拖动的浮窗';
    floatBtn.setAttribute('aria-label', embedded ? '还原嵌入到右侧栏' : '弹出面板为独立浮窗');
  }

  floatBtn.addEventListener('click', handleFloatClick);
  embedBtn?.addEventListener('click', () => {
    if (isDesktop) {
      panelWindowOpen = false;
      setPanelPopped(false);
      window.attDesktop.panel.close();
      setFloatBtnEmbedded(false);
    } else {
      embedPanel();
    }
  });
  closeBtn?.addEventListener('click', () => {
    if (isDesktop) {
      panelWindowOpen = false;
      setPanelPopped(false);
      window.attDesktop.panel.close();
      setFloatBtnEmbedded(false);
    } else {
      embedPanel();
    }
  });

  // 桌面端：监听独立窗口关闭事件（用户点了窗口上的 ×），主窗口恢复内嵌面板
  if (isDesktop && window.attDesktop.panel.onWindowClosed) {
    window.attDesktop.panel.onWindowClosed(() => {
      panelWindowOpen = false;
      setPanelPopped(false);
      setFloatBtnEmbedded(false);
    });
  }

  // 拖拽：通过浮窗标题栏把手（仅网页端 DOM 浮窗）
  if (handle && !isDesktop) {
    let dragging = false;
    let startX = 0,
      startY = 0,
      origX = 0,
      origY = 0;
    handle.addEventListener('mousedown', (e) => {
      if (!panel.classList.contains('floated')) return;
      if (e.button !== 0) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origX = rect.left;
      origY = rect.top;
      e.preventDefault();
      document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX,
        dy = e.clientY - startY;
      const vw = window.innerWidth,
        vh = window.innerHeight;
      const nx = Math.max(0, Math.min(origX + dx, vw - 40));
      const ny = Math.max(40, Math.min(origY + dy, vh - 40));
      panel.style.left = `${nx}px`;
      panel.style.top = `${ny}px`;
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.userSelect = '';
      saveState();
    });
  }

  // 拖拽/缩放结束时保存状态（仅网页端）
  panel.addEventListener('mouseup', () => {
    if (!isDesktop && panel.classList.contains('floated')) saveState();
  });

  // 桌面端：若页面重载时独立面板窗口仍开着，保持「已弹出」状态（主窗口内嵌面板隐藏）
  if (isDesktop && typeof window.attDesktop.panel.isOpen === 'function') {
    window.attDesktop.panel
      .isOpen()
      .then((open) => {
        if (!open) return;
        panelWindowOpen = true;
        setPanelPopped(true);
        setFloatBtnEmbedded(true);
        syncPanelToWindow();
      })
      .catch(() => {});
  }

  restoreState();
}

setTimeout(initPanelFloat, 150);
