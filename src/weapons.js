'use strict';
const fs = require('fs');
const path = require('path');

// ---------- helpers ----------

// 12.0 -> "12", 12.50 -> "12.5"
const fmt = (x, dec = 1) => String(Number(Number(x).toFixed(dec)));
const isNum = (s) => s !== '' && s != null && Number.isFinite(Number(s));

const msg = (text) => ({ kind: 'message', text });

// ---------- item text ----------

const DMG_LINE = /^(Physical|Elemental|Fire|Cold|Lightning|Chaos) Damage:\s*(.*)$/;
const RANGE = /(\d+(?:\.\d+)?)\s*[-\u2013]\s*(\d+(?:\.\d+)?)/g;

/** Item class and the name/base-type block above the first "-----" line. */
function parseHeader(text) {
  let itemClass = '';
  let header = '';
  let inHeader = true;
  for (const line of text.split(/\r?\n/)) {
    const m = /^Item Class:\s*(.+)$/.exec(line);
    if (m) itemClass = m[1].trim();
    else if (/^-{4,}/.test(line)) inHeader = false;
    else if (inHeader) header += line + '\n';
  }
  return { itemClass, header };
}

// ---------- damage breakdown ----------

/** Damage model for the hovered weapon, or null when the item is not a weapon (stay silent). */
function buildDamage(text) {
  const parsed = [];
  const runes = [];
  let aps = 0;
  for (const line of text.split(/\r?\n/)) {
    let m = DMG_LINE.exec(line);
    if (m) {
      let min = 0;
      let max = 0;
      for (const r of m[2].matchAll(RANGE)) { min += Number(r[1]); max += Number(r[2]); }
      parsed.push({ type: m[1], min, max });
      continue;
    }
    m = /^Attacks per Second:\s*(\d+(?:\.\d+)?)/.exec(line);
    if (m) { aps = Number(m[1]); continue; }
    if (/Adds .+Damage.*\(rune\)/i.test(line)) runes.push(line.trim());
  }

  const min = parsed.reduce((s, p) => s + p.min, 0);
  const max = parsed.reduce((s, p) => s + p.max, 0);
  if (!max) return null;
  const avg = (min + max) / 2;

  const share = { Physical: 0, Elemental: 0, Chaos: 0 };
  const rows = parsed.map((p) => {
    const pAvg = (p.min + p.max) / 2;
    share[p.type === 'Physical' ? 'Physical' : p.type === 'Chaos' ? 'Chaos' : 'Elemental'] += pAvg;
    return { type: p.type, range: `${fmt(p.min)}-${fmt(p.max)}`, pct: `${fmt((pAvg / avg) * 100, 0)}%` };
  });

  // The Physical / Elemental / Chaos split only adds something when there is more than one line.
  const groups = rows.length > 1
    ? Object.entries(share).filter(([, v]) => v > 0).map(([type, v]) => ({ type, pct: `${fmt((v / avg) * 100, 0)}%` }))
    : [];

  return {
    kind: 'damage', title: 'Damage', rows, groups,
    min: fmt(min), avg: fmt(avg), max: fmt(max),
    dps: aps ? fmt(avg * aps) : '', aps: aps ? fmt(aps, 2) : '',
    runes,
  };
}

// ---------- base lists ----------

const weaponRow = (b, hovered) => {
  const avg = (b.pmin + b.pmax) / 2;
  return {
    name: b.name, hovered,
    lvl: String(b.lvl),
    crit: isNum(b.crit) ? `${fmt(b.crit, 1)}%` : '-',
    dps: fmt(avg * b.aps, 1), min: fmt(b.pmin, 1), max: fmt(b.pmax, 1), avg: fmt(avg, 1), aps: fmt(b.aps, 2),
  };
};

function weaponBasesModel(itemClass, header, bases) {
  const sorted = [...bases].sort((a, b) => a.lvl - b.lvl || (a.pmin + a.pmax) - (b.pmin + b.pmax));
  // Hovered base = the longest base name found in the item's header.
  const h = header.toLowerCase();
  let hovered = '';
  for (const b of sorted) if (h.includes(b.name.toLowerCase()) && b.name.length > hovered.length) hovered = b.name;
  return {
    kind: 'weaponBases', title: itemClass,
    rows: sorted.map((b) => weaponRow(b, b.name === hovered)),
    foot: 'Base stats, before mods and quality',
  };
}

