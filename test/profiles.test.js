const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { NotesStore } = require('../src/notesStore');
const { ProfileManager } = require('../src/profiles');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-'));
const cfg = { data: { profiles: [], activeProfile: 'default' }, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };

const notes = new NotesStore(dir);
notes.set('Clearfell', 'objectives', '<p>default notes</p>');
const pm = new ProfileManager(cfg, notes);

assert.strictEqual(pm.active().name, 'Default');
assert.strictEqual(pm.rename('default', 'x').ok, false);
assert.strictEqual(pm.remove('default').ok, false);

// copy the current profile
const a = pm.create('  Speed   run ', true);
assert.ok(a.ok);
assert.strictEqual(pm.active().name, 'Speed run');
assert.strictEqual(notes.get('Clearfell').boxes.objectives, '<p>default notes</p>');
notes.set('Clearfell', 'objectives', '<p>speedrun</p>'); // must not touch Default

// blank profile
const b = pm.create('Blank', false);
assert.ok(b.ok);
assert.strictEqual(notes.get('Clearfell'), null);

// names: empty, duplicate (any case), "default"
assert.strictEqual(pm.create('', true).ok, false);
assert.strictEqual(pm.create('speed RUN', true).ok, false);
assert.strictEqual(pm.create('Default', true).ok, false);
assert.strictEqual(pm.rename(b.id, 'speed run').ok, false);
assert.strictEqual(pm.rename(b.id, 'Blank').ok, true); // own name is fine

// switching loads the right file
assert.ok(pm.select('default').ok);
assert.strictEqual(notes.get('Clearfell').boxes.objectives, '<p>default notes</p>');
assert.ok(pm.select(a.id).ok);
assert.strictEqual(notes.get('Clearfell').boxes.objectives, '<p>speedrun</p>');

// deleting the active profile falls back to Default and removes its file
const file = path.join(dir, `notes.profile.${a.id}.json`);
assert.ok(fs.existsSync(file));
assert.ok(pm.remove(a.id).ok);
assert.ok(!fs.existsSync(file));
assert.strictEqual(pm.active().id, 'default');
assert.strictEqual(pm.list().length, 2);

// bad config is cleaned, and an unknown active profile falls back to Default
cfg.data.profiles = [{ id: '../evil', name: 'x' }, { id: b.id, name: 'Blank' }, { id: b.id, name: 'dup' }, null];
cfg.data.activeProfile = 'gone';
const pm2 = new ProfileManager(cfg, new NotesStore(dir));
assert.deepStrictEqual(pm2.list().map((p) => p.id), ['default', b.id]);
assert.strictEqual(pm2.activeId(), 'default');

// reorder: default is not part of it, unknown ids are ignored, unmentioned ones go last
const c = pm2.create('C', false).id;
const d = pm2.create('D', false).id;
assert.deepStrictEqual(pm2.list().map((p) => p.name), ['Default', 'Blank', 'C', 'D']);
assert.ok(pm2.reorder([d, 'default', 'nope', c]).ok);
assert.deepStrictEqual(pm2.list().map((p) => p.name), ['Default', 'D', 'C', 'Blank']);
assert.strictEqual(pm2.reorder('x').ok, false);

// export / import into the current profile
pm2.select('default');
pm2.notes.set('Clearfell', 'objectives', '<p>to share</p>');
const exported = JSON.stringify(pm2.exportData());
pm2.select(d);
assert.strictEqual(pm2.notes.get('Clearfell'), null);
const r = pm2.importData(exported);
assert.ok(r.ok && r.count === 1);
assert.strictEqual(pm2.notes.get('Clearfell').boxes.objectives, '<p>to share</p>');
assert.strictEqual(new NotesStore(dir, `notes.profile.${d}.json`).get('Clearfell').boxes.objectives, '<p>to share</p>'); // saved to disk
assert.strictEqual(pm2.importData('nonsense').ok, false);
assert.strictEqual(pm2.importData('{"type":"other"}').ok, false);
const hostile = JSON.stringify({ type: 'profile-notes', notes: {
  a: { name: 'Zone A', boxes: { objectives: 'ok', evil: 'x', optional: 5 } },
  b: { name: '', boxes: { objectives: 'no name' } },
  c: 'junk', d: { name: 'Zone D', boxes: { notes: 'x'.repeat(30000) } },
} });
assert.ok(pm2.importData(hostile).ok);
assert.deepStrictEqual(Object.keys(pm2.notes.data), ['zone a']);
assert.deepStrictEqual(pm2.notes.get('Zone A').boxes, { objectives: 'ok' });

console.log('profiles ok');
