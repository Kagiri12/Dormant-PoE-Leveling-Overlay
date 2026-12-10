// The tray icon and its menu, and the update check it can start.
const path = require('path');
const { app, dialog, Menu, nativeImage, Notification, shell, Tray } = require('electron');
const ctx = require('./ctx');
const { checkAndDownload, installNow } = require('../updater');
const boxes = require('./boxes');
const controls = require('./controlsWindow');
const mode = require('./mode');
const settings = require('./settingsWindow');
const tracking = require('./tracking');

const ICON_PATH = path.join(ctx.ROOT, 'assets', 'tray.png');
let tray = null;

function rebuildMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: ctx.mode === 'notes' ? 'Finish editing notes' : 'Edit zone notes', click: mode.toggleNotes },
    { label: ctx.mode === 'move' ? 'Lock position' : 'Move and resize', click: mode.toggleMove },
    { label: 'Hide when PoE 2 is not focused', type: 'checkbox', checked: !!ctx.config.get('hideWhenUnfocused'),
      click: (item) => { ctx.config.set('hideWhenUnfocused', item.checked); boxes.syncVisibility(); } },
    { type: 'separator' },
    { label: 'Settings…', click: settings.open },
    { label: 'Reset box positions', click: () => { ctx.config.resetBoxes(); boxes.layoutAll(); controls.position(); } },
    { label: 'Reload zone data', click: () => { ctx.zoneDb.load(); tracking.pushZone(); } },
    { label: 'Check for update…', click: () => runUpdateCheck(true) },
    { label: 'Update weapon bases…', click: () => ctx.weaponTools.updateBases() },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function create() {
  tray = new Tray(nativeImage.createFromPath(ICON_PATH));
  tray.setToolTip('Dormant PoE Leveling Overlay');
  rebuildMenu();
}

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

Object.assign(exports, { create, rebuildMenu, runUpdateCheck });
