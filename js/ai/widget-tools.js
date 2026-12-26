// Allowlisted SmartTabs widget tools (Phase 4.5C).
// Operates strictly on verified SmartTabs schemas:
// - To-do: state.profiles[active].widgets[type='todo'].data.items[]
// - Projects: state.profiles[active].widgets[type='projects'].data.projects[] (read-only; no sub-task schema exists)
// - Notes: chrome.storage.local['notes'].list[]
// - Calendar: state.profiles[active].widgets[type='calendar'].data.marks (read-only; NEVER exposes ICS URLs)
// HARD EXCLUSIONS: Spotify, OAuth tokens, AI API keys, and raw arbitrary storage access.
import * as defaultStore from '../store.js';
import { pomoAdvance, pomoEnsureDay, pomoPhaseLen, safeHttpUrl } from '../productivity.js';
import { createToolRegistry } from './agent-tools.js';
import { isEligibleTabUrl } from './tab-context.js';

const uid = (prefix = 't') => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

async function loadState(st) {
  const got = await st.get('state');
  const state = got?.state;
  if (!state || !Array.isArray(state.profiles)) return null;
  const profile = state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0];
  return profile ? { state, profile, widgets: Array.isArray(profile.widgets) ? profile.widgets : [] } : null;
}

async function saveState(st, state) {
  await st.set({ state });
}

async function loadNotes(st) {
  const got = await st.get('notes');
  const notes = got?.notes && typeof got.notes === 'object' ? got.notes : { list: [], current: null };
  notes.list = Array.isArray(notes.list) ? notes.list : [];
  return notes;
}

function getAllTodoItems(widgets) {
  const out = [];
  for (const w of widgets) {
    if (w?.type !== 'todo') continue;
    const items = Array.isArray(w.data?.items) ? w.data.items : [];
    for (const it of items) {
      if (!it) continue;
      out.push({ widget: w, list: items, item: it });
    }
  }
  return out;
}

function safeTask(it, widgetTitle = 'To-do') {
  return {
    id: String(it.id || ''),
    text: String(it.text || '').slice(0, 120),
    done: Boolean(it.done),
    priority: it.priority || '',
    due: it.due || '',
    notes: String(it.notes || '').slice(0, 240),
    list: String(widgetTitle || 'To-do').slice(0, 40),
  };
}

function safeProject(p) {
  return {
    id: String(p.id || ''),
    name: String(p.name || '').slice(0, 60),
    desc: String(p.desc || '').slice(0, 200),
    status: String(p.status || 'planning'),
    progress: p.progress ?? null,
    stack: Array.isArray(p.stack) ? p.stack.slice(0, 10) : [],
    startDate: p.startDate || '',
    deadline: p.deadline || '',
    notes: String(p.notes || '').slice(0, 400),
  };
}

function safeNoteMeta(n) {
  return {
    id: String(n.id || ''),
    title: String(n.title || '').slice(0, 120) || String(n.body || '').split('\n')[0].slice(0, 60) || 'Untitled',
    star: Boolean(n.star),
    updatedAt: Number.isFinite(n.at) ? n.at : 0,
    snippet: String(n.body || '').replace(/\s+/g, ' ').slice(0, 140),
  };
}

