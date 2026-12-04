const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('profiles', {
  ready: () => ipcRenderer.send('profiles-ready'),
  height: (h) => ipcRenderer.send('profiles-height', h),
  close: () => ipcRenderer.send('profiles-close'),
  select: (id) => ipcRenderer.invoke('profiles-select', id),
  create: (name, copy) => ipcRenderer.invoke('profiles-create', name, copy),
  rename: (id, name) => ipcRenderer.invoke('profiles-rename', id, name),
  remove: (id) => ipcRenderer.invoke('profiles-remove', id),
  reorder: (ids) => ipcRenderer.invoke('profiles-reorder', ids),
  exportCurrent: () => ipcRenderer.invoke('profiles-export'),
  importFile: () => ipcRenderer.invoke('profiles-import'),
  onState: (cb) => ipcRenderer.on('profiles-state', (_e, s) => cb(s)),
});
