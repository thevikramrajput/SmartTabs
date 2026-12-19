// Pure, DOM-free productivity helpers for DevTab Phase 3.
// Directly unit-testable in Node without browser globals.

/* ---------------- URL & HTML safety ---------------- */

/**
 * Return a normalized http: or https: URL string, or '' for anything unsafe/invalid.
 */
export function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    return '';
  } catch {
    return '';
  }
}

/* ---------------- Dates ---------------- */

export const localDayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function parseDayKey(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = +m[1], mo = +m[2] - 1, d = +m[3];
  const dt = new Date(y, mo, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== d) return null;
  return dt;
}

/* ---------------- To-do helpers ---------------- */

export const PRIORITY_ORDER = { '': 0, low: 1, med: 2, high: 3 };
export const PRIORITY_LABEL = { low: 'Low', med: 'Medium', high: 'High' };

export function normalizeTodoItem(it) {
  if (!it || typeof it !== 'object') return null;
  const prio = it.priority === 'low' || it.priority === 'med' || it.priority === 'high' ? it.priority : '';
  return {
    ...it,
    text: typeof it.text === 'string' ? it.text : String(it.text || ''),
    done: !!it.done,
    star: !!it.star,
    desc: typeof it.desc === 'string' ? it.desc : '',
    priority: prio,
    due: parseDayKey(it.due) ? it.due : '',
    category: typeof it.category === 'string' ? it.category.trim().slice(0, 24) : '',
    doneAt: parseDayKey(it.doneAt) ? it.doneAt : '',
  };
}

export function dueStatus(dueStr, done = false, todayStr = localDayKey()) {
  if (!dueStr || !parseDayKey(dueStr)) return '';
  if (done) return 'done';
  if (dueStr < todayStr) return 'overdue';
  if (dueStr === todayStr) return 'today';
  const dt = parseDayKey(dueStr);
  const t = parseDayKey(todayStr);
  const diffDays = Math.round((dt - t) / 86400000);
  if (diffDays <= 2) return 'soon';
  return 'later';
}

