const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings-get'),
  save: (hk, character, level) => ipcRenderer.invoke('settings-save', hk, character, level),
  getCharacter: () => ipcRenderer.invoke('character-get'),
  suspend: (on) => ipcRenderer.send('hotkeys-suspend', on),
});
