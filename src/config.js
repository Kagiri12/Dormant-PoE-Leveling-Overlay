const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  logPath: null,
  docks: {},           // { above: { to: below, gap } } boxes left touching stay touching
  boxes: {},           // only boxes you moved: { x, bottom } of the bottom-left corner; the rest are stacked
  scale: 1,
  opacity: 0.9,
  hotkeys: { notes: 'F7', move: 'F8', damage: 'Alt+R', bases: 'Alt+T' },
  playerLevel: null,   // last level seen for your character
  characterName: '',   // empty = accept any level-up line (fine when playing solo)
  profiles: [],        // extra note profiles: [{ id, name }]; "default" always exists and is not listed
  activeProfile: 'default',
  hideWhenUnfocused: true,
  recentColors: [], // text colors picked in edit mode, newest first
  showPlayerLevel: false, // objective box reads "52 | Zone lvl 53"
  gameTitle: 'Path of Exile 2', // exact window title of the game
};

class Config {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.isFirstRun = !fs.existsSync(this.file); // no settings file yet: the app has never been started here
    this.data = { ...DEFAULTS };
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (_) { /* first run */ }

    // Migrate older configs: "toggle" (show/hide) became "notes", "edit" (move mode) became "move".
    const hk = this.data.hotkeys || {};
    this.data.hotkeys = {
      notes: hk.notes || hk.toggle || DEFAULTS.hotkeys.notes,
      move: hk.move || hk.edit || DEFAULTS.hotkeys.move,
      damage: hk.damage || DEFAULTS.hotkeys.damage,
      bases: hk.bases || DEFAULTS.hotkeys.bases,
    };

    // Layout v2: boxes are anchored by their bottom-left corner and unmoved ones are stacked by default.
    // Positions saved by older versions meant something else, so they are cleared once.
    const saved = this.data.boxes || {};
    this.data.boxes = {};
    if (this.data.layoutVersion === 2) {
      for (const k of ['objectives', 'optional', 'notes']) {
        const o = saved[k];
        if (o && Number.isFinite(o.x) && Number.isFinite(o.bottom)) this.data.boxes[k] = { x: o.x, bottom: o.bottom };
      }
    } else {
      this.data.layoutVersion = 2;
      this.save();
    }

    const docks = this.data.docks || {};
    this.data.docks = {};
    for (const [a, d] of Object.entries(docks)) {
      if (this.data.boxes[a] && d && this.data.boxes[d.to] && a !== d.to) {
        this.data.docks[a] = { to: d.to, gap: Number.isFinite(d.gap) ? d.gap : 0 };
      }
    }
  }
  get(key) { return this.data[key]; }
  setBox(name, x, bottom) { // bottom-left corner of the box
    this.data.boxes[name] = { x, bottom };
    this.save();
  }
  setDock(above, below, gap = 0) {
    this.data.docks[above] = { to: below, gap };
    this.save();
  }
  removeDock(above) {
    if (!this.data.docks[above]) return;
    delete this.data.docks[above];
    this.save();
  }
  resetBoxes() { // back to the default stack
    this.data.boxes = {};
    this.data.docks = {};
    this.save();
  }
  // persist=false updates memory only (used while a slider is being dragged); call save() afterwards.
  set(key, value, persist = true) {
    this.data[key] = value;
    if (persist) this.save();
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error('Could not save config:', err.message);
    }
  }
}

module.exports = { Config };
