'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, shell } = require('electron');

const { startApplication } = require('../server/app');

let application = null;
let mainWindow = null;
let shutdownStarted = false;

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

  fs.copyFileSync(
    path.join(bundledData, 'problems.json'),
    path.join(userData, 'problems.json'),
  );

  const bundledTestdata = path.join(bundledData, 'testdata');
  if (fs.existsSync(bundledTestdata)) {
    for (const entry of fs.readdirSync(bundledTestdata, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.json')) {
        copyFileIfMissing(
          path.join(bundledTestdata, entry.name),
          path.join(userTestdata, entry.name),
        );
      }
    }
  }

  return userData;
}

function openExternalUrl(url) {
  if (/^https?:\/\//i.test(url)) {
    shell.openExternal(url);
  }
}

function createMainWindow(url) {
  const windowOrigin = new URL(url).origin;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: 'Algorithm Training Tool',
    backgroundColor: '#0b1020',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    openExternalUrl(targetUrl);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (new URL(targetUrl).origin !== windowOrigin) {
      event.preventDefault();
      openExternalUrl(targetUrl);
    }
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(`${url}/?ws=${encodeURIComponent(application.urls.ws)}`);
}

async function bootstrap() {
  const dataDir = prepareUserData();
  application = await startApplication({
    dataDir,
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    tmpDir: path.join(app.getPath('temp'), 'att-eval'),
  });
  createMainWindow(application.urls.http);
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

  app.whenReady()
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

app.on('window-all-closed', () => app.quit());

app.on('before-quit', (event) => {
  if (!application || shutdownStarted) return;
  event.preventDefault();
  shutdownStarted = true;
  application.close().finally(() => {
    application = null;
    app.quit();
  });
});
