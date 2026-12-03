const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  logPath: null,
  boxes: {
    objectives: { x: 20, y: 200 },
    optional: { x: 390, y: 200 },
    notes: { x: 760, y: 200 },
  },
  scale: 1,
  opacity: 0.9,
  hotkeys: { notes: 'F7', move: 'F8' },
  playerLevel: null,   // last level seen for your character
  characterName: '',   // empty = accept any level-up line (fine when playing solo)
  hideWhenUnfocused: true,
  gameTitle: 'Path of Exile 2', // exact window title of the game
};

class Config {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = { ...DEFAULTS };
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (_) { /* first run */ }

    // Migrate older configs: "toggle" (show/hide) became "notes", "edit" (move mode) became "move".
    const hk = this.data.hotkeys || {};
    this.data.hotkeys = {
      notes: hk.notes || hk.toggle || DEFAULTS.hotkeys.notes,
      move: hk.move || hk.edit || DEFAULTS.hotkeys.move,
    };
    
    // Migrate the old single x/y: the objectives box takes it, the others sit beside it.
    const old = this.data.boxes === DEFAULTS.boxes ? {} : (this.data.boxes || {});
    const bx = Number.isFinite(this.data.x) ? this.data.x : DEFAULTS.boxes.objectives.x;
    const by = Number.isFinite(this.data.y) ? this.data.y : DEFAULTS.boxes.objectives.y;
    const fallback = {
      objectives: { x: bx, y: by }, optional: { x: bx + 370, y: by }, notes: { x: bx + 740, y: by },
    };
    this.data.boxes = {};
    for (const k of Object.keys(fallback)) {
      const o = old[k];
      if (o && Number.isFinite(o.x) && Number.isFinite(o.bottom)) this.data.boxes[k] = { x: o.x, bottom: o.bottom };
      else if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) this.data.boxes[k] = { x: o.x, y: o.y }; // old: top edge
      else this.data.boxes[k] = fallback[k];
    }
  }
  get(key) { return this.data[key]; }
  // persist=false updates memory only (used while a slider is being dragged); call save() afterwards.
    setBox(name, x, bottom) { // bottom-left corner of the box
    this.data.boxes[name] = { x, bottom };
    this.save();
  }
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
