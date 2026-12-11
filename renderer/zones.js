const $ = (id) => document.getElementById(id);
const search = $('search');
const list = $('list');

let all = [];      // every zone, with the one being edited added if it has no bundled data
let shown = [];
let editing = null;
let activeIdx = -1;

const fold = (s) => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
const actLabel = (act) => (act === null || act === undefined ? '' : typeof act === 'number' ? `Act ${act}` : String(act));

function setActive(i) {
  activeIdx = i;
  [...list.children].forEach((li, idx) => li.classList.toggle('active', idx === i));
  const el = list.children[i];
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function render() {
  const q = fold(search.value);
  shown = all.filter((z) => !q || fold(z.name).includes(q));
  if (!shown.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No zones match';
    list.replaceChildren(li);
    activeIdx = -1;
    return;
  }
  list.replaceChildren(...shown.map((z, i) => {
    const li = document.createElement('li');
    li.dataset.idx = String(i);
    li.classList.toggle('current', z.name === editing);
    const name = document.createElement('span');
    name.textContent = z.name;
    const act = document.createElement('small');
    act.textContent = actLabel(z.act);
    li.append(name, act);
    return li;
  }));
  const cur = shown.findIndex((z) => z.name === editing);
  setActive(q || cur < 0 ? 0 : cur);
}

function pick(zone) {
  if (zone) window.zones.pick(zone.name); // the window stays open; only the close button or Esc closes it
}

const withEditing = (zones) => {
  const list = zones.slice();
  if (editing && !list.some((z) => z.name === editing)) list.unshift({ name: editing, act: null });
  return list;
};

// The list is kept between openings, so it shows at once; this only refreshes it (zone data can be reloaded).
async function refresh() {
  all = withEditing(await window.zones.list());
  render();
}

search.addEventListener('input', render);
search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (shown.length) setActive((activeIdx + 1) % shown.length);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (shown.length) setActive((activeIdx - 1 + shown.length) % shown.length);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pick(shown[activeIdx]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    window.zones.close();
  }
});
list.addEventListener('click', (e) => {
  const li = e.target.closest('li[data-idx]');
  if (li) pick(shown[Number(li.dataset.idx)]);
});
$('close').addEventListener('click', () => window.zones.close());

// The window is created once and only shown and hidden, so each opening arrives as a "fresh" state.
window.zones.onState((s) => {
  editing = s.editing || null;
  all = withEditing(all);
  if (s.fresh) search.value = '';
  render();
  if (s.fresh) {
    search.focus();
    refresh();
  }
});
window.zones.ready();
refresh();
