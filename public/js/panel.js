// ===== 独立面板窗口渲染逻辑（样例 / 结果 / 提交）=====
// 面板窗口只负责「展示」，数据由主窗口通过 IPC（att:panel-render）推送已渲染好的 HTML。
(function () {
  'use strict';

  const panel = window.attDesktop?.panel || null;

  function $(id) {
    return document.getElementById(id);
  }

  // 切换 tab
  function switchPanel(name) {
    document.querySelectorAll('.panel-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.ptab === name);
    });
    document.querySelectorAll('.panel-content').forEach((c) => {
      c.classList.toggle('active', c.id === 'ptab-' + name);
    });
  }

  // 渲染主窗口推送过来的内容
  function render(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.title) {
      $('panelWinTitle').textContent = payload.title;
    }
    if (payload.theme) {
      document.body.setAttribute('data-theme', payload.theme);
      document.documentElement.style.colorScheme = payload.theme === 'light' ? 'light' : 'dark';
    }
    if (typeof payload.samplesHtml === 'string') {
      $('samplesBody').innerHTML = payload.samplesHtml;
    }
    if (typeof payload.resultsHtml === 'string') {
      $('resultsBody').innerHTML = payload.resultsHtml;
    }
    if (typeof payload.subsHtml === 'string') {
      $('subsBody').innerHTML = payload.subsHtml;
    }
    if (typeof payload.sampleCount === 'string') {
      $('sampleCount').textContent = payload.sampleCount;
    }
    if (payload.passRate !== undefined) {
      const el = $('passRate');
      el.textContent = payload.passRate.text || '- / -';
      el.className = 'pass-rate' + (payload.passRate.cls ? ' ' + payload.passRate.cls : '');
    }
    if (typeof payload.subStats === 'string') {
      $('subStats').textContent = payload.subStats;
    }
    // 跟随主窗口当前激活的 tab
    if (payload.activeTab && ['samples', 'results', 'submissions'].includes(payload.activeTab)) {
      switchPanel(payload.activeTab);
    }
  }

  function init() {
    // 标题栏拖拽区（.panel-win-titlebar 已用 -webkit-app-region: drag）
    document.querySelectorAll('.panel-tab').forEach((t) => {
      t.addEventListener('click', () => {
        switchPanel(t.dataset.ptab);
      });
    });
    // 关闭按钮：通知主进程关闭窗口（主窗口会收到 att:panel-window-closed 并回到嵌入态）
    $('btnPanelWinClose')?.addEventListener('click', () => {
      panel?.close();
    });

    // 接收主窗口推送
    if (panel?.onRender) {
      panel.onRender(render);
    }

    // 面板窗口内独立切 tab 也保留（无需回传主窗口，纯展示）
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
