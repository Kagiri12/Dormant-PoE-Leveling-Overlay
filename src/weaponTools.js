'use strict';
const { BrowserWindow, ipcMain, screen, clipboard, dialog, Notification } = require('electron');
const { InputHelper, specToVks } = require('./inputHelper');
const { loadData, buildDamage, buildBases } = require('./weapons');
const { updateBases } = require('./weaponUpdater');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KINDS = ['damage', 'bases'];
const CURSOR_OFFSET = 20;

/**
 * Hold a key combo while hovering an item in the game: the item is copied (Ctrl+C), and a small panel
 * next to the cursor shows its damage breakdown or the list of bases for its class. Releasing the keys
 * closes it again.
 */
class WeaponTools {
  /** opts: { config, userDir, bundledDir, preload, page, isGameActive } */
  constructor(opts) {
    Object.assign(this, opts);
    this.helper = null;
    this.win = null;
    this.data = { weapons: new Map(), casters: new Map() };
    this.kind = null;     // which panel is wanted right now (null = none)
    this.token = 0;       // bumped whenever the wanted panel changes, so late results are dropped
    this.cursor = null;
    this.updating = false;
    this.reportedError = false;

    // The page reports its size once it has rendered a model; only then is the window shown.
    ipcMain.on('weapon-size', (e, w, h) => {
      if (!this.win || e.sender !== this.win.webContents || !this.kind) return;
      if (!Number.isFinite(w) || !Number.isFinite(h)) return;
      this._place(w, h);
    });
  }

  static validKeys(hk) { return KINDS.every((k) => specToVks(hk && hk[k])); }

  start() {
    if (this.helper) return;
    this.reloadData();
    this._createWindow();
    this.helper = new InputHelper();
    this.helper.on('down', (k) => this._onDown(k));
    this.helper.on('up', (k) => this._onUp(k));
    this.helper.on('error', (err) => {
      console.error('Weapon tools:', err.message);
      if (!this.reportedError) { // once per start, so a crash loop cannot flood the screen
        this.reportedError = true;
        dialog.showErrorBox('Weapon tools could not start', err.message);
      }
    });
    this.helper.start();
    this.setKeys(this.config.get('hotkeys'));
  }

  stop() {
    this._cancel();
    if (this.helper) { this.helper.stop(); this.helper = null; }
    if (this.win) { this.win.destroy(); this.win = null; }
  }

  /** Hands the keyboard focus back to the game window (the process with this id). */
  focusGame(pid) {
    if (this.helper) this.helper.focusWindow(pid);
  }

  /** hk = { damage: 'Alt+R', bases: 'Alt+T', ... } */
  setKeys(hk) {
    if (!this.helper) return;
    for (const k of KINDS) {
      const vks = specToVks(hk[k]);
      if (vks) this.helper.bind(k, vks);
    }
  }

  reloadData() {
    try {
      this.data = loadData(this.userDir, this.bundledDir);
    } catch (err) {
      console.error('Could not load weapon data:', err.message);
    }
  }

  /** The game lost focus: drop whatever is showing. */
  gameFocusChanged() { if (!this.isGameActive()) this._cancel(); }

  async updateBases() {
    if (this.updating) return;
    this.updating = true;
    try {
      if (Notification.isSupported()) new Notification({ title: 'Weapon bases', body: 'Downloading from poe2db.tw…' }).show();
      const r = await updateBases(this.userDir);
      if (r.ok) {
        this.reloadData();
        await dialog.showMessageBox({
          type: 'info', title: 'Weapon bases', message: `Updated ${r.weapons} weapon bases and ${r.casters} caster bases.`, detail: r.report,
        });
      } else {
        await dialog.showMessageBox({ type: 'warning', title: 'Weapon bases', message: 'The update failed, nothing was changed.', detail: r.report });
      }
    } finally {
      this.updating = false;
    }
  }

  // ---------- window ----------

  _createWindow() {
    this.win = new BrowserWindow({
      width: 400, height: 300,
      transparent: true, frame: false, resizable: false, focusable: false,
      skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
      webPreferences: {
        preload: this.preload,
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false, // it is hidden most of the time but must render the moment a model arrives
      },
    });
    this.win.setAlwaysOnTop(true, 'screen-saver');
    this.win.setIgnoreMouseEvents(true);
    this.win.loadFile(this.page);
    this.win.on('closed', () => { this.win = null; });
  }

  // Next to the cursor, flipped or pushed so it stays on the screen.
  _place(w, h) {
    const z = this.config.get('scale');
    this.win.webContents.setZoomFactor(z);
    const cw = Math.ceil(w * z);
    const ch = Math.ceil(h * z);
    this.win.setContentSize(cw, ch);

    const c = this.cursor || screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(c).workArea;
    let x = c.x + CURSOR_OFFSET;
    let y = c.y + CURSOR_OFFSET;
    if (x + cw > d.x + d.width) x = c.x - cw - CURSOR_OFFSET;
    if (y + ch > d.y + d.height) y = d.y + d.height - ch;
    this.win.setPosition(Math.max(x, d.x), Math.max(y, d.y));
    this.win.showInactive();
  }

  _cancel() {
    this.token++;
    this.kind = null;
    if (this.win && this.win.isVisible()) this.win.hide();
  }

  // ---------- hold to show ----------

  // Never let an error escape as an unhandled rejection.
  _onDown(kind) {
    this._handleDown(kind).catch((err) => console.error('Weapon tools:', err));
  }

  async _handleDown(kind) {
    if (!this.isGameActive() || !this.win) return;
    const token = ++this.token;
    this.kind = kind;
    this.cursor = screen.getCursorScreenPoint();

    const text = await this._grabItemText();
    if (token !== this.token) return; // released or switched while copying

    let model = null;
    try {
      if (kind === 'damage') model = buildDamage(text);
      else model = text ? buildBases(text, this.data) : { kind: 'message', text: 'Nothing copied. Hover an item first.' };
    } catch (err) {
      console.error('Weapon tools:', err);
    }
    if (!model) return; // not a weapon: stay silent
    this.win.webContents.send('weapon-model', model);
  }

  _onUp(kind) {
    if (kind === this.kind) this._cancel();
  }

  // Copies the hovered item and puts the previous clipboard back afterwards.
  async _grabItemText() {
    // Only use the clipboard readers this Electron version has; a missing one must never stop the copy.
    const read = (...names) => {
      for (const n of names) {
        if (typeof clipboard[n] !== 'function') continue;
        try { return clipboard[n](); } catch (_) { /* try the next name */ }
      }
      return '';
    };
    const prev = { text: read('readText'), html: read('readHTML', 'readHtml'), rtf: read('readRTF', 'readRtf'), image: read('readImage') };
    clipboard.clear();
    let text = '';
    try {
      await this.helper.copy();
      const end = Date.now() + 600;
      while (Date.now() < end) {
        text = clipboard.readText();
        if (text) break;
        await sleep(20);
      }
    } finally {
      const keep = {};
      if (prev.text) keep.text = prev.text;
      if (prev.html) keep.html = prev.html;
      if (prev.rtf) keep.rtf = prev.rtf;
      if (prev.image && typeof prev.image.isEmpty === 'function' && !prev.image.isEmpty()) keep.image = prev.image;
      if (Object.keys(keep).length) clipboard.write(keep);
      else clipboard.clear();
    }
    return text;
  }
}

module.exports = { WeaponTools };
