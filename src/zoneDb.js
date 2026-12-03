const fs = require('fs');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/^the\s+/, '');

/**
 * Zone data lookup. Later files override earlier ones, so a user file in the
 * app's data folder can fix or extend the bundled data without rebuilding.
 * Match order: internal area id (e.g. "G1_1"), then display name.
 */
class ZoneDb {
  constructor(files) {
    this.files = files;
    this.load();
  }

  load() {
    this.byId = new Map();
    this.byName = new Map();
    for (const file of this.files) {
      if (!fs.existsSync(file)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const zone of data.zones || []) {
          for (const id of zone.ids || []) this.byId.set(id, zone);
          for (const n of [zone.name, ...(zone.aliases || [])]) if (n) this.byName.set(norm(n), zone);
        }
      } catch (err) {
        console.error(`Could not read zone data ${file}:`, err.message);
      }
    }
  }

  lookup(areaId, name) {
    return (areaId && this.byId.get(areaId)) || (name && this.byName.get(norm(name))) || null;
  }

  /** Every known zone once, in file order: [{ name, act }]. Used by the zone picker. */
  list() {
    const seen = new Set();
    const out = [];
    for (const zone of this.byName.values()) {
      if (seen.has(zone)) continue;
      seen.add(zone);
      out.push({ name: zone.name, act: zone.act === undefined ? null : zone.act });
    }
    return out;
  }
}

module.exports = { ZoneDb, norm };
