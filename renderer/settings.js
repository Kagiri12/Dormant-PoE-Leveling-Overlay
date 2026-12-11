const KEYS = ['notes', 'move', 'damage', 'bases'];
const keys = { notes: '', move: '', damage: '', bases: '' };
let capturing = null;
const msg = document.getElementById('msg');

function show() {
  for (const k of KEYS) {
    const b = document.getElementById(k);
    b.textContent = capturing === k ? 'Press keys…' : keys[k];
    b.classList.toggle('capturing', capturing === k);
  }
}

function toAccel(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  let k = e.code;
  if (/^Key[A-Z]$/.test(k)) k = k.slice(3);
  else if (/^Digit\d$/.test(k)) k = k.slice(5);
  else if (/^F\d{1,2}$/.test(k)) { /* keep */ }
  else if (/^Arrow/.test(k)) k = k.slice(5);
  else if (/^Numpad\d$/.test(k)) k = 'num' + k.slice(6);
  else if (['Space', 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Tab', 'Backspace'].includes(k)) { /* keep */ }
  else return null;
  return [...mods, k].join('+');
}

// While a key is being captured the app's own global hotkeys are switched off,
// otherwise pressing a current hotkey would trigger it instead of being captured.
function startCapture(k) {
  capturing = k;
  msg.textContent = '';
  window.settings.suspend(true);
  show();
}

function cancelCapture() {
  if (!capturing) return;
  capturing = null;
  window.settings.suspend(false);
  show();
}

// After a key was captured, switch hotkeys back on once it is released, so the
// key still being held does not fire a shortcut.
function resumeSoon() {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    window.removeEventListener('keyup', go);
    window.settings.suspend(false);
  };
  window.addEventListener('keyup', go);
  setTimeout(go, 800);
}

for (const k of KEYS) {
  document.getElementById(k).addEventListener('click', () => startCapture(k));
}

window.addEventListener('blur', cancelCapture);

window.addEventListener('keydown', (e) => {
  if (!capturing) return;
  e.preventDefault();
  if (e.key === 'Escape') { cancelCapture(); return; }
  const accel = toAccel(e);
  if (!accel) return; // modifier alone or unsupported key
  keys[capturing] = accel;
  capturing = null;
  show();
  resumeSoon();
});

const loaded = { name: '', level: null }; // what the fields showed when the window opened
const nameEl = document.getElementById('char');
const showLevelEl = document.getElementById('showLevel');
const levelEl = document.getElementById('level');

document.getElementById('save').addEventListener('click', async () => {
  const name = nameEl.value.trim();
  const lvl = levelEl.value.trim() === '' ? null : Number(levelEl.value);
  // Only send what was edited, so an auto-update that happened meanwhile is not overwritten.
  const character = name !== loaded.name ? name : null;
  const level = lvl !== null && lvl !== loaded.level ? lvl : null;
  const res = await window.settings.save({ ...keys }, character, level, { showPlayerLevel: showLevelEl.checked });
  msg.className = res.ok ? 'ok' : '';
  msg.textContent = res.ok ? 'Saved.' : res.error;
  window.settings.fit();
  if (res.ok) { loaded.name = name; loaded.level = lvl; }
});

window.settings.get().then((hk) => { Object.assign(keys, hk); show(); });
window.settings.getOptions().then((o) => { showLevelEl.checked = !!o.showPlayerLevel; });
window.settings.getCharacter().then((c) => {
  loaded.name = c.name;
  loaded.level = c.level;
  nameEl.value = c.name;
  levelEl.value = c.level === null ? '' : String(c.level);
});

const logEl = document.getElementById('logPath');
function showLog(p) {
  logEl.textContent = p || 'Not found yet. Click the button below and select Client.txt.';
  logEl.className = p ? 'path' : 'path bad';
  window.settings.fit();
}
document.getElementById('browse').addEventListener('click', async () => showLog((await window.settings.browseLog()).path));
window.settings.getLogPath().then((r) => showLog(r.path));
Promise.all([window.settings.getVersion(), window.settings.getUpdateState()]).then(([v, u]) => {
  const pending = u && u.phase === 'ready' ? `. Update ${u.version} is ready: it installs when you close the overlay, which then restarts.` : '';
  document.getElementById('version').textContent = `Version ${v}${pending}`;
  window.settings.fit();
});
