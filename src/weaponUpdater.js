'use strict';
const fs = require('fs');
const path = require('path');
const { fmt } = require('./weapons');

// Rebuilds weapon_bases.csv and caster_bases.csv from poe2db.tw (a port of update_weapon_bases.ahk).
// Nothing is written unless every page parsed, and the old files are kept as *.bak.

const BASE_URL = 'https://poe2db.tw/';
const PAGES = ['One_Hand_Axes', 'Two_Hand_Axes', 'Bows', 'Claws', 'Crossbows', 'Daggers', 'Flails',
  'One_Hand_Maces', 'Two_Hand_Maces', 'Quarterstaves', 'Spears',
  'One_Hand_Swords', 'Two_Hand_Swords', 'Talismans'];
const CASTER_PAGES = ['Sceptres', 'Wands', 'Staves']; // level + granted skill only
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function download(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// Every base item on a class page starts with its item image, followed by the name and stat lines.
// Unique items live in a /Uniques/ folder and are skipped.
const ICON = /\/2DItems\/(?:Weapons\/(?:OneHandWeapons|TwoHandWeapons)|Offhand)\/[^/"\s]+\/(?!Uniques\/)[^"\s>]+\.(?:webp|png)/gi;

function cleanSeg(seg) {
  return seg
    .replace(/^[^>]*>/, '')                                   // rest of the <img> tag
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?:a|span|b|i|em|strong)\b[^>]*>/gi, '')    // inline tags: join the text
    .replace(/<[^>]*>/g, '\n')                                // other tags: line break
    .replace(/&nbsp;/g, ' ').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

const lines = (seg) => cleanSeg(seg).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const badName = (n) => !n || n.includes(':') || n.length > 60;

function parseBlock(seg) {
  const [name, ...rest] = lines(seg);
  let aps = '';
  let crit = '';
  let lvl = 1;
  let dmin = 0;
  let dmax = 0;
  let haveDmg = false;
  for (const line of rest) {
    let m = /^(?:Physical|Elemental|Fire|Cold|Lightning|Chaos) Damage:\s*(\d+(?:\.\d+)?)\s*[-\u2013\u2014]\s*(\d+(?:\.\d+)?)/i.exec(line);
    if (m) { dmin += Number(m[1]); dmax += Number(m[2]); haveDmg = true; continue; }
    if ((m = /^Critical Hit Chance:\s*(\d+(?:\.\d+)?)/i.exec(line))) crit = m[1];
    else if ((m = /^Attacks per Second:\s*(\d+(?:\.\d+)?)/i.exec(line))) aps = m[1];
    else if ((m = /^Requires:\s*Level\s*(\d+)/i.exec(line))) lvl = m[1];
  }
  if (badName(name) || !haveDmg || aps === '') return null;
  return { name, lvl, dmin: fmt(dmin, 2), dmax: fmt(dmax, 2), aps, crit };
}

// name, "Requires: Level N", "Grants Skill: [Level N] X"
function parseCasterBlock(seg) {
  const [name, ...rest] = lines(seg);
  let skill = '';
  let lvl = 1;
  for (const line of rest) {
    let m = /^Requires:\s*Level\s*(\d+)/i.exec(line);
    if (m) { lvl = m[1]; continue; }
    if (!skill && (m = /^Grants Skill:\s*(?:Level\s*(?:\(\d+\s*[-\u2013]\s*\d+\)|\d+)\s*)?(.+)$/i.exec(line))) skill = m[1].trim();
  }
  if (badName(name) || !skill) return null;
  return { name, lvl, skill };
}

/** Rows for one page: [class, name, level, dmin, dmax, aps, crit] or, for casters, [class, name, level, skill]. */
function parsePage(html, page, isCaster = false) {
  const hits = [...html.matchAll(ICON)].map((m) => ({ start: m.index, len: m[0].length }));
  if (!hits.length) return [];

  // Base items end where the "Modifier weight" note begins.
  const end = /modifier weight/gi;
  end.lastIndex = hits[0].start;
  const endPos = (end.exec(html) || { index: html.length }).index;

  const cls = page.replace(/_/g, ' ');
  const rows = [];
  hits.forEach((h, i) => {
    if (h.start >= endPos) return;
    const segEnd = i + 1 < hits.length && hits[i + 1].start < endPos ? hits[i + 1].start : endPos;
    const seg = html.slice(h.start + h.len, segEnd);
    if (isCaster) {
      const b = parseCasterBlock(seg);
      if (b) rows.push([cls, b.name, b.lvl, b.skill]);
    } else {
      const b = parseBlock(seg);
      if (b) rows.push([cls, b.name, b.lvl, b.dmin, b.dmax, b.aps, b.crit]);
    }
  });
  return rows;
}

const today = () => new Date().toISOString().slice(0, 10);

function writeCsv(file, header, rows) {
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, header + rows.map((r) => r.join(',')).join('\n') + '\n', 'utf8');
}

/**
 * Downloads every page and, only if all of them parsed, writes the two CSV files into `dir`.
 * Returns { ok, report, weapons, casters }.
 */
async function updateBases(dir, onProgress = () => {}) {
  const weapons = [];
  const casters = [];
  let report = '';
  let failed = false;

  const jobs = [...PAGES.map((p) => [p, false]), ...CASTER_PAGES.map((p) => [p, true])];
  for (let i = 0; i < jobs.length; i++) {
    const [page, isCaster] = jobs[i];
    onProgress(`Downloading ${page} (${i + 1}/${jobs.length})…`);
    try {
      const rows = parsePage(await download(BASE_URL + page), page, isCaster);
      if (!rows.length) throw new Error('0 bases found (page layout changed?)');
      (isCaster ? casters : weapons).push(...rows);
      const counts = new Map();
      for (const r of rows) counts.set(r[0], (counts.get(r[0]) || 0) + 1);
      for (const [cls, n] of counts) report += `${cls}: ${n} bases\n`;
    } catch (err) {
      report += `${page}: FAILED - ${err.message}\n`;
      failed = true;
    }
  }
  if (failed) return { ok: false, report: report + '\nNo files were changed.', weapons: 0, casters: 0 };

  fs.mkdirSync(dir, { recursive: true });
  const stamp = `# Generated from poe2db.tw on ${today()}\n`;
  writeCsv(path.join(dir, 'weapon_bases.csv'),
    `# Weapon base data\n${stamp}# Format: Class,Base,Level,DmgMin,DmgMax,APS,Crit\n# Base stats before mods/quality. Non-physical base damage is included in the totals.\nClass,Base,Level,DmgMin,DmgMax,APS,Crit\n`, weapons);
  writeCsv(path.join(dir, 'caster_bases.csv'),
    `# Caster weapon base data\n${stamp}# Format: Class,Base,Level,Skill\nClass,Base,Level,Skill\n`, casters);
  return { ok: true, report, weapons: weapons.length, casters: casters.length };
}

module.exports = { updateBases, parsePage };
