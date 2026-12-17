'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');

const { startApplication } = require('../server/app');

let application = null;
let mainWindow = null;
let panelWindow = null;
let normalWindowBounds = null; // 最大化前的窗口位置与尺寸，供还原时兜底恢复
let autoUpdater = null;
let updaterCheckInFlight = false;
let shutdownStarted = false;
let updaterInstalling = false;
let updateState = { status: 'idle', currentVersion: '' };

function sendUpdateState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('att:update-state', updateState);
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  sendUpdateState();
}

function errorMessage(error) {
  return String(error?.message || error || '未知错误');
}

// 仅允许来自本地应用页面（同源主窗口/面板窗口）的 IPC 调用
// mainOnly: 仅主窗口可调用；allowPanel: 面板窗口也可调用（否则必须来自主窗口）
function isTrustedSender(event, { mainOnly = false, allowPanel = false } = {}) {
  if (!application || !event || !event.sender) return false;
  const sender = event.sender;
  const fromMain = Boolean(mainWindow && !mainWindow.isDestroyed() && sender === mainWindow.webContents);
  const fromPanel = Boolean(
    allowPanel && panelWindow && !panelWindow.isDestroyed() && sender === panelWindow.webContents,
  );
  if (mainOnly) {
    if (!fromMain) return false;
  } else if (!fromMain && !fromPanel) {
    return false;
  }
  try {
    const frame = event.senderFrame;
    if (!frame) return false;
    if (event.sender.mainFrame && frame !== event.sender.mainFrame) return false;
    return new URL(frame.url).origin === new URL(application.urls.http).origin;
  } catch {
    return false;
  }
}

function setupSessionSecurity() {
  // 默认拒绝网页权限请求，仅保留复制剪贴板与全屏所需的权限
  const allowedPermissions = new Set(['clipboard-sanitized-write', 'clipboard-write', 'fullscreen']);
  try {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(allowedPermissions.has(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => allowedPermissions.has(permission));
  } catch {
    // 某些平台或测试环境下权限 API 可能不可用
  }
}

function copyFileIfMissing(source, destination) {
  if (!fs.existsSync(destination)) {
    fs.copyFileSync(source, destination);
  }
}

function prepareUserData() {
  const bundledData = path.join(app.getAppPath(), 'data');
  const userData = path.join(app.getPath('userData'), 'data');
  const userTestdata = path.join(userData, 'testdata');
  fs.mkdirSync(userTestdata, { recursive: true });

  fs.copyFileSync(path.join(bundledData, 'problems.json'), path.join(userData, 'problems.json'));

  const bundledTestdata = path.join(bundledData, 'testdata');
  if (fs.existsSync(bundledTestdata)) {
    for (const entry of fs.readdirSync(bundledTestdata, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.json')) {
        copyFileIfMissing(path.join(bundledTestdata, entry.name), path.join(userTestdata, entry.name));
      }
    }
  }

  return userData;
}

function openExternalUrl(url) {
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      shell.openExternal(parsed.toString());
    }
  } catch {
    // 忽略非法 URL
  }
}

function isSameOriginUrl(targetUrl, windowOrigin) {
  try {
    return new URL(String(targetUrl)).origin === windowOrigin;
  } catch {
    return false;
  }
}

function createMainWindow(url) {
  const windowOrigin = new URL(url).origin;
  // Windows 上启用背景材质（DWM 毛玻璃/亚克力），透明窗口回退到半透明背景
  const useTransparent = process.platform === 'win32';
  const windowOptions = {
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: 'Algorithm Training Tool',
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    frame: false,
    transparent: useTransparent,
    hasShadow: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
    },
  };
  if (useTransparent) {
    // DWM 背景材质：让窗口区域透出系统毛玻璃；失败时自动降级为半透明背景
    try {
      windowOptions.backgroundMaterial = 'acrylic';
    } catch {
      windowOptions.backgroundMaterial = undefined;
    }
  }
  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.webContents.on('did-finish-load', () => sendUpdateState());

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('att:window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    normalWindowBounds = null;
    mainWindow.webContents.send('att:window-state', { maximized: false });
  });
  mainWindow.on('closed', () => {
    normalWindowBounds = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    openExternalUrl(targetUrl);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isSameOriginUrl(targetUrl, windowOrigin)) {
      event.preventDefault();
      openExternalUrl(targetUrl);
    }
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    // 主窗口关闭时，一并关闭面板窗口，避免残留孤立窗口
    if (panelWindow && !panelWindow.isDestroyed()) panelWindow.close();
  });

  mainWindow.loadURL(`${url}/?ws=${encodeURIComponent(application.urls.ws)}`);
}

