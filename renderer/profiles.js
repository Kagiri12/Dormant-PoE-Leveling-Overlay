const $ = (id) => document.getElementById(id);
const list = $('list');

let data = { profiles: [], active: 'default' };
let ui = { step: 'list' }; // list | ask (copy current?) | name (new profile) | rename | import (confirm)
let deleteArm = null;      // id of the profile whose delete button awaits a second click
let deleteTimer = null;
let msgTimer = null;
let dragId = null;         // profile being dragged
let drop = null;           // { id, after }: where it would land

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(cls, text, onClick, label) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (label) { b.title = label; b.setAttribute('aria-label', label); }
  b.addEventListener('click', onClick);
  return b;
}

function say(text, bad) {
  const m = $('msg');
  m.textContent = text || '';
  m.className = bad ? 'bad' : '';
  clearTimeout(msgTimer);
  if (text) msgTimer = setTimeout(() => say(''), 5000);
}

function setUi(next) {
  ui = next;
  deleteArm = null;
  say('');
  render();
}

// A text field with a Create / Save button. Enter confirms, Escape goes back.
function nameField({ value, action, onSubmit }) {
  const wrap = el('div');
  const input = el('input');
  input.type = 'text';
  input.maxLength = 24;
  input.spellcheck = false;
  input.placeholder = 'Profile name';
  input.value = value || '';
  const err = el('p', 'err');
  const submit = async () => {
    const res = await onSubmit(input.value);
    if (res && !res.ok) { err.textContent = res.error || 'Could not do that.'; input.focus(); }
  };
  input.addEventListener('input', () => { err.textContent = ''; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setUi({ step: 'list' }); }
  });
  const btns = el('div', 'btns');
  btns.append(
    button('primary', action, submit),
    button('', 'Cancel', () => setUi({ step: 'list' })),
  );
  wrap.append(input, err, btns);
  setTimeout(() => { input.focus(); input.select(); }, 0);
  return wrap;
}

function profileRow(p) {
  const li = el('li', `row${p.id === data.active ? ' active' : ''}`);
  li.dataset.id = p.id;
  if (!p.locked && ui.step === 'list') li.draggable = true; // Default stays at the top and cannot be dragged
  const name = button('name', p.name, async () => {
    if (p.id === data.active) return window.profiles.close();
    await window.profiles.select(p.id); // main closes this window on success
  });
  li.append(name);
  if (!p.locked) {
    const acts = el('span', 'acts');
    acts.append(
      button('mini', '\u270E', () => setUi({ step: 'rename', id: p.id }), 'Rename'),
      button(`mini del${deleteArm === p.id ? ' confirm' : ''}`, deleteArm === p.id ? 'Sure?' : '\u2715', async () => {
        if (deleteArm !== p.id) {
          deleteArm = p.id;
          clearTimeout(deleteTimer);
          deleteTimer = setTimeout(() => { deleteArm = null; render(); }, 3000);
          render();
          return;
        }
        clearTimeout(deleteTimer);
        deleteArm = null;
        await window.profiles.remove(p.id); // main pushes the new list
      }, 'Delete'),
    );
    li.append(acts);
  }
  return li;
}

