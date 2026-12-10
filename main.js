const {
  app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, dialog, nativeImage, screen, Notification, shell,
} = require('electron');
const fs = require('fs');
const { checkAndDownload, installNow } = require('./src/updater');
const path = require('path');

const { LogTailer, readTailLines } = require('./src/logTailer');
const { ZoneParser } = require('./src/parser');
const { ZoneDb } = require('./src/zoneDb');
const { NotesStore, MAX_HTML, BOXES } = require('./src/notesStore');
const { Config } = require('./src/config');
const { ProfileManager } = require('./src/profiles');
const { FocusWatcher } = require('./src/focusWatcher');
const { xpMultiplier } = require('./src/xp');
const { WeaponTools } = require('./src/weaponTools');


const BASE_WIDTH = 360; // CSS pixels at scale 1
const CONTROLS_WIDTH = 340; // move-mode control window (never scaled, so it stays readable)
const CONTROLS_GAP = 6;
const OPACITY_MIN = 0.2;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const PANELS = BOXES; // ['objectives', 'optional', 'notes']: one window each
const wins = {};      // panel -> BrowserWindow
const box = {};       // panel -> { height, empty, applied }
for (const p of PANELS) box[p] = { height: 120, empty: false, applied: null };
const allWins = () => PANELS.map((p) => wins[p]).filter(Boolean);
const broadcast = (channel, data) => allWins().forEach((w) => w.webContents.send(channel, data));
const panelOf = (e) => PANELS.find((p) => wins[p] && wins[p].webContents === e.sender);
let controlsWin = null; // separate window with the move-mode controls
let controlsReady = false; // the controls page has reported its height, so it can be shown
let tray = null;
let tailer = null;
let config;
let zoneDb;
let notes;
let profiles; // ProfileManager: separate sets of zone notes
let mode = 'display'; // 'display' (click-through) | 'move' (drag/resize) | 'notes' (edit zone notes)
let current = null; // { areaId, level, name }
let gameFocused = true; // true until the watcher reports otherwise, so the overlay shows at startup
let watcher = null;
let weaponTools;          // hold-key weapon damage / base panels
let ourFocused = false;   // true while one of our own windows is in front
let gamePid = 0;          // process id of the game window, as last seen in front
let poeFocused = false;   // true only while the game window itself is in front
let status = { ok: false, text: 'Starting…' };
let inMenu = false;      // true on the character selection screen
let menuTimer = null;
const MENU_DELAY = 1000; // ms to wait before hiding

const LOG_CANDIDATES = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  'C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
  'C:\\Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
  'D:\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  'D:\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
];

// ---------- window ----------

function createWindow(panel) {
  const scale = config.get('scale');
  const pos = config.get('boxes')[panel];
  const startH = Math.round(box[panel].height * scale);
  const win = new BrowserWindow({
    x: pos ? pos.x : STACK_X,
    y: pos ? pos.bottom - startH : 200, // placed exactly by layoutAll() once loaded
    width: Math.round(BASE_WIDTH * scale),
    height: startH,
    transparent: true,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false, // shown by syncVisibility() once the page reports whether it has content
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // hidden (empty) boxes must still react when content arrives
    },
  });
  wins[panel] = win;

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { panel } });
  win.once('ready-to-show', () => layoutAll());

  win.on('will-move', (e, newBounds) => {
    box[panel].applied = null;
    if (!box[panel].dragging) beginDrag(panel);
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const p = blockedBy(panel, win.getBounds(), clampToDisplay(newBounds, display));
    if (p.x === newBounds.x && p.y === newBounds.y) return;
    e.preventDefault();
    win.setPosition(p.x, p.y);
  });

  let saveTimer = null;
  const savePosition = () => {
    const [x, y] = win.getPosition();
    const a = box[panel].applied;
    if (a && a.x === x && a.y === y) return; // moved by code, not by the user
    config.setBox(panel, x, y + win.getSize()[1]); // anchor = bottom-left corner
  };

  win.on('moved', () => {
    clearTimeout(saveTimer);
    box[panel].dragging = false;
    savePosition();
    layoutAll(panel); // the box you just dropped keeps priority; the others make room
    // If the drop overlapped another box, remember where it ended up instead.
    const [x, y] = win.getPosition();
    const bottom = y + win.getSize()[1];
    const a = config.get('boxes')[panel];
    if (a && (a.x !== x || a.bottom !== bottom)) config.setBox(panel, x, bottom);
    dockAfterDrop(panel); // boxes left touching each other stay touching from now on
    layoutAll();
  });

  win.on('move', () => {
    positionControls(); // any box can be in the way of the controls
    if (panel === 'objectives') { positionProfiles(); positionZones(); }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosition, 400);
  });
}

function fitWindow(panel) {
  const win = wins[panel];
  if (!win) return;
  win.webContents.setZoomFactor(config.get('scale'));
  layoutAll();
  if (panel === 'objectives') { positionControls(); positionProfiles(); positionZones(); }
}

const fitAll = () => PANELS.forEach(fitWindow);

// While some other app is in front everything is hidden, in every mode (optional, see
// hideWhenUnfocused). Our own windows count as game focused, so edit/move mode keeps itself.
const focusAllows = () => !config.get('hideWhenUnfocused') || gameFocused;

// Empty boxes are hidden in display mode; move and notes mode show all three.
function syncVisibility() {
  layoutAll(); // the set of visible boxes decides the stack, so lay out before showing
  const focusOk = focusAllows();
  for (const p of PANELS) {
    const w = wins[p];
    if (!w) continue;
    const show = focusOk && (mode !== 'display' || (!box[p].empty && !inMenu));
    if (show && !w.isVisible()) { w.setAlwaysOnTop(true, 'screen-saver'); w.showInactive(); }
    else if (!show && w.isVisible()) w.hide();
  }
  // The move-mode controls follow the same rule.
  if (controlsWin) {
    if (focusOk && !controlsWin.isVisible() && controlsReady) controlsWin.showInactive();
    else if (!focusOk && controlsWin.isVisible()) controlsWin.hide();
  }
  // So does the zone list.
  if (zonesWin && zonesReady) {
    if (focusOk && !zonesWin.isVisible()) zonesWin.showInactive();
    else if (!focusOk && zonesWin.isVisible()) zonesWin.hide();
  }
}

