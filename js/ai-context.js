// Strict opt-in context minimiser for DevTab AI (Phase 6).
// - Every data source flag defaults to FALSE.
// - Never dumps full storage state, auth tokens, API keys, or secret ICS URLs.

import { localDayKey, dueStatus } from './productivity.js';

export function buildAiContext({
  flags = {},
  widgets = [],
  notes = [],
  pastedText = '',
  todayStr = localDayKey(),
} = {}) {
  const sections = [];

  if (flags.tasks) {
    const tasks = [];
    for (const w of widgets || []) {
      if (w?.type !== 'todo') continue;
      for (const it of w.data?.items || []) {
        if (!it || it.done) continue;
        const ds = dueStatus(it.due, false, todayStr);
        const bits = [it.text];
        if (it.priority) bits.push(`prio:${it.priority}`);
        if (it.due) bits.push(`due:${it.due}${ds === 'overdue' ? '(overdue)' : ''}`);
        tasks.push(`- ${bits.join(' | ')}`);
        if (tasks.length >= 25) break;
      }
      if (tasks.length >= 25) break;
    }
    if (tasks.length) sections.push(`Active Tasks (today=${todayStr}):\n${tasks.join('\n')}`);
  }

  if (flags.projects) {
    const projs = [];
    for (const w of widgets || []) {
      if (w?.type !== 'projects') continue;
      for (const p of w.data?.projects || []) {
        if (!p?.name) continue;
        const bits = [p.name, `status:${p.status || 'planning'}`];
        if (p.progress != null) bits.push(`${p.progress}%`);
        if (p.stack?.length) bits.push(`stack:${p.stack.slice(0, 5).join(',')}`);
        if (p.deadline) bits.push(`due:${p.deadline}`);
        projs.push(`- ${bits.join(' | ')}`);
        if (projs.length >= 15) break;
      }
      if (projs.length >= 15) break;
    }
    if (projs.length) sections.push(`Projects:\n${projs.join('\n')}`);
  }

  if (flags.notes) {
    const snippets = (notes || [])
      .slice(0, 5)
      .map((n) => `- ${(n.title || 'Untitled').slice(0, 60)}: ${String(n.body || '').replace(/\s+/g, ' ').slice(0, 180)}`)
      .filter(Boolean);
    if (snippets.length) sections.push(`Recent Notes (excerpts):\n${snippets.join('\n')}`);
  }

  if (flags.calendar) {
    const marked = [];
    for (const w of widgets || []) {
      if (w?.type === 'calendar' && w.data?.marks) {
        const upcoming = Object.keys(w.data.marks).filter((d) => d >= todayStr).sort().slice(0, 10);
        if (upcoming.length) marked.push(`Marked calendar dates: ${upcoming.join(', ')}`);
      }
    }
    if (marked.length) sections.push(marked.join('\n'));
  }

  const pasted = String(pastedText || '').trim().slice(0, 4000);
  if (pasted) sections.push(`User-provided text/code:\n${pasted}`);

  return sections.join('\n\n').slice(0, 6000);
}
