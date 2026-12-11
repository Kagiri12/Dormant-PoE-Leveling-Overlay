// Following the game's log: which zone you are in, what to show for it, and the zone notes ipc.
const fs = require('fs');
const path = require('path');
const { dialog, ipcMain } = require('electron');
const ctx = require('./ctx');
const { LogTailer, readTailLines } = require('../logTailer');
const { ZoneParser } = require('../parser');
const { xpMultiplier } = require('../xp');
const { MAX_HTML } = require('../notesStore');
const boxes = require('./boxes');
const settings = require('./settingsWindow');

const MENU_DELAY = 1000; // ms to wait before hiding on the character selection screen
const LOG_CANDIDATES = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  'C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
  'C:\\Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
  'D:\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  'D:\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
];

let tailer = null;
let menuTimer = null;

// ---------- zone payload ----------

function zonePayload() {
  const info = ctx.current ? ctx.zoneDb.lookup(ctx.current.areaId, ctx.current.name) : null;
  const name = ctx.current ? (info && info.name) || ctx.current.name : null;
  const entry = name ? ctx.notes.get(name) : null;
  const player = ctx.config.get('playerLevel');
  const xp = ctx.current && player && ctx.current.level != null
    ? { player, mult: xpMultiplier(player, ctx.current.level) } : null;
  return { current: ctx.current, info, custom: entry ? entry.boxes : null, xp, showPlayerLevel: !!ctx.config.get('showPlayerLevel') };
}

const pushZone = () => ctx.broadcast('zone', zonePayload());

function setStatus(s) {
  ctx.status = s;
  ctx.broadcast('status', ctx.status);
}

// ---------- log events ----------

function applyEvent(ev) {
  if (ev.type === 'menu') {
    if (!ctx.inMenu && !menuTimer) {
      menuTimer = setTimeout(() => { menuTimer = null; ctx.inMenu = true; boxes.syncVisibility(); }, MENU_DELAY);
    }
    return;
  }
  if (ev.type === 'generating' || ev.type === 'entered') {
    clearTimeout(menuTimer);
    menuTimer = null;
    if (ctx.inMenu) { ctx.inMenu = false; boxes.syncVisibility(); }
  }
  if (ev.type === 'generating') {
    ctx.current = { areaId: ev.areaId, level: ev.level, name: null };
  } else if (ev.type === 'entered' && ctx.current && ctx.current.name === null) {
    ctx.current.name = ev.name;
  } else if (ev.type === 'levelup') {
    // Every level-up line carries both name and level: keep both in step with the latest one.
    if (ctx.config.get('characterName') !== ev.name) ctx.config.set('characterName', ev.name);
    if (ctx.config.get('playerLevel') !== ev.level) ctx.config.set('playerLevel', ev.level);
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
  const saved = ctx.config.get('logPath');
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
  ctx.config.set('logPath', res.filePaths[0]);
  await startTailing();
}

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
    ctx.inMenu = menu;
    if (menu) boxes.syncVisibility();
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

// ---------- ipc ----------

ipcMain.handle('logpath-get', () => ({ path: findLogPath() }));
ipcMain.handle('logpath-browse', async () => {
  await chooseLogFile(settings.window());
  return { path: findLogPath() };
});

ipcMain.handle('zones-list', () => ctx.zoneDb.list());

// Everything the editor needs for one zone: bundled data plus the user's saved notes (or null).
ipcMain.handle('zone-get', (_e, name) => {
  if (typeof name !== 'string' || !name.trim()) return null;
  const info = ctx.zoneDb.lookup(null, name);
  const canonical = info ? info.name : name;
  const entry = ctx.notes.get(canonical);
  return { name: canonical, info, custom: entry ? entry.boxes : null };
});

ipcMain.handle('notes-save', (_e, name, boxName, html) => {
  if (typeof name !== 'string' || !name.trim() || !ctx.PANELS.includes(boxName) || typeof html !== 'string') return { ok: false };
  if (html.length > MAX_HTML) return { ok: false, error: 'Notes too long.' };
  const ok = ctx.notes.set(name, boxName, html);
  if (ok) pushZone();
  return { ok };
});

ipcMain.handle('notes-reset', (_e, name, boxName) => {
  if (typeof name !== 'string' || !name.trim() || !ctx.PANELS.includes(boxName)) return { ok: false };
  const ok = ctx.notes.delete(name, boxName);
  if (ok) pushZone();
  return { ok };
});

Object.assign(exports, { zonePayload, pushZone, startTailing, levelFromHistory });
