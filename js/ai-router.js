// Explicit search-bar slash-command router for DevTab Phase 6.
// Ordinary queries NEVER silently hit AI — activation is always explicit.

export const AI_SHORTCUTS = [
  { cmd: '/gpt', aliases: ['/chatgpt'], name: 'ChatGPT', kind: 'web', url: (q) => `https://chatgpt.com/?q=${encodeURIComponent(q)}` },
  { cmd: '/claude', aliases: [], name: 'Claude', kind: 'web', url: (q) => `https://claude.ai/new?q=${encodeURIComponent(q)}` },
  { cmd: '/gemini', aliases: [], name: 'Gemini', kind: 'web', copy: true, url: (q) => `https://gemini.google.com/app?q=${encodeURIComponent(q)}` },
  { cmd: '/perplexity', aliases: ['/px'], name: 'Perplexity', kind: 'web', url: (q) => `https://www.perplexity.ai/search?q=${encodeURIComponent(q)}` },
  { cmd: '/github', aliases: ['/gh'], name: 'GitHub', kind: 'web', url: (q) => `https://github.com/search?q=${encodeURIComponent(q)}` },
  { cmd: '/youtube', aliases: ['/yt'], name: 'YouTube', kind: 'web', url: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` },
  { cmd: '/google', aliases: ['/g'], name: 'Google', kind: 'web', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  { cmd: '/ai', aliases: [], name: 'SmartTabs AI', kind: 'ai' },
  { cmd: '/task', aliases: [], name: 'Draft task', kind: 'draft-task' },
  { cmd: '/tasks', aliases: ['/overdue'], name: 'View tasks', kind: 'local-tasks' },
  { cmd: '/projects', aliases: [], name: 'View projects', kind: 'local-projects' },
];

/**
 * Parse an explicit slash command from search bar input.
 * Returns null for ordinary searches so existing search behavior is 100% preserved.
 */
export function parseSearchCommand(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith('/')) return null;
  const sp = s.search(/\s/);
  const head = (sp < 0 ? s : s.slice(0, sp)).toLowerCase();
  const rest = sp < 0 ? '' : s.slice(sp + 1).trim();

  for (const sc of AI_SHORTCUTS) {
    if (head === sc.cmd || sc.aliases.includes(head)) {
      if (sc.kind === 'web') {
        if (!rest) return null; // wait until user types a query
        return { kind: 'web', shortcut: sc, query: rest, url: sc.url(rest), copy: !!sc.copy };
      }
      return { kind: sc.kind, shortcut: sc, query: rest, command: head };
    }
  }
  return null;
}

/**
 * Extract structured TASK_DRAFT suggestions from an AI response so the UI can
 * display explicit Approve / Discard cards instead of silently modifying data.
 */
export function extractTaskDrafts(text) {
  const drafts = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*(?:[-*]\s*)?TASK_DRAFT:\s*(.+)$/i);
    if (!m) continue;
    const parts = m[1].split('|').map((x) => x.trim());
    const title = (parts[0] || '').slice(0, 120);
    if (!title) continue;
    const prioRaw = (parts[1] || '').toLowerCase();
    const priority = prioRaw === 'high' || prioRaw === 'med' || prioRaw === 'low' ? prioRaw : '';
    const dueRaw = parts[2] || '';
    const due = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : '';
    drafts.push({ text: title, priority, due });
  }
  return drafts.slice(0, 6);
}