// ===== 独立面板窗口（样例 / 结果 / 提交）=====
// 面板窗口可自由拖动、缩放、跨屏、叠加在其他应用之上，数据由主窗口通过 IPC 推送。
function createPanelWindow() {
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.focus();
    return;
  }
  const windowOrigin = new URL(application.urls.http).origin;
  panelWindow = new BrowserWindow({
    width: 460,
    height: 560,
    minWidth: 320,
    minHeight: 280,
    show: false,
    title: '样例 / 结果 / 提交',
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: true,
    alwaysOnTop: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
    },
  });
  if (process.platform === 'win32') {
    try {
      panelWindow.setBackgroundMaterial('acrylic');
    } catch {
      // 亚克力不可用时保持半透明背景
    }
  }
  panelWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    openExternalUrl(targetUrl);
    return { action: 'deny' };
  });
  panelWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isSameOriginUrl(targetUrl, windowOrigin)) {
      event.preventDefault();
      openExternalUrl(targetUrl);
    }
  });
  panelWindow.once('ready-to-show', () => panelWindow.show());
  panelWindow.on('closed', () => {
    panelWindow = null;
    // 通知主窗口面板已关闭，回到嵌入态
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('att:panel-window-closed');
    }
  });
  panelWindow.loadURL(`${application.urls.http}/panel.html`);
}

function registerPanelIpc() {
  ipcMain.handle('att:panel-open', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return { ok: false };
    createPanelWindow();
    return { ok: true };
  });
  ipcMain.handle('att:panel-close', (event) => {
    // 主窗口（收回按钮）与面板窗口自身（标题栏 × / 关闭）都可触发关闭
    if (!isTrustedSender(event, { allowPanel: true })) return { ok: false };
    if (panelWindow && !panelWindow.isDestroyed()) panelWindow.close();
    return { ok: true };
  });
  ipcMain.handle('att:panel-is-open', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    return Boolean(panelWindow && !panelWindow.isDestroyed());
  });
  // 主窗口 → 面板窗口：推送渲染好的面板内容
  ipcMain.on('att:panel-sync', (event, payload) => {
    if (!isTrustedSender(event, { mainOnly: true })) return;
    if (!payload || typeof payload !== 'object') return;
    if (!panelWindow || panelWindow.isDestroyed()) return;
    if (panelWindow.webContents.isDestroyed()) return;
    panelWindow.webContents.send('att:panel-render', payload);
  });
}

function registerWindowIpc() {
  // 切换最大化 / 还原：记录最大化前的边界，还原时若系统未恢复到原尺寸则显式补一次
  // （Windows 上透明/无边框窗口偶发 unmaximize 后仍保持最大化尺寸的问题）。
  function toggleMainWindowMaximize() {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (mainWindow.isMaximized()) {
      const restoreBounds =
        normalWindowBounds || (typeof mainWindow.getNormalBounds === 'function' ? mainWindow.getNormalBounds() : null);
      normalWindowBounds = null;
      mainWindow.unmaximize();
      if (restoreBounds && restoreBounds.width > 0 && restoreBounds.height > 0) {
        const applyBounds = () => {
          if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;
          const current = mainWindow.getBounds();
          if (
            current.x !== restoreBounds.x ||
            current.y !== restoreBounds.y ||
            current.width !== restoreBounds.width ||
            current.height !== restoreBounds.height
          ) {
            mainWindow.setBounds(restoreBounds, false);
          }
        };
        setImmediate(applyBounds);
        setTimeout(applyBounds, 80);
      }
      return false;
    }
    const bounds = mainWindow.getBounds();
    if (bounds.width > 0 && bounds.height > 0) normalWindowBounds = bounds;
    mainWindow.maximize();
    return true;
  }

  ipcMain.handle('att:window-minimize', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
    return true;
  });
  ipcMain.handle('att:window-toggle-maximize', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    return toggleMainWindowMaximize();
  });
  ipcMain.handle('att:window-close', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return true;
  });
  ipcMain.handle('att:window-is-maximized', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });
  // 窗口透明度调节（0.3 ~ 1.0），同时作用于主窗口与面板窗口
  ipcMain.handle('att:window-set-opacity', (event, opacity) => {
    if (!isTrustedSender(event, { mainOnly: true })) return false;
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const value = Number(opacity);
    if (!Number.isFinite(value)) return false;
    const clamped = Math.max(0.3, Math.min(1.0, value));
    mainWindow.setOpacity(clamped);
    if (panelWindow && !panelWindow.isDestroyed()) panelWindow.setOpacity(clamped);
    return true;
  });
}

