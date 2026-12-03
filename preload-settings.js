const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings-get'),
  save: (hk, character, level) => ipcRenderer.invoke('settings-save', hk, character, level),
  getLogPath: () => ipcRenderer.invoke('logpath-get'),
  browseLog: () => ipcRenderer.invoke('logpath-browse'),
  getCharacter: () => ipcRenderer.invoke('character-get'),
  suspend: (on) => ipcRenderer.send('hotkeys-suspend', on),
  fit: () => ipcRenderer.send('settings-fit'),
});
