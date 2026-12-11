// The Settings window, and the ipc behind it.
const path = require('path');
const { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, screen } = require('electron');
const ctx = require('./ctx');
const { WeaponTools } = require('../weaponTools');
const mode = require('./mode');
const tracking = require('./tracking');

// Multi-size icon for the taskbar; Windows picks the size it needs (the tray keeps tray.png).
const WIN_ICON_PATH = path.join(ctx.ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

let win = null;
let hotkeysSuspended = false; // true while the settings window is capturing a new key

const window = () => win;

function open() {
  if (win) { // may be hidden in the tray (minimized)
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 900, height: 420, useContentSize: true, show: false,
    title: 'Settings', autoHideMenuBar: true, resizable: false,
    icon: nativeImage.createFromPath(WIN_ICON_PATH),
    webPreferences: {
      preload: path.join(ctx.ROOT, 'preload-settings.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.loadFile(path.join(ctx.ROOT, 'renderer', 'settings.html'));
  win.setIcon(nativeImage.createFromPath(WIN_ICON_PATH));
  // Minimize goes to the tray instead of the taskbar; "Settings…" in the tray menu brings it back.
  win.on('minimize', (e) => { e.preventDefault(); win.hide(); });
  // Size the window to the page so everything fits without a scroll bar.
  win.webContents.once('did-finish-load', async () => {
    await fit();
    if (win) win.show();
  });
  win.on('closed', () => {
    win = null;
    if (hotkeysSuspended) { hotkeysSuspended = false; mode.registerHotkeys(ctx.config.get('hotkeys')); }
  });
}

async function fit() {
  if (!win) return;
  try {
    const h = await win.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)');
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    const height = Math.max(200, Math.min(h, workArea.height - 40));
    const [w] = win.getContentSize();
    win.setContentSize(w, height);
  } catch (_) { /* window closed meanwhile */ }
}

const fromSettings = (e) => !!win && e.sender === win.webContents;

ipcMain.on('settings-fit', (e) => { if (fromSettings(e)) fit(); });

// While a new key is being captured the app's own global hotkeys are off, so pressing a
// current hotkey is captured instead of triggering it.
ipcMain.on('hotkeys-suspend', (e, on) => {
  if (!fromSettings(e)) return;
  hotkeysSuspended = on === true;
  if (hotkeysSuspended) globalShortcut.unregisterAll();
  else mode.registerHotkeys(ctx.config.get('hotkeys'));
});

ipcMain.handle('settings-get', () => ctx.config.get('hotkeys'));

ipcMain.handle('app-version', () => app.getVersion());
ipcMain.handle('update-state', () => require('../updater').getState());

ipcMain.handle('colors-get', () => (ctx.config.get('recentColors') || []).slice(0, 3));

ipcMain.handle('colors-push', (_e, color) => {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return (ctx.config.get('recentColors') || []).slice(0, 3);
  const c = color.toLowerCase();
  const list = [c, ...(ctx.config.get('recentColors') || []).filter((x) => x !== c)].slice(0, 3);
  ctx.config.set('recentColors', list);
  return list;
});

ipcMain.handle('options-get', () => ({ showPlayerLevel: !!ctx.config.get('showPlayerLevel') }));

ipcMain.handle('character-get', () => ({
  name: ctx.config.get('characterName') || '',
  level: ctx.config.get('playerLevel') || null,
}));

// `character` and `level` are null when the user did not touch that field.
ipcMain.handle('settings-save', async (_e, hk, character, level, options) => {
  const all = ['notes', 'move', 'damage', 'bases'].map((k) => hk && hk[k]);
  if (all.some((v) => !v)) return { ok: false, error: 'Set all four hotkeys.' };
  if (new Set(all).size !== all.length) return { ok: false, error: 'Hotkeys must all be different.' };
  if (!WeaponTools.validKeys(hk)) return { ok: false, error: 'Weapon keys: use an optional Ctrl/Alt/Shift plus a letter, number or F-key.' };
  const old = ctx.config.get('hotkeys');
  if (!mode.registerHotkeys(hk)) {
    mode.registerHotkeys(old);
    return { ok: false, error: 'Invalid key, or already used by another app.' };
  }
  ctx.config.set('hotkeys', hk);
  ctx.weaponTools.setKeys(hk);

  if (typeof character === 'string') {
    const name = character.trim().slice(0, 40);
    if (name !== (ctx.config.get('characterName') || '')) {
      ctx.config.set('characterName', name);
      ctx.config.set('playerLevel', null); // belonged to the previous character
      try {
        const found = name ? await tracking.levelFromHistory(name) : null;
        if (found) ctx.config.set('playerLevel', found);
      } catch (_) { /* no log yet: the next level-up fills it in */ }
    }
  }
  if (Number.isFinite(level) && level >= 1 && level <= 100) {
    ctx.config.set('playerLevel', Math.round(level)); // typed level wins until the next level-up
  }
  if (options && typeof options.showPlayerLevel === 'boolean') ctx.config.set('showPlayerLevel', options.showPlayerLevel);
  tracking.pushZone();
  return { ok: true };
});

Object.assign(exports, { open, window });
