// State shared by the main-process modules. Everything mutable lives here as properties, so a module
// always reads the current value (never a stale copy taken at load time).
const path = require('path');
const { BOXES } = require('../notesStore');

const ctx = {
  ROOT: path.join(__dirname, '..', '..'), // the app folder (where main.js, renderer/, assets/ live)
  PANELS: BOXES,                          // ['objectives', 'optional', 'notes']: one window each
  wins: {},                               // panel -> BrowserWindow
  box: {},                                // panel -> { height, empty, applied, dragging }

  // Created once the app is ready (see main.js).
  config: null,
  zoneDb: null,
  notes: null,
  profiles: null,   // ProfileManager: separate sets of zone notes
  weaponTools: null,

  mode: 'display',  // 'display' (click-through) | 'move' (drag/resize) | 'notes' (edit zone notes)
  current: null,    // { areaId, level, name }
  inMenu: false,    // true on the character selection screen
  status: { ok: false, text: 'Starting…' },

  gameFocused: true,  // true until the watcher reports otherwise, so the overlay shows at startup
  ourFocused: false,  // true while one of our own windows is in front
  poeFocused: false,  // true only while the game window itself is in front
  gamePid: 0,         // process id of the game window, as last seen in front
};
for (const p of ctx.PANELS) ctx.box[p] = { height: 120, empty: false, applied: null };

ctx.allWins = () => ctx.PANELS.map((p) => ctx.wins[p]).filter(Boolean);
ctx.broadcast = (channel, data) => ctx.allWins().forEach((w) => w.webContents.send(channel, data));
ctx.panelOf = (e) => ctx.PANELS.find((p) => ctx.wins[p] && ctx.wins[p].webContents === e.sender);

// While some other app is in front everything is hidden, in every mode (optional, see
// hideWhenUnfocused). Our own windows count as game focused, so edit/move mode keeps itself.
ctx.focusAllows = () => !ctx.config.get('hideWhenUnfocused') || ctx.gameFocused;

module.exports = ctx;
