const { app } = require('electron');

let configured = false;
let busy = null;       // the check in progress, so two clicks do not start two downloads
let downloaded = null; // version that is already downloaded and waiting to be installed

function updater() {
  const { autoUpdater } = require('electron-updater');
  if (!configured) {
    configured = true;
    autoUpdater.autoDownload = true;        // download in the background as soon as a newer release exists
    autoUpdater.autoInstallOnAppQuit = true; // and install silently when the app is closed
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
  }
  return autoUpdater;
}

/**
 * Looks for a newer GitHub release and downloads it in the background.
 * onFound(version) is called as soon as a newer version is found, before the download finishes.
 * Resolves to one of:
 *   { state: 'unsupported' }              running from source (npm start), nothing to update
 *   { state: 'none', current }            already on the latest release
 *   { state: 'downloaded', version }      ready: installNow() restarts into it, or it installs when the app quits
 *   { state: 'error', error }
 */
function checkAndDownload({ onFound } = {}) {
  if (busy) return busy;
  busy = (async () => {
    if (!app.isPackaged) return { state: 'unsupported' };
    if (downloaded) return { state: 'downloaded', version: downloaded };
    try {
      const u = updater();
      const r = await u.checkForUpdates();
      if (!r || !r.isUpdateAvailable) return { state: 'none', current: app.getVersion() };
      const version = r.updateInfo.version;
      if (onFound) onFound(version);
      if (r.downloadPromise) await r.downloadPromise;
      downloaded = version;
      return { state: 'downloaded', version };
    } catch (err) {
      return { state: 'error', error: 'Could not check for updates. Check your internet connection.' };
    }
  })().finally(() => { busy = null; });
  return busy;
}

// Closes the app, runs the installer without showing any installer screens, and starts the app again.
function installNow() {
  updater().quitAndInstall(true, true);
}

module.exports = { checkAndDownload, installNow };
