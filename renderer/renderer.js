const $ = (id) => document.getElementById(id);

const PANEL = new URLSearchParams(location.search).get('panel') || 'objectives'; // which box this window is
const TITLES = { objectives: '', optional: 'Optional', notes: 'Notes' };
document.body.dataset.panel = PANEL;
$('boxTitle').textContent = TITLES[PANEL] || '';

const state = {
  empty: false,
  mode: 'display',
  current: null,      // zone you are in, from the log
  info: null,         // bundled data for that zone
  zones: [],          // picker contents
  editing: null,      // zone name open in the editor
  hasCustom: false,   // editing zone has saved user notes
  dirty: false,
  saveTimer: null,
  loadSeq: 0,
  range: null,        // last selection inside the editor
  profile: null,      // id of the active profile
};

// ---------- display mode ----------

function item(text) {
  const li = document.createElement('li');
  li.textContent = text;
  return li;
}

function fill(list, entries) {
  list.replaceChildren(...(entries || []).map(item));
}

const blank = (html) => !String(html || '').replace(/<[^>]*>/g, '').trim();

// What this box shows: the user's own text ({ html }) or the bundled data ({ items } / { text }).
function boxContent(current, info, custom) {
  if (custom && typeof custom[PANEL] === 'string') return { html: custom[PANEL], items: [], text: '' };
  if (PANEL === 'objectives') {
    if (!info) {
      const loading = !current.name;
      return { html: null, text: '', items: loading ? [] : [`No data for this zone yet (id: ${current.areaId || 'unknown'}). Add your own in notes edit mode.`] };
    }
    return { html: null, items: info.objectives || [], text: '' };
  }
  if (!info) return { html: null, items: [], text: '' };
  if (PANEL === 'optional') return { html: null, items: info.optional || [], text: '' };
  const text = [info.notes, info.verified === false ? 'Placeholder data. Verify in game.' : ''].filter(Boolean).join(' ');
  return { html: null, items: [], text };
}

function addMeta(text, cls) {
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = text;
  $('meta').appendChild(span);
}

function render({ current, info, custom, xp }) {
  state.current = current;
  state.info = info;

  $('meta').replaceChildren();
  if (current && current.level != null) {
    addMeta(`Zone lvl ${current.level}`, 'lvl');
    if (xp) {
      const loss = Math.round((1 - xp.mult) * 100);
      if (loss > 0) addMeta(`XP -${loss}%`, 'lvl over');
      else addMeta('XP', 'lvl good'); // no penalty
    }
  }
  $('zone').textContent = current ? (info && info.name) || current.name || '' : 'Waiting for a zone';
  fill($('items'), []);
  $('notes').hidden = true;
  $('custom').hidden = true;

  const c = current ? boxContent(current, info, custom) : { html: null, items: [], text: '' };
  const empty = c.html !== null ? blank(c.html) : !c.items.length && !c.text;
  state.empty = PANEL !== 'objectives' && empty; // the objectives box always stays: it carries the zone name

  if (c.html !== null) {
    $('custom').innerHTML = window.sanitizeHtml(c.html);
    window.applySizes($('custom'));
    $('custom').hidden = empty;
  } else {
    fill($('items'), c.items);
    $('notes').textContent = c.text;
    $('notes').hidden = !c.text;
  }
  document.body.classList.toggle('empty', state.empty);
  report();
}

// ---------- notes editor ----------

const rich = $('rich');
const search = $('zoneSearch');
const list = $('zoneList');
let shown = [];
let activeIdx = -1;

const fold = (s) => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
const actLabel = (act) => (act === null || act === undefined ? '' : typeof act === 'number' ? `Act ${act}` : String(act));

// Default content as editable HTML, so the user starts from what the overlay already shows.
function defaultHtml(info) {
  if (!info) return '';
  const box = document.createElement('div');
  if (PANEL === 'notes') {
    if (info.notes) {
      const p = document.createElement('p');
      p.textContent = info.notes;
      box.appendChild(p);
    }
  } else {
    const entries = PANEL === 'objectives' ? info.objectives : info.optional;
    if (entries && entries.length) {
      const ul = document.createElement('ul');
      for (const text of entries) ul.appendChild(item(text));
      box.appendChild(ul);
    }
  }
  return box.innerHTML;
}

function setRich(html) {
  rich.innerHTML = window.sanitizeHtml(html);
    window.applySizes(rich);
  state.dirty = false;
}

