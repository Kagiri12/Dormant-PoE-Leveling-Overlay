// The three overlay boxes: their windows, layout, docking and visibility.
const path = require('path');
const { BrowserWindow, ipcMain, screen } = require('electron');
const ctx = require('./ctx');
const { overlaps, clampToDisplay, clampPos } = require('./geometry');
const controls = require('./controlsWindow');
const profilesWin = require('./profilesWindow');
const zones = require('./zonesWindow');

const { PANELS, wins, box } = ctx;

const BASE_WIDTH = 360; // CSS pixels at scale 1
const GAP = 8;             // space between stacked boxes, in screen pixels
const STACK_X = 20;        // default stack: distance from the left edge of the primary display
const STACK_BOTTOM = 0.55; // default stack: bottom edge, as a fraction of the screen height
const SNAP = 3;            // pixels: how close counts as "touching" when you drop a box

// ---------- windows ----------

function createWindow(panel) {
  const scale = ctx.config.get('scale');
  const pos = ctx.config.get('boxes')[panel];
  const startH = Math.round(box[panel].height * scale);
  const win = new BrowserWindow({
    x: pos ? pos.x : STACK_X,
    y: pos ? pos.bottom - startH : 200, // placed exactly by layoutAll() once loaded
    width: Math.round(BASE_WIDTH * scale),
    height: startH,
    transparent: true,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false, // shown by syncVisibility() once the page reports whether it has content
    webPreferences: {
      preload: path.join(ctx.ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // hidden (empty) boxes must still react when content arrives
    },
  });
  wins[panel] = win;

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(ctx.ROOT, 'renderer', 'index.html'), { query: { panel } });
  win.once('ready-to-show', () => layoutAll());

  win.on('will-move', (e, newBounds) => {
    box[panel].applied = null;
    if (!box[panel].dragging) beginDrag(panel);
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const p = blockedBy(panel, win.getBounds(), clampToDisplay(newBounds, display));
    if (p.x === newBounds.x && p.y === newBounds.y) return;
    e.preventDefault();
    win.setPosition(p.x, p.y);
  });

  let saveTimer = null;
  const savePosition = () => {
    const [x, y] = win.getPosition();
    const a = box[panel].applied;
    if (a && a.x === x && a.y === y) return; // moved by code, not by the user
    ctx.config.setBox(panel, x, y + win.getSize()[1]); // anchor = bottom-left corner
  };

  win.on('moved', () => {
    clearTimeout(saveTimer);
    box[panel].dragging = false;
    savePosition();
    layoutAll(panel); // the box you just dropped keeps priority; the others make room
    // If the drop overlapped another box, remember where it ended up instead.
    const [x, y] = win.getPosition();
    const bottom = y + win.getSize()[1];
    const a = ctx.config.get('boxes')[panel];
    if (a && (a.x !== x || a.bottom !== bottom)) ctx.config.setBox(panel, x, bottom);
    dockAfterDrop(panel); // boxes left touching each other stay touching from now on
    layoutAll();
  });

  win.on('move', () => {
    if (panel === 'objectives') repositionHelpers();
    else controls.position(); // any box can be in the way of the controls
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosition, 400);
  });
}

// The helper windows follow the objectives box and dodge the others.
function repositionHelpers() {
  controls.position();
  profilesWin.position();
  zones.position();
}

function fitWindow(panel) {
  const win = wins[panel];
  if (!win) return;
  win.webContents.setZoomFactor(ctx.config.get('scale'));
  layoutAll();
  if (panel === 'objectives') repositionHelpers();
}

const fitAll = () => PANELS.forEach(fitWindow);

// Empty boxes are hidden in display mode; move and notes mode show all three.
function syncVisibility() {
  layoutAll(); // the set of visible boxes decides the stack, so lay out before showing
  const focusOk = ctx.focusAllows();
  for (const p of PANELS) {
    const w = wins[p];
    if (!w) continue;
    const show = focusOk && (ctx.mode !== 'display' || (!box[p].empty && !ctx.inMenu));
    if (show && !w.isVisible()) { w.setAlwaysOnTop(true, 'screen-saver'); w.showInactive(); }
    else if (!show && w.isVisible()) w.hide();
  }
  controls.syncVisibility(focusOk); // the helper windows follow the same rule
  zones.syncVisibility();
}

// ---------- keeping boxes apart ----------

