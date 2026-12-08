const { contextBridge, ipcRenderer, webUtils } = require('electron');

/* 拖拽进来的 File 对象要换成真实路径：Electron 32 起已移除 file.path，只能用 webUtils */
const getPath = (file) => {
  try {
    return webUtils.getPathForFile(file) || '';
  } catch {
    return '';
  }
};

contextBridge.exposeInMainWorld('bench', {
  pick: (kind) => ipcRenderer.invoke('bench:pick', kind),
  pickOutDir: () => ipcRenderer.invoke('bench:pickOutDir'),
  scan: (paths) => ipcRenderer.invoke('bench:scan', paths),
  configGet: () => ipcRenderer.invoke('bench:configGet'),
  configSet: (patch) => ipcRenderer.invoke('bench:configSet', patch),
  info: () => ipcRenderer.invoke('bench:info'),
  preview: (entry, params) => ipcRenderer.invoke('bench:preview', { entry, params }),
  loadMark: (file) => ipcRenderer.invoke('fx:loadMark', file),
  start: (payload) => ipcRenderer.invoke('bench:start', payload),
  cancel: () => ipcRenderer.invoke('bench:cancel'),
  reveal: (p) => ipcRenderer.invoke('bench:reveal', p),
  pathOf: getPath,
  onEvents: (cb) => ipcRenderer.on('bench:events', (event, items) => cb(items)),

  winMin: () => ipcRenderer.send('win:minimize'),
  winToggleMax: () => ipcRenderer.send('win:toggleMaximize'),
  winClose: () => ipcRenderer.send('win:close'),
  winIsMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onWinMaximized: (cb) => ipcRenderer.on('win:maximized', (event, value) => cb(value)),
});