async function flushSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  if (!state.dirty || !state.editing) return;
  state.dirty = false;
  const html = window.sanitizeHtml(rich.innerHTML);
  const res = await window.overlay.saveNotes(state.editing, PANEL, html);
  if (res && res.ok) {
    state.hasCustom = true;
    $('resetZone').hidden = false;
  }
}

async function loadZone(name) {
  await flushSave();
  const seq = ++state.loadSeq;
  state.editing = name || null;
  search.value = name || '';

  if (!name) {
    rich.contentEditable = 'false';
    rich.dataset.placeholder = 'Choose a zone above to edit its notes.';
    setRich('');
    $('resetZone').hidden = true;
    return;
  }

  const z = await window.overlay.getZone(name);
  if (seq !== state.loadSeq || !z) return; // a newer pick won
  state.editing = z.name;
  search.value = z.name;
    const own = z.custom && typeof z.custom[PANEL] === 'string' ? z.custom[PANEL] : null;
  state.hasCustom = own !== null;
  rich.contentEditable = 'true';
  rich.dataset.placeholder = 'Nothing here yet. Type your notes.';
  setRich(own !== null ? own : defaultHtml(z.info));
  $('resetZone').hidden = !state.hasCustom;
}

async function enterNotes() {
  document.execCommand('styleWithCSS', false, false); // colors become <font color>, not inline styles (CSP)
  const zones = await window.overlay.listZones();
  const cur = state.current;
  const curName = cur ? (state.info && state.info.name) || cur.name : null;
  state.zones = zones.slice();
  if (curName && !state.info) state.zones.unshift({ name: curName, act: null }); // zone with no bundled data
  await loadZone(curName);
  if (PANEL === 'objectives' && rich.isContentEditable) {
    rich.focus();
    const sel = getSelection();
    sel.selectAllChildren(rich);
    sel.collapseToEnd();
  }
}

async function leaveNotes() {
  closeList();
  await flushSave();
  state.range = null;
}

// ----- zone combobox -----

function setActive(i) {
  activeIdx = i;
  [...list.children].forEach((li, idx) => li.classList.toggle('active', idx === i));
  const el = list.children[i];
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function openList(filter) {
  const q = fold(filter);
  shown = state.zones.filter((z) => !q || fold(z.name).includes(q));
  if (!shown.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No zones match';
    list.replaceChildren(li);
  } else {
    list.replaceChildren(...shown.map((z, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.dataset.idx = String(i);
      const name = document.createElement('span');
      name.textContent = z.name;
      const act = document.createElement('small');
      act.textContent = actLabel(z.act);
      li.append(name, act);
      return li;
    }));
  }
  list.hidden = false;
  search.setAttribute('aria-expanded', 'true');
  setActive(shown.length ? 0 : -1);
}

function closeList() {
  list.hidden = true;
  search.setAttribute('aria-expanded', 'false');
  activeIdx = -1;
}

function pick(zone) {
  closeList();
  if (!zone) return;
  window.overlay.setEditZone(zone.name); // every box loads it via onEditZone
}

search.addEventListener('focus', () => { search.select(); openList(''); });
search.addEventListener('input', () => openList(search.value));
search.addEventListener('blur', () => { closeList(); search.value = state.editing || ''; });
search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (list.hidden) openList(search.value); else if (shown.length) setActive((activeIdx + 1) % shown.length);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (shown.length) setActive((activeIdx - 1 + shown.length) % shown.length);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!list.hidden) pick(shown[activeIdx]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeList();
    search.value = state.editing || '';
  }
});

// mousedown (not click) so the input keeps focus and blur does not close the list first
list.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-idx]');
  if (!li) return;
  e.preventDefault();
  pick(shown[Number(li.dataset.idx)]);
});

$('zoneToggle').addEventListener('mousedown', (e) => {
  e.preventDefault();
  if (list.hidden) { search.focus(); openList(''); } else { closeList(); }
});

// ----- formatting -----

// Remember the selection so toolbar/color-picker focus changes do not lose it.
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
    if (sel.rangeCount && rich.contains(sel.anchorNode)) {
      const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    if (document.activeElement !== $('sizeInput')) $('sizeInput').value = Math.round(parseFloat(getComputedStyle(el).fontSize));
    state.range = sel.getRangeAt(0).cloneRange();
    for (const b of document.querySelectorAll('#toolbar [data-cmd]')) {
      b.classList.toggle('on', document.queryCommandState(b.dataset.cmd));
    }
  }
});

function focusEditor() {
  if (document.activeElement === rich) return;
  rich.focus();
  if (state.range) {
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(state.range);
  }
}

