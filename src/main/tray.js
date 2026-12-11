// The tray icon and its menu, and the update check it can start.
const path = require('path');
const { app, dialog, Menu, nativeImage, Notification, shell, Tray } = require('electron');
const ctx = require('./ctx');
const updates = require('../updater');
const boxes = require('./boxes');
const controls = require('./controlsWindow');
const mode = require('./mode');
const settings = require('./settingsWindow');
const tracking = require('./tracking');

const ICON_PATH = path.join(ctx.ROOT, 'assets', 'tray.png');
let tray = null;

// The update entry changes with the update state: check, downloading, or a ready-to-install button.
function updateItems() {
  const s = updates.getState();
  if (s.phase === 'ready') return [{ label: `Install update ${s.version} and restart`, click: () => updates.installNow() }];
  if (s.phase === 'downloading') return [{ label: `Downloading update ${s.version}…`, enabled: false }];
  if (s.phase === 'checking') return [{ label: 'Checking for update…', enabled: false }];
  return [{ label: 'Check for update…', click: () => runUpdateCheck(true) }];
}

function rebuildMenu() {
  if (!tray) return;
  const pending = updates.getState().phase === 'ready';
  tray.setToolTip(pending
    ? `Dormant PoE Leveling Overlay: update ${updates.getState().version} ready (installs when you close the overlay)`
    : 'Dormant PoE Leveling Overlay');
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(pending ? [...updateItems(), { type: 'separator' }] : []),
    { label: ctx.mode === 'notes' ? 'Finish editing notes' : 'Edit zone notes', click: mode.toggleNotes },
    { label: ctx.mode === 'move' ? 'Lock position' : 'Move and resize', click: mode.toggleMove },
    { label: 'Hide when PoE 2 is not focused', type: 'checkbox', checked: !!ctx.config.get('hideWhenUnfocused'),
      click: (item) => { ctx.config.set('hideWhenUnfocused', item.checked); boxes.syncVisibility(); } },
    { type: 'separator' },
    { label: 'Settings…', click: settings.open },
    { label: 'Reset box positions', click: () => { ctx.config.resetBoxes(); boxes.layoutAll(); controls.position(); } },
    { label: 'Reload zone data', click: () => { ctx.zoneDb.load(); tracking.pushZone(); } },
    ...(pending ? [] : updateItems()),
    { label: 'Update weapon bases…', click: () => ctx.weaponTools.updateBases() },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: pending ? 'Quit and install update' : 'Quit', click: () => app.quit() }, // quitting installs a pending update
  ]));
}

function create() {
  tray = new Tray(nativeImage.createFromPath(ICON_PATH));
  rebuildMenu();
  updates.events.on('change', rebuildMenu); // the menu and tooltip follow the update state
}

// The update is downloaded in the background without the user going anywhere. manual = true: the user
// asked, so always answer. Otherwise (startup, periodic) stay quiet: a notification when an update is ready.
async function runUpdateCheck(manual) {
  const r = await updates.checkAndDownload({
    onFound: (version) => {
      if (manual && Notification.isSupported()) {
        new Notification({ title: 'Update found', body: `Downloading version ${version} in the background.` }).show();
      }
    },
  });
  if (r.state === 'downloaded' && !manual) {
    if (Notification.isSupported()) {
      new Notification({
        title: 'Update ready',
        body: `Version ${r.version} installs when you close the overlay, and the overlay restarts. You can also use "Install update" in the tray menu.`,
      }).show();
    }
  } else if (r.state === 'downloaded') {
    const { response } = await dialog.showMessageBox({
      type: 'info', title: 'Update ready', buttons: ['Restart and install', 'Later'], defaultId: 0, cancelId: 1,
      message: `Version ${r.version} has been downloaded.`,
      detail: 'Install it now, or choose Later: closing the overlay installs it and starts it again.',
    });
    if (response === 0) updates.installNow();
  } else if (manual && r.state === 'none') {
    await dialog.showMessageBox({ type: 'info', title: 'Check for update', message: 'You are up to date.', detail: `Version ${r.current} is the latest release.` });
  } else if (manual && r.state === 'unsupported') {
    await dialog.showMessageBox({ type: 'info', title: 'Check for update', message: 'Updates only work in the installed version.', detail: 'This copy is running from source (npm start).' });
  } else if (manual && r.state === 'error') {
    await dialog.showMessageBox({ type: 'warning', title: 'Check for update', message: 'Could not check for updates.', detail: r.error });
  }
}

Object.assign(exports, { create, rebuildMenu, runUpdateCheck });