// ---------- keeping windows on screen ----------

// Top-left position that puts `rect` fully inside `display` (as far as it fits).
function clampToDisplay(rect, display) {
  const b = display.bounds;
  return {
    x: Math.min(Math.max(rect.x, b.x), Math.max(b.x, b.x + b.width - rect.width)),
    y: Math.min(Math.max(rect.y, b.y), Math.max(b.y, b.y + b.height - rect.height)),
  };
}

// Boxes behave like solid objects while you drag: moving toward another visible box stops at
// contact, and the box keeps sliding along the free axis. Works on distance, not on steps, so a
// fast mouse movement cannot jump over a thin box.
function blockedBy(panel, cur, target) {
  const others = PANELS.filter((q) => q !== panel && wins[q] && wins[q].isVisible())
    .map((q) => wins[q].getBounds());
  const sharesRows = (a, b) => a.y < b.y + b.height && b.y < a.y + a.height;
  const sharesCols = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width;

  let x = target.x;
  for (const o of others) {
    if (!sharesRows(cur, o)) continue;
    if (x > cur.x && o.x >= cur.x + cur.width) x = Math.min(x, o.x - cur.width);
    else if (x < cur.x && o.x + o.width <= cur.x) x = Math.max(x, o.x + o.width);
  }
  const moved = { ...cur, x };
  let y = target.y;
  for (const o of others) {
    if (!sharesCols(moved, o)) continue;
    if (y > cur.y && o.y >= cur.y + cur.height) y = Math.min(y, o.y - cur.height);
    else if (y < cur.y && o.y + o.height <= cur.y) y = Math.max(y, o.y + o.height);
  }
  return { x, y };
}

// Layout rules:
// - A box you have moved is anchored by its bottom-left corner: taller or shorter content grows or
//   shrinks it upward, and only a screen edge can push it (the saved anchor itself is not changed).
// - Boxes you have not moved are stacked by default, top to bottom: objectives, optional, notes.
//   Only visible boxes take space in the stack. If the stack is too tall for the screen it moves
//   down, and if it still does not fit the rest continues in a second column.
// - Boxes never overlap: a colliding box is pushed up (or below if there is no room above).
const GAP = 8;             // space between stacked boxes, in screen pixels
const STACK_X = 20;        // default stack: distance from the left edge of the primary display
const STACK_BOTTOM = 0.55; // default stack: bottom edge, as a fraction of the screen height

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
  && a.y < b.y + b.height && b.y < a.y + a.height;
const clampPos = (r) => ({ ...r, ...clampToDisplay(r, screen.getDisplayMatching(r)) });

// ---- docking: boxes you leave touching (top edge against bottom edge) stay touching ----
// config.docks[A] = { to: B, gap: 0 } means A sits directly above B. A follows B's top edge, so it
// stays flush however the heights change, and it drops into B's place when B is hidden.
const SNAP = 3; // pixels: how close counts as "touching" when you drop a box

// Dragging a box away: boxes that were docked on top of it stay where they are.
function beginDrag(panel) {
  box[panel].dragging = true;
  for (const [a, d] of Object.entries(config.get('docks'))) {
    if (d.to === panel && wins[a]) {
      const b = wins[a].getBounds();
      config.setBox(a, b.x, b.y + b.height);
      config.removeDock(a);
    }
  }
  config.removeDock(panel);
}

function dockAfterDrop(panel) {
  const r = wins[panel].getBounds();
  const freeze = (q) => { // a docked box needs a fixed anchor of its own
    if (config.get('boxes')[q]) return;
    const b = wins[q].getBounds();
    config.setBox(q, b.x, b.y + b.height);
  };
  const leadsTo = (from, target) => { // would linking create a loop?
    for (let q = from, i = 0; q && i < 5; i++) {
      if (q === target) return true;
      q = (config.get('docks')[q] || {}).to;
    }
    return false;
  };
  for (const q of PANELS) {
    if (q === panel || !wins[q] || !wins[q].isVisible()) continue;
    const b = wins[q].getBounds();
    if (!(r.x < b.x + b.width && b.x < r.x + r.width)) continue; // must share columns
    if (Math.abs(r.y + r.height - b.y) <= SNAP && !leadsTo(q, panel)) {
      freeze(q);
      config.setDock(panel, q, 0); // the dropped box sits right above q
    } else if (Math.abs(b.y + b.height - r.y) <= SNAP && !leadsTo(panel, q)) {
      freeze(q);
      config.setDock(q, panel, 0); // q sits right above the dropped box
    }
  }
}

