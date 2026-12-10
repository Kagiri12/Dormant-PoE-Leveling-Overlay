// Shared positioning helpers: keep windows on screen, and place a helper window beside another one
// without covering the overlay boxes. Used by the controls, profile and zone windows.
const { screen } = require('electron');

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
  && a.y < b.y + b.height && b.y < a.y + a.height;

// Top-left position that puts `rect` fully inside `display` (as far as it fits).
function clampToDisplay(rect, display) {
  const b = display.bounds;
  return {
    x: Math.min(Math.max(rect.x, b.x), Math.max(b.x, b.x + b.width - rect.width)),
    y: Math.min(Math.max(rect.y, b.y), Math.max(b.y, b.y + b.height - rect.height)),
  };
}

const clampPos = (r) => ({ ...r, ...clampToDisplay(r, screen.getDisplayMatching(r)) });

const overlapArea = (a, b) => (overlaps(a, b)
  ? (Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * (Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  : 0);

// Candidate top-left spots for a window of `size` next to `rect`, in the order of `sides`
// ('below' | 'above' | 'right' | 'left'). Below/above line up with rect's left edge; right/left sit
// level with `alongY` (default: rect's top). The sliding axis is kept on screen.
function spotsAround(rect, size, bounds, { gap, sides, alongY }) {
  const clampX = (x) => Math.min(Math.max(x, bounds.x), Math.max(bounds.x, bounds.x + bounds.width - size.width));
  const clampY = (y) => Math.min(Math.max(y, bounds.y), Math.max(bounds.y, bounds.y + bounds.height - size.height));
  const y = clampY(alongY ?? rect.y);
  const at = {
    below: { x: clampX(rect.x), y: rect.y + rect.height + gap },
    above: { x: clampX(rect.x), y: rect.y - size.height - gap },
    right: { x: rect.x + rect.width + gap, y },
    left: { x: rect.x - size.width - gap, y },
  };
  return sides.map((s) => at[s]);
}

// First spot that is fully on screen and clear of `avoid`; otherwise the least overlapping one,
// pulled onto the screen.
function chooseSpot(spots, size, bounds, avoid = []) {
  const rectAt = (t) => ({ x: t.x, y: t.y, width: size.width, height: size.height });
  const onScreen = (t) => t.x >= bounds.x && t.y >= bounds.y
    && t.x + size.width <= bounds.x + bounds.width && t.y + size.height <= bounds.y + bounds.height;
  const area = (t) => avoid.reduce((n, o) => n + overlapArea(rectAt(t), o), 0);
  const clear = spots.find((t) => onScreen(t) && area(t) === 0);
  if (clear) return clear;
  const pulled = spots.map((t) => ({
    x: Math.min(Math.max(t.x, bounds.x), Math.max(bounds.x, bounds.x + bounds.width - size.width)),
    y: Math.min(Math.max(t.y, bounds.y), Math.max(bounds.y, bounds.y + bounds.height - size.height)),
  }));
  return pulled.reduce((best, t) => (area(t) < area(best) ? t : best));
}

// Moves `win` next to `anchor` (a rect). Options:
//   sides   preferred sides, in order
//   gap     space between the two
//   alongY  y to line a right/left placement up with
//   avoid   rects the window must stay off (when possible)
//   extra   [{ rect, sides }]: more places to try, around other rects (checked after `sides`)
function placeBeside(win, anchor, { gap, sides, alongY, avoid = [], extra = [] }) {
  const [width, height] = win.getSize();
  const size = { width, height };
  const bounds = screen.getDisplayMatching(anchor).bounds;
  let spots = spotsAround(anchor, size, bounds, { gap, sides, alongY });
  for (const ex of extra) spots = spots.concat(spotsAround(ex.rect, size, bounds, { gap, sides: ex.sides, alongY }));
  const p = chooseSpot(spots, size, bounds, avoid);
  win.setPosition(Math.round(p.x), Math.round(p.y));
}

module.exports = { overlaps, clampToDisplay, clampPos, placeBeside };