export function formatDue(dueStr, todayStr = localDayKey()) {
  const dt = parseDayKey(dueStr);
  const t = parseDayKey(todayStr);
  if (!dt || !t) return '';
  const diffDays = Math.round((dt - t) / 86400000);
  if (diffDays < 0) return diffDays === -1 ? 'Yesterday' : `${Math.abs(diffDays)}d overdue`;
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Safely reorder an array item with `fromId` relative to `toId`.
 * Returns true if mutated, false on invalid IDs or self-drop (prevents splice(-1) bugs).
 */
export function reorderArray(arr, fromId, toId, after = false) {
  if (!Array.isArray(arr) || !fromId || !toId || fromId === toId) return false;
  const fromIdx = arr.findIndex((x) => x?.id === fromId);
  const targetIdx = arr.findIndex((x) => x?.id === toId);
  if (fromIdx < 0 || targetIdx < 0 || fromIdx === targetIdx) return false;
  const [moved] = arr.splice(fromIdx, 1);
  const newTargetIdx = arr.findIndex((x) => x?.id === toId);
  if (newTargetIdx < 0) { arr.splice(fromIdx, 0, moved); return false; }
  arr.splice(newTargetIdx + (after ? 1 : 0), 0, moved);
  return true;
}

export function filterTodoItems(items, filter = 'all') {
  if (filter === 'active') return items.filter((x) => !x.done);
  if (filter === 'completed') return items.filter((x) => x.done);
  return items;
}

/* ---------------- Pomodoro state machine ---------------- */

export const pomoPhaseLen = (d, phase) =>
  Math.max(1, Number(phase === 'focus' ? d.focus : phase === 'long' ? d.long : d.short) || (phase === 'focus' ? 25 : phase === 'long' ? 15 : 5)) * 60;

export function pomoEnsureDay(d, nowMs = Date.now()) {
  const today = localDayKey(new Date(nowMs));
  if (d.day !== today) {
    d.day = today;
    d.today = 0;
    d.todayMinutes = 0;
    return true;
  }
  if (typeof d.today !== 'number' || Number.isNaN(d.today)) d.today = 0;
  if (typeof d.todayMinutes !== 'number' || Number.isNaN(d.todayMinutes)) d.todayMinutes = 0;
  return false;
}

/**
 * Timestamp-based Pomodoro catch-up engine.
 * - Handles midnight rollover using the completion timestamp.
 * - Advances cleanly through multiple elapsed phases when autoBreak/autoFocus are enabled.
 * - Never triggers retroactive chimes (only sets live=true when overdue <= 15s).
 */
export function pomoAdvance(d, nowMs = Date.now(), { maxSteps = 20, liveGraceMs = 15000 } = {}) {
  let changed = pomoEnsureDay(d, nowMs);
  if (!d.run) {
    d.run = { phase: 'focus', left: pomoPhaseLen(d, 'focus'), running: false };
    changed = true;
  }
  const run = d.run;
  let completedNow = false;
  let finishedPhase = null;
  let live = false;
  let steps = 0;

  while (run.running && typeof run.endsAt === 'number' && nowMs >= run.endsAt && steps < maxSteps) {
    steps++;
    const finishedAt = run.endsAt;
    const overdue = nowMs - finishedAt;
    const thisPhase = run.phase;
    const focusMins = Math.max(1, Number(d.focus) || 25);
    const every = Math.max(2, Number(d.every) || 4);

    // Roll day relative to when the phase actually finished
    const finishedDay = localDayKey(new Date(finishedAt));
    if (d.day !== finishedDay) {
      d.day = finishedDay;
      d.today = 0;
      d.todayMinutes = 0;
    }

    if (thisPhase === 'focus') {
      d.round = (d.round || 0) + 1;
      d.today = (d.today || 0) + 1;
      d.todayMinutes = (d.todayMinutes || 0) + focusMins;
      run.phase = d.round % every === 0 ? 'long' : 'short';
    } else {
      run.phase = 'focus';
    }

    completedNow = true;
    finishedPhase = thisPhase;
    live = overdue <= liveGraceMs;
    const nextLen = pomoPhaseLen(d, run.phase);
    run.left = nextLen;
    changed = true;

    const autoNext = run.phase === 'focus' ? !!d.autoFocus : !!d.autoBreak;
    if (autoNext) {
      run.endsAt = finishedAt + nextLen * 1000;
      run.running = true;
    } else {
      run.running = false;
      delete run.endsAt;
      break;
    }
  }

  // If still past end after maxSteps cap (e.g. tab left asleep for days with auto on), pause safely.
  if (run.running && typeof run.endsAt === 'number' && nowMs >= run.endsAt) {
    run.running = false;
    run.left = pomoPhaseLen(d, run.phase);
    delete run.endsAt;
    changed = true;
  }

  // Ensure current day rollover is accurate even after historical completions
  if (pomoEnsureDay(d, nowMs)) changed = true;

  return { changed, completedNow, finishedPhase, live };
}

/**
 * Optimal delay (ms) until the next visual second tick while running, or null when idle/paused.
 */
export function pomoNextTickMs(run, nowMs = Date.now()) {
  if (!run?.running || typeof run.endsAt !== 'number') return null;
  const remMs = run.endsAt - nowMs;
  if (remMs <= 0) return 0;
  // Wake just after the next whole-second boundary (never more than 1000ms, never busy-spinning)
  const mod = remMs % 1000;
  return Math.max(50, Math.min(1000, mod === 0 ? 1000 : mod + 15));
}

/* ---------------- Notes filtering ---------------- */

export function filterNotes(list, query = '') {
  if (!Array.isArray(list)) return [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((n) => {
    if (!n) return false;
    const t = String(n.title || '').toLowerCase();
    const b = String(n.body || '').toLowerCase();
    return t.includes(q) || b.includes(q);
  });
}

/* ---------------- Productivity overview ---------------- */

export function computeProductivityStats(widgets = [], todayStr = localDayKey()) {
  let tasksDoneToday = 0;
  let tasksLeft = 0;
  let tasksTotal = 0;
  let tasksOverdue = 0;
  let focusSessions = 0;
  let focusMinutes = 0;
  let hasTodo = false;
  let hasPomo = false;

  for (const w of widgets || []) {
    if (!w?.data) continue;
    if (w.type === 'todo') {
      hasTodo = true;
      for (const it of w.data.items || []) {
        if (!it) continue;
        tasksTotal++;
        if (it.done) {
          if (it.doneAt === todayStr) tasksDoneToday++;
        } else {
          tasksLeft++;
          if (dueStatus(it.due, false, todayStr) === 'overdue') tasksOverdue++;
        }
      }
    } else if (w.type === 'pomodoro') {
      hasPomo = true;
      if (w.data.day === todayStr) {
        focusSessions += Number(w.data.today) || 0;
        focusMinutes += Number(w.data.todayMinutes) || (Number(w.data.today) || 0) * (Number(w.data.focus) || 25);
      }
    }
  }
  return { tasksDoneToday, tasksLeft, tasksTotal, tasksOverdue, focusSessions, focusMinutes, hasTodo, hasPomo };
}