// Boxes behave like solid objects while you drag: moving toward another visible box stops at
// contact, and the box keeps sliding along the free axis. Works on distance, not on steps, so a
// fast mouse movement cannot jump over a thin box.
function blockedBy(panel, cur, target) {
  const others = PANELS.filter((q) => q !== panel && wins[q] && wins[q].isVisible())
    .map((q) => wins[q].getBounds());
  const sharesRows = (a, b) => a.y < b.y + b.height && b.y < a.y + a.height;
  const sharesCols = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width;

  let x = target.x;
  for (const o of others) {
    if (!sharesRows(cur, o)) continue;
    if (x > cur.x && o.x >= cur.x + cur.width) x = Math.min(x, o.x - cur.width);
    else if (x < cur.x && o.x + o.width <= cur.x) x = Math.max(x, o.x + o.width);
  }
  const moved = { ...cur, x };
  let y = target.y;
  for (const o of others) {
    if (!sharesCols(moved, o)) continue;
    if (y > cur.y && o.y >= cur.y + cur.height) y = Math.min(y, o.y - cur.height);
    else if (y < cur.y && o.y + o.height <= cur.y) y = Math.max(y, o.y + o.height);
  }
  return { x, y };
}

// ---- docking: boxes you leave touching (top edge against bottom edge) stay touching ----
// config.docks[A] = { to: B, gap: 0 } means A sits directly above B. A follows B's top edge, so it
// stays flush however the heights change, and it drops into B's place when B is hidden.

// Dragging a box away: boxes that were docked on top of it stay where they are.
function beginDrag(panel) {
  box[panel].dragging = true;
  for (const [a, d] of Object.entries(ctx.config.get('docks'))) {
    if (d.to === panel && wins[a]) {
      const b = wins[a].getBounds();
      ctx.config.setBox(a, b.x, b.y + b.height);
      ctx.config.removeDock(a);
    }
  }
  ctx.config.removeDock(panel);
}

function dockAfterDrop(panel) {
  const r = wins[panel].getBounds();
  const freeze = (q) => { // a docked box needs a fixed anchor of its own
    if (ctx.config.get('boxes')[q]) return;
    const b = wins[q].getBounds();
    ctx.config.setBox(q, b.x, b.y + b.height);
  };
  const leadsTo = (from, target) => { // would linking create a loop?
    for (let q = from, i = 0; q && i < 5; i++) {
      if (q === target) return true;
      q = (ctx.config.get('docks')[q] || {}).to;
    }
    return false;
  };
  for (const q of PANELS) {
    if (q === panel || !wins[q] || !wins[q].isVisible()) continue;
    const b = wins[q].getBounds();
    if (!(r.x < b.x + b.width && b.x < r.x + r.width)) continue; // must share columns
    if (Math.abs(r.y + r.height - b.y) <= SNAP && !leadsTo(q, panel)) {
      freeze(q);
      ctx.config.setDock(panel, q, 0); // the dropped box sits right above q
    } else if (Math.abs(b.y + b.height - r.y) <= SNAP && !leadsTo(panel, q)) {
      freeze(q);
      ctx.config.setDock(q, panel, 0); // q sits right above the dropped box
    }
  }
}

// ---------- layout ----------
// Rules:
// - A box you have moved is anchored by its bottom-left corner: taller or shorter content grows or
//   shrinks it upward, and only a screen edge can push it (the saved anchor itself is not changed).
// - Boxes you have not moved are stacked by default, top to bottom: objectives, optional, notes.
//   Only visible boxes take space in the stack. If the stack is too tall for the screen it moves
//   down, and if it still does not fit the rest continues in a second column.
// - Boxes never overlap: a colliding box is pushed up (or below if there is no room above).

