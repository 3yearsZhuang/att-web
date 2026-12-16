'use strict';

// 桌面端预加载脚本：把自动更新状态和安装入口安全地暴露给页面
const { contextBridge, ipcRenderer } = require('electron');

let currentState = { status: 'idle' };
const listeners = new Set();

ipcRenderer.on('att:update-state', (_event, state) => {
  if (!state || typeof state !== 'object') return;
  currentState = state;
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      // 页面回调异常不影响预加载层
    }
  }
});

contextBridge.exposeInMainWorld('attDesktop', {
  isDesktop: true,
  platform: process.platform,
  windowControls: {
    minimize: () => ipcRenderer.invoke('att:window-minimize'),
    toggleMaximize: () => ipcRenderer.invoke('att:window-toggle-maximize'),
    close: () => ipcRenderer.invoke('att:window-close'),
    isMaximized: () => ipcRenderer.invoke('att:window-is-maximized'),
    onState(callback) {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, state) => callback(state || {});
      ipcRenderer.on('att:window-state', handler);
      return () => ipcRenderer.removeListener('att:window-state', handler);
    },
  },
  updater: {
    getState: () => ipcRenderer.invoke('att:update-get-state'),
    onState(callback) {
      if (typeof callback !== 'function') return () => {};
      listeners.add(callback);
      callback(currentState);
      return () => listeners.delete(callback);
    },
    check: () => ipcRenderer.invoke('att:update-check'),
    install: () => ipcRenderer.invoke('att:update-install'),
  },
});
