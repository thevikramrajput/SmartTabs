// Pure grid math & non-destructive widget rearrangement / resize planner for DevTab.
// Used by js/widgets.js and directly unit-testable in Node without DOM globals.

export const CELLS = {
  '2x2': [2, 2],
  '2x4': [2, 4],
  '4x2': [4, 2],
  '4x4': [4, 4],
  '6x4': [6, 4],
}; // [across, down]

/** Per-widget-type resize constraints in grid cells: { minW, minH, maxW, maxH }. */
export const WIDGET_RESIZE_CONSTRAINTS = {
  todo:       { minW: 2, minH: 2, maxW: 6, maxH: 6 },
  worldclock: { minW: 2, minH: 2, maxW: 6, maxH: 4 },
  folder:     { minW: 2, minH: 2, maxW: 6, maxH: 4 },
  pinterest:  { minW: 2, minH: 2, maxW: 8, maxH: 6 },
  pomodoro:   { minW: 2, minH: 2, maxW: 4, maxH: 4 },
  notes:      { minW: 2, minH: 2, maxW: 6, maxH: 6 },
  capture:    { minW: 2, minH: 2, maxW: 6, maxH: 6 },
  calendar:   { minW: 2, minH: 2, maxW: 6, maxH: 6 },
  agenda:     { minW: 2, minH: 2, maxW: 6, maxH: 6 },
  github:     { minW: 3, minH: 2, maxW: 8, maxH: 6 },
  forecast:   { minW: 2, minH: 2, maxW: 6, maxH: 4 },
  gitlab:     { minW: 3, minH: 2, maxW: 6, maxH: 6 },
  jira:       { minW: 3, minH: 2, maxW: 6, maxH: 6 },
  gaccounts:  { minW: 2, minH: 2, maxW: 4, maxH: 4 },
  projects:   { minW: 3, minH: 2, maxW: 8, maxH: 6 },
};

const DEFAULT_CONSTRAINTS = { minW: 2, minH: 2, maxW: 6, maxH: 6 };

/**
 * Returns resize constraints & resizability for a widget type / instance.
 * Compact App Folders are intentionally locked to 2×2.
 */
export function getResizeConstraints(type, widget = null) {
  const base = WIDGET_RESIZE_CONSTRAINTS[type] || DEFAULT_CONSTRAINTS;
  if (type === 'folder' && widget?.data?.compact) {
    return { minW: 2, minH: 2, maxW: 2, maxH: 2, resizable: false, reason: 'Compact folders stay 2×2' };
  }
  return { ...base, resizable: true };
}

/** Validates a stored grid-cell span value (finite positive integer clamped to [min, max]). */
export function sanitizeDim(value, min, max) {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const rounded = Math.round(n);
  return Math.max(min, Math.min(max, rounded));
}

export const hasCustomSize = (w) => {
  if (!w || (w.cw == null && w.rh == null)) return false;
  const c = getResizeConstraints(w.type, w);
  const cw = sanitizeDim(w.cw, c.minW, c.maxW);
  const rh = sanitizeDim(w.rh, c.minH, c.maxH);
  return cw != null || rh != null;
};

/**
 * Backward-compatible cell span resolver.
 * Uses validated custom w.cw / w.rh when present, otherwise falls back to CELLS[size].
 */
export const cellsOf = (w, size = w?.size) => {
  const fallback = CELLS[size] || CELLS['4x2'];
  if (!w || size !== w.size) return fallback;
  const c = getResizeConstraints(w.type, w);
  if (!c.resizable) return [2, 2];
  const cw = sanitizeDim(w.cw, c.minW, c.maxW);
  const rh = sanitizeDim(w.rh, c.minH, c.maxH);
  if (cw == null && rh == null) return fallback;
  return [
    cw ?? Math.max(c.minW, Math.min(c.maxW, fallback[0])),
    rh ?? Math.max(c.minH, Math.min(c.maxH, fallback[1])),
  ];
};

/**
 * Non-destructive responsive span: clamps displayed dimensions to the current grid
 * without mutating the user's saved desktop w.cw / w.rh preferences.
 */
