const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('weapon', {
  onModel: (cb) => ipcRenderer.on('weapon-model', (_e, model) => cb(model)),
  size: (w, h) => ipcRenderer.send('weapon-size', w, h),
});
