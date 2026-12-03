const {
  app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, dialog, nativeImage, screen,
} = require('electron');
const fs = require('fs');
const path = require('path');

const { LogTailer, readTailLines } = require('./src/logTailer');
const { ZoneParser } = require('./src/parser');
const { ZoneDb } = require('./src/zoneDb');
const { NotesStore, MAX_HTML, BOXES } = require('./src/notesStore');
const { Config } = require('./src/config');
const { FocusWatcher } = require('./src/focusWatcher');
const { xpMultiplier } = require('./src/xp');

const BASE_WIDTH = 360; // CSS pixels at scale 1
const CONTROLS_WIDTH = 340; // move-mode control window (never scaled, so it stays readable)
const CONTROLS_GAP = 6;
const OPACITY_MIN = 0.2;

if (!app.requestSingleInstanceLock()) app.quit();

const PANELS = BOXES; // ['objectives', 'optional', 'notes']: one window each
const wins = {};      // panel -> BrowserWindow
const box = {};       // panel -> { height, empty, applied }
for (const p of PANELS) box[p] = { height: 120, empty: false, applied: null };
const allWins = () => PANELS.map((p) => wins[p]).filter(Boolean);
const broadcast = (channel, data) => allWins().forEach((w) => w.webContents.send(channel, data));
const panelOf = (e) => PANELS.find((p) => wins[p] && wins[p].webContents === e.sender);
let controlsWin = null; // separate window with the move-mode controls
let tray = null;
let tailer = null;
let config;
let zoneDb;
let notes;
let mode = 'display'; // 'display' (click-through) | 'move' (drag/resize) | 'notes' (edit zone notes)
let current = null; // { areaId, level, name }
let gameFocused = true; // true until the watcher reports otherwise, so the overlay shows at startup
let watcher = null;
let status = { ok: false, text: 'Starting…' };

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
    x: pos.x,
    y: Number.isFinite(pos.bottom) ? pos.bottom - startH : pos.y, // placed exactly by place() once loaded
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
  win.once('ready-to-show', () => keepOnScreen(panel));

  win.on('will-move', (e, newBounds) => {
    box[panel].applied = null;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const p = clampToDisplay(newBounds, display);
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

  win.on('moved', () => { clearTimeout(saveTimer); savePosition(); keepOnScreen(panel); });

  win.on('move', () => {
    if (panel === 'objectives') positionControls();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosition, 400);
  });
}

function fitWindow(panel) {
  const win = wins[panel];
  if (!win) return;
  win.webContents.setZoomFactor(config.get('scale'));
  place(panel);
  if (panel === 'objectives') positionControls();
}

const fitAll = () => PANELS.forEach(fitWindow);

