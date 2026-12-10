// Display / move / edit-notes modes, and the global hotkeys that switch them.
const { globalShortcut } = require('electron');
const ctx = require('./ctx');
const boxes = require('./boxes');
const controls = require('./controlsWindow');
const profilesWin = require('./profilesWindow');
const zones = require('./zonesWindow');
const tray = require('./tray');

function setMode(next) {
  const leaving = ctx.mode !== 'display' && next === 'display';
  const hadFocus = ctx.ourFocused; // read before our windows stop being focusable
  ctx.mode = next;
  const interactive = ctx.mode !== 'display';
  for (const w of ctx.allWins()) {
    w.setFocusable(interactive);
    w.setIgnoreMouseEvents(!interactive, { forward: true });
  }
  ctx.broadcast('mode', ctx.mode);
  if (ctx.mode !== 'notes') profilesWin.close();
  zones.onModeChange(ctx.mode);
  boxes.syncVisibility();
  if (interactive && ctx.wins.objectives) ctx.wins.objectives.focus();
  if (ctx.mode === 'move') controls.show(); else controls.hide();
  tray.rebuildMenu();
  // Back to the game, so the player can carry on without clicking into it. Only when the focus was
  // on us: if they switched to another program meanwhile, leave that alone.
  if (leaving && hadFocus && ctx.gamePid && ctx.weaponTools) ctx.weaponTools.focusGame(ctx.gamePid);
}

const toggleNotes = () => setMode(ctx.mode === 'notes' ? 'display' : 'notes');
const toggleMove = () => setMode(ctx.mode === 'move' ? 'display' : 'move');

function registerHotkeys(hk) {
  globalShortcut.unregisterAll();
  try {
    const a = globalShortcut.register(hk.notes, toggleNotes);
    const b = globalShortcut.register(hk.move, toggleMove);
    return a && b;
  } catch (_) {
    return false;
  }
}

Object.assign(exports, { setMode, toggleNotes, toggleMove, registerHotkeys });
