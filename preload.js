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
  getRecentColors: () => ipcRenderer.invoke('colors-get'),
  pushRecentColor: (c) => ipcRenderer.invoke('colors-push', c),
  listZones: () => ipcRenderer.invoke('zones-list'),
  getZone: (name) => ipcRenderer.invoke('zone-get', name),
  saveNotes: (name, box, html) => ipcRenderer.invoke('notes-save', name, box, html),
  resetNotes: (name, box) => ipcRenderer.invoke('notes-reset', name, box),
  toggleProfiles: (top) => ipcRenderer.send('profiles-toggle', top),
  toggleZones: (top, editing) => ipcRenderer.send('zones-toggle', top, editing),
  onProfile: (cb) => ipcRenderer.on('profile', (_e, p) => cb(p)),
  // main asks every box to save pending edits before switching profile, then waits for the answer
  onFlushNotes: (cb) => ipcRenderer.on('flush-notes', async (_e, token) => {
    try { await cb(); } finally { ipcRenderer.send('flush-done', token); }
  }),
});