// Empty boxes are hidden in display mode; move and notes mode show all three.
function syncVisibility() {
  for (const p of PANELS) {
    const w = wins[p];
    if (!w) continue;
    // Display mode: also hide while some other app is in front (optional, see hideWhenUnfocused).
    const focusOk = !config.get('hideWhenUnfocused') || gameFocused;
    const show = mode !== 'display' || (!box[p].empty && focusOk);
    if (show && !w.isVisible()) { w.setAlwaysOnTop(true, 'screen-saver'); w.showInactive(); }
    else if (!show && w.isVisible()) w.hide();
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

// Each box is anchored by its bottom-left corner: when its content gets taller or shorter it
// grows or shrinks upward and the bottom edge stays put. Only the screen edges move it, and it
// returns to the saved anchor as soon as there is room again (the anchor is never overwritten
// by a clamp, only by the user dragging).
function anchorOf(panel, height) {
  const pos = config.get('boxes')[panel];
  if (Number.isFinite(pos.bottom)) return pos;
  // Older configs stored the top edge. Convert once the real height is known, so the box does not jump.
  if (!box[panel].measured) return { x: pos.x, bottom: pos.y + height };
  config.setBox(panel, pos.x, pos.y + height);
  return config.get('boxes')[panel];
}

function place(panel) {
  const win = wins[panel];
  if (!win) return;
  const s = config.get('scale');
  const width = Math.round(BASE_WIDTH * s);
  const height = Math.max(40, Math.round(box[panel].height * s));
  const a = anchorOf(panel, height);
  const want = { x: a.x, y: a.bottom - height, width, height };
  const p = clampToDisplay(want, screen.getDisplayMatching(want));
  const b = win.getBounds();
  if (b.x === p.x && b.y === p.y && b.width === width && b.height === height) return;
  box[panel].applied = { x: p.x, y: p.y };
  win.setBounds({ x: p.x, y: p.y, width, height }); // one call, so there is no flicker
}

const keepOnScreen = place;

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
  controlsWin.on('closed', () => { controlsWin = null; });
  // It is shown once the page reports its height (see 'controls-height').
}

function hideControls() {
  if (controlsWin) controlsWin.close();
  controlsWin = null;
}

// Below the overlay; above it when there is no room underneath.
function positionControls() {
  const win = wins.objectives; // the controls sit under the objectives box
  if (!win || !controlsWin) return;
  const b = win.getBounds();
  const [cw, ch] = controlsWin.getSize();
  const d = screen.getDisplayMatching(b).bounds;
  let y = b.y + b.height + CONTROLS_GAP;
  if (y + ch > d.y + d.height) y = b.y - ch - CONTROLS_GAP;
  if (y < d.y) y = d.y + d.height - ch; // neither fits: overlap the bottom edge
  const x = Math.min(Math.max(b.x, d.x), Math.max(d.x, d.x + d.width - cw));
  controlsWin.setPosition(Math.round(x), Math.round(y));
}

function sendControlsState() {
  if (controlsWin) controlsWin.webContents.send('controls-state', { opacity: config.get('opacity'), scale: config.get('scale') });
}

function setMode(next) {
  mode = next;
  const interactive = mode !== 'display';
  for (const w of allWins()) {
    w.setFocusable(interactive);
    w.setIgnoreMouseEvents(!interactive, { forward: true });
  }
  broadcast('mode', mode);
  syncVisibility();
  if (interactive && wins.objectives) wins.objectives.focus();
  if (mode === 'move') showControls(); else hideControls();
  rebuildTrayMenu();
}

const toggleNotes = () => setMode(mode === 'notes' ? 'display' : 'notes');
const toggleMove = () => setMode(mode === 'move' ? 'display' : 'move');

// ---------- zone tracking ----------

function zonePayload() {
  const info = current ? zoneDb.lookup(current.areaId, current.name) : null;
  const name = current ? (info && info.name) || current.name : null;
  const entry = name ? notes.get(name) : null;
  const player = config.get('playerLevel');
  const xp = current && player && current.level != null
    ? { player, mult: xpMultiplier(player, current.level) } : null;
  return { current, info, custom: entry ? entry.boxes : null, xp };
}

function pushZone() {
  broadcast('zone', zonePayload());
}

function applyEvent(ev) {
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

async function chooseLogFile() {
  const res = await dialog.showOpenDialog({
    title: 'Select Path of Exile 2 Client.txt (inside the game folder, logs)',
    properties: ['openFile'],
    filters: [{ name: 'Client.txt', extensions: ['txt'] }],
  });
  if (res.canceled || !res.filePaths[0]) return;
  config.set('logPath', res.filePaths[0]);
  await startTailing();
}

async function startTailing() {
  if (tailer) { tailer.stop(); tailer = null; }

  const logPath = findLogPath();
  if (!logPath) {
    setStatus({ ok: false, text: 'Client.txt not found. Use the tray menu: Choose Client.txt.' });
    return;
  }

  // Restore the zone you are currently in from recent history.
  try {
    const parser = new ZoneParser();
    for (const line of await readTailLines(logPath)) {
      const ev = parser.feed(line);
      if (ev && ev.type !== 'levelup') applyEvent(ev); // old level-ups must not fill in name and level
    }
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
    { label: 'Choose Client.txt…', click: chooseLogFile },
    { label: 'Reload zone data', click: () => { zoneDb.load(); pushZone(); } },
    { label: 'Open data folder', click: () => require('electron').shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('PoE 2 Zone Overlay');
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
  fitWindow(p);
});

ipcMain.on('content-height', (e, h, empty) => {
  const p = panelOf(e);
  if (!p || typeof h !== 'number' || !isFinite(h)) return;
  box[p].height = Math.ceil(h);
  box[p].measured = true;
  box[p].empty = empty === true;
  fitWindow(p);
  syncVisibility();
});

// The zone picker lives in the objectives box; all three editors follow its choice.
ipcMain.on('edit-zone', (_e, name) => {
  if (typeof name === 'string' && name.trim()) broadcast('edit-zone', name);
});
// ----- move-mode controls window -----

const fromControls = (e) => !!controlsWin && e.sender === controlsWin.webContents;

ipcMain.on('controls-ready', (e) => { if (fromControls(e)) sendControlsState(); });

ipcMain.on('controls-height', (e, h) => {
  if (!fromControls(e) || typeof h !== 'number' || !isFinite(h)) return;
  controlsWin.setContentSize(CONTROLS_WIDTH, Math.max(30, Math.ceil(h)));
  positionControls();
  if (!controlsWin.isVisible()) controlsWin.showInactive();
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
  if (settingsWin) { settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 400, height: 380, title: 'Settings', autoHideMenuBar: true, resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => {
    settingsWin = null;
    if (hotkeysSuspended) { hotkeysSuspended = false; registerHotkeys(config.get('hotkeys')); }
  });
}

// While a new key is being captured the app's own global hotkeys are off, so pressing a
// current hotkey is captured instead of triggering it.
ipcMain.on('hotkeys-suspend', (e, on) => {
  if (!settingsWin || e.sender !== settingsWin.webContents) return;
  hotkeysSuspended = on === true;
  if (hotkeysSuspended) globalShortcut.unregisterAll();
  else registerHotkeys(config.get('hotkeys'));
});

ipcMain.handle('settings-get', () => config.get('hotkeys'));

ipcMain.handle('character-get', () => ({
  name: config.get('characterName') || '',
  level: config.get('playerLevel') || null,
}));

// `character` and `level` are null when the user did not touch that field.
ipcMain.handle('settings-save', async (_e, hk, character, level) => {
  if (!hk || !hk.notes || !hk.move) return { ok: false, error: 'Set both hotkeys.' };
  if (hk.notes === hk.move) return { ok: false, error: 'Hotkeys must be different.' };
  const old = config.get('hotkeys');
  if (!registerHotkeys(hk)) {
    registerHotkeys(old);
    return { ok: false, error: 'Invalid key, or already used by another app.' };
  }
  config.set('hotkeys', hk);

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
  config = new Config(app.getPath('userData'));
  notes = new NotesStore(app.getPath('userData'));
  zoneDb = new ZoneDb([
    path.join(__dirname, 'data', 'zones.json'),
    path.join(app.getPath('userData'), 'zones.user.json'), // optional overrides
  ]);

  PANELS.forEach(createWindow);
  createTray();

  // `screen` can only be used once the app is ready.
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, () => { PANELS.forEach(keepOnScreen); positionControls(); });
  }

  registerHotkeys(config.get('hotkeys'));

  startFocusWatch();
  await startTailing();
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); if (watcher) watcher.stop(); });

app.on('window-all-closed', () => app.quit());
