// Profiles (separate sets of zone notes): the dropdown window and its ipc.
const fs = require('fs');
const path = require('path');
const { app, dialog, ipcMain } = require('electron');
const ctx = require('./ctx');
const { placeBeside } = require('./geometry');
const { createHelperWindow, isFrom } = require('./helperWindow');
const zones = require('./zonesWindow');

const WIDTH = 220; // never scaled, like the controls window
const GAP = 6;
const FILTERS = [{ name: 'Profile notes (JSON)', extensions: ['json'] }];
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

let win = null;
let top = 0;        // top of the toolbar button inside the objectives box, in CSS px
let closedAt = 0;
let busy = false;   // a file dialog is open: the dropdown must not close when it loses focus

// The dropdown sits beside the objectives box (right, or left when there is no room), level with the button.
function position() {
  const obj = ctx.wins.objectives;
  if (!obj || !win) return;
  const b = obj.getBounds();
  placeBeside(win, b, { gap: GAP, sides: ['right', 'left'], alongY: b.y + Math.round(top * ctx.config.get('scale')) });
}

// Where the dropdown is while it is showing (the zone list steps aside for it).
const bounds = () => (win && !win.isDestroyed() && win.isVisible() ? win.getBounds() : null);

function open() {
  if (win || ctx.mode !== 'notes' || !ctx.wins.objectives) return;
  win = createHelperWindow({ preload: 'preload-profiles.js', page: 'profiles.html', width: WIDTH, height: 100 });
  win.on('blur', () => { if (!busy) close(); }); // a click anywhere else closes it
  win.on('closed', () => { win = null; closedAt = Date.now(); zones.position(); });
  // It is shown once the page reports its height (see 'profiles-height').
}

function close() {
  if (win && !win.isDestroyed()) win.close();
}

function sendState() {
  if (win) win.webContents.send('profiles-state', { profiles: ctx.profiles.list(), active: ctx.profiles.activeId() });
}

// Ask every box to save its pending edits, so nothing typed just before a switch lands in the wrong profile.
let pendingFlush = null;
function flushNotes() {
  return new Promise((resolve) => {
    const wait = new Set(ctx.allWins().map((w) => w.webContents.id));
    if (!wait.size) return resolve();
    const token = Date.now() + Math.random();
    const finish = () => { clearTimeout(timer); pendingFlush = null; resolve(); };
    const timer = setTimeout(finish, 1000); // never get stuck on a window that does not answer
    pendingFlush = { token, wait, finish };
    ctx.broadcast('flush-notes', token);
  });
}

ipcMain.on('flush-done', (e, token) => {
  if (!pendingFlush || token !== pendingFlush.token) return;
  pendingFlush.wait.delete(e.sender.id);
  if (!pendingFlush.wait.size) pendingFlush.finish();
});

async function changeProfile(action, reload = false) {
  await flushNotes();
  const res = action();
  if (res && res.ok) {
    require('./tracking').pushZone();
    ctx.broadcast('profile', { id: ctx.profiles.active().id, name: ctx.profiles.active().name, reload });
    sendState();
  }
  return res;
}

// Runs a native file dialog on top of the dropdown without the dropdown closing underneath it.
async function withDialog(show) {
  busy = true;
  win.setAlwaysOnTop(false); // a normal window, so the dialog is not hidden behind it
  try {
    return await show(win);
  } finally {
    busy = false;
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.focus();
    }
  }
}

ipcMain.on('profiles-toggle', (e, pickerTop) => {
  if (!ctx.wins.objectives || e.sender !== ctx.wins.objectives.webContents) return;
  if (win) { close(); return; }
  if (Date.now() - closedAt < 250) return; // this click just closed it (the dropdown lost focus)
  top = typeof pickerTop === 'number' && isFinite(pickerTop) ? pickerTop : 0;
  open();
});

ipcMain.on('profiles-ready', (e) => { if (isFrom(win, e)) sendState(); });

ipcMain.on('profiles-height', (e, h) => {
  if (!isFrom(win, e) || typeof h !== 'number' || !isFinite(h)) return;
  win.setContentSize(WIDTH, Math.max(30, Math.ceil(h)));
  position();
  zones.position(); // the zone list steps aside for it
  if (!win.isVisible()) { win.show(); win.focus(); }
});

ipcMain.on('profiles-close', (e) => { if (isFrom(win, e)) close(); });

ipcMain.handle('profiles-select', async (e, id) => {
  if (!isFrom(win, e) || typeof id !== 'string') return { ok: false };
  const res = await changeProfile(() => ctx.profiles.select(id));
  if (res.ok) close();
  return res;
});

ipcMain.handle('profiles-create', async (e, name, copy) => {
  if (!isFrom(win, e) || typeof name !== 'string') return { ok: false };
  const res = await changeProfile(() => ctx.profiles.create(name, copy === true));
  if (res.ok) close();
  return res;
});

ipcMain.handle('profiles-rename', async (e, id, name) => {
  if (!isFrom(win, e) || typeof id !== 'string' || typeof name !== 'string') return { ok: false };
  return changeProfile(() => ctx.profiles.rename(id, name));
});

ipcMain.handle('profiles-reorder', (e, ids) => {
  if (!isFrom(win, e) || !Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return { ok: false };
  const res = ctx.profiles.reorder(ids);
  sendState();
  return res;
});

ipcMain.handle('profiles-export', async (e) => {
  if (!isFrom(win, e)) return { ok: false };
  await flushNotes();
  const safe = ctx.profiles.active().name.replace(/[\\/:*?"<>|]+/g, '_');
  const res = await withDialog((w) => dialog.showSaveDialog(w, {
    title: 'Export profile notes',
    defaultPath: path.join(app.getPath('documents'), `${safe}.poe-notes.json`),
    filters: FILTERS,
  }));
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(res.filePath, JSON.stringify(ctx.profiles.exportData(), null, 2));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'Could not write the file.' };
  }
});

ipcMain.handle('profiles-import', async (e) => {
  if (!isFrom(win, e)) return { ok: false };
  const res = await withDialog((w) => dialog.showOpenDialog(w, {
    title: 'Import profile notes', properties: ['openFile'], filters: FILTERS,
  }));
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  let text;
  try {
    if (fs.statSync(res.filePaths[0]).size > MAX_IMPORT_BYTES) return { ok: false, error: 'That file is too large.' };
    text = fs.readFileSync(res.filePaths[0], 'utf8');
  } catch (err) {
    return { ok: false, error: 'Could not read the file.' };
  }
  return changeProfile(() => ctx.profiles.importData(text), true); // replaces this profile's notes
});

ipcMain.handle('profiles-remove', async (e, id) => {
  if (!isFrom(win, e) || typeof id !== 'string') return { ok: false };
  return changeProfile(() => ctx.profiles.remove(id));
});

Object.assign(exports, { close, position, bounds });
