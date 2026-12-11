// The small frameless windows that sit beside the overlay (move controls, profile dropdown, zone list).
const path = require('path');
const { BrowserWindow } = require('electron');
const ctx = require('./ctx');

function createHelperWindow({ preload, page, width, height, focusable = true }) {
  const win = new BrowserWindow({
    width, height, focusable,
    transparent: true, frame: false, resizable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(ctx.ROOT, preload),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(ctx.ROOT, 'renderer', page));
  return win;
}

// True when an IPC event came from `win`'s page.
const isFrom = (win, e) => !!win && !win.isDestroyed() && e.sender === win.webContents;

module.exports = { createHelperWindow, isFrom };
