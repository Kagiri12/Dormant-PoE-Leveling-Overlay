const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings-get'),
  save: (hk, character, level, options) => ipcRenderer.invoke('settings-save', hk, character, level, options),
  getOptions: () => ipcRenderer.invoke('options-get'),
  getLogPath: () => ipcRenderer.invoke('logpath-get'),
  browseLog: () => ipcRenderer.invoke('logpath-browse'),
  getCharacter: () => ipcRenderer.invoke('character-get'),
  getVersion: () => ipcRenderer.invoke('app-version'),
  getUpdateState: () => ipcRenderer.invoke('update-state'),
  suspend: (on) => ipcRenderer.send('hotkeys-suspend', on),
  fit: () => ipcRenderer.send('settings-fit'),
});
