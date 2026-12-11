const { EventEmitter } = require('events');
const { app } = require('electron');

const events = new EventEmitter(); // 'change' (state) whenever the update state changes
let configured = false;
let busy = null;        // the check in progress, so two clicks do not start two downloads
let installing = false; // the app is already closing to install, so quit must not start it twice
let state = { phase: 'idle', version: null };

// phase: 'idle' (nothing pending) | 'checking' | 'downloading' (version known) | 'ready' (downloaded, waiting to be installed)
function setState(phase, version = null) {
  state = { phase, version };
  events.emit('change', state);
}

function updater() {
  const { autoUpdater } = require('electron-updater');
  if (!configured) {
    configured = true;
    autoUpdater.autoDownload = true;         // download in the background as soon as a newer release exists
    autoUpdater.autoInstallOnAppQuit = true; // fallback: installs silently if the quit hook below cannot run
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
    if (state.phase === 'ready') return { state: 'downloaded', version: state.version };
    try {
      setState('checking');
      const r = await updater().checkForUpdates();
      if (!r || !r.isUpdateAvailable) {
        setState('idle');
        return { state: 'none', current: app.getVersion() };
      }
      const version = r.updateInfo.version;
      setState('downloading', version);
      if (onFound) onFound(version);
      if (r.downloadPromise) await r.downloadPromise;
      setState('ready', version);
      return { state: 'downloaded', version };
    } catch (err) {
      setState('idle');
      return { state: 'error', error: 'Could not check for updates. Check your internet connection.' };
    }
  })().finally(() => { busy = null; });
  return busy;
}

// Closes the app, runs the installer without showing any installer screens, and starts the app again.
function installNow() {
  installing = true;
  updater().quitAndInstall(true, true);
}

// True when closing the app should install the downloaded update (and restart the app afterwards).
const shouldInstallOnQuit = () => app.isPackaged && state.phase === 'ready' && !installing;

const getState = () => state;

module.exports = { events, getState, checkAndDownload, installNow, shouldInstallOnQuit };
