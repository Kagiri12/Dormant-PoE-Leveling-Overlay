const $ = (id) => document.getElementById(id);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// cells: strings or [text, class]. A leading "r:" in the class makes the cell right-aligned.
function addRow(table, cells, cls) {
  const tr = el('tr', cls);
  for (const c of cells) {
    const [text, k = ''] = Array.isArray(c) ? c : [c];
    tr.appendChild(el('td', k.replace(/^r:/, 'r ').trim(), text));
  }
  table.appendChild(tr);
  return tr;
}

const gap = (table, span) => {
  const tr = el('tr', 'gap');
  const td = el('td');
  td.colSpan = span;
  tr.appendChild(td);
  table.appendChild(tr);
};

function renderDamage(m) {
  const t = el('table');
  for (const r of m.rows) {
    const c = `t-${r.type.toLowerCase()}`;
    addRow(t, [[r.type, c], [r.range, `r:${c}`], [r.pct, `r:${c}`]]);
  }
  if (m.groups.length) {
    gap(t, 3);
    for (const g of m.groups) addRow(t, [[g.type, `t-${g.type.toLowerCase()}`], '', [g.pct, `r:t-${g.type.toLowerCase()}`]]);
  }
  gap(t, 3);
  addRow(t, [['Min', 'c-min'], [m.min, 'r:c-min']]);
  addRow(t, [['Avg', 'c-avg'], [m.avg, 'r:c-avg']]);
  addRow(t, [['Max', 'c-max'], [m.max, 'r:c-max']]);
  if (m.dps) addRow(t, [['DPS', 'c-dps'], [m.dps, 'r:c-dps'], [`${m.aps} APS`, 'r:dim']], 'sub');
  if (m.runes.length) {
    gap(t, 3);
    const tr = addRow(t, [['Rune mods detected:', 'warn']]);
    tr.firstChild.colSpan = 3;
    for (const n of m.runes) {
      const row = addRow(t, [[n, 'dim']]);
      row.firstChild.colSpan = 3;
    }
  }
  return t;
}

const WEAPON_COLS = [['lvl', 'Lvl'], ['crit', 'Crit'], ['dps', 'DPS'], ['min', 'Min'], ['max', 'Max'], ['avg', 'Avg'], ['aps', 'APS']];

function head(t, labels) {
  const tr = el('tr');
  labels.forEach(([label, right]) => tr.appendChild(el('th', right ? 'r' : '', label)));
  t.appendChild(tr);
}

function renderWeaponBases(m) {
  const t = el('table');
  head(t, [['', false], ['Base', false], ...WEAPON_COLS.map(([, h]) => [h, true])]);
  for (const r of m.rows) {
    addRow(t, [[r.hovered ? '\u25B8' : '', 'mark'], r.name, ...WEAPON_COLS.map(([k]) => [r[k], `r:c-${k}`])], r.hovered ? 'hov' : '');
  }
  return t;
}

function renderCasterBases(m) {
  const t = el('table');
  head(t, [['', false], ['Base', false], ['Lvl', true], ['Skill', false]]);
  for (const r of m.rows) {
    addRow(t, [[r.hovered ? '\u25B8' : '', 'mark'], r.name, [r.lvl, 'r:c-lvl'], r.skill], r.hovered ? 'hov' : '');
  }
  return t;
}

function render(m) {
  const content = $('content');
  content.textContent = '';
  $('title').textContent = m.title || '';
  $('foot').textContent = m.foot || '';
  if (m.kind === 'message') content.appendChild(el('p', 'msg', m.text));
  else if (m.kind === 'damage') content.appendChild(renderDamage(m));
  else if (m.kind === 'weaponBases') content.appendChild(renderWeaponBases(m));
  else if (m.kind === 'casterBases') content.appendChild(renderCasterBases(m));
}

window.weapon.onModel((m) => {
  render(m);
  const p = $('panel');
  window.weapon.size(p.offsetWidth, p.offsetHeight); // reading the size forces layout first
});
