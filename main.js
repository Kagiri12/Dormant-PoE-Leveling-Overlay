// Dormant PoE Leveling Overlay: app lifecycle. The work is split into modules under src/main/.
const path = require('path');
const { app, dialog, globalShortcut, screen } = require('electron');

const { Config } = require('./src/config');
const { NotesStore } = require('./src/notesStore');
const { ProfileManager } = require('./src/profiles');
const { WeaponTools } = require('./src/weaponTools');
const { ZoneDb } = require('./src/zoneDb');

const updates = require('./src/updater');
const ctx = require('./src/main/ctx');
const boxes = require('./src/main/boxes');
const focus = require('./src/main/focus');
const mode = require('./src/main/mode');
const settings = require('./src/main/settingsWindow');
const tracking = require('./src/main/tracking');
const tray = require('./src/main/tray');

const UPDATE_CHECK_MS = 60 * 60 * 1000; // how often to look for a new release

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// Gives the taskbar our own identity instead of the generic Electron one (matches build.appId).
if (process.platform === 'win32') app.setAppUserModelId('com.kagiri12.dormant-poe-leveling-overlay');

app.whenReady().then(async () => {
  if (!gotLock) { // a second copy: do not start anything, but say why nothing appeared
    dialog.showMessageBoxSync({ type: 'info', title: 'Already running', message: 'The overlay is already running. Look for its icon in the system tray.' });
    return;
  }
  const userDir = app.getPath('userData');
  ctx.config = new Config(userDir);
  ctx.notes = new NotesStore(userDir);
  ctx.profiles = new ProfileManager(ctx.config, ctx.notes); // opens the active profile's notes file
  ctx.weaponTools = new WeaponTools({
    config: ctx.config, isGameActive: () => ctx.poeFocused,
    userDir, bundledDir: path.join(ctx.ROOT, 'data'),
    preload: path.join(ctx.ROOT, 'preload-weapon.js'), page: path.join(ctx.ROOT, 'renderer', 'weapon.html'),
  });
  ctx.zoneDb = new ZoneDb([
    path.join(ctx.ROOT, 'data', 'zones.json'),
    path.join(userDir, 'zones.user.json'), // optional overrides
  ]);

  ctx.PANELS.forEach(boxes.createWindow);
  tray.create();

  // `screen` can only be used once the app is ready.
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, () => boxes.layoutAll());
  }

  mode.registerHotkeys(ctx.config.get('hotkeys'));

  focus.start();
  ctx.weaponTools.start();
  await tracking.startTailing();

  // First launch after install: open the settings window so the hotkeys and character can be set up.
  // (The settings file is written on this first start, so this only ever happens once.)
  if (ctx.config.isFirstRun) settings.open();

  // Updates always download in the background: a check at startup, then every hour.
  tray.runUpdateCheck(false);
  setInterval(() => tray.runUpdateCheck(false), UPDATE_CHECK_MS).unref();
});

// Closing the overlay with an update waiting installs it and starts the overlay again.
app.on('before-quit', (e) => {
  if (!updates.shouldInstallOnQuit()) return;
  e.preventDefault();
  updates.installNow();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  focus.stop();
  if (ctx.weaponTools) ctx.weaponTools.stop();
});

app.on('window-all-closed', () => app.quit());
