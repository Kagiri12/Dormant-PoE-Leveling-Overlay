// Move-mode controls (opacity, size, lock): their own window, so the overlay itself never changes size.
const { ipcMain } = require('electron');
const ctx = require('./ctx');
const { placeBeside } = require('./geometry');
const { createHelperWindow, isFrom } = require('./helperWindow');

const WIDTH = 340; // never scaled, so it stays readable
const GAP = 6;
const OPACITY_MIN = 0.2;

let win = null;
let ready = false; // the controls page has reported its height, so it can be shown

function show() {
  if (win) return;
  win = createHelperWindow({ preload: 'preload-controls.js', page: 'controls.html', width: WIDTH, height: 100, focusable: false });
  ready = false;
  win.on('closed', () => { win = null; });
  // It is shown once the page reports its height (see 'controls-height').
}

function hide() {
  if (win) win.close();
  win = null;
}

// Next to the objectives box: below it by preference, then above, right, left. The first spot that
// is on screen and clear of the other boxes wins; if there is none, the least overlapping one.
function position() {
  const obj = ctx.wins.objectives; // the controls sit next to the objectives box
  if (!obj || !win) return;
  const avoid = ctx.PANELS.filter((q) => q !== 'objectives' && ctx.wins[q] && ctx.wins[q].isVisible())
    .map((q) => ctx.wins[q].getBounds());
  placeBeside(win, obj.getBounds(), { gap: GAP, sides: ['below', 'above', 'right', 'left'], avoid });
}

// Hidden together with the overlay while the game is not in front.
function syncVisibility(focusOk) {
  if (!win) return;
  if (focusOk && !win.isVisible() && ready) win.showInactive();
  else if (!focusOk && win.isVisible()) win.hide();
}

function sendState() {
  if (win) win.webContents.send('controls-state', { opacity: ctx.config.get('opacity'), scale: ctx.config.get('scale') });
}

ipcMain.on('controls-ready', (e) => { if (isFrom(win, e)) sendState(); });

ipcMain.on('controls-height', (e, h) => {
  if (!isFrom(win, e) || typeof h !== 'number' || !isFinite(h)) return;
  win.setContentSize(WIDTH, Math.max(30, Math.ceil(h)));
  position();
  ready = true;
  if (ctx.focusAllows() && !win.isVisible()) win.showInactive();
});

ipcMain.on('controls-lock', (e) => { if (isFrom(win, e)) require('./mode').setMode('display'); });

ipcMain.on('opacity-set', (e, value, persist) => {
  if (!isFrom(win, e) || typeof value !== 'number' || !isFinite(value)) return;
  const v = Math.min(1, Math.max(OPACITY_MIN, Math.round(value * 100) / 100));
  ctx.config.set('opacity', v, persist === true); // only write the file when the slider is released
  ctx.broadcast('config', { opacity: v });
});

ipcMain.on('scale-step', (e, delta) => {
  if (!isFrom(win, e) || typeof delta !== 'number' || !isFinite(delta)) return;
  const next = Math.min(1.8, Math.max(0.7, +(ctx.config.get('scale') + delta).toFixed(2)));
  ctx.config.set('scale', next);
  require('./boxes').fitAll();
  sendState();
});

Object.assign(exports, { show, hide, position, syncVisibility });