function extractCalendarEntries(widgets) {
  const entries = [];
  for (const w of widgets) {
    if (w?.type === 'calendar' && w.data?.marks && typeof w.data.marks === 'object') {
      for (const [date, val] of Object.entries(w.data.marks)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const title = typeof val === 'string' ? val : (val?.title || val?.label || 'Marked date');
        const notes = typeof val === 'object' && val?.notes ? String(val.notes) : '';
        entries.push({ id: `mark_${date}`, date, title: String(title).slice(0, 140), notes: notes.slice(0, 240), source: 'calendar_mark' });
      }
    }
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return entries;
}

/**
 * Create the complete Phase 4.5C allowlisted widget tool registry.
 */
export function createWidgetToolRegistry({ store = defaultStore } = {}) {
  const reg = createToolRegistry();

  /* ---------------- TO-DO (read + write + delete) ---------------- */

  reg.register({
    name: 'todo_list',
    description: 'List tasks from SmartTabs To-do widgets.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        includeCompleted: { type: 'boolean' },
        limit: { type: 'integer', min: 1, max: 50 },
      },
    },
    summarize: (a) => `List To-do tasks${a.includeCompleted ? ' (including completed)' : ''}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { tasks: [], total: 0 };
      const limit = args.limit ?? 25;
      const all = getAllTodoItems(ctx.widgets)
        .filter(({ item }) => args.includeCompleted || !item.done)
        .map(({ item, widget }) => safeTask(item, widget.data?.title));
      return { tasks: all.slice(0, limit), total: all.length };
    },
  });

  reg.register({
    name: 'todo_search',
    description: 'Search SmartTabs To-do tasks by text.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 80 } },
    },
    summarize: (a) => `Search To-do tasks for "${a.query}"`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { tasks: [], total: 0 };
      const q = args.query.toLowerCase();
      const hits = getAllTodoItems(ctx.widgets)
        .filter(({ item }) => `${item.text || ''} ${item.notes || ''}`.toLowerCase().includes(q))
        .map(({ item, widget }) => safeTask(item, widget.data?.title));
      return { tasks: hits.slice(0, 25), total: hits.length };
    },
  });

  reg.register({
    name: 'todo_create',
    description: 'Create a new task in the first To-do widget (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 120 },
        priority: { type: 'string', enum: ['', 'low', 'med', 'high'] },
        due: { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$' },
        notes: { type: 'string', maxLength: 300 },
      },
    },
    summarize: (a) => `Create task "${a.text}"${a.priority ? ` (${a.priority})` : ''}${a.due ? ` due ${a.due}` : ''}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const target = ctx.widgets.find((w) => w?.type === 'todo');
      if (!target) throw new Error('No To-do widget found in the active mode. Add a To-do widget first.');
      target.data = target.data || {};
      target.data.items = Array.isArray(target.data.items) ? target.data.items : [];
      const item = {
        id: uid('td'),
        text: args.text,
        done: false,
        priority: args.priority || '',
        due: args.due || '',
        notes: args.notes || '',
      };
      target.data.items.unshift(item);
      await saveState(store, ctx.state);
      return { created: safeTask(item, target.data?.title) };
    },
  });

  reg.register({
    name: 'todo_update',
    description: 'Update an existing To-do task by id (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 60 },
        text: { type: 'string', minLength: 1, maxLength: 120 },
        priority: { type: 'string', enum: ['', 'low', 'med', 'high'] },
        due: { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$' },
        notes: { type: 'string', maxLength: 300 },
      },
    },
    summarize: (a) => `Update task ${a.id}${a.text ? ` → "${a.text}"` : ''}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const hit = getAllTodoItems(ctx.widgets).find(({ item }) => item.id === args.id);
      if (!hit) throw new Error(`Task "${args.id}" not found.`);
      if (args.text !== undefined) hit.item.text = args.text;
      if (args.priority !== undefined) hit.item.priority = args.priority;
      if (args.due !== undefined) hit.item.due = args.due;
      if (args.notes !== undefined) hit.item.notes = args.notes;
      await saveState(store, ctx.state);
      return { updated: safeTask(hit.item, hit.widget.data?.title) };
    },
  });

  reg.register({
    name: 'todo_complete',
    description: 'Mark a To-do task complete or active by id (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 60 },
        done: { type: 'boolean' },
      },
    },
    summarize: (a) => `${a.done === false ? 'Reopen' : 'Complete'} task ${a.id}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const hit = getAllTodoItems(ctx.widgets).find(({ item }) => item.id === args.id);
      if (!hit) throw new Error(`Task "${args.id}" not found.`);
      hit.item.done = args.done !== false;
      await saveState(store, ctx.state);
      return { task: safeTask(hit.item, hit.widget.data?.title) };
    },
  });

  reg.register({
    name: 'todo_delete',
    description: 'Delete a To-do task by id (requires explicit user confirmation).',
    mode: 'delete',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', minLength: 1, maxLength: 60 } },
    },
    summarize: (a) => `DELETE task ${a.id} permanently`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const hit = getAllTodoItems(ctx.widgets).find(({ item }) => item.id === args.id);
      if (!hit) throw new Error(`Task "${args.id}" not found.`);
      const idx = hit.list.findIndex((x) => x?.id === args.id);
      if (idx >= 0) hit.list.splice(idx, 1);
      await saveState(store, ctx.state);
      return { deletedId: args.id };
    },
  });

  /* ---------------- PROJECTS (read-only; no sub-task schema in existing widget) ---------------- */

  reg.register({
    name: 'projects_list',
    description: 'List tracked software projects from SmartTabs Projects widgets.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', maxLength: 30 } },
    },
    summarize: (a) => `List projects${a.status ? ` (status: ${a.status})` : ''}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { projects: [], total: 0 };
      const all = ctx.widgets
        .filter((w) => w?.type === 'projects')
        .flatMap((w) => (Array.isArray(w.data?.projects) ? w.data.projects : []))
        .filter((p) => p && (!args.status || p.status === args.status))
        .map(safeProject);
      return { projects: all.slice(0, 25), total: all.length };
    },
  });

  reg.register({
    name: 'projects_search',
    description: 'Search SmartTabs projects by name, description, or stack.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 80 } },
    },
    summarize: (a) => `Search projects for "${a.query}"`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { projects: [], total: 0 };
      const q = args.query.toLowerCase();
      const hits = ctx.widgets
        .filter((w) => w?.type === 'projects')
        .flatMap((w) => (Array.isArray(w.data?.projects) ? w.data.projects : []))
        .filter((p) => p && `${p.name || ''} ${p.desc || ''} ${(p.stack || []).join(' ')}`.toLowerCase().includes(q))
        .map(safeProject);
      return { projects: hits.slice(0, 25), total: hits.length };
    },
  });

  reg.register({
    name: 'projects_read',
    description: 'Read details of a single SmartTabs project by id.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', minLength: 1, maxLength: 60 } },
    },
    summarize: (a) => `Read project ${a.id}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const proj = ctx.widgets
        .filter((w) => w?.type === 'projects')
        .flatMap((w) => (Array.isArray(w.data?.projects) ? w.data.projects : []))
        .find((p) => p?.id === args.id);
      if (!proj) throw new Error(`Project "${args.id}" not found.`);
      return { project: safeProject(proj) };
    },
  });

  /* ---------------- NOTES (search + read + create + update) ---------------- */

  reg.register({
    name: 'notes_search',
    description: 'Search SmartTabs Notes by title or body.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 80 } },
    },
    summarize: (a) => `Search notes for "${a.query}"`,
    async execute(args) {
      const notes = await loadNotes(store);
      const q = args.query.toLowerCase();
      const hits = notes.list
        .filter((n) => n && `${n.title || ''} ${n.body || ''}`.toLowerCase().includes(q))
        .map(safeNoteMeta);
      return { notes: hits.slice(0, 20), total: hits.length };
    },
  });

  reg.register({
    name: 'notes_read',
    description: 'Read the full text of a SmartTabs note by id.',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', minLength: 1, maxLength: 60 } },
    },
    summarize: (a) => `Read note ${a.id}`,
    async execute(args) {
      const notes = await loadNotes(store);
      const n = notes.list.find((x) => x?.id === args.id);
      if (!n) throw new Error(`Note "${args.id}" not found.`);
      return {
        note: {
          ...safeNoteMeta(n),
          body: String(n.body || '').slice(0, 5000),
        },
      };
    },
  });

  reg.register({
    name: 'notes_create',
    description: 'Create a new SmartTabs note (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['body'],
      properties: {
        title: { type: 'string', maxLength: 120 },
        body: { type: 'string', minLength: 1, maxLength: 5000 },
      },
    },
    summarize: (a) => `Create note "${a.title || a.body.slice(0, 40)}"`,
    async execute(args) {
      const notes = await loadNotes(store);
      const n = { id: uid('nt'), title: args.title || '', body: args.body, at: Date.now(), star: false };
      notes.list.unshift(n);
      notes.current = n.id;
      await store.set({ notes });
      return { created: safeNoteMeta(n) };
    },
  });

  reg.register({
    name: 'notes_update',
    description: 'Update an existing SmartTabs note by id (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 60 },
        title: { type: 'string', maxLength: 120 },
        body: { type: 'string', maxLength: 5000 },
      },
    },
    summarize: (a) => `Update note ${a.id}${a.title ? ` ("${a.title}")` : ''}`,
    async execute(args) {
      const notes = await loadNotes(store);
      const n = notes.list.find((x) => x?.id === args.id);
      if (!n) throw new Error(`Note "${args.id}" not found.`);
      if (args.title !== undefined) n.title = args.title;
      if (args.body !== undefined) n.body = args.body;
      n.at = Date.now();
      await store.set({ notes });
      return { updated: safeNoteMeta(n) };
    },
  });

  /* ---------------- CALENDAR (read-only; NEVER exposes external ICS URLs) ---------------- */

  reg.register({
    name: 'calendar_list_events',
    description: 'List marked dates from SmartTabs Calendar widgets (read-only).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        to: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    },
    summarize: (a) => `List calendar entries${a.from ? ` from ${a.from}` : ''}${a.to ? ` to ${a.to}` : ''}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { events: [], total: 0 };
      const all = extractCalendarEntries(ctx.widgets).filter(
        (e) => (!args.from || e.date >= args.from) && (!args.to || e.date <= args.to)
      );
      return { events: all.slice(0, 50), total: all.length };
    },
  });

  reg.register({
    name: 'calendar_search_events',
    description: 'Search marked Calendar entries by title or note (read-only).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 80 } },
    },
    summarize: (a) => `Search calendar entries for "${a.query}"`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) return { events: [], total: 0 };
      const q = args.query.toLowerCase();
      const hits = extractCalendarEntries(ctx.widgets).filter((e) =>
        `${e.date} ${e.title} ${e.notes}`.toLowerCase().includes(q)
      );
      return { events: hits.slice(0, 30), total: hits.length };
    },
  });

  reg.register({
    name: 'calendar_read_event',
    description: 'Read details for a marked Calendar date by id (read-only).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', minLength: 1, maxLength: 40 } },
    },
    summarize: (a) => `Read calendar entry ${a.id}`,
    async execute(args) {
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const entry = extractCalendarEntries(ctx.widgets).find((e) => e.id === args.id);
      if (!entry) throw new Error(`Calendar entry "${args.id}" not found.`);
      return { event: entry };
    },
  });

  /* ---------------- POMODORO (read + approval-gated control) ---------------- */

  reg.register({
    name: 'pomodoro_status',
    description: 'Read current Pomodoro timer phase, remaining seconds, running state, and today totals.',
    mode: 'read',
    inputSchema: { type: 'object', properties: {} },
    summarize: () => 'Read Pomodoro status',
    async execute() {
      const ctx = await loadState(store);
      const w = ctx?.widgets.find((x) => x?.type === 'pomodoro');
      if (!w) return { available: false, message: 'No Pomodoro widget in active mode.' };
      w.data = w.data || {};
      pomoAdvance(w.data, Date.now());
      const run = w.data.run || { phase: 'focus', left: pomoPhaseLen(w.data, 'focus'), running: false };
      return {
        available: true,
        phase: run.phase,
        leftSeconds: Math.max(0, Math.round(run.running && run.endsAt ? (run.endsAt - Date.now()) / 1000 : (run.left ?? 0))),
        running: Boolean(run.running),
        todaySessions: w.data.today || 0,
        todayMinutes: w.data.todayMinutes || 0,
        round: w.data.round || 0,
      };
    },
  });

  reg.register({
    name: 'pomodoro_control',
    description: 'Control the Pomodoro timer (start, pause, reset, or skip phase; requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['start', 'pause', 'reset', 'skip'] },
      },
    },
    summarize: (a) => `Pomodoro: ${a.action} timer`,
    async execute(args) {
      const ctx = await loadState(store);
      const w = ctx?.widgets.find((x) => x?.type === 'pomodoro');
      if (!w) throw new Error('No Pomodoro widget found in the active mode.');
      w.data = w.data || {};
      pomoEnsureDay(w.data, Date.now());
      const d = w.data;
      if (!d.run) d.run = { phase: 'focus', left: pomoPhaseLen(d, 'focus'), running: false };
      const r = d.run;
      const now = Date.now();
      if (args.action === 'start') {
        if (!r.running) {
          r.running = true;
          r.endsAt = now + Math.max(1, r.left || pomoPhaseLen(d, r.phase)) * 1000;
        }
      } else if (args.action === 'pause') {
        if (r.running && r.endsAt) r.left = Math.max(0, Math.round((r.endsAt - now) / 1000));
        r.running = false;
        delete r.endsAt;
      } else if (args.action === 'reset') {
        r.running = false;
        delete r.endsAt;
        r.left = pomoPhaseLen(d, r.phase);
      } else if (args.action === 'skip') {
        r.running = false;
        delete r.endsAt;
        r.phase = r.phase === 'focus' ? ((d.round || 0) % Math.max(2, d.every || 4) === 0 && (d.round || 0) > 0 ? 'long' : 'short') : 'focus';
        r.left = pomoPhaseLen(d, r.phase);
      }
      await saveState(store, ctx.state);
      return { action: args.action, phase: r.phase, running: Boolean(r.running), leftSeconds: Math.round(r.left || 0) };
    },
  });

  /* ---------------- APP DOCK & FOLDERS (read + approval-gated link add) ---------------- */

  reg.register({
    name: 'apps_list',
    description: 'List dock shortcuts and App Folders in the active SmartTabs mode (read-only).',
    mode: 'read',
    inputSchema: { type: 'object', properties: {} },
    summarize: () => 'List dock apps & folders',
    async execute() {
      const ctx = await loadState(store);
      if (!ctx) return { apps: [], folders: [] };
      const apps = (Array.isArray(ctx.profile.apps) ? ctx.profile.apps : []).slice(0, 60).map((a) => ({
        id: String(a.id || ''),
        name: String(a.name || '').slice(0, 60),
        url: safeHttpUrl(a.url) || '',
      }));
      const folders = ctx.widgets
        .filter((w) => w?.type === 'folder')
        .map((w) => ({
          id: String(w.id || ''),
          name: String(w.data?.title || 'App folder').slice(0, 40),
          appCount: Array.isArray(w.data?.ids) ? w.data.ids.length : 0,
        }));
      return { apps, folders };
    },
  });

  reg.register({
    name: 'folder_add_link',
    description: 'Add a validated http/https shortcut link to a chosen App Folder (requires user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['name', 'url'],
      properties: {
        folderId: { type: 'string', maxLength: 60 },
        name: { type: 'string', minLength: 1, maxLength: 50 },
        url: { type: 'string', minLength: 8, maxLength: 300 },
      },
    },
    summarize: (a) => `Add shortcut "${a.name}" (${a.url}) to App Folder`,
    async execute(args) {
      const safe = safeHttpUrl(args.url);
      if (!safe) throw new Error('Only valid http:// or https:// URLs can be added.');
      if (!isEligibleTabUrl(safe)) {
        throw new Error('This URL is excluded by SmartTabs AI policy.');
      }
      const ctx = await loadState(store);
      if (!ctx) throw new Error('SmartTabs state is unavailable.');
      const folder = args.folderId
        ? ctx.widgets.find((w) => w?.type === 'folder' && w.id === args.folderId)
        : ctx.widgets.find((w) => w?.type === 'folder');
      if (!folder) throw new Error('No App Folder widget found in the active mode.');
      ctx.profile.apps = Array.isArray(ctx.profile.apps) ? ctx.profile.apps : [];
      let existing = ctx.profile.apps.find((a) => safeHttpUrl(a?.url) === safe);
      if (!existing) {
        existing = { id: uid('app'), name: args.name, url: safe };
        ctx.profile.apps.push(existing);
      }
      folder.data = folder.data || {};
      folder.data.ids = Array.isArray(folder.data.ids) ? folder.data.ids : [];
      if (!folder.data.ids.includes(existing.id)) folder.data.ids.push(existing.id);
      await saveState(store, ctx.state);
      return { added: { id: existing.id, name: existing.name, url: safe }, folderId: folder.id };
    },
  });

  /* ---------------- DEVELOPER ACTIVITY (read-only, local cache ONLY, ZERO credentials) ---------------- */

  reg.register({
    name: 'dev_activity_summary',
    description: 'Summarize already-cached local GitHub, GitLab, and Jira widget info without making network calls or reading tokens.',
    mode: 'read',
    inputSchema: { type: 'object', properties: {} },
    summarize: () => 'Summarize cached developer activity',
    async execute() {
      const ctx = await loadState(store);
      if (!ctx) return { github: [], gitlab: [], jira: [] };

      const github = [];
      for (const w of ctx.widgets.filter((x) => x?.type === 'github')) {
        const user = String(w.data?.user || '').trim().toLowerCase();
        const entry = { username: user || 'unset', totalContributions: null, reposCount: null, cached: false };
        if (user && /^[a-z0-9-]+$/i.test(user)) {
          try {
            const got = await store.get('ghcache:' + user);
            const cached = got?.['ghcache:' + user];
            if (cached && typeof cached === 'object') {
              entry.cached = true;
              if (typeof cached.total === 'number') entry.totalContributions = cached.total;
              else if (Array.isArray(cached.days)) entry.totalContributions = cached.days.reduce((s, d) => s + (Number(d?.count) || 0), 0);
              if (Array.isArray(cached.repos)) entry.reposCount = cached.repos.length;
            }
          } catch { /* ignore cache miss */ }
        }
        github.push(entry);
      }

      // Strictly read NON-SECRET widget config ONLY — never touch gitlab:auth or jira:auth!
      const gitlab = ctx.widgets
        .filter((x) => x?.type === 'gitlab')
        .map((w) => ({
          title: String(w.data?.title || 'GitLab').slice(0, 40),
          project: String(w.data?.project || '').slice(0, 80),
          connectedFlag: Boolean(w.data?.connected),
        }));
      const jira = ctx.widgets
        .filter((x) => x?.type === 'jira')
        .map((w) => ({
          title: String(w.data?.title || 'Jira').slice(0, 40),
          board: String(w.data?.board || w.data?.project || '').slice(0, 80),
          connectedFlag: Boolean(w.data?.connected),
        }));

      return { source: 'local_cache_only', github, gitlab, jira };
    },
  });

  return reg;
}