// `first` (the box just dropped by the user) is placed before the others, so it keeps its spot.
function layoutAll(first) {
  const s = config.get('scale');
  const width = Math.round(BASE_WIDTH * s);
  const heightOf = (p) => Math.max(40, Math.round(box[p].height * s));
  const saved = config.get('boxes');
  const live = PANELS.filter((p) => wins[p]);
  const active = live.filter((p) => mode !== 'display' || !box[p].empty);
  const work = screen.getPrimaryDisplay().workArea;

  // 1. Where each box wants to be. Boxes you moved sit at their anchor, or hang off the box they are docked to.
  const docks = config.get('docks');
  const rects = {};
  const memo = {};
  const savedRect = (p, depth = 0) => {
    if (memo[p]) return memo[p];
    const a = saved[p];
    const h = heightOf(p);
    const d = docks[p];
    let bottom = a.bottom;
    if (d && saved[d.to] && wins[d.to] && depth < 3) {
      const q = savedRect(d.to, depth + 1);
      bottom = active.includes(d.to) ? q.y - d.gap : q.y + q.height; // hidden partner: take its place
    }
    return (memo[p] = clampPos({ x: a.x, y: bottom - h, width, height: h }));
  };
  for (const p of live) if (saved[p]) rects[p] = savedRect(p);

  // Default stack: objectives, optional, notes from top to bottom, so it is built from the bottom up.
  const stack = [...PANELS].reverse().filter((p) => live.includes(p) && !saved[p] && active.includes(p));
  const baseX = work.x + STACK_X;
  let base = work.y + Math.round(work.height * STACK_BOTTOM);
  const total = stack.reduce((n, p) => n + heightOf(p) + GAP, -GAP);
  base = Math.min(Math.max(base, work.y + total), work.y + work.height); // lower the stack if it would not fit
  let x = baseX;
  let bottom = base;
  let inColumn = 0;
  for (const p of stack) {
    const h = heightOf(p);
    if (inColumn > 0 && bottom - h < work.y) { x += width + GAP; bottom = base; inColumn = 0; } // no room: next column
    rects[p] = clampPos({ x, y: bottom - h, width, height: h });
    bottom -= h + GAP;
    inColumn++;
  }
  for (const p of live) { // hidden boxes only need a valid size and position
    if (!rects[p]) rects[p] = clampPos({ x: baseX, y: base - heightOf(p), width, height: heightOf(p) });
  }

  for (const p of live) if (box[p].dragging) rects[p] = wins[p].getBounds(); // never fight the user's hand

  // 2. Resolve overlaps among the visible boxes, lowest first.
  const bottomOf = (p) => rects[p].y + rects[p].height;
  // Boxes you placed keep their spot before the default stack does (and `first` before all).
  const rank = (p) => (p === first ? 0 : saved[p] ? 1 : 2);
  const order = [...active].sort((a, b) => rank(a) - rank(b) || bottomOf(b) - bottomOf(a));
  const placed = [];
  for (const p of order) {
    let r = rects[p];
    for (let i = 0; i < 4; i++) {
      const hit = placed.find((q) => overlaps(r, q));
      if (!hit) break;
      const tries = [
        { ...r, y: hit.y - GAP - r.height },   // above
        { ...r, y: hit.y + hit.height + GAP }, // below
        { ...r, x: hit.x + hit.width + GAP },  // right
        { ...r, x: hit.x - GAP - r.width },    // left
      ].map(clampPos);
      r = tries.find((t) => !placed.some((q) => overlaps(t, q))) || tries[0];
    }
    rects[p] = r;
    placed.push(r);
  }

  // 3. Apply, one call per window so nothing flickers.
  for (const p of live) {
    const r = rects[p];
    if (box[p].dragging) continue;
    const b = wins[p].getBounds();
    if (b.x === r.x && b.y === r.y && b.width === r.width && b.height === r.height) continue;
    box[p].applied = { x: r.x, y: r.y };
    wins[p].setBounds(r);
  }
  positionControls(); // the boxes may have moved, so the controls must dodge them again
}

// ---------- move-mode controls (own window, so the overlay itself never changes size) ----------

