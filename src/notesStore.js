const fs = require('fs');
const path = require('path');
const { norm } = require('./zoneDb');

const MAX_HTML = 20000; // characters per box
const BOXES = ['objectives', 'optional', 'notes'];

/**
 * The user's own zone notes, kept in userData/notes.user.json so app updates
 * never overwrite them. Keyed by normalized zone name:
 *   { "clearfell": { "name": "Clearfell", "html": "<ul>...</ul>", "updated": "..." } }
 */
class NotesStore {
  constructor(dir, fileName = 'notes.user.json') {
    this.dir = dir;
    this.open(fileName);
  }

  // Switch to another notes file (a profile). Missing or unreadable files start empty.
  open(fileName) {
    this.file = path.join(this.dir, fileName);
    this.data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object') this.data = parsed;
    } catch (_) { /* first run, or unreadable: start empty */ }
  }

  // Cleans notes that came from outside (an imported file): keeps only known boxes holding text, with limits.
  static clean(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const out = {};
    let n = 0;
    for (const e of Object.values(data)) {
      if (!e || typeof e !== 'object' || typeof e.name !== 'string') continue;
      const name = e.name.trim().slice(0, 100);
      if (!name) continue;
      const src = e.boxes && typeof e.boxes === 'object' ? e.boxes : (typeof e.html === 'string' ? { objectives: e.html } : {});
      const boxes = {};
      for (const b of BOXES) if (typeof src[b] === 'string' && src[b].length <= MAX_HTML) boxes[b] = src[b];
      if (!Object.keys(boxes).length) continue;
      out[norm(name)] = { name, boxes, updated: typeof e.updated === 'string' ? e.updated.slice(0, 40) : new Date().toISOString() };
      if (++n >= 5000) break;
    }
    return out;
  }

  replaceAll(data) {
    this.data = data;
    return this.save();
  }

  // Write the current notes to another file without switching to it (used to copy a profile).
  saveCopyAs(fileName) {
    return this.write(path.join(this.dir, fileName), this.data);
  }

  get(name) {
    const e = this.data[norm(name)];
    if (!e) return null;
    if (e.boxes) return e;
    // Older single-box entry: its text replaced the whole display, so it becomes the objectives box.
    return { ...e, boxes: { objectives: e.html || '', optional: '', notes: '' } };
  }

  set(name, box, html) {
    if (!BOXES.includes(box) || typeof html !== 'string' || html.length > MAX_HTML) return false;
    const prev = this.get(name);
    this.data[norm(name)] = { name, boxes: { ...(prev ? prev.boxes : {}), [box]: html }, updated: new Date().toISOString() };
    return this.save();
  }

  delete(name, box) {
    const prev = this.get(name);
    if (prev) {
      const boxes = { ...prev.boxes };
      delete boxes[box];
      if (Object.keys(boxes).length) this.data[norm(name)] = { name: prev.name, boxes, updated: new Date().toISOString() };
      else delete this.data[norm(name)];
    }
    return this.save();
  }

  save() {
    return this.write(this.file, this.data);
  }

  write(file, data) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, file); // atomic-ish: never leaves a half-written file
      return true;
    } catch (err) {
      console.error('Could not save notes:', err.message);
      return false;
    }
  }
}

module.exports = { NotesStore, MAX_HTML, BOXES };