// `first` (the box just dropped by the user) is placed before the others, so it keeps its spot.
function layoutAll(first) {
  const s = ctx.config.get('scale');
  const width = Math.round(BASE_WIDTH * s);
  const heightOf = (p) => Math.max(40, Math.round(box[p].height * s));
  const saved = ctx.config.get('boxes');
  const live = PANELS.filter((p) => wins[p]);
  const active = live.filter((p) => ctx.mode !== 'display' || !box[p].empty);
  const work = screen.getPrimaryDisplay().workArea;

  // 1. Where each box wants to be. Boxes you moved sit at their anchor, or hang off the box they are docked to.
  const docks = ctx.config.get('docks');
  const rects = {};
  const memo = {};
  const savedRect = (p, depth = 0) => {
    if (memo[p]) return memo[p];
    const a = saved[p];
    const h = heightOf(p);
    const d = docks[p];
    let bottom = a.bottom;
    if (d && saved[d.to] && wins[d.to] && depth < 3) {
      const q = savedRect(d.to, depth + 1);
      bottom = active.includes(d.to) ? q.y - d.gap : q.y + q.height; // hidden partner: take its place
    }
    return (memo[p] = clampPos({ x: a.x, y: bottom - h, width, height: h }));
  };
  for (const p of live) if (saved[p]) rects[p] = savedRect(p);

  // Default stack: objectives, optional, notes from top to bottom, so it is built from the bottom up.
  const stack = [...PANELS].reverse().filter((p) => live.includes(p) && !saved[p] && active.includes(p));
  const baseX = work.x + STACK_X;
  let base = work.y + Math.round(work.height * STACK_BOTTOM);
  const total = stack.reduce((n, p) => n + heightOf(p) + GAP, -GAP);
  base = Math.min(Math.max(base, work.y + total), work.y + work.height); // lower the stack if it would not fit
  let x = baseX;
  let bottom = base;
  let inColumn = 0;
  for (const p of stack) {
    const h = heightOf(p);
    if (inColumn > 0 && bottom - h < work.y) { x += width + GAP; bottom = base; inColumn = 0; } // no room: next column
    rects[p] = clampPos({ x, y: bottom - h, width, height: h });
    bottom -= h + GAP;
    inColumn++;
  }
  for (const p of live) { // hidden boxes only need a valid size and position
    if (!rects[p]) rects[p] = clampPos({ x: baseX, y: base - heightOf(p), width, height: heightOf(p) });
  }

  for (const p of live) if (box[p].dragging) rects[p] = wins[p].getBounds(); // never fight the user's hand

  // 2. Resolve overlaps among the visible boxes, lowest first.
  const bottomOf = (p) => rects[p].y + rects[p].height;
  // Boxes you placed keep their spot before the default stack does (and `first` before all).
  const rank = (p) => (p === first ? 0 : saved[p] ? 1 : 2);
  const order = [...active].sort((a, b) => rank(a) - rank(b) || bottomOf(b) - bottomOf(a));
  const placed = [];
  for (const p of order) {
    let r = rects[p];
    for (let i = 0; i < 4; i++) {
      const hit = placed.find((q) => overlaps(r, q));
      if (!hit) break;
      const tries = [
        { ...r, y: hit.y - GAP - r.height },   // above
        { ...r, y: hit.y + hit.height + GAP }, // below
        { ...r, x: hit.x + hit.width + GAP },  // right
        { ...r, x: hit.x - GAP - r.width },    // left
      ].map(clampPos);
      r = tries.find((t) => !placed.some((q) => overlaps(t, q))) || tries[0];
    }
    rects[p] = r;
    placed.push(r);
  }

  // 3. Apply, one call per window so nothing flickers.
  for (const p of live) {
    const r = rects[p];
    if (box[p].dragging) continue;
    const b = wins[p].getBounds();
    if (b.x === r.x && b.y === r.y && b.width === r.width && b.height === r.height) continue;
    box[p].applied = { x: r.x, y: r.y };
    wins[p].setBounds(r);
  }
  controls.position(); // the boxes may have moved, so the controls must dodge them again
}

// ---------- ipc ----------

ipcMain.on('renderer-ready', (e) => {
  const p = ctx.panelOf(e);
  if (!p) return;
  e.sender.send('config', { opacity: ctx.config.get('opacity') });
  e.sender.send('status', ctx.status);
  e.sender.send('mode', ctx.mode);
  e.sender.send('zone', require('./tracking').zonePayload());
  e.sender.send('profile', { id: ctx.profiles.active().id, name: ctx.profiles.active().name });
  fitWindow(p);
});

ipcMain.on('content-height', (e, h, empty) => {
  const p = ctx.panelOf(e);
  if (!p || typeof h !== 'number' || !isFinite(h)) return;
  box[p].height = Math.ceil(h);
  box[p].empty = empty === true;
  fitWindow(p);
  syncVisibility();
});

Object.assign(exports, { createWindow, fitWindow, fitAll, syncVisibility, layoutAll, repositionHelpers });
