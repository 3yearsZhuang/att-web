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
  setOpacity: (opacity) => ipcRenderer.invoke('att:window-set-opacity', opacity),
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
  panel: {
    open: () => ipcRenderer.invoke('att:panel-open'),
    close: () => ipcRenderer.invoke('att:panel-close'),
    isOpen: () => ipcRenderer.invoke('att:panel-is-open'),
    // 主窗口侧：把渲染好的面板内容推送给面板窗口
    sync: (payload) => ipcRenderer.send('att:panel-sync', payload),
    // 主窗口侧：监听面板窗口关闭事件，回到嵌入态
    onWindowClosed(callback) {
      if (typeof callback !== 'function') return () => {};
      const handler = () => callback();
      ipcRenderer.on('att:panel-window-closed', handler);
      return () => ipcRenderer.removeListener('att:panel-window-closed', handler);
    },
    // 面板窗口侧：接收主窗口推送的渲染内容
    onRender(callback) {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('att:panel-render', handler);
      return () => ipcRenderer.removeListener('att:panel-render', handler);
    },
  },
});