function registerUpdaterIpc() {
  ipcMain.handle('att:update-get-state', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return { status: 'error', message: '无权访问' };
    return updateState;
  });
  ipcMain.handle('att:update-check', async (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return { status: 'error', message: '无权访问' };
    await checkForUpdates();
    return updateState;
  });
  ipcMain.handle('att:update-install', (event) => {
    if (!isTrustedSender(event, { mainOnly: true })) return { ok: false, error: '无权操作' };
    if (!autoUpdater || updateState.status !== 'ready') {
      return { ok: false, error: '更新尚未下载完成，请稍候' };
    }
    setUpdateState({ status: 'installing' });
    // 标记安装已触发：后续 before-quit 不应再拦截退出，让已 detached 的安装器顺利接管
    updaterInstalling = true;
    setImmediate(() => {
      try {
        autoUpdater.quitAndInstall(true, true);
      } catch (error) {
        updaterInstalling = false;
        setUpdateState({ status: 'error', message: errorMessage(error) });
      }
    });
    return { ok: true };
  });
}

async function checkForUpdates() {
  if (!autoUpdater || updaterCheckInFlight) return;
  if (updateState.status === 'ready' || updateState.status === 'downloading' || updateState.status === 'installing')
    return;
  updaterCheckInFlight = true;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    setUpdateState({ status: 'error', message: errorMessage(error) });
  } finally {
    updaterCheckInFlight = false;
  }
}

function setupAutoUpdater() {
  updateState = { status: 'disabled', currentVersion: app.getVersion() };
  if (!app.isPackaged) {
    updateState.reason = 'dev';
    return;
  }
  if (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR) {
    updateState = { status: 'unsupported', reason: 'portable', currentVersion: app.getVersion() };
    return;
  }

  let updater;
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
  } catch (error) {
    updateState = { status: 'error', currentVersion: app.getVersion(), message: errorMessage(error) };
    return;
  }
  autoUpdater = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => {
    if (updateState.status === 'idle' || updateState.status === 'error') {
      setUpdateState({ status: 'checking', message: '' });
    }
  });
  autoUpdater.on('update-available', (info) => {
    setUpdateState({ status: 'downloading', version: String(info?.version || ''), percent: 0, message: '' });
  });
  autoUpdater.on('update-not-available', (info) => {
    if (updateState.status === 'ready' || updateState.status === 'downloading' || updateState.status === 'installing')
      return;
    setUpdateState({ status: 'idle', version: String(info?.version || ''), percent: 0, message: '' });
  });
  autoUpdater.on('download-progress', (progress) => {
    setUpdateState({
      status: 'downloading',
      percent: Number.isFinite(progress?.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : updateState.percent || 0,
      transferred: Number(progress?.transferred) || 0,
      total: Number(progress?.total) || 0,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({
      status: 'ready',
      version: String(info?.version || updateState.version || ''),
      percent: 100,
      downloadedAt: Date.now(),
      message: '',
    });
  });
  autoUpdater.on('error', (error) => {
    if (updateState.status === 'ready' || updateState.status === 'installing') return;
    setUpdateState({ status: 'error', message: errorMessage(error) });
  });

  setTimeout(() => {
    checkForUpdates();
  }, 4000);
  setInterval(
    () => {
      checkForUpdates();
    },
    30 * 60 * 1000,
  );
}

async function bootstrap() {
  const dataDir = prepareUserData();
  setupSessionSecurity();
  application = await startApplication({
    dataDir,
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    tmpDir: path.join(app.getPath('temp'), 'att-eval'),
  });
  registerWindowIpc();
  registerPanelIpc();
  registerUpdaterIpc();
  createMainWindow(application.urls.http);
  setupAutoUpdater();
  sendUpdateState();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app
    .whenReady()
    .then(bootstrap)
    .catch(async (error) => {
      console.error(error);
      await dialog.showMessageBox({
        type: 'error',
        title: 'Algorithm Training Tool',
        message: '软件启动失败',
        detail: error.stack || error.message,
      });
      app.quit();
    });
}

app.on('activate', () => {
  if (!mainWindow && application) {
    createMainWindow(application.urls.http);
  }
});

app.on('web-contents-created', (_event, contents) => {
  // 禁止任何页面挂载 <webview> 绕过窗口安全策略
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('window-all-closed', () => app.quit());

app.on('before-quit', (event) => {
  // 更新安装已触发时，安装器已 detached 启动，应用应立即干净退出，不再拦截
  if (updaterInstalling) return;
  if (!application || shutdownStarted) return;
  event.preventDefault();
  shutdownStarted = true;
  application.close().finally(() => {
    application = null;
    app.quit();
  });
});
