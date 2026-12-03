const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  ready: () => ipcRenderer.send('renderer-ready'),
  contentHeight: (h, empty) => ipcRenderer.send('content-height', h, empty),
  onEditZone: (cb) => ipcRenderer.on('edit-zone', (_e, n) => cb(n)),
  setEditZone: (name) => ipcRenderer.send('edit-zone', name),
  onZone: (cb) => ipcRenderer.on('zone', (_e, d) => cb(d)),
  onMode: (cb) => ipcRenderer.on('mode', (_e, m) => cb(m)),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
  onConfig: (cb) => ipcRenderer.on('config', (_e, c) => cb(c)),
  listZones: () => ipcRenderer.invoke('zones-list'),
  getZone: (name) => ipcRenderer.invoke('zone-get', name),
  saveNotes: (name, box, html) => ipcRenderer.invoke('notes-save', name, box, html),
  resetNotes: (name, box) => ipcRenderer.invoke('notes-reset', name, box),
});
