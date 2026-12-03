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
  constructor(dir) {
    this.file = path.join(dir, 'notes.user.json');
    this.data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object') this.data = parsed;
    } catch (_) { /* first run, or unreadable: start empty */ }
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
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file); // atomic-ish: never leaves a half-written file
      return true;
    } catch (err) {
      console.error('Could not save notes:', err.message);
      return false;
    }
  }
}

module.exports = { NotesStore, MAX_HTML, BOXES };
