// Watches which window is in front, so the overlay can hide while the game is not.
const ctx = require('./ctx');
const { FocusWatcher } = require('../focusWatcher');
const boxes = require('./boxes');

let watcher = null;

function start() {
  watcher = new FocusWatcher();
  watcher.on('change', ({ pid, title }) => {
    const game = title.trim().toLowerCase() === String(ctx.config.get('gameTitle')).toLowerCase();
    // Our own windows count as "game focused" so edit/move mode never hides itself.
    const next = pid === process.pid || game;
    ctx.poeFocused = game;
    ctx.ourFocused = pid === process.pid;
    if (ctx.poeFocused) ctx.gamePid = pid;
    ctx.weaponTools.gameFocusChanged();
    if (next === ctx.gameFocused) return;
    ctx.gameFocused = next;
    boxes.syncVisibility();
  });
  watcher.on('error', (err) => {
    console.error('Focus watcher stopped:', err.message);
    ctx.gameFocused = true; // fail open: never leave the overlay hidden because detection broke
    boxes.syncVisibility();
  });
  watcher.start();
}

const stop = () => { if (watcher) watcher.stop(); };

Object.assign(exports, { start, stop });