function casterBasesModel(itemClass, header, text, bases) {
  const sorted = [...bases].sort((a, b) => a.lvl - b.lvl || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const h = header.toLowerCase();
  const t = text.toLowerCase();

  // Several bases can share a name (Shrine Sceptre): then the granted skill must appear in the item text too.
  const nameHits = new Map();
  for (const b of sorted) if (h.includes(b.name.toLowerCase())) nameHits.set(b.name, (nameHits.get(b.name) || 0) + 1);
  let hov = -1;
  sorted.forEach((b, i) => {
    if (!nameHits.has(b.name)) return;
    if (nameHits.get(b.name) !== 1 && !t.includes(b.skill.toLowerCase())) return;
    if (hov < 0 || b.name.length > sorted[hov].name.length) hov = i;
  });

  return {
    kind: 'casterBases', title: itemClass,
    rows: sorted.map((b, i) => ({ name: b.name, hovered: i === hov, lvl: String(b.lvl), skill: b.skill })),
    foot: 'Implicit skill',
  };
}

/** Base list for the hovered item's class. `data` comes from loadData(). */
function buildBases(text, data) {
  const { itemClass, header } = parseHeader(text);
  if (!itemClass) return msg("Couldn't find an Item Class on this item");
  const key = itemClass.toLowerCase();
  if (data.casters.has(key)) return casterBasesModel(itemClass, header, text, data.casters.get(key));
  if (!data.weapons.has(key)) return msg(`No base data for '${itemClass}'`);
  return weaponBasesModel(itemClass, header, data.weapons.get(key));
}

// ---------- CSV data ----------

function* csvRows(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of raw.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l[0] === '#') continue;
    yield l.split(',').map((s) => s.trim());
  }
}

const push = (map, cls, row) => {
  const k = cls.toLowerCase();
  if (!map.has(k)) map.set(k, []);
  map.get(k).push(row);
};

// Class,Base,Level,DmgMin,DmgMax,APS[,Crit]
function loadWeaponBases(file) {
  const map = new Map();
  for (const f of csvRows(file)) {
    if (f.length < 6 || !isNum(f[2])) continue; // also skips the header row
    push(map, f[0], { name: f[1], lvl: Number(f[2]), pmin: Number(f[3]), pmax: Number(f[4]), aps: Number(f[5]), crit: f[6] || '' });
  }
  return map;
}

// Class,Base,Level,Skill
function loadCasterBases(file) {
  const map = new Map();
  for (const f of csvRows(file)) {
    if (f.length < 4 || !isNum(f[2])) continue;
    push(map, f[0], { name: f[1], lvl: Number(f[2]), skill: f[3] });
  }
  return map;
}

// The generator writes "... from poe2db.tw on YYYY-MM-DD" in the header.
function fileDate(file) {
  try {
    const head = fs.readFileSync(file, 'utf8').slice(0, 600);
    const m = /on (\d{4}-\d{2}-\d{2})/.exec(head);
    return m ? m[1] : '';
  } catch (_) { return ''; }
}

// A file the user generated (userDir) wins over the bundled one unless the bundled one is newer,
// so an app update with fresher data is not hidden by an old download.
function pick(name, userDir, bundledDir) {
  const u = path.join(userDir, name);
  const b = path.join(bundledDir, name);
  const ue = fs.existsSync(u);
  const be = fs.existsSync(b);
  if (ue && be) return fileDate(u) >= fileDate(b) ? u : b;
  return ue ? u : be ? b : null;
}

function loadData(userDir, bundledDir) {
  const w = pick('weapon_bases.csv', userDir, bundledDir);
  const c = pick('caster_bases.csv', userDir, bundledDir);
  return {
    weapons: w ? loadWeaponBases(w) : new Map(),
    casters: c ? loadCasterBases(c) : new Map(),
    files: { weapons: w, casters: c },
  };
}

module.exports = { fmt, parseHeader, buildDamage, buildBases, loadData, loadWeaponBases, loadCasterBases };
