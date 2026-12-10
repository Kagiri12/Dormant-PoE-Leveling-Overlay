// Zone list: a side window beside the objectives box. It is created hidden once (when edit mode is
// first entered) and then only shown and hidden, so it opens instantly and stays open until closed.
const { ipcMain, screen } = require('electron');
const ctx = require('./ctx');
const { placeBeside } = require('./geometry');
const { createHelperWindow, isFrom } = require('./helperWindow');

const WIDTH = 280; // never scaled, like the other helper windows
const HEIGHT = 400;
const GAP = 6;

let win = null;
let pageReady = false;   // the page has loaded and asked for its state
let open = false;        // the user wants it open (it may still be hidden with the game out of focus)
let focusOnShow = false; // the next show comes from the user opening it, so it takes the keyboard
let top = 0;             // top of the picker inside the objectives box, in CSS px
let editing = null;      // zone the editors currently show

// Creates the hidden window ahead of time, so the first open is instant too.
function warm() {
  if (win && !win.isDestroyed()) return;
  const area = screen.getPrimaryDisplay().workArea;
  win = createHelperWindow({ preload: 'preload-zones.js', page: 'zones.html', width: WIDTH, height: Math.min(HEIGHT, area.height) });
  pageReady = false;
  win.on('closed', () => { win = null; pageReady = false; open = false; });
}

const alive = () => !!win && !win.isDestroyed();

// Beside the objectives box (right, or left when there is no room), level with the picker. It steps
// aside for the profile dropdown when both are open.
function position() {
  const obj = ctx.wins.objectives;
  if (!obj || !alive() || !open) return;
  const profile = require('./profilesWindow').bounds();
  placeBeside(win, obj.getBounds(), {
    gap: GAP, sides: ['right', 'left'],
    alongY: obj.getBounds().y + Math.round(top * ctx.config.get('scale')),
    avoid: profile ? [profile] : [],
    extra: profile ? [{ rect: profile, sides: ['right', 'left'] }] : [],
  });
}

function sendState(fresh = false) {
  if (alive() && pageReady) win.webContents.send('zones-state', { editing, fresh });
}

// The one place that shows or hides the window, from "wanted" and "allowed" alone.
function apply() {
  if (!alive() || !pageReady) return;
  const want = open && ctx.focusAllows();
  if (want && !win.isVisible()) {
    position();
    if (focusOnShow) { win.show(); win.focus(); focusOnShow = false; } else win.showInactive();
  } else if (!want && win.isVisible()) {
    win.hide();
  }
}

function openList(pickerTop, zoneName) {
  if (open || ctx.mode !== 'notes' || !ctx.wins.objectives) return;
  warm();
  top = typeof pickerTop === 'number' && isFinite(pickerTop) ? pickerTop : 0;
  editing = typeof zoneName === 'string' && zoneName.trim() ? zoneName : null;
  open = true;
  focusOnShow = true;
  sendState(true); // if the page is still loading, 'zones-ready' sends it
  apply();
}

// Unlike the profile dropdown it does not close when it loses focus: it stays until the user closes it.
function close() {
  open = false;
  focusOnShow = false;
  apply();
}

const syncVisibility = apply; // follows the game's focus like the rest of the overlay

// Pre-creates the window once edit mode starts.
function onModeChange(mode) {
  if (mode === 'notes') warm(); else close();
}

function setEditing(name) {
  editing = name;
  sendState();
}

ipcMain.on('zones-toggle', (e, pickerTop, zoneName) => {
  if (!ctx.wins.objectives || e.sender !== ctx.wins.objectives.webContents) return;
  if (open) close(); else openList(pickerTop, zoneName);
});
ipcMain.on('zones-ready', (e) => {
  if (!isFrom(win, e)) return;
  pageReady = true;
  if (open) sendState(true);
  apply();
});
ipcMain.on('zones-close', (e) => { if (isFrom(win, e)) close(); });
ipcMain.on('zones-pick', (e, name) => {
  if (!isFrom(win, e) || typeof name !== 'string' || !name.trim()) return;
  setEditing(name);
  ctx.broadcast('edit-zone', name);
});
// The zone picker lives in the objectives box; all three editors follow its choice.
ipcMain.on('edit-zone', (_e, name) => {
  if (typeof name === 'string' && name.trim()) { setEditing(name); ctx.broadcast('edit-zone', name); }
});

Object.assign(exports, { warm, close, position, syncVisibility, onModeChange });