function render() {
  const rows = [];
  for (const p of data.profiles) {
    if (ui.step === 'rename' && ui.id === p.id) {
      const li = el('li', 'edit');
      li.append(nameField({
        value: p.name, action: 'Save',
        onSubmit: async (name) => {
          const res = await window.profiles.rename(p.id, name);
          if (res && res.ok) setUi({ step: 'list' });
          return res;
        },
      }));
      rows.push(li);
    } else {
      rows.push(profileRow(p));
    }
  }

  if (ui.step === 'ask') {
    const li = el('li', 'prompt');
    li.append(el('p', '', 'Start the new profile from your current notes?'));
    const btns = el('div', 'btns');
    btns.append(
      button('primary', 'Copy current', () => setUi({ step: 'name', copy: true })),
      button('', 'Blank', () => setUi({ step: 'name', copy: false })),
    );
    li.append(btns);
    rows.push(li);
  } else if (ui.step === 'name') {
    const li = el('li', 'prompt');
    li.append(el('p', '', ui.copy ? 'Name the new profile (copy of current)' : 'Name the new profile (blank)'));
    li.append(nameField({
      action: 'Create',
      onSubmit: async (name) => window.profiles.create(name, ui.copy), // main closes this window on success
    }));
    rows.push(li);
  } else if (ui.step === 'import') {
    const active = data.profiles.find((p) => p.id === data.active);
    const li = el('li', 'prompt');
    li.append(el('p', '', `Replace all notes in \u201C${active ? active.name : 'this profile'}\u201D with the contents of a file?`));
    const btns = el('div', 'btns');
    btns.append(
      button('primary', 'Choose file\u2026', async () => {
        const res = await window.profiles.importFile();
        if (res && res.ok) { setUi({ step: 'list' }); say(`Imported ${res.count} zone${res.count === 1 ? '' : 's'}.`); }
        else if (res && res.canceled) { /* stay on the question */ }
        else say((res && res.error) || 'Could not import.', true);
      }),
      button('', 'Cancel', () => setUi({ step: 'list' })),
    );
    li.append(btns);
    rows.push(li);
  } else {
    const li = el('li', 'row add');
    li.dataset.id = 'add';
    li.append(button('name', 'Add new', () => setUi({ step: 'ask' })));
    rows.push(li);
  }
  list.replaceChildren(...rows);
}

// ----- import / export -----

$('exportBtn').addEventListener('click', async () => {
  say('');
  const res = await window.profiles.exportCurrent();
  if (res && res.ok) say('Exported.');
  else if (res && !res.canceled) say((res && res.error) || 'Could not export.', true);
});

$('importBtn').addEventListener('click', () => setUi({ step: 'import' }));

// ----- drag to reorder (Default is locked at the top) -----

function clearDrop() {
  drop = null;
  for (const r of list.querySelectorAll('.drop-before, .drop-after')) r.classList.remove('drop-before', 'drop-after');
}

list.addEventListener('dragstart', (e) => {
  const li = e.target.closest && e.target.closest('li.row[data-id]');
  if (!li || !li.draggable) return;
  dragId = li.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
  setTimeout(() => li.classList.add('dragging'), 0);
});

list.addEventListener('dragover', (e) => {
  if (!dragId) return;
  const li = e.target.closest && e.target.closest('li.row[data-id]');
  if (!li) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const r = li.getBoundingClientRect();
  const id = li.dataset.id;
  // Default only accepts "right below it"; Add new only accepts "at the end".
  const after = id === 'default' ? true : id === 'add' ? false : e.clientY > r.top + r.height / 2;
  if (drop && drop.id === id && drop.after === after) return;
  clearDrop();
  drop = { id, after };
  li.classList.add(after ? 'drop-after' : 'drop-before');
});

list.addEventListener('drop', async (e) => {
  if (!dragId || !drop) return;
  e.preventDefault();
  const moving = dragId;
  const target = drop;
  dragId = null; // the list is re-rendered below, so dragend may never arrive
  clearDrop();
  const others = data.profiles.filter((p) => !p.locked && p.id !== moving).map((p) => p.id);
  let at;
  if (target.id === 'default') at = 0;
  else if (target.id === 'add') at = others.length;
  else if (target.id === moving) return;
  else at = others.indexOf(target.id) + (target.after ? 1 : 0);
  others.splice(at, 0, moving);

  // Show the new order right away; main confirms with the saved list.
  const byId = new Map(data.profiles.map((p) => [p.id, p]));
  data = { ...data, profiles: [data.profiles[0], ...others.map((id) => byId.get(id))] };
  render();
  await window.profiles.reorder(others);
});

list.addEventListener('dragend', () => {
  dragId = null;
  clearDrop();
  for (const r of list.querySelectorAll('.dragging')) r.classList.remove('dragging');
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (ui.step === 'list') window.profiles.close(); else setUi({ step: 'list' });
});

window.profiles.onState((s) => {
  data = s;
  if (ui.step === 'rename' && !data.profiles.some((p) => p.id === ui.id)) ui = { step: 'list' };
  render();
});

// The window height follows the content (same approach as the controls window).
new ResizeObserver(() => window.profiles.height($('wrap').offsetHeight)).observe($('wrap'));

render();
window.profiles.ready();