function showControls() {
  if (controlsWin) return;
  controlsWin = new BrowserWindow({
    width: CONTROLS_WIDTH, height: 100,
    transparent: true, frame: false, resizable: false, focusable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-controls.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  controlsWin.setAlwaysOnTop(true, 'screen-saver');
  controlsWin.loadFile(path.join(__dirname, 'renderer', 'controls.html'));
  controlsReady = false;
  controlsWin.on('closed', () => { controlsWin = null; });
  // It is shown once the page reports its height (see 'controls-height').
}

function hideControls() {
  if (controlsWin) controlsWin.close();
  controlsWin = null;
}

// Next to the objectives box: below it by preference, then above, right, left. The first spot that
// is on screen and clear of the other boxes wins; if there is none, the least overlapping one.
function positionControls() {
  const win = wins.objectives; // the controls sit next to the objectives box
  if (!win || !controlsWin) return;
  const b = win.getBounds();
  const [cw, ch] = controlsWin.getSize();
  const d = screen.getDisplayMatching(b).bounds;
  const others = PANELS.filter((q) => q !== 'objectives' && wins[q] && wins[q].isVisible())
    .map((q) => wins[q].getBounds());
  const clampX = (x) => Math.min(Math.max(x, d.x), Math.max(d.x, d.x + d.width - cw));
  const clampY = (y) => Math.min(Math.max(y, d.y), Math.max(d.y, d.y + d.height - ch));
  const tries = [
    { x: clampX(b.x), y: b.y + b.height + CONTROLS_GAP },        // below
    { x: clampX(b.x), y: b.y - ch - CONTROLS_GAP },              // above
    { x: b.x + b.width + CONTROLS_GAP, y: clampY(b.y) },         // right
    { x: b.x - cw - CONTROLS_GAP, y: clampY(b.y) },              // left
  ].map((t) => ({ ...t, width: cw, height: ch }));
  const onScreen = (t) => t.x >= d.x && t.y >= d.y && t.x + cw <= d.x + d.width && t.y + ch <= d.y + d.height;
  const area = (t) => others.reduce((n, o) => n + (overlaps(t, o)
    ? (Math.min(t.x + cw, o.x + o.width) - Math.max(t.x, o.x)) * (Math.min(t.y + ch, o.y + o.height) - Math.max(t.y, o.y))
    : 0), 0);
  let pick = tries.find((t) => onScreen(t) && area(t) === 0);
  if (!pick) { // nothing is clear: take the least overlap, preferring spots on screen
    const clamped = tries.map((t) => ({ ...t, x: clampX(t.x), y: clampY(t.y) }));
    pick = clamped.reduce((best, t) => (area(t) < area(best) ? t : best));
  }
  controlsWin.setPosition(Math.round(pick.x), Math.round(pick.y));
}

function sendControlsState() {
  if (controlsWin) controlsWin.webContents.send('controls-state', { opacity: config.get('opacity'), scale: config.get('scale') });
}

function setMode(next) {
  const leaving = mode !== 'display' && next === 'display';
  const hadFocus = ourFocused; // read before our windows stop being focusable
  mode = next;
  const interactive = mode !== 'display';
  for (const w of allWins()) {
    w.setFocusable(interactive);
    w.setIgnoreMouseEvents(!interactive, { forward: true });
  }
  broadcast('mode', mode);
  if (mode !== 'notes') { closeProfiles(); closeZones(); }
  syncVisibility();
  if (interactive && wins.objectives) wins.objectives.focus();
  if (mode === 'move') showControls(); else hideControls();
  rebuildTrayMenu();
  // Back to the game, so the player can carry on without clicking into it. Only when the focus was
  // on us: if they switched to another program meanwhile, leave that alone.
  if (leaving && hadFocus && gamePid && weaponTools) weaponTools.focusGame(gamePid);
}

const toggleNotes = () => setMode(mode === 'notes' ? 'display' : 'notes');
const toggleMove = () => setMode(mode === 'move' ? 'display' : 'move');

// ---------- zone list (side window beside the objectives box) ----------

const ZONES_WIDTH = 280; // never scaled, like the other helper windows
const ZONES_HEIGHT = 400;
const ZONES_GAP = 6;
let zonesWin = null;
let zonesReady = false;  // shown at least once, so syncVisibility() may hide and show it
let zonesTop = 0;        // top of the picker inside the objectives box, in CSS px
let editZoneName = null; // zone the editors currently show

// Beside the objectives box (right, or left when there is no room), level with the picker. It steps
// aside for the profile dropdown when both are open.
function positionZones() {
  const win = wins.objectives;
  if (!win || !zonesWin) return;
  const b = win.getBounds();
  const [zw, zh] = zonesWin.getSize();
  const d = screen.getDisplayMatching(b).bounds;
  const y = Math.max(d.y, Math.min(b.y + Math.round(zonesTop * config.get('scale')), d.y + d.height - zh));
  const taken = profileWin && !profileWin.isDestroyed() && profileWin.isVisible() ? profileWin.getBounds() : null;
  const xs = [b.x + b.width + ZONES_GAP, b.x - zw - ZONES_GAP];
  if (taken) xs.push(taken.x + taken.width + ZONES_GAP, taken.x - zw - ZONES_GAP);
  const fits = (x) => x >= d.x && x + zw <= d.x + d.width
    && !(taken && x < taken.x + taken.width && taken.x < x + zw && y < taken.y + taken.height && taken.y < y + zh);
  const x = xs.find(fits) ?? Math.max(d.x, Math.min(xs[0], d.x + d.width - zw));
  zonesWin.setPosition(Math.round(x), Math.round(y));
}

function sendZonesState() {
  if (zonesWin && !zonesWin.isDestroyed()) zonesWin.webContents.send('zones-state', { editing: editZoneName });
}

function openZones() {
  if (zonesWin || mode !== 'notes' || !wins.objectives) return;
  const d = screen.getDisplayMatching(wins.objectives.getBounds()).workArea;
  zonesWin = new BrowserWindow({
    width: ZONES_WIDTH, height: Math.min(ZONES_HEIGHT, d.height),
    transparent: true, frame: false, resizable: false, // focusable: the search field needs the keyboard
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-zones.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  zonesReady = false;
  zonesWin.setAlwaysOnTop(true, 'screen-saver');
  zonesWin.loadFile(path.join(__dirname, 'renderer', 'zones.html'));
  zonesWin.once('ready-to-show', () => {
    if (!zonesWin) return;
    positionZones();
    zonesReady = true;
    if (focusAllows()) { zonesWin.show(); zonesWin.focus(); }
  });
  zonesWin.on('closed', () => { zonesWin = null; zonesReady = false; });
}

// Unlike the profile dropdown it does not close when it loses focus: it stays until the user closes it.
function closeZones() {
  if (zonesWin && !zonesWin.isDestroyed()) zonesWin.close();
}

const fromZones = (e) => !!zonesWin && e.sender === zonesWin.webContents;

ipcMain.on('zones-toggle', (e, top, editing) => {
  if (!wins.objectives || e.sender !== wins.objectives.webContents) return;
  if (zonesWin) { closeZones(); return; }
  zonesTop = typeof top === 'number' && isFinite(top) ? top : 0;
  editZoneName = typeof editing === 'string' && editing.trim() ? editing : null;
  openZones();
});
ipcMain.on('zones-ready', (e) => { if (fromZones(e)) sendZonesState(); });
ipcMain.on('zones-close', (e) => { if (fromZones(e)) closeZones(); });
ipcMain.on('zones-pick', (e, name) => {
  if (!fromZones(e) || typeof name !== 'string' || !name.trim()) return;
  editZoneName = name;
  broadcast('edit-zone', name);
  sendZonesState();
});

// ---------- profiles (separate sets of zone notes) ----------

const PROFILE_WIDTH = 220; // dropdown window (never scaled, like the controls window)
const PROFILE_GAP = 6;
let profileWin = null;
let profileTop = 0;        // top of the toolbar button inside the objectives box, in CSS px
let profileClosedAt = 0;
let profileBusy = false;  // a file dialog is open: the dropdown must not close when it loses focus

// The dropdown sits beside the objectives box (right, or left when there is no room), level with the button.
function positionProfiles() {
  const win = wins.objectives;
  if (!win || !profileWin) return;
  const b = win.getBounds();
  const [pw, ph] = profileWin.getSize();
  const d = screen.getDisplayMatching(b).bounds;
  let x = b.x + b.width + PROFILE_GAP;
  if (x + pw > d.x + d.width) x = b.x - pw - PROFILE_GAP;
  x = Math.max(x, d.x);
  let y = b.y + Math.round(profileTop * config.get('scale'));
  y = Math.max(d.y, Math.min(y, d.y + d.height - ph));
  profileWin.setPosition(Math.round(x), Math.round(y));
  positionZones(); // the zone list steps aside for it
}

function openProfiles() {
  if (profileWin || mode !== 'notes' || !wins.objectives) return;
  profileWin = new BrowserWindow({
    width: PROFILE_WIDTH, height: 100,
    transparent: true, frame: false, resizable: false, // focusable: the name field needs the keyboard
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-profiles.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  profileWin.setAlwaysOnTop(true, 'screen-saver');
  profileWin.loadFile(path.join(__dirname, 'renderer', 'profiles.html'));
  profileWin.on('blur', () => { if (!profileBusy) closeProfiles(); }); // a click anywhere else closes it
  profileWin.on('closed', () => { profileWin = null; profileClosedAt = Date.now(); positionZones(); });
  // It is shown once the page reports its height (see 'profiles-height').
}

function closeProfiles() {
  if (profileWin && !profileWin.isDestroyed()) profileWin.close();
}

function sendProfilesState() {
  if (profileWin) profileWin.webContents.send('profiles-state', { profiles: profiles.list(), active: profiles.activeId() });
}

// Ask every box to save its pending edits, so nothing typed just before a switch lands in the wrong profile.
let pendingFlush = null;
function flushNotes() {
  return new Promise((resolve) => {
    const wait = new Set(allWins().map((w) => w.webContents.id));
    if (!wait.size) return resolve();
    const token = Date.now() + Math.random();
    const finish = () => { clearTimeout(timer); pendingFlush = null; resolve(); };
    const timer = setTimeout(finish, 1000); // never get stuck on a window that does not answer
    pendingFlush = { token, wait, finish };
    broadcast('flush-notes', token);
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
    pushZone();
    broadcast('profile', { id: profiles.active().id, name: profiles.active().name, reload });
    sendProfilesState();
  }
  return res;
}

// Runs a native file dialog on top of the dropdown without the dropdown closing underneath it.
async function withProfileDialog(show) {
  profileBusy = true;
  profileWin.setAlwaysOnTop(false); // a normal window, so the dialog is not hidden behind it
  try {
    return await show(profileWin);
  } finally {
    profileBusy = false;
    if (profileWin && !profileWin.isDestroyed()) {
      profileWin.setAlwaysOnTop(true, 'screen-saver');
      profileWin.focus();
    }
  }
}

const fromProfiles = (e) => !!profileWin && e.sender === profileWin.webContents;

ipcMain.on('profiles-toggle', (e, top) => {
  if (!wins.objectives || e.sender !== wins.objectives.webContents) return;
  if (profileWin) { closeProfiles(); return; }
  if (Date.now() - profileClosedAt < 250) return; // this click just closed it (the dropdown lost focus)
  profileTop = typeof top === 'number' && isFinite(top) ? top : 0;
  openProfiles();
});

ipcMain.on('profiles-ready', (e) => { if (fromProfiles(e)) sendProfilesState(); });

ipcMain.on('profiles-height', (e, h) => {
  if (!fromProfiles(e) || typeof h !== 'number' || !isFinite(h)) return;
  profileWin.setContentSize(PROFILE_WIDTH, Math.max(30, Math.ceil(h)));
  positionProfiles();
  if (!profileWin.isVisible()) { profileWin.show(); profileWin.focus(); }
});

ipcMain.on('profiles-close', (e) => { if (fromProfiles(e)) closeProfiles(); });

ipcMain.handle('profiles-select', async (e, id) => {
  if (!fromProfiles(e) || typeof id !== 'string') return { ok: false };
  const res = await changeProfile(() => profiles.select(id));
  if (res.ok) closeProfiles();
  return res;
});

ipcMain.handle('profiles-create', async (e, name, copy) => {
  if (!fromProfiles(e) || typeof name !== 'string') return { ok: false };
  const res = await changeProfile(() => profiles.create(name, copy === true));
  if (res.ok) closeProfiles();
  return res;
});

ipcMain.handle('profiles-rename', async (e, id, name) => {
  if (!fromProfiles(e) || typeof id !== 'string' || typeof name !== 'string') return { ok: false };
  return changeProfile(() => profiles.rename(id, name));
});

ipcMain.handle('profiles-reorder', (e, ids) => {
  if (!fromProfiles(e) || !Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return { ok: false };
  const res = profiles.reorder(ids);
  sendProfilesState();
  return res;
});

const PROFILE_FILTERS = [{ name: 'Profile notes (JSON)', extensions: ['json'] }];
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

ipcMain.handle('profiles-export', async (e) => {
  if (!fromProfiles(e)) return { ok: false };
  await flushNotes();
  const safe = profiles.active().name.replace(/[\\/:*?"<>|]+/g, '_');
  const res = await withProfileDialog((w) => dialog.showSaveDialog(w, {
    title: 'Export profile notes',
    defaultPath: path.join(app.getPath('documents'), `${safe}.poe-notes.json`),
    filters: PROFILE_FILTERS,
  }));
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(res.filePath, JSON.stringify(profiles.exportData(), null, 2));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'Could not write the file.' };
  }
});

ipcMain.handle('profiles-import', async (e) => {
  if (!fromProfiles(e)) return { ok: false };
  const res = await withProfileDialog((w) => dialog.showOpenDialog(w, {
    title: 'Import profile notes', properties: ['openFile'], filters: PROFILE_FILTERS,
  }));
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  let text;
  try {
    if (fs.statSync(res.filePaths[0]).size > MAX_IMPORT_BYTES) return { ok: false, error: 'That file is too large.' };
    text = fs.readFileSync(res.filePaths[0], 'utf8');
  } catch (err) {
    return { ok: false, error: 'Could not read the file.' };
  }
  return changeProfile(() => profiles.importData(text), true); // replaces this profile's notes
});

ipcMain.handle('profiles-remove', async (e, id) => {
  if (!fromProfiles(e) || typeof id !== 'string') return { ok: false };
  return changeProfile(() => profiles.remove(id));
});

// ---------- zone tracking ----------

function zonePayload() {
  const info = current ? zoneDb.lookup(current.areaId, current.name) : null;
  const name = current ? (info && info.name) || current.name : null;
  const entry = name ? notes.get(name) : null;
  const player = config.get('playerLevel');
  const xp = current && player && current.level != null
    ? { player, mult: xpMultiplier(player, current.level) } : null;
  return { current, info, custom: entry ? entry.boxes : null, xp, showPlayerLevel: !!config.get('showPlayerLevel') };
}

function pushZone() {
  broadcast('zone', zonePayload());
}

function applyEvent(ev) {
  if (ev.type === 'menu') {
    if (!inMenu && !menuTimer) {
      menuTimer = setTimeout(() => { menuTimer = null; inMenu = true; syncVisibility(); }, MENU_DELAY);
    }
    return;
  }
  if (ev.type === 'generating' || ev.type === 'entered') {
    clearTimeout(menuTimer);
    menuTimer = null;
    if (inMenu) { inMenu = false; syncVisibility(); }
  }
  if (ev.type === 'generating') {
    current = { areaId: ev.areaId, level: ev.level, name: null };
  } else if (ev.type === 'entered' && current && current.name === null) {
    current.name = ev.name;
  } else if (ev.type === 'levelup') {
    // Every level-up line carries both name and level: keep both in step with the latest one.
    if (config.get('characterName') !== ev.name) config.set('characterName', ev.name);
    if (config.get('playerLevel') !== ev.level) config.set('playerLevel', ev.level);
  }
}

// Last level the log shows for `name` (used when you type a name in Settings).
async function levelFromHistory(name) {
  const logPath = findLogPath();
  if (!logPath) return null;
  const parser = new ZoneParser();
  let level = null;
  for (const line of await readTailLines(logPath)) {
    const ev = parser.feed(line);
    if (ev && ev.type === 'levelup' && ev.name.toLowerCase() === name.toLowerCase()) level = ev.level;
  }
  return level;
}

function findLogPath() {
  const saved = config.get('logPath');
  if (saved && fs.existsSync(saved)) return saved;
  return LOG_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

// Opens a file picker (inside the settings window when given) and starts reading the chosen log.
async function chooseLogFile(parent) {
  const gameFolder = [findLogPath() && path.dirname(path.dirname(findLogPath())),
    ...LOG_CANDIDATES.map((c) => path.dirname(path.dirname(c)))].find((d) => d && fs.existsSync(d));
  const res = await dialog.showOpenDialog(parent || null, {
    title: 'Select Path of Exile 2 Client.txt (inside the game folder, in logs)',
    defaultPath: gameFolder,
    properties: ['openFile'],
    filters: [{ name: 'Client.txt', extensions: ['txt'] }],
  });
  if (res.canceled || !res.filePaths[0]) return;
  config.set('logPath', res.filePaths[0]);
  await startTailing();
}

ipcMain.handle('logpath-get', () => ({ path: findLogPath() }));
ipcMain.handle('logpath-browse', async () => {
  await chooseLogFile(settingsWin);
  return { path: findLogPath() };
});

async function startTailing() {
  if (tailer) { tailer.stop(); tailer = null; }

  const logPath = findLogPath();
  if (!logPath) {
    setStatus({ ok: false, text: 'Client.txt not found. Open Settings from the tray icon and set its location.' });
    return;
  }

  // Restore the zone you are currently in from recent history.
  try {
    const parser = new ZoneParser();
    let menu = false; // is the last thing in the log the character selection screen?
    for (const line of await readTailLines(logPath)) {
      const ev = parser.feed(line);
      if (!ev) continue;
      if (ev.type === 'menu') { menu = true; continue; }
      if (ev.type === 'generating' || ev.type === 'entered') menu = false;
      if (ev.type !== 'levelup') applyEvent(ev); // old level-ups must not fill in name and level
    }
    inMenu = menu;
    if (menu) syncVisibility();
  } catch (err) {
    console.error('Could not read log history:', err.message);
  }

  const parser = new ZoneParser();
  tailer = new LogTailer(logPath);
  tailer.on('line', (line) => {
    const ev = parser.feed(line);
    if (!ev) return;
    applyEvent(ev);
    pushZone();
  });
  tailer.on('problem', (err) => setStatus({ ok: false, text: `Cannot read log: ${err.message}` }));
  await tailer.start();

  setStatus({ ok: true, text: `Watching ${logPath}` });
  pushZone();
}

function setStatus(s) {
  status = s;
  broadcast('status', status);
}

// ---------- game focus ----------

function startFocusWatch() {
  watcher = new FocusWatcher();
  watcher.on('change', ({ pid, title }) => {
    // Our own windows count as "game focused" so edit/move mode never hides itself.
    const next = pid === process.pid || title.trim().toLowerCase() === String(config.get('gameTitle')).toLowerCase();
    poeFocused = title.trim().toLowerCase() === String(config.get('gameTitle')).toLowerCase();
    ourFocused = pid === process.pid;
    if (poeFocused) gamePid = pid;
    weaponTools.gameFocusChanged();
    if (next === gameFocused) return;
    gameFocused = next;
    syncVisibility();
  });
  watcher.on('error', (err) => {
    console.error('Focus watcher stopped:', err.message);
    gameFocused = true; // fail open: never leave the overlay hidden because detection broke
    syncVisibility();
  });
  watcher.start();
}

// ---------- tray ----------

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: mode === 'notes' ? 'Finish editing notes' : 'Edit zone notes', click: toggleNotes },
    { label: mode === 'move' ? 'Lock position' : 'Move and resize', click: toggleMove },
    { label: 'Hide when PoE 2 is not focused', type: 'checkbox', checked: !!config.get('hideWhenUnfocused'),
      click: (item) => { config.set('hideWhenUnfocused', item.checked); syncVisibility(); } },
    { type: 'separator' },
    { label: 'Settings…', click: openSettings },
    { label: 'Reset box positions', click: () => { config.resetBoxes(); layoutAll(); positionControls(); } },
    { label: 'Reload zone data', click: () => { zoneDb.load(); pushZone(); } },
    { label: 'Check for update…', click: () => runUpdateCheck(true) },
    { label: 'Update weapon bases…', click: () => weaponTools.updateBases() },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// ---------- updates ----------

// The update is downloaded in the background without the user going anywhere. manual = true: the user
// asked, so always answer. Otherwise (startup) stay silent unless an update is ready to install.
async function runUpdateCheck(manual) {
  const r = await checkAndDownload({
    onFound: (version) => {
      if (manual && Notification.isSupported()) {
        new Notification({ title: 'Update found', body: `Downloading version ${version} in the background.` }).show();
      }
    },
  });
  if (r.state === 'downloaded') {
    const { response } = await dialog.showMessageBox({
      type: 'info', title: 'Update ready', buttons: ['Restart and install', 'Later'], defaultId: 0, cancelId: 1,
      message: `Version ${r.version} has been downloaded.`,
      detail: 'Restart to install it now, or choose Later and it installs automatically the next time you close the app.',
    });
    if (response === 0) installNow();
  } else if (manual && r.state === 'none') {
    await dialog.showMessageBox({ type: 'info', title: 'Check for update', message: 'You are up to date.', detail: `Version ${r.current} is the latest release.` });
  } else if (manual && r.state === 'unsupported') {
    await dialog.showMessageBox({ type: 'info', title: 'Check for update', message: 'Updates only work in the installed version.', detail: 'This copy is running from source (npm start).' });
  } else if (manual && r.state === 'error') {
    await dialog.showMessageBox({ type: 'warning', title: 'Check for update', message: 'Could not check for updates.', detail: r.error });
  }
}

const ICON_PATH = path.join(__dirname, 'assets', 'tray.png');
// Multi-size icon for the taskbar; Windows picks the size it needs (the tray keeps tray.png).
const WIN_ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
// Gives the taskbar our own identity instead of the generic Electron one (matches build.appId).
if (process.platform === 'win32') app.setAppUserModelId('com.kagiri12.dormant-poe-leveling-overlay');

function createTray() {
  const icon = nativeImage.createFromPath(ICON_PATH);
  tray = new Tray(icon);
  tray.setToolTip('Dormant PoE Leveling Overlay');
  rebuildTrayMenu();
}

// ---------- ipc ----------

ipcMain.on('renderer-ready', (e) => {
  const p = panelOf(e);
  if (!p) return;
  e.sender.send('config', { opacity: config.get('opacity') });
  e.sender.send('status', status);
  e.sender.send('mode', mode);
  e.sender.send('zone', zonePayload());
  e.sender.send('profile', { id: profiles.active().id, name: profiles.active().name });
  fitWindow(p);
});

ipcMain.on('content-height', (e, h, empty) => {
  const p = panelOf(e);
  if (!p || typeof h !== 'number' || !isFinite(h)) return;
  box[p].height = Math.ceil(h);
  box[p].empty = empty === true;
  fitWindow(p);
  syncVisibility();
});

// The zone picker lives in the objectives box; all three editors follow its choice.
ipcMain.on('edit-zone', (_e, name) => {
  if (typeof name === 'string' && name.trim()) { editZoneName = name; broadcast('edit-zone', name); sendZonesState(); }
});
// ----- move-mode controls window -----

const fromControls = (e) => !!controlsWin && e.sender === controlsWin.webContents;

ipcMain.on('controls-ready', (e) => { if (fromControls(e)) sendControlsState(); });

ipcMain.on('controls-height', (e, h) => {
  if (!fromControls(e) || typeof h !== 'number' || !isFinite(h)) return;
  controlsWin.setContentSize(CONTROLS_WIDTH, Math.max(30, Math.ceil(h)));
  positionControls();
  controlsReady = true;
  if (focusAllows() && !controlsWin.isVisible()) controlsWin.showInactive();
});

ipcMain.on('controls-lock', (e) => { if (fromControls(e)) setMode('display'); });

ipcMain.on('opacity-set', (e, value, persist) => {
  if (!fromControls(e) || typeof value !== 'number' || !isFinite(value)) return;
  const v = Math.min(1, Math.max(OPACITY_MIN, Math.round(value * 100) / 100));
  config.set('opacity', v, persist === true); // only write the file when the slider is released
  broadcast('config', { opacity: v });
});

ipcMain.on('scale-step', (e, delta) => {
  if (!fromControls(e) || typeof delta !== 'number' || !isFinite(delta)) return;
  const next = Math.min(1.8, Math.max(0.7, +(config.get('scale') + delta).toFixed(2)));
  config.set('scale', next);
  fitAll();
  sendControlsState();
});
let settingsWin = null;
let hotkeysSuspended = false; // true while the settings window is capturing a new key

function registerHotkeys(hk) {
  globalShortcut.unregisterAll();
  try {
    const a = globalShortcut.register(hk.notes, toggleNotes);
    const b = globalShortcut.register(hk.move, toggleMove);
    return a && b;
  } catch (_) {
    return false;
  }
}

function openSettings() {
  if (settingsWin) { // may be hidden in the tray (minimized)
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 900, height: 420, useContentSize: true, show: false,
    title: 'Settings', autoHideMenuBar: true, resizable: false,
    icon: nativeImage.createFromPath(WIN_ICON_PATH),
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.setIcon(nativeImage.createFromPath(WIN_ICON_PATH));
  // Minimize goes to the tray instead of the taskbar; "Settings…" in the tray menu brings it back.
  settingsWin.on('minimize', (e) => { e.preventDefault(); settingsWin.hide(); });
  // Size the window to the page so everything fits without a scroll bar.
  settingsWin.webContents.once('did-finish-load', async () => {
    await fitSettings();
    if (settingsWin) settingsWin.show();
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
    if (hotkeysSuspended) { hotkeysSuspended = false; registerHotkeys(config.get('hotkeys')); }
  });
}

async function fitSettings() {
  if (!settingsWin) return;
  try {
    const h = await settingsWin.webContents.executeJavaScript(
      'Math.ceil(document.documentElement.scrollHeight)');
    const { workArea } = screen.getDisplayMatching(settingsWin.getBounds());
    const height = Math.max(200, Math.min(h, workArea.height - 40));
    const [w] = settingsWin.getContentSize();
    settingsWin.setContentSize(w, height);
  } catch (_) { /* window closed meanwhile */ }
}

ipcMain.on('settings-fit', (e) => {
  if (settingsWin && e.sender === settingsWin.webContents) fitSettings();
});

// While a new key is being captured the app's own global hotkeys are off, so pressing a
// current hotkey is captured instead of triggering it.
ipcMain.on('hotkeys-suspend', (e, on) => {
  if (!settingsWin || e.sender !== settingsWin.webContents) return;
  hotkeysSuspended = on === true;
  if (hotkeysSuspended) globalShortcut.unregisterAll();
  else registerHotkeys(config.get('hotkeys'));
});

ipcMain.handle('settings-get', () => config.get('hotkeys'));

ipcMain.handle('colors-get', () => (config.get('recentColors') || []).slice(0, 3));

ipcMain.handle('colors-push', (_e, color) => {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return (config.get('recentColors') || []).slice(0, 3);
  const c = color.toLowerCase();
  const list = [c, ...(config.get('recentColors') || []).filter((x) => x !== c)].slice(0, 3);
  config.set('recentColors', list);
  return list;
});

ipcMain.handle('options-get', () => ({ showPlayerLevel: !!config.get('showPlayerLevel') }));

ipcMain.handle('character-get', () => ({
  name: config.get('characterName') || '',
  level: config.get('playerLevel') || null,
}));

// `character` and `level` are null when the user did not touch that field.
ipcMain.handle('settings-save', async (_e, hk, character, level, options) => {
  const all = ['notes', 'move', 'damage', 'bases'].map((k) => hk && hk[k]);
  if (all.some((v) => !v)) return { ok: false, error: 'Set all four hotkeys.' };
  if (new Set(all).size !== all.length) return { ok: false, error: 'Hotkeys must all be different.' };
  if (!WeaponTools.validKeys(hk)) return { ok: false, error: 'Weapon keys: use an optional Ctrl/Alt/Shift plus a letter, number or F-key.' };
  const old = config.get('hotkeys');
  if (!registerHotkeys(hk)) {
    registerHotkeys(old);
    return { ok: false, error: 'Invalid key, or already used by another app.' };
  }
  config.set('hotkeys', hk);
  weaponTools.setKeys(hk);

  if (typeof character === 'string') {
    const name = character.trim().slice(0, 40);
    if (name !== (config.get('characterName') || '')) {
      config.set('characterName', name);
      config.set('playerLevel', null); // belonged to the previous character
      try {
        const found = name ? await levelFromHistory(name) : null;
        if (found) config.set('playerLevel', found);
      } catch (_) { /* no log yet: the next level-up fills it in */ }
    }
  }
  if (Number.isFinite(level) && level >= 1 && level <= 100) {
    config.set('playerLevel', Math.round(level)); // typed level wins until the next level-up
  }
  if (options && typeof options.showPlayerLevel === 'boolean') config.set('showPlayerLevel', options.showPlayerLevel);
  pushZone();
  return { ok: true };
});

// ---------- zone notes (user edits) ----------

ipcMain.handle('zones-list', () => zoneDb.list());

// Everything the editor needs for one zone: bundled data plus the user's saved notes (or null).
ipcMain.handle('zone-get', (_e, name) => {
  if (typeof name !== 'string' || !name.trim()) return null;
  const info = zoneDb.lookup(null, name);
  const canonical = info ? info.name : name;
  const entry = notes.get(canonical);
  return { name: canonical, info, custom: entry ? entry.boxes : null };
});

ipcMain.handle('notes-save', (_e, name, boxName, html) => {
  if (typeof name !== 'string' || !name.trim() || !PANELS.includes(boxName) || typeof html !== 'string') return { ok: false };
  if (html.length > MAX_HTML) return { ok: false, error: 'Notes too long.' };
  const ok = notes.set(name, boxName, html);
  if (ok) pushZone();
  return { ok };
});

ipcMain.handle('notes-reset', (_e, name, boxName) => {
  if (typeof name !== 'string' || !name.trim() || !PANELS.includes(boxName)) return { ok: false };
  const ok = notes.delete(name, boxName);
  if (ok) pushZone();
  return { ok };
});

// ---------- lifecycle ----------

app.whenReady().then(async () => {
  if (!gotLock) { // a second copy: do not start anything, but say why nothing appeared
    dialog.showMessageBoxSync({ type: 'info', title: 'Already running', message: 'The overlay is already running. Look for its icon in the system tray.' });
    return;
  }
  config = new Config(app.getPath('userData'));
  notes = new NotesStore(app.getPath('userData'));
  profiles = new ProfileManager(config, notes); // opens the active profile's notes file
  weaponTools = new WeaponTools({
    config, isGameActive: () => poeFocused,
    userDir: app.getPath('userData'), bundledDir: path.join(__dirname, 'data'),
    preload: path.join(__dirname, 'preload-weapon.js'), page: path.join(__dirname, 'renderer', 'weapon.html'),
  });
  zoneDb = new ZoneDb([
    path.join(__dirname, 'data', 'zones.json'),
    path.join(app.getPath('userData'), 'zones.user.json'), // optional overrides
  ]);

  PANELS.forEach(createWindow);
  createTray();

  // `screen` can only be used once the app is ready.
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, () => { layoutAll(); positionControls(); });
  }

  registerHotkeys(config.get('hotkeys'));

  startFocusWatch();
  weaponTools.start();
  await startTailing();

  // First launch after install: open the settings window so the hotkeys and character can be set up.
  // (The settings file is written on this first start, so this only ever happens once.)
  if (config.isFirstRun) openSettings();

  runUpdateCheck(false); // silent unless a newer release exists
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); if (watcher) watcher.stop(); if (weaponTools) weaponTools.stop(); });

app.on('window-all-closed', () => app.quit());