export function effectiveCells(w, g) {
  const [cw, ch] = cellsOf(w);
  if (!g) return [cw, ch];
  const c = getResizeConstraints(w?.type, w);
  const maxW = Math.max(1, g.across || cw);
  const maxH = Math.max(1, g.down || ch);
  return [
    Math.min(cw, maxW, Math.max(c.minW, Math.min(c.maxW, maxW))),
    Math.min(ch, maxH, Math.max(c.minH, Math.min(c.maxH, maxH))),
  ];
}

/**
 * Maps custom (cw, rh) to the nearest legacy CSS size preset class
 * so existing widget internal styles continue to adapt naturally.
 */
export function nearestPreset(cw, ch, allowedSizes = ['2x2', '2x4', '4x2', '4x4']) {
  const list = Array.isArray(allowedSizes) && allowedSizes.length ? allowedSizes : ['2x2', '2x4', '4x2', '4x4'];
  let best = list[0];
  let bestScore = Infinity;
  for (const id of list) {
    const [pw, ph] = CELLS[id] || CELLS['4x2'];
    // Weight aspect match gently alongside area distance
    const dist = Math.abs(cw - pw) * 1.15 + Math.abs(ch - ph) * 1.15;
    if (dist < bestScore) {
      bestScore = dist;
      best = id;
    }
  }
  return best;
}

/**
 * Converts a dragged pixel width/height into snapped integer grid cells
 * using the active grid pitch/gap metrics and per-widget + viewport bounds.
 */
export function snapResizeDims(rawPxW, rawPxH, g, limits) {
  if (!g || !limits) return null;
  const pitch = g.pitch || 1;
  const pitchY = g.pitchY || pitch;
  const gap = g.gap || 0;
  const gapY = g.gapY || 0;
  const safeW = Number.isFinite(rawPxW) ? rawPxW : 0;
  const safeH = Number.isFinite(rawPxH) ? rawPxH : 0;
  const maxW = Math.max(limits.minW, limits.maxW);
  const maxH = Math.max(limits.minH, limits.maxH);
  const cw = Math.max(limits.minW, Math.min(maxW, Math.round((safeW + gap) / pitch)));
  const rh = Math.max(limits.minH, Math.min(maxH, Math.round((safeH + gapY) / pitchY)));
  return { cw, rh };
}

/**
 * Pure, non-mutating resize planner.
 * Validates constraints, grid boundaries, and collision against all other widgets.
 * Returns { cw, rh, size, gx, gy } or null when blocked.
 */
export function planResize(g, list, widget, targetW, targetH, { allowedSizes } = {}) {
  if (!g || !widget) return null;
  const c = getResizeConstraints(widget.type, widget);
  if (!c.resizable) return null;
  const cw = sanitizeDim(targetW, c.minW, c.maxW);
  const rh = sanitizeDim(targetH, c.minH, c.maxH);
  if (cw == null || rh == null) return null;
  if (cw > g.across || rh > g.down) return null;

  const gx = widget.gx ?? 0;
  const gy = widget.gy ?? 0;
  if (gx < 0 || gy < 0 || gx + cw > g.across || gy + rh > g.down) return null;

  const taken = takenBy(list, widget);
  if (!fitsAt(g, taken, gx, gy, cw, rh)) return null;

  return { cw, rh, gx, gy, size: nearestPreset(cw, rh, allowedSizes) };
}

/**
 * Keyboard resize helper: steps dimensions by (dw, dh) cells while validating bounds & collisions.
 */
export function stepResize(g, list, widget, dw, dh, opts = {}) {
  if (!g || !widget) return null;
  const [curW, curH] = cellsOf(widget);
  const nextW = curW + dw;
  const nextH = curH + dh;
  const plan = planResize(g, list, widget, nextW, nextH, opts);
  if (!plan || (plan.cw === curW && plan.rh === curH)) return null;
  return plan;
}

export function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export function takenBy(list, except = null) {
  const set = new Set();
  for (const x of list) {
    if (!x || x === except || (except && x.id != null && x.id === except.id) || x.gx == null || x.gy == null) continue;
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