function run(cmd, value) {
  if (!state.editing || !rich.isContentEditable) return;
  focusEditor();
  document.execCommand(cmd, false, value); // fires "input", which schedules the save
}

// Text size in px. execCommand can only do sizes 1-7, so size 7 is used as a marker
// and each marked <font> is swapped for <span data-px="...">.
function applySize(px) {
  px = Math.round(px);
  if (!state.editing || !rich.isContentEditable || !(px >= 8 && px <= 60)) return;
  focusEditor();
  document.execCommand('fontSize', false, '7');
  const spans = [];
  for (const f of rich.querySelectorAll('font[size="7"]')) {
    const s = document.createElement('span');
    s.dataset.px = String(px);
    s.append(...f.childNodes);
    f.replaceWith(s);
    spans.push(s);
  }
  if (!spans.length) return;
  window.applySizes(rich);
  const r = document.createRange(); // keep the text selected so the size can be changed again
  r.setStartBefore(spans[0]);
  r.setEndAfter(spans[spans.length - 1]);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

$('sizeInput').addEventListener('change', () => applySize(Number($('sizeInput').value)));
$('sizeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); applySize(Number($('sizeInput').value)); }
});

for (const b of document.querySelectorAll('#toolbar [data-cmd]')) {
  b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the text selection
  b.addEventListener('click', () => run(b.dataset.cmd));
}

$('applyColor').addEventListener('mousedown', (e) => e.preventDefault());
$('applyColor').addEventListener('click', () => run('foreColor', $('colorPick').value));

// "change" fires when the picker closes; applying on every "input" would steal focus from it.
$('colorPick').addEventListener('change', (e) => {
  $('colorA').style.setProperty('--picked', e.target.value);
  run('foreColor', e.target.value);
});

rich.addEventListener('input', () => {
  state.dirty = true;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSave, 500);
});

// Paste as plain text so outside formatting and markup never get in.
rich.addEventListener('paste', (e) => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, text);
});
rich.addEventListener('drop', (e) => e.preventDefault());

// Reset needs a second click so a stray click cannot wipe someone's notes.
let resetTimer = null;
$('resetZone').addEventListener('click', async () => {
  const btn = $('resetZone');
  if (!resetTimer) {
    btn.textContent = 'Confirm?';
    resetTimer = setTimeout(() => { resetTimer = null; btn.textContent = 'Reset'; }, 3000);
    return;
  }
  clearTimeout(resetTimer);
  resetTimer = null;
  btn.textContent = 'Reset';
  if (!state.editing) return;
  state.dirty = false;
  clearTimeout(state.saveTimer);
  await window.overlay.resetNotes(state.editing, PANEL);
  await loadZone(state.editing);
});

// ---------- profiles ----------

$('profileBtn').addEventListener('mousedown', (e) => e.preventDefault()); // keep the text selection
$('profileBtn').addEventListener('click', () => {
  window.overlay.toggleProfiles($('profileBtn').getBoundingClientRect().top); // CSS px; main applies the scale
});

window.overlay.onProfile((p) => {
  const switched = (state.profile !== null && state.profile !== p.id) || p.reload === true; // reload: notes were replaced by an import
  state.profile = p.id;
  $('profileBtn').title = `Profile: ${p.name}`;
  if (switched && state.mode === 'notes') loadZone(state.editing); // show the other profile's notes in the editor
});
window.overlay.onFlushNotes(() => flushSave());

// ---------- wiring ----------

window.overlay.onZone(render);
window.overlay.onEditZone((name) => {
  if (state.mode !== 'notes') return;
  loadZone(name).then(() => { if (PANEL === 'objectives' && rich.isContentEditable) rich.focus(); });
});
window.overlay.onMode((mode) => {
  const prev = state.mode;
  state.mode = mode;
  document.body.classList.toggle('move', mode === 'move');
  document.body.classList.toggle('notes', mode === 'notes');
  if (mode === 'notes') enterNotes();
  else if (prev === 'notes') leaveNotes();
});
window.overlay.onConfig((c) => {
  document.documentElement.style.setProperty('--panel', `rgba(17, 14, 13, ${c.opacity})`);
});
window.overlay.onStatus((s) => {
  const el = $('status');
  // Only surface the status when something is wrong; otherwise keep the overlay quiet.
  el.textContent = s.ok ? '' : s.text;
  el.className = s.ok ? '' : 'bad';
});

// Window height follows the content.
// Window height follows the content; main also needs to know if the box is empty.
function report() { window.overlay.contentHeight($('panel').offsetHeight, state.empty); }
new ResizeObserver(report).observe($('panel'));

window.overlay.ready();
