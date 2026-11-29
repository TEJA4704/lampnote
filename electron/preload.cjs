// The only bridge between the page and the computer. The page cannot reach
// Node or Electron directly; it can only call the named methods that main.cjs
// chooses to answer.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const channels = new Set(['fs-event', 'open-file', 'command', 'ai-event']);

contextBridge.exposeInMainWorld('lampnote', {
  invoke: (method, ...args) => ipcRenderer.invoke('api', String(method), args),
  on: (channel, cb) => {
    if (!channels.has(channel) || typeof cb !== 'function') return;
    ipcRenderer.on(channel, (_event, ...args) => cb(...args));
  },
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});
