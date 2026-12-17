(function () {
  'use strict';

  const POLL_INTERVAL_MS = 5 * 60 * 1000;
  const AUTO_CHECK_DELAY_MS = 1500;
  const VISIBILITY_MIN_GAP_MS = 60 * 1000;
  const SNOOZE_MS = 24 * 60 * 60 * 1000;
  const STORAGE_IGNORED = 'att-update-ignored-version';
  const STORAGE_NOTIFIED = 'att-update-notified-version';
  const STORAGE_SNOOZE = 'att-update-snooze';
  const FALLBACK_REPO_URL = 'https://github.com/wait-yyy/att-web';

  let currentVersion = '';
  let lastResult = null;
  let lastCheckedAt = 0;
  let checking = false;
  let pollTimer = null;
  let desktopUpdater = null;
  let desktopState = { status: 'idle' };
  let desktopRequestedVersion = null;

  function $(id) {
    return document.getElementById(id);
  }

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      /* 忽略存储不可用 */
    }
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      /* 忽略存储不可用 */
    }
  }

  function parseJson(value, fallback) {
    try {
      const parsed = JSON.parse(value);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  const toast = window.ATTUtil.toast;

  function formatVersion(version) {
    const text = String(version ?? '').trim();
    if (!text) return '未知';
    return /^v/i.test(text) ? text : `v${text}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleString('zh-CN', { hour12: false });
    } catch (error) {
      return date.toISOString();
    }
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function truncate(text, limit) {
    const value = String(text || '');
    return value.length > limit ? `${value.slice(0, limit)}…` : value;
  }

  function getIgnoredVersion() {
    return storageGet(STORAGE_IGNORED) || null;
  }

  function isSnoozed(version) {
    const snooze = parseJson(storageGet(STORAGE_SNOOZE), null);
    return Boolean(snooze && snooze.version === version && Number(snooze.until) > Date.now());
  }

  function hasVisibleUpdate(result) {
    return Boolean(
      result && result.ok && result.hasUpdate && result.latestVersion && result.latestVersion !== getIgnoredVersion(),
    );
  }

  function applyVersionTexts() {
    const versionText = formatVersion(currentVersion);
    const aboutVersion = $('aboutVersion');
    if (aboutVersion && currentVersion) aboutVersion.textContent = versionText;
    const currentChip = $('updateCurrentVersion');
    if (currentChip && currentVersion) currentChip.textContent = versionText;
  }

  function setAboutStatus(message, tone) {
    const status = $('aboutUpdateStatus');
    if (!status) return;
    status.textContent = message || '';
    status.dataset.tone = tone || '';
  }

  function updateHeaderButton() {
    const button = $('btnUpdateCheck');
    if (!button) return;
    const desktopReady = desktopState.status === 'ready';
    const desktopDownloading = desktopState.status === 'downloading';
    const desktopInstalling = desktopState.status === 'installing';
    const showUpdate = hasVisibleUpdate(lastResult) || desktopReady || desktopDownloading || desktopInstalling;
    button.classList.toggle('has-update', showUpdate);
    button.disabled = checking || desktopInstalling;
    if (desktopInstalling) {
      button.textContent = '⏳ 正在安装更新…';
      button.title = '正在重启并安装更新';
    } else if (desktopReady) {
      button.textContent = `⏻ 重启更新 ${formatVersion(desktopState.version)}`;
      button.title = `新版本 ${formatVersion(desktopState.version)} 已下载，点击查看或立即重启更新`;
    } else if (desktopDownloading) {
      const percent = Number.isFinite(desktopState.percent) ? ` ${desktopState.percent}%` : '';
      button.textContent = `⬇ 下载更新中${percent}`;
      button.title = '新版本正在后台下载，完成后可重启安装';
    } else if (showUpdate) {
      button.textContent = `⬆ 有新版本 ${formatVersion(lastResult.latestVersion)}`;
      button.title = `发现新版本 ${formatVersion(lastResult.latestVersion)}，点击查看更新内容`;
    } else {
      button.textContent = checking ? '检查中…' : '检查更新';
      button.title = '检查是否有新版本';
    }
  }

  function updateAboutButton() {
    const button = $('btnAboutUpdateCheck');
    if (!button) return;
    button.disabled = checking;
    button.textContent = checking ? '检查中…' : '检查更新';
  }

  function setChecking(value) {
    checking = value;
    updateHeaderButton();
    updateAboutButton();
  }

  function buildAssetLink(label, url, hint) {
    const link = document.createElement('a');
    link.className = 'update-asset';
    // 防御性校验：只接受 http(s) 下载地址，避免非预期协议注入
    const safeUrl = /^https?:\/\//i.test(String(url || '')) ? String(url) : '';
    if (!safeUrl) return null;
    link.href = safeUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const name = document.createElement('span');
    name.textContent = label;
    link.appendChild(name);
    if (hint) {
      const small = document.createElement('small');
      small.textContent = hint;
      link.appendChild(small);
    }
    return link;
  }

  function desktopSyntheticResult() {
    return {
      ok: true,
      hasUpdate: true,
      source: 'desktop',
      currentVersion: currentVersion || desktopState.currentVersion || '',
      latestVersion: desktopState.version || '',
      repoUrl: FALLBACK_REPO_URL,
      checkedAt: new Date().toISOString(),
    };
  }

  function desktopAutoHandled() {
    return Boolean(desktopUpdater && ['downloading', 'ready', 'installing'].includes(desktopState.status));
  }

  function desktopUpdateVersion() {
    return String(desktopState.version || lastResult?.latestVersion || '');
  }

  function renderDesktopControls() {
    const statusEl = $('updateInstallStatus');
    const installBtn = $('btnUpdateInstall');
    const downloadBtn = $('btnUpdateDownload');
    if (!statusEl || !installBtn) return;

    let text = '';
    let tone = '';
    let canInstall = false;
    if (desktopUpdater) {
      if (desktopState.status === 'downloading') {
        const percent = Number.isFinite(desktopState.percent) ? `（${desktopState.percent}%）` : '';
        text = `正在后台下载更新${percent}，完成后会提示重启安装…`;
        tone = 'update';
      } else if (desktopState.status === 'ready') {
        text = `新版本 ${formatVersion(desktopState.version)} 已下载完成，退出软件时会自动安装；也可以立即重启更新。`;
        tone = 'ok';
        canInstall = true;
      } else if (desktopState.status === 'installing') {
        text = '正在重启并安装更新…';
        tone = 'update';
        canInstall = true;
      } else if (desktopState.status === 'error') {
        text = `自动更新失败：${desktopState.message || '未知错误'}，可手动下载安装包。`;
        tone = 'error';
      } else if (desktopState.status === 'unsupported') {
        text = '便携版不支持自动更新，请下载安装包覆盖安装。';
      }
    }
    statusEl.hidden = !text;
    statusEl.textContent = text;
    statusEl.dataset.tone = tone;
    installBtn.hidden = !canInstall;
    installBtn.disabled = desktopState.status === 'installing';
    installBtn.textContent = desktopState.status === 'installing' ? '正在安装…' : '立即重启更新';
    if (downloadBtn) {
      const secondary = desktopState.status === 'ready' || desktopState.status === 'downloading';
      downloadBtn.classList.toggle('btn-primary', !secondary);
      downloadBtn.classList.toggle('btn-ghost', secondary);
    }
  }

  function handleDesktopState(state) {
    if (!state || typeof state !== 'object') return;
    const previous = desktopState;
    desktopState = state;
    if (state.status === 'ready' && previous.status !== 'ready') {
      toast(`新版本 ${formatVersion(state.version)} 已下载，确认后立即重启更新`, 'success');
      setAboutStatus(`新版本 ${formatVersion(state.version)} 已下载，重启后自动更新`, 'update');
    } else if (state.status === 'downloading' && previous.status !== 'downloading') {
      toast(`发现新版本 ${formatVersion(state.version)}，正在后台下载更新…`, 'success');
      setAboutStatus(`正在后台下载新版本 ${formatVersion(state.version)}…`, 'update');
    } else if (state.status === 'installing') {
      setAboutStatus('正在重启并安装更新…', 'update');
    } else if (state.status === 'error' && previous.status !== 'error') {
      setAboutStatus(`自动更新失败：${state.message || '未知错误'}`, 'error');
    }
    updateHeaderButton();
    if ($('updateOverlay')?.classList.contains('show')) renderDesktopControls();
    if (state.status === 'ready' && previous.status !== 'ready') {
      const version = String(state.version || '');
      const shouldPrompt =
        version &&
        version !== getIgnoredVersion() &&
        !isSnoozed(version) &&
        !$('updateOverlay')?.classList.contains('show');
      if (shouldPrompt) {
        setTimeout(() => {
          if (!$('updateOverlay')?.classList.contains('show')) openDesktopUpdateModal();
        }, 300);
      }
    }
  }

  function maybeRequestDesktopUpdate(result) {
    if (!desktopUpdater || !result || !result.ok || !result.hasUpdate) return;
    if (result.source !== 'release' || !result.release?.installer) return;
    if (['ready', 'downloading', 'installing'].includes(desktopState.status)) return;
    const version = result.latestVersion;
    if (!version || desktopRequestedVersion === version) return;
    desktopRequestedVersion = version;
    Promise.resolve(desktopUpdater.check?.()).catch(() => {});
  }

  function openDesktopUpdateModal() {
    if (hasVisibleUpdate(lastResult)) openUpdateModal(lastResult);
    else openUpdateModal(desktopSyntheticResult());
  }

  async function installDesktopUpdate() {
    if (!desktopUpdater) return;
    const button = $('btnUpdateInstall');
    if (button) button.disabled = true;
    try {
      const response = await desktopUpdater.install();
      if (response && response.ok === false) {
        if (button) button.disabled = false;
        toast(response.error || '无法启动更新，请稍后重试', 'error');
        return;
      }
      setAboutStatus('正在重启并安装更新…', 'update');
      toast('正在重启并安装更新…', 'success');
    } catch (error) {
      if (button) button.disabled = false;
      toast('启动更新失败，请手动下载安装包', 'error');
    }
  }

  function renderUpdateModal(result) {
    const release = result.release;
    const isReleaseSource = result.source === 'release' && release && release.version === result.latestVersion;
    const currentVer = result.currentVersion || currentVersion;
    const repoUrl = result.repoUrl || FALLBACK_REPO_URL;

    $('updateCurrentVersion').textContent = formatVersion(currentVer);
    $('updateLatestVersion').textContent = formatVersion(result.latestVersion);

    const metaParts = [];
    if (isReleaseSource) {
      if (release.publishedAt) metaParts.push(`正式版发布于 ${formatDate(release.publishedAt)}`);
    } else if (result.source === 'main') {
      metaParts.push('GitHub main 分支已更新');
      const commit = result.main?.commit;
      if (commit) {
        const details = [commit.shortSha, truncate(commit.message, 60), commit.date ? formatDate(commit.date) : '']
          .filter(Boolean)
          .join(' · ');
        metaParts.push(`最新提交 ${details}`);
      }
    } else if (result.source === 'desktop') {
      metaParts.push('桌面端自动更新');
    }
    if (result.checkedAt) metaParts.push(`检查于 ${formatDate(result.checkedAt)}`);
    $('updateMeta').textContent = metaParts.join(' · ');

    const notesEl = $('updateNotes');
    notesEl.className = 'update-notes';
    notesEl.textContent = '';
    let notes = '';
    if (isReleaseSource) notes = String(release.notes || '').trim();
    if (notes) {
      if (window.ATTRichText?.render) {
        notesEl.classList.add('rich-text');
        notesEl.innerHTML = window.ATTRichText.render(notes);
      } else {
        notesEl.classList.add('plain');
        notesEl.textContent = notes;
      }
    } else {
      notesEl.classList.add('plain');
      if (result.source === 'desktop') {
        notesEl.textContent =
          desktopState.status === 'ready'
            ? '新版本已下载完成，点击下方「立即重启更新」即可完成升级；直接退出软件也会自动安装。'
            : '新版本正在后台下载，完成后会提醒你确认重启更新。';
      } else {
        notesEl.textContent =
          result.source === 'main'
            ? `main 分支的版本号已更新到 ${formatVersion(result.latestVersion)}，但对应的 GitHub Release 安装包可能尚未发布。可以查看最新提交或拉取最新源码，也可以等待安装包发布后再更新。`
            : '该版本没有填写更新说明，可以前往 GitHub 查看详情。';
      }
    }

    const assetsEl = $('updateAssets');
    assetsEl.textContent = '';
    assetsEl.hidden = true;
    const assetLinks = [];
    const pushAsset = (label, url, hint) => {
      const link = buildAssetLink(label, url, hint);
      if (link) assetLinks.push(link);
    };
    // 安装版已由桌面自动更新接管时，不再引导去 GitHub 手动下载
    const desktopHandled = desktopAutoHandled() || desktopState.status === 'ready';
    if (!desktopHandled) {
      if (isReleaseSource) {
        if (release.installer) {
          pushAsset('安装包（推荐）', release.installer.url, formatSize(release.installer.size));
        }
        if (release.portable) {
          pushAsset('便携版', release.portable.url, formatSize(release.portable.size));
        }
        for (const download of release.downloads || []) {
          if (download.kind === 'installer' || download.kind === 'portable') continue;
          pushAsset(download.name || '下载文件', download.url, formatSize(download.size));
        }
        if (release.url) pushAsset('GitHub Release 页面', release.url);
      } else if (result.source === 'main') {
        pushAsset('查看 main 最新提交', `${repoUrl}/commits/main`);
        pushAsset('GitHub Releases 页面', `${repoUrl}/releases`);
      } else if (repoUrl && result.source !== 'desktop') {
        pushAsset('GitHub 仓库', repoUrl);
      }
    }
    if (assetLinks.length) {
      assetsEl.hidden = false;
      for (const link of assetLinks) assetsEl.appendChild(link);
    }

    const download = $('btnUpdateDownload');
    let primary = null;
    if (desktopHandled) {
      primary = null;
    } else if (isReleaseSource) {
      if (release.installer) primary = { url: release.installer.url, label: '下载安装包' };
      else if (release.portable) primary = { url: release.portable.url, label: '下载便携版' };
      else if (release.url) primary = { url: release.url, label: '查看发布页' };
    } else if (result.source === 'main') {
      primary = { url: `${repoUrl}/commits/main`, label: '查看最新提交' };
    } else if (repoUrl) {
      primary = { url: repoUrl, label: '前往 GitHub' };
    }
    if (primary && /^https?:\/\//i.test(String(primary.url))) {
      download.href = primary.url;
      download.textContent = primary.label;
      download.hidden = false;
    } else {
      download.hidden = true;
    }
    const ignoreBtn = $('btnUpdateIgnore');
    if (ignoreBtn) ignoreBtn.hidden = desktopHandled;
    renderDesktopControls();
  }

  function openUpdateModal(result) {
    if (!result || !result.ok) return;
    renderUpdateModal(result);
    const overlay = $('updateOverlay');
    overlay.classList.add('show');
    setTimeout(() => $('btnCloseUpdate')?.focus?.(), 0);
  }

  function closeUpdateModal() {
    $('updateOverlay')?.classList.remove('show');
  }

  function notifyUpdate(result) {
    const latestVersion = result.latestVersion;
    if (isSnoozed(latestVersion)) return;
    if (storageGet(STORAGE_NOTIFIED) === latestVersion) return;
    storageSet(STORAGE_NOTIFIED, latestVersion);
    const sourceHint = result.source === 'main' ? '（main 分支更新）' : '';
    toast(`发现新版本 ${formatVersion(latestVersion)}${sourceHint}，点击右上角「有新版本」查看`, 'success');
  }

  async function runCheck(manual) {
    if (checking) return;
    setChecking(true);
    if (manual) setAboutStatus('正在检查更新…');
    try {
      const response = await fetch(`/api/update-check${manual ? '?force=1' : ''}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      lastCheckedAt = Date.now();

      if (result && result.ok) {
        const previousVersion = currentVersion;
        lastResult = result;
        if (result.currentVersion) currentVersion = String(result.currentVersion);
        if (currentVersion !== previousVersion) applyVersionTexts();
        maybeRequestDesktopUpdate(result);
        updateHeaderButton();

        const ignored = getIgnoredVersion();
        const latestText = formatVersion(result.latestVersion);
        const isIgnored = result.hasUpdate && result.latestVersion === ignored;

        if (manual) {
          if (result.hasUpdate) {
            setAboutStatus(`发现新版本 ${latestText}`, 'update');
            openUpdateModal(result);
          } else {
            const verText = formatVersion(result.currentVersion || currentVersion);
            setAboutStatus(`已是最新版本 ${verText}`, 'ok');
            toast(`当前已是最新版本 ${verText}`, 'success');
          }
        } else if (isIgnored) {
          setAboutStatus(`已忽略版本 ${latestText}`);
        } else if (result.hasUpdate) {
          setAboutStatus(`发现新版本 ${latestText}`, 'update');
          notifyUpdate(result);
        } else {
          setAboutStatus(`已是最新版本 ${formatVersion(result.currentVersion || currentVersion)}`);
        }
      } else if (manual) {
        const errorMessage = result?.error || '检查更新失败，请检查网络';
        setAboutStatus(errorMessage, 'error');
        toast(errorMessage, 'error');
      }
    } catch (error) {
      if (manual) {
        setAboutStatus('检查更新失败，请检查网络', 'error');
        toast('检查更新失败，请检查网络', 'error');
      }
    } finally {
      setChecking(false);
    }
  }

  function ignoreCurrentVersion() {
    const version = lastResult?.latestVersion;
    if (!version) {
      closeUpdateModal();
      return;
    }
    storageSet(STORAGE_IGNORED, version);
    storageRemove(STORAGE_SNOOZE);
    closeUpdateModal();
    updateHeaderButton();
    setAboutStatus(`已忽略版本 ${formatVersion(version)}`);
    toast(`已忽略 ${formatVersion(version)}，之后的新版本仍会提醒`, 'success');
  }

  function remindLater() {
    const version = desktopUpdateVersion();
    if (version) {
      storageSet(STORAGE_SNOOZE, JSON.stringify({ version, until: Date.now() + SNOOZE_MS }));
    }
    closeUpdateModal();
    toast('24 小时内不再弹出更新提示', 'success');
  }

  async function loadCurrentVersion() {
    try {
      const response = await fetch('/health', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data && data.version) {
        currentVersion = String(data.version);
        applyVersionTexts();
      }
    } catch (error) {
      // 服务未就绪时保持占位
    }
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      if (!document.hidden) await runCheck(false);
      schedulePoll();
    }, POLL_INTERVAL_MS);
  }

  function init() {
    desktopUpdater = window.attDesktop?.updater || null;
    if (desktopUpdater?.onState) desktopUpdater.onState(handleDesktopState);
    applyVersionTexts();
    updateHeaderButton();
    renderDesktopControls();

    $('btnUpdateCheck')?.addEventListener('click', () => {
      if (checking) return;
      if (desktopState.status === 'ready' || desktopState.status === 'downloading') openDesktopUpdateModal();
      else if (hasVisibleUpdate(lastResult)) openUpdateModal(lastResult);
      else runCheck(true);
    });
    $('btnUpdateInstall')?.addEventListener('click', () => {
      installDesktopUpdate();
    });
    $('btnAboutUpdateCheck')?.addEventListener('click', () => {
      if (!checking) runCheck(true);
    });
    $('btnCloseUpdate')?.addEventListener('click', closeUpdateModal);
    $('btnUpdateLater')?.addEventListener('click', remindLater);
    $('btnUpdateIgnore')?.addEventListener('click', ignoreCurrentVersion);
    $('updateOverlay')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeUpdateModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && $('updateOverlay')?.classList.contains('show')) closeUpdateModal();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (Date.now() - lastCheckedAt >= VISIBILITY_MIN_GAP_MS) runCheck(false);
    });
    window.addEventListener('online', () => {
      if (Date.now() - lastCheckedAt >= VISIBILITY_MIN_GAP_MS) runCheck(false);
    });

    loadCurrentVersion();
    setTimeout(() => runCheck(false), AUTO_CHECK_DELAY_MS);
    schedulePoll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
