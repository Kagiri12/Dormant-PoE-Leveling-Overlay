const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('controls', {
  ready: () => ipcRenderer.send('controls-ready'),
  height: (h) => ipcRenderer.send('controls-height', h),
  setOpacity: (value, persist) => ipcRenderer.send('opacity-set', value, persist),
  scaleStep: (delta) => ipcRenderer.send('scale-step', delta),
  lock: () => ipcRenderer.send('controls-lock'),
  onState: (cb) => ipcRenderer.on('controls-state', (_e, s) => cb(s)),
});
