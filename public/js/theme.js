// ===== 主题切换 + 窗口透明度调节 =====
// 主题：4 套（deep-black / midnight / graphite / light），存 localStorage。
// 透明度：桌面端通过 attDesktop.setOpacity 调节整个窗口透明度（0.3~1.0），
//         网页端仅作视觉反馈（无法真正透明）。
(function () {
  'use strict';

  const THEME_KEY = 'att-theme';
  const OPACITY_KEY = 'att-window-opacity';
  const DEFAULT_THEME = 'deep-black';
  const DEFAULT_OPACITY = 1.0;
  const THEMES = ['deep-black', 'midnight', 'graphite', 'light'];

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      /* 忽略 */
    }
  }

  function applyTheme(theme) {
    if (!THEMES.includes(theme)) theme = DEFAULT_THEME;
    document.body.setAttribute('data-theme', theme);
    // 让滚动条 / 原生控件跟随主题（浅色主题用浅色原生控件）
    document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
    storageSet(THEME_KEY, theme);
    // 同步主题选择控件
    const select = document.getElementById('themeSelect');
    if (select) select.value = theme;
    // 同步阅读器主题（浅色主题时阅读器也用浅色，其余用深色）
    const readerSelect = document.getElementById('readerThemeSelect');
    if (readerSelect && window.ATTApp?.setReaderTheme) {
      // 交给 reader 模块自行处理，这里仅提示联动
    }
  }

  function applyOpacity(value) {
    let opacity = Number(value);
    if (!Number.isFinite(opacity)) opacity = DEFAULT_OPACITY;
    opacity = Math.max(0.3, Math.min(1.0, opacity));
    storageSet(OPACITY_KEY, String(opacity));
    // 桌面端：调节整个窗口透明度（含标题栏）
    if (window.attDesktop?.setOpacity) {
      window.attDesktop.setOpacity(opacity);
    } else {
      // 网页端近似：给应用容器加轻微透明度视觉反馈（无法真正透出桌面）
      const app = document.querySelector('.app');
      if (app) app.style.opacity = String(opacity);
    }
    // 同步滑块控件与数值显示
    const slider = document.getElementById('opacitySlider');
    if (slider) slider.value = String(opacity);
    const label = document.getElementById('opacityValue');
    if (label) label.textContent = `${Math.round(opacity * 100)}%`;
  }

  function restore() {
    const theme = storageGet(THEME_KEY) || DEFAULT_THEME;
    applyTheme(theme);
    const opacity = storageGet(OPACITY_KEY);
    applyOpacity(opacity === null ? DEFAULT_OPACITY : opacity);
  }

  function setup() {
    const select = document.getElementById('themeSelect');
    const slider = document.getElementById('opacitySlider');
    const resetBtn = document.getElementById('btnOpacityReset');

    if (select) {
      select.addEventListener('change', () => applyTheme(select.value));
    }
    if (slider) {
      slider.addEventListener('input', () => {
        applyOpacity(slider.value);
        const label = document.getElementById('opacityValue');
        if (label) label.textContent = `${Math.round(Number(slider.value) * 100)}%`;
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        applyTheme(DEFAULT_THEME);
        applyOpacity(DEFAULT_OPACITY);
      });
    }

    restore();
  }

  // 暴露给其他模块（如 reader 联动浅色主题）
  window.ATTTheme = {
    get: () => storageGet(THEME_KEY) || DEFAULT_THEME,
    apply: applyTheme,
    isLight: () => (storageGet(THEME_KEY) || DEFAULT_THEME) === 'light',
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();
