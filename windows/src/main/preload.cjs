'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The renderer never sees the GitHub token or touches the network; it only calls these methods.
const listeners = new Set();
ipcRenderer.on('app:event', (_e, payload) => { for (const fn of listeners) fn(payload); });

contextBridge.exposeInMainWorld('roxy', {
  getState: () => ipcRenderer.invoke('state:get'),
  saveSettings: (partial) => ipcRenderer.invoke('settings:save', partial),
  setToken: (token) => ipcRenderer.invoke('token:set', token),
  clearToken: () => ipcRenderer.invoke('token:clear'),
  listModels: () => ipcRenderer.invoke('llm:models'),
  syncNow: () => ipcRenderer.invoke('sync:now'),
  getHistory: (characterId) => ipcRenderer.invoke('history:get', characterId),
  clearHistory: (characterId) => ipcRenderer.invoke('history:clear', characterId),
  send: (characterId, text) => ipcRenderer.invoke('chat:send', { characterId, text }),
  stop: (requestId) => ipcRenderer.invoke('chat:stop', requestId),
  onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
});
