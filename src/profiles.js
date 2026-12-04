const fs = require('fs');
const path = require('path');
const { NotesStore } = require('./notesStore');

const DEFAULT_ID = 'default';
const MAX_NAME = 24;
const ID_RE = /^[a-z0-9]{6,20}$/;

/**
 * Profiles are separate sets of zone notes. "Default" always exists, cannot be renamed or
 * deleted, and keeps using notes.user.json, so notes saved before profiles existed stay in it.
 * Every other profile has its own file, notes.profile.<id>.json. The list and the active profile
 * are stored in config.json (profiles, activeProfile).
 */
class ProfileManager {
  constructor(config, notes) {
    this.config = config;
    this.notes = notes;

    // Drop anything in config.json that is not a usable profile.
    const seen = new Set([DEFAULT_ID]);
    const clean = [];
    for (const p of Array.isArray(config.get('profiles')) ? config.get('profiles') : []) {
      if (!p || typeof p.id !== 'string' || !ID_RE.test(p.id) || seen.has(p.id)) continue;
      const name = ProfileManager.cleanName(p.name);
      if (!name) continue;
      seen.add(p.id);
      clean.push({ id: p.id, name });
    }
    if (JSON.stringify(clean) !== JSON.stringify(config.get('profiles'))) config.set('profiles', clean);
    if (!this.has(config.get('activeProfile'))) config.set('activeProfile', DEFAULT_ID);

    this.notes.open(this.fileFor(this.activeId()));
  }

  static cleanName(name) {
    // eslint-disable-next-line no-control-regex
    return String(name == null ? '' : name).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  }

  fileFor(id) { return id === DEFAULT_ID ? 'notes.user.json' : `notes.profile.${id}.json`; }
  activeId() { return this.config.get('activeProfile') || DEFAULT_ID; }
  has(id) { return id === DEFAULT_ID || this.config.get('profiles').some((p) => p.id === id); }

  list() {
    return [{ id: DEFAULT_ID, name: 'Default', locked: true }, ...this.config.get('profiles')];
  }

  get(id) { return this.list().find((p) => p.id === id) || null; }
  active() { return this.get(this.activeId()); }

  // { ok: true, name } or { ok: false, error }
  checkName(raw, exceptId) {
    const name = ProfileManager.cleanName(raw);
    if (!name) return { ok: false, error: 'Enter a name.' };
    const taken = this.list().some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase());
    if (taken) return { ok: false, error: 'That name is already used.' };
    return { ok: true, name };
  }

  select(id) {
    if (!this.has(id)) return { ok: false, error: 'Profile not found.' };
    if (id !== this.activeId()) {
      this.notes.open(this.fileFor(id));
      this.config.set('activeProfile', id);
    }
    return { ok: true };
  }

  // Makes a new profile and switches to it. copy = start from the notes of the current profile.
  create(rawName, copy) {
    const v = this.checkName(rawName);
    if (!v.ok) return v;
    let id;
    do { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); } while (this.has(id) || !ID_RE.test(id));
    if (copy && !this.notes.saveCopyAs(this.fileFor(id))) return { ok: false, error: 'Could not copy the notes.' };
    this.config.set('profiles', [...this.config.get('profiles'), { id, name: v.name }]);
    this.select(id);
    return { ok: true, id };
  }

  rename(id, rawName) {
    if (id === DEFAULT_ID) return { ok: false, error: 'The default profile cannot be renamed.' };
    if (!this.has(id)) return { ok: false, error: 'Profile not found.' };
    const v = this.checkName(rawName, id);
    if (!v.ok) return v;
    this.config.set('profiles', this.config.get('profiles').map((p) => (p.id === id ? { id, name: v.name } : p)));
    return { ok: true };
  }

  // ids = the new order of the non-default profiles. Default always stays first.
  reorder(ids) {
    if (!Array.isArray(ids)) return { ok: false, error: 'Bad order.' };
    const byId = new Map(this.config.get('profiles').map((p) => [p.id, p]));
    const next = [];
    for (const id of ids) {
      if (byId.has(id)) { next.push(byId.get(id)); byId.delete(id); }
    }
    next.push(...byId.values()); // anything not mentioned keeps its place at the end
    this.config.set('profiles', next);
    return { ok: true };
  }

  exportData() {
    return {
      app: 'dormant-poe-leveling-overlay', type: 'profile-notes', version: 1,
      name: this.active().name, exported: new Date().toISOString(), notes: this.notes.data,
    };
  }

  // Replaces the notes of the current profile with the contents of an exported file (text).
  importData(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (_) { return { ok: false, error: 'That file is not valid JSON.' }; }
    if (!obj || obj.type !== 'profile-notes' || !obj.notes) return { ok: false, error: 'That is not an exported profile.' };
    const clean = NotesStore.clean(obj.notes);
    if (!clean) return { ok: false, error: 'That file has no usable notes.' };
    if (!this.notes.replaceAll(clean)) return { ok: false, error: 'Could not save the notes.' };
    return { ok: true, count: Object.keys(clean).length };
  }

  remove(id) {
    if (id === DEFAULT_ID) return { ok: false, error: 'The default profile cannot be deleted.' };
    if (!this.has(id)) return { ok: false, error: 'Profile not found.' };
    if (id === this.activeId()) this.select(DEFAULT_ID);
    this.config.set('profiles', this.config.get('profiles').filter((p) => p.id !== id));
    try { fs.rmSync(path.join(this.notes.dir, this.fileFor(id)), { force: true }); } catch (_) { /* leftover file is harmless */ }
    return { ok: true };
  }
}

module.exports = { ProfileManager, DEFAULT_ID, MAX_NAME };
