// Pure grid math & non-destructive widget rearrangement planner for DevTab.
// Used by js/widgets.js and directly unit-testable in Node without DOM globals.

export const CELLS = {
  '2x2': [2, 2],
  '2x4': [2, 4],
  '4x2': [4, 2],
  '4x4': [4, 4],
  '6x4': [6, 4],
}; // [across, down]

export const cellsOf = (w, size = w?.size) => CELLS[size] || CELLS['4x2'];

export function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export function takenBy(list, except = null) {
  const set = new Set();
  for (const x of list) {
    if (!x || x === except || x.gx == null || x.gy == null) continue;
    const [cw, ch] = cellsOf(x);
    for (let i = 0; i < cw; i++) {
      for (let j = 0; j < ch; j++) set.add(`${x.gx + i},${x.gy + j}`);
    }
  }
  return set;
}

export function fitsAt(g, taken, x, y, cw, ch) {
  if (x < 0 || y < 0 || x + cw > g.across || y + ch > g.down) return false;
  for (let i = 0; i < cw; i++) {
    for (let j = 0; j < ch; j++) {
      if (taken.has(`${x + i},${y + j}`)) return false;
    }
  }
  return true;
}

export function nearestSpot(g, taken, x, y, cw, ch) {
  let best = null;
  let bestD = Infinity;
  for (let gy = 0; gy + ch <= g.down; gy++) {
    for (let gx = 0; gx + cw <= g.across; gx++) {
      const d = (gx - x) ** 2 + (gy - y) ** 2;
      if (d < bestD && fitsAt(g, taken, gx, gy, cw, ch)) {
        best = { x: gx, y: gy };
        bestD = d;
      }
    }
  }
  return best;
}

function occupy(taken, x, y, cw, ch) {
  for (let i = 0; i < cw; i++) {
    for (let j = 0; j < ch; j++) taken.add(`${x + i},${y + j}`);
  }
}

/**
 * Pure, non-mutating rearrangement planner.
 * Attempts to place `dragged` at (rawX, rawY) clamped to grid `g`.
 * Non-overlapping widgets stay put; overlapping widgets first try swapping
 * into `dragged`'s previous spot, then fall back to the nearest free cell.
 * Returns { target: { gx, gy }, positions: Map<id, { gx, gy }>, displaced: Map<id, { gx, gy }> }
 * or null if no collision-free arrangement fits inside `g`.
 */
export function planMove(g, list, dragged, rawX, rawY) {
  if (!g || !dragged) return null;
  const [cw, ch] = cellsOf(dragged);
  if (cw > g.across || ch > g.down) return null;

  const tx = Math.max(0, Math.min(rawX, g.across - cw));
  const ty = Math.max(0, Math.min(rawY, g.down - ch));

  const positions = new Map();
  const displaced = new Map();
  const taken = new Set();

  positions.set(dragged.id, { gx: tx, gy: ty });
  occupy(taken, tx, ty, cw, ch);

  const others = list.filter((w) => w && w !== dragged && w.id !== dragged.id && w.gx != null && w.gy != null);
  const staying = [];
  const moving = [];

  for (const w of others) {
    const [ow, oh] = cellsOf(w);
    if (rectsOverlap(tx, ty, cw, ch, w.gx, w.gy, ow, oh)) moving.push(w);
    else staying.push(w);
  }

  for (const w of staying) {
    const [ow, oh] = cellsOf(w);
    positions.set(w.id, { gx: w.gx, gy: w.gy });
    occupy(taken, w.gx, w.gy, ow, oh);
  }

  // Prefer deterministic reflow: closest to dragged widget's old cell goes first.
  const prevX = dragged.gx ?? tx;
  const prevY = dragged.gy ?? ty;
  moving.sort((a, b) => {
    const da = (a.gx - prevX) ** 2 + (a.gy - prevY) ** 2;
    const db = (b.gx - prevX) ** 2 + (b.gy - prevY) ** 2;
    return da - db;
  });

  for (const w of moving) {
    const [ow, oh] = cellsOf(w);
    let spot = null;
    if (dragged.gx != null && dragged.gy != null && fitsAt(g, taken, dragged.gx, dragged.gy, ow, oh)) {
      spot = { x: dragged.gx, y: dragged.gy };
    } else {
      // Try swapping toward the opposite side of where dragged came from first
      const hintX = Math.max(0, Math.min(w.gx + (prevX - tx), g.across - ow));
      const hintY = Math.max(0, Math.min(w.gy + (prevY - ty), g.down - oh));
      spot = fitsAt(g, taken, hintX, hintY, ow, oh)
        ? { x: hintX, y: hintY }
        : nearestSpot(g, taken, hintX, hintY, ow, oh);
    }
    if (!spot) return null;
    positions.set(w.id, { gx: spot.x, gy: spot.y });
    if (spot.x !== w.gx || spot.y !== w.gy) displaced.set(w.id, { gx: spot.x, gy: spot.y });
    occupy(taken, spot.x, spot.y, ow, oh);
  }

  return { target: { gx: tx, gy: ty }, positions, displaced };
}

/**
 * Keyboard / menu directional move helper.
 * Steps by (dx, dy) grid cells until a valid distinct position is found or bounds are hit.
 */
export function stepMove(g, list, widget, dx, dy, maxSteps = 4) {
  if (!g || !widget || widget.gx == null || widget.gy == null) return null;
  const [cw, ch] = cellsOf(widget);
  for (let s = 1; s <= maxSteps; s++) {
    const nx = widget.gx + dx * s;
    const ny = widget.gy + dy * s;
    if (nx < 0 || ny < 0 || nx + cw > g.across || ny + ch > g.down) return null;
    const plan = planMove(g, list, widget, nx, ny);
    if (plan && (plan.target.gx !== widget.gx || plan.target.gy !== widget.gy)) return plan;
  }
  return null;
}
