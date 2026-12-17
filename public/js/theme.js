// ===== 主题切换 + 窗口透明度调节 + 自定义背景 =====
// 主题：4 套（deep-black / midnight / graphite / light），存 localStorage。
// 透明度：桌面端通过 attDesktop.setOpacity 调节整个窗口透明度（0.3~1.0），
//         网页端仅作视觉反馈（无法真正透明）。
// 自定义背景：本机图片压缩后以 data URL 存入 localStorage（att-custom-bg），
//             通过 --custom-bg-image / --custom-bg-mask-alpha 叠加在主题底色上。
(function () {
  'use strict';

  const THEME_KEY = 'att-theme';
  const OPACITY_KEY = 'att-window-opacity';
  const BG_KEY = 'att-custom-bg';
  const BG_DIM_KEY = 'att-custom-bg-dim';
  const DEFAULT_THEME = 'deep-black';
  const DEFAULT_OPACITY = 1.0;
  const DEFAULT_BG_DIM = 45;
  const MAX_BG_DATAURL_LENGTH = 3.2 * 1024 * 1024;
  const THEMES = ['deep-black', 'midnight', 'graphite', 'light'];

  let currentBackground = '';
  let backgroundBusy = false;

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
  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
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

  // ===== 自定义背景 =====
  function normalizeDim(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return DEFAULT_BG_DIM;
    return Math.max(0, Math.min(85, Math.round(num)));
  }

  function applyBackground(dataUrl, dim) {
    const safeUrl = typeof dataUrl === 'string' && /^data:image\//i.test(dataUrl) ? dataUrl : '';
    const alpha = normalizeDim(dim);

    const slider = document.getElementById('bgDimSlider');
    if (slider) slider.value = String(alpha);
    const label = document.getElementById('bgDimValue');
    if (label) label.textContent = `${alpha}%`;
    const row = document.getElementById('bgDimRow');
    if (row) row.hidden = !safeUrl;
    const status = document.getElementById('bgImageStatus');
    const clearBtn = document.getElementById('btnBgImageClear');
    if (clearBtn) clearBtn.disabled = !safeUrl;

    if (safeUrl) {
      currentBackground = safeUrl;
      storageSet(BG_KEY, safeUrl);
      storageSet(BG_DIM_KEY, String(alpha));
      document.body.classList.add('has-custom-bg');
      document.body.style.setProperty('--custom-bg-image', `url("${safeUrl}")`);
      document.body.style.setProperty('--custom-bg-mask-alpha', String(alpha / 100));
      if (status) {
        status.textContent = '已设置自定义背景';
        status.style.color = 'var(--green)';
      }
    } else {
      currentBackground = '';
      storageRemove(BG_KEY);
      storageSet(BG_DIM_KEY, String(alpha));
      document.body.classList.remove('has-custom-bg');
      document.body.style.removeProperty('--custom-bg-image');
      document.body.style.removeProperty('--custom-bg-mask-alpha');
      if (status) {
        status.textContent = '未设置';
        status.style.color = '';
      }
    }
  }

  function loadImageFromUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片无法解析'));
      image.src = dataUrl;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }

  function encodeImage(image, maxSide, quality) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return '';
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(image, 0, 0, targetW, targetH);
    const webp = canvas.toDataURL('image/webp', quality);
    if (/^data:image\/webp/i.test(webp)) return webp;
    return canvas.toDataURL('image/jpeg', quality);
  }

  // 压缩到可安全写入 localStorage 的体积；优先保留原比例与清晰度
  async function prepareBackground(file) {
    if (!file || !/^image\//i.test(file.type || '')) throw new Error('请选择图片文件');
    const source = await readFileAsDataUrl(file);
    const image = await loadImageFromUrl(source);
    // 已经足够小的图片（如小尺寸 PNG/WebP）直接使用原图，避免无谓重编码
    if (source.length <= 900 * 1024 && /^data:image\/(png|webp|jpeg|jpg)/i.test(source)) return source;
    const attempts = [
      [1920, 0.85],
      [1920, 0.75],
      [1600, 0.7],
      [1440, 0.62],
      [1280, 0.55],
    ];
    for (const [maxSide, quality] of attempts) {
      let encoded = '';
      try {
        encoded = encodeImage(image, maxSide, quality);
      } catch (e) {
        encoded = '';
      }
      if (encoded && encoded.length <= MAX_BG_DATAURL_LENGTH && /^data:image\//i.test(encoded)) {
        return encoded;
      }
    }
    throw new Error('图片过大，请换一张更小的图片');
  }

  async function handleBackgroundFile(file) {
    if (backgroundBusy) return;
    backgroundBusy = true;
    const status = document.getElementById('bgImageStatus');
    if (status) {
      status.textContent = '正在处理图片…';
      status.style.color = 'var(--fg3)';
    }
    try {
      const encoded = await prepareBackground(file);
      applyBackground(encoded, Number(document.getElementById('bgDimSlider')?.value) || DEFAULT_BG_DIM);
    } catch (error) {
      if (status) {
        status.textContent = error.message || '设置背景失败';
        status.style.color = 'var(--red)';
      }
      showToast?.(error.message || '设置背景失败', 'error');
    } finally {
      backgroundBusy = false;
    }
  }

  function restoreBackground() {
    const saved = storageGet(BG_KEY) || '';
    const dim = storageGet(BG_DIM_KEY);
    applyBackground(saved, dim === null ? DEFAULT_BG_DIM : dim);
  }

  function restore() {
    const theme = storageGet(THEME_KEY) || DEFAULT_THEME;
    applyTheme(theme);
    const opacity = storageGet(OPACITY_KEY);
    applyOpacity(opacity === null ? DEFAULT_OPACITY : opacity);
    restoreBackground();
  }

  function setup() {
    const select = document.getElementById('themeSelect');
    const slider = document.getElementById('opacitySlider');
    const resetBtn = document.getElementById('btnOpacityReset');
    const bgInput = document.getElementById('bgImageInput');
    const bgPick = document.getElementById('btnBgImagePick');
    const bgClear = document.getElementById('btnBgImageClear');
    const bgDimSlider = document.getElementById('bgDimSlider');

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
    if (bgPick && bgInput) {
      bgPick.addEventListener('click', () => bgInput.click());
      bgInput.addEventListener('change', () => {
        const file = bgInput.files && bgInput.files[0];
        handleBackgroundFile(file).finally(() => {
          // 允许再次选择同一张图片
          try {
            bgInput.value = '';
          } catch (e) {
            /* 忽略 */
          }
        });
      });
    }
    if (bgClear) {
      bgClear.addEventListener('click', () => {
        applyBackground('', Number(bgDimSlider?.value) || DEFAULT_BG_DIM);
      });
    }
    if (bgDimSlider) {
      bgDimSlider.addEventListener('input', () => {
        if (!currentBackground) return;
        applyBackground(currentBackground, bgDimSlider.value);
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        applyTheme(DEFAULT_THEME);
        applyOpacity(DEFAULT_OPACITY);
        applyBackground('', DEFAULT_BG_DIM);
      });
    }

    restore();
  }

  // 暴露给其他模块（如 reader 联动浅色主题）
  window.ATTTheme = {
    get: () => storageGet(THEME_KEY) || DEFAULT_THEME,
    apply: applyTheme,
    isLight: () => (storageGet(THEME_KEY) || DEFAULT_THEME) === 'light',
    applyBackground,
    getBackground: () => currentBackground,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();
