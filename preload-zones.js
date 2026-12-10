const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zones', {
  ready: () => ipcRenderer.send('zones-ready'),
  list: () => ipcRenderer.invoke('zones-list'),
  pick: (name) => ipcRenderer.send('zones-pick', name),
  close: () => ipcRenderer.send('zones-close'),
  onState: (cb) => ipcRenderer.on('zones-state', (_e, s) => cb(s)),
});
