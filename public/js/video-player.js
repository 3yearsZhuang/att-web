'use strict';

(() => {
  const STORAGE_PROGRESS = 'att-video-progress-v1';
  const STORAGE_SETTINGS = 'att-video-settings';
  const SPEED_VALUES = ['0.5', '0.75', '1', '1.25', '1.5', '2'];

  let current = null;
  let progressMap = {};
  let settings = { speed: '1' };
  let loadToken = 0;
  let lastSaveAt = 0;
  let restorePosition = null;
  let metaPatched = false;

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  function toast(message, type) {
    bridge()?.showToast?.(message, type);
  }

  function videoEl() {
    return $('videoPlayer');
  }

  function loadStorage() {
    try {
      const savedProgress = JSON.parse(localStorage.getItem(STORAGE_PROGRESS) || '{}');
      if (savedProgress && typeof savedProgress === 'object' && !Array.isArray(savedProgress)) {
        progressMap = savedProgress;
      }
    } catch {
      progressMap = {};
    }
    try {
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || '{}');
      if (savedSettings && typeof savedSettings === 'object' && SPEED_VALUES.includes(String(savedSettings.speed))) {
        settings.speed = String(savedSettings.speed);
      }
    } catch {
      // 忽略损坏的设置
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }

  function formatTime(value) {
    const total = Math.max(0, Math.floor(Number(value) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function formatSize(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  }

  function isOpen() {
    const view = $('videoView');
    return Boolean(view && !view.hidden);
  }

  function activateProblemTab() {
    const tab = document.querySelector('.tab[data-tab="problem"]');
    if (tab && !tab.classList.contains('active')) tab.click();
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function updateHeader() {
    if (!current) return;
    const meta = current.meta;
    const title = $('mainTitle');
    if (title) title.textContent = meta.title || '视频';
    const badges = $('mainBadges');
    if (!badges) return;
    const parts = [`<span class="badge src">🎬 ${escapeHtml(String(meta.format || 'video').toUpperCase())}</span>`];
    if (Number.isFinite(meta.size) && meta.size > 0) {
      parts.push(`<span class="badge tag">${escapeHtml(formatSize(meta.size))}</span>`);
    }
    const duration = current.duration || meta.duration;
    if (Number.isFinite(duration) && duration > 0) {
      parts.push(`<span class="badge tag" title="视频时长">${escapeHtml(formatTime(duration))}</span>`);
    }
    const folderInfo = window.ATTLibrary?.getVideoFolder?.(meta.id);
    parts.push(`<span class="badge folder-badge" title="所属文件夹">📁 ${escapeHtml(folderInfo?.path || '未分类')}</span>`);
    badges.innerHTML = parts.join('');
  }

  function updateProgressText() {
    const el = $('videoProgressText');
    const video = videoEl();
    if (!el || !video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const position = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (duration > 0) {
      const percent = Math.min(100, Math.round((position / duration) * 100));
      el.textContent = `${formatTime(position)} / ${formatTime(duration)} · ${percent}%`;
    } else {
      el.textContent = '';
    }
  }

  function saveProgress(force = false) {
    if (!current) return;
    const video = videoEl();
    if (!video) return;
    const now = Date.now();
    if (!force && now - lastSaveAt < 2500) return;
    lastSaveAt = now;
    const duration = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration : (current.meta.duration || 0);
    const position = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    // 元数据尚未加载（例如解码失败）时不要用 0 覆盖已有的观看进度
    if (duration <= 0 && position <= 0) return;
    progressMap[current.meta.id] = {
      position: Math.round(position * 10) / 10,
      duration: Math.round(duration * 10) / 10,
      updatedAt: now,
    };
    try {
      localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progressMap));
    } catch {
      // ignore
    }
  }

  function forgetProgress(id) {
    if (!id) return;
    delete progressMap[id];
    try {
      localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progressMap));
    } catch {
      // ignore
    }
  }

  function applySpeed() {
    const video = videoEl();
    const speed = Number(settings.speed) || 1;
    if (video) video.playbackRate = speed;
    const select = $('videoSpeedSelect');
    if (select) select.value = settings.speed;
  }

  function setEmptyMessage(text) {
    const empty = $('videoEmpty');
    if (!empty) return;
    if (text) {
      empty.textContent = text;
      empty.hidden = false;
    } else {
      empty.hidden = true;
    }
  }

  async function patchDuration(duration) {
    if (!current || metaPatched || !Number.isFinite(duration) || duration <= 0) return;
    const meta = current.meta;
    if (Number.isFinite(meta.duration) && Math.abs(meta.duration - duration) < 1) {
      metaPatched = true;
      return;
    }
    metaPatched = true;
    current.duration = duration;
    try {
      const response = await fetch(`/api/videos/${encodeURIComponent(meta.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok && data.video) {
        current.meta = { ...current.meta, ...data.video };
        window.ATTLibrary?.updateVideoMeta?.(meta.id, data.video);
        updateHeader();
      }
    } catch {
      // 忽略时长回写失败
    }
  }

  function handleLoadedMetadata() {
    if (!current) return;
    const video = videoEl();
    if (!video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    current.duration = duration;
    if (duration > 0) patchDuration(duration);
    updateHeader();
    setEmptyMessage('');
    if (Number.isFinite(restorePosition) && restorePosition > 3 && (!duration || restorePosition < duration - 3)) {
      try {
        video.currentTime = restorePosition;
        toast(`已从上次观看位置继续（${formatTime(restorePosition)}）`);
      } catch {
        // ignore
      }
    } else if (Number.isFinite(restorePosition) && duration && restorePosition >= duration - 3) {
      try { video.currentTime = 0; } catch { /* ignore */ }
    }
    restorePosition = null;
    applySpeed();
    updateProgressText();
  }

  function handleVideoError() {
    if (!current) return;
    const video = videoEl();
    const code = video?.error?.code;
    const reasons = { 1: '加载被中断', 2: '网络错误', 3: '视频解码失败', 4: '当前编码不受支持' };
    const reason = reasons[code] || '未知错误';
    if (video) video.hidden = true;
    setEmptyMessage(`无法播放该视频（${reason}）。建议将视频转为 MP4（H.264 + AAC）后重新导入。`);
  }

  function handleTimeUpdate() {
    updateProgressText();
    saveProgress(false);
  }

  function seekBy(delta) {
    const video = videoEl();
    if (!video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const max = duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
    const target = Math.max(0, Math.min(max, (video.currentTime || 0) + delta));
    try { video.currentTime = target; } catch { /* ignore */ }
    updateProgressText();
  }

  async function open(meta) {
    if (!meta || !meta.id) return;
    const token = ++loadToken;
    let videoMeta = meta;
    try {
      const response = await fetch(`/api/videos/${encodeURIComponent(meta.id)}`, { cache: 'no-store' });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok && data.video) videoMeta = data.video;
    } catch {
      // 使用列表中的元数据
    }
    if (token !== loadToken) return;
    hide();
    current = { meta: videoMeta, duration: Number(videoMeta.duration) || 0 };
    metaPatched = false;
    lastSaveAt = 0;
    const saved = progressMap[videoMeta.id];
    restorePosition = saved && Number.isFinite(saved.position) ? saved.position : null;

    window.ATTEbookReader?.hide?.();
    activateProblemTab();
    const welcome = $('welcome');
    const problemTab = $('problemTab');
    const kouhu = $('kouhuWorkspace');
    const view = $('videoView');
    if (welcome) welcome.style.display = 'none';
    if (problemTab) problemTab.style.display = 'none';
    if (kouhu) kouhu.hidden = true;
    if (view) view.hidden = false;

    const video = videoEl();
    setEmptyMessage('');
    if (video) {
      video.hidden = false;
      video.src = `/api/videos/${encodeURIComponent(videoMeta.id)}/stream`;
      video.load();
      applySpeed();
    }
    const select = $('videoSpeedSelect');
    if (select) select.value = settings.speed;
    updateHeader();
    updateProgressText();
    window.ATTLibrary?.render?.();
  }

  function hide() {
    if (current) {
      saveProgress(true);
      window.ATTStudyQuiz?.hide?.();
    }
    const video = videoEl();
    if (video) {
      try { video.pause(); } catch { /* ignore */ }
    }
    current = null;
    restorePosition = null;
    if (video) {
      video.removeAttribute('src');
      try { video.load(); } catch { /* ignore */ }
    }
    const view = $('videoView');
    if (view) view.hidden = true;
    setEmptyMessage('');
    const progressEl = $('videoProgressText');
    if (progressEl) progressEl.textContent = '';
  }

  function close() {
    hide();
    bridge()?.showWelcomeView?.();
    window.ATTLibrary?.render?.();
  }

  function bindEvents() {
    $('videoSpeedSelect')?.addEventListener('change', (event) => {
      settings.speed = SPEED_VALUES.includes(event.target.value) ? event.target.value : '1';
      applySpeed();
      saveSettings();
    });
    $('btnVideoBack10')?.addEventListener('click', () => seekBy(-10));
    $('btnVideoForward10')?.addEventListener('click', () => seekBy(10));
    $('btnVideoClose')?.addEventListener('click', close);
    $('btnVideoLocate')?.addEventListener('click', () => {
      const id = current?.meta?.id;
      if (!id) return;
      hide();
      bridge()?.showWelcomeView?.();
      window.ATTLibrary?.revealVideo?.(id);
    });

    const video = videoEl();
    video?.addEventListener('loadedmetadata', handleLoadedMetadata);
    video?.addEventListener('durationchange', () => {
      if (current && video && Number.isFinite(video.duration) && video.duration > 0) {
        current.duration = video.duration;
        updateProgressText();
      }
    });
    video?.addEventListener('timeupdate', handleTimeUpdate);
    video?.addEventListener('pause', () => saveProgress(true));
    video?.addEventListener('ended', () => {
      updateProgressText();
      saveProgress(true);
    });
    video?.addEventListener('seeked', () => {
      updateProgressText();
      saveProgress(true);
    });
    video?.addEventListener('error', handleVideoError);

    document.addEventListener('keydown', (event) => {
      if (!isOpen()) return;
      if (window.ATTStudyQuiz?.isOpen?.()) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (document.querySelector('.modal-overlay.show')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (target && target.closest?.('button, a')) return;
      const el = videoEl();
      if (!el) return;
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        seekBy(-5);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        seekBy(5);
      }
    });
    window.addEventListener('pagehide', () => saveProgress(true));
  }

  loadStorage();

  window.ATTVideoPlayer = Object.freeze({
    open,
    close,
    hide,
    refreshHeader: () => { if (current) updateHeader(); },
    forgetProgress,
    getCurrentId: () => current?.meta?.id || null,
    getContext: () => {
      if (!current) return null;
      const el = videoEl();
      const duration = el && Number.isFinite(el.duration) && el.duration > 0
        ? el.duration : (Number(current.meta.duration) || 0);
      const currentTime = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
      return {
        id: current.meta.id,
        title: current.meta.title || '视频',
        currentTime,
        duration,
      };
    },
    isOpen,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents);
  else bindEvents();
})();
