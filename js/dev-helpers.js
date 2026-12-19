// Pure, DOM-free Developer Workspace helpers for DevTab Phase 4.
// Directly unit-testable in Node without browser globals.
import { safeHttpUrl, parseDayKey } from './productivity.js';

export const escapeRegExp = (s) => String(s ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------------- GitHub helpers ---------------- */

const GH_USER_RE = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const GH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidGhUsername(raw) {
  const name = String(raw || '').trim().replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').split(/[/?#]/)[0];
  return GH_USER_RE.test(name) ? name : '';
}

export function safeGhDate(raw) {
  const s = String(raw || '').trim();
  return GH_DATE_RE.test(s) && parseDayKey(s) ? s : '';
}

export function parseGitHubRepos(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const url = safeHttpUrl(r.html_url);
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, 100) : '';
    if (!name || !url) continue;
    out.push({
      id: r.id ?? name,
      name,
      url,
      desc: typeof r.description === 'string' ? r.description.trim().slice(0, 160) : '',
      lang: typeof r.language === 'string' ? r.language.trim().slice(0, 32) : '',
      stars: Number.isFinite(r.stargazers_count) ? Math.max(0, Math.floor(r.stargazers_count)) : 0,
      fork: !!r.fork,
      updatedAt: typeof r.updated_at === 'string' ? r.updated_at : '',
    });
  }
  return out;
}

export function parseGitHubProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const login = typeof raw.login === 'string' ? raw.login.trim() : '';
  if (!login) return null;
  return {
    login,
    name: typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : login,
    avatar: safeHttpUrl(raw.avatar_url),
    url: safeHttpUrl(raw.html_url) || `https://github.com/${encodeURIComponent(login)}`,
    publicRepos: Number.isFinite(raw.public_repos) ? Math.max(0, Math.floor(raw.public_repos)) : 0,
    followers: Number.isFinite(raw.followers) ? Math.max(0, Math.floor(raw.followers)) : 0,
  };
}

/* ---------------- App Folder cross-mode safe reorder ---------------- */

/**
 * Reorders `fromId` relative to `targetId` within `visibleIds`, while
 * preserving any app IDs in `allIds` that belong to OTHER modes (not in `visibleIds`),
 * removing duplicates, and ignoring self-drops or invalid IDs.
 * Returns a new deduplicated array of IDs (does not mutate input), or null on no-op.
 */
export function reorderFolderIds(allIds, visibleIds, fromId, targetId, after = false) {
  if (!Array.isArray(allIds) || !Array.isArray(visibleIds)) return null;
  if (!fromId || !targetId || fromId === targetId) return null;
  const visSet = new Set(visibleIds);
  if (!visSet.has(fromId) || !visSet.has(targetId)) return null;

  // Deduplicate existing full list while preserving order
  const seen = new Set();
  const dedupAll = [];
  for (const id of allIds) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    dedupAll.push(id);
  }
  // Hidden IDs belonging to other modes stay untouched
  const hidden = dedupAll.filter((id) => !visSet.has(id));
  const visOrdered = dedupAll.filter((id) => visSet.has(id));

  const fromIdx = visOrdered.indexOf(fromId);
  const toIdx = visOrdered.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return null;

  const [moved] = visOrdered.splice(fromIdx, 1);
  const newToIdx = visOrdered.indexOf(targetId);
  if (newToIdx < 0) return null;
  visOrdered.splice(newToIdx + (after ? 1 : 0), 0, moved);

  return [...visOrdered, ...hidden];
}

/* ---------------- Dock multi-mode safe transfer ---------------- */

/**
 * Safely moves an app by `appId` from `sourceProfile` to `targetProfile`.
 * Prevents duplicates, missing-profile crashes, self-moves, and mutating unrelated modes.
 * Returns { ok: boolean, reason?: string, moved?: object }.
 */
export function moveDockAppToMode(sourceProfile, targetProfile, appId) {
  if (!sourceProfile || !targetProfile) return { ok: false, reason: 'missing-profile' };
  if (sourceProfile.id === targetProfile.id) return { ok: false, reason: 'same-profile' };
  if (!Array.isArray(sourceProfile.apps)) sourceProfile.apps = [];
  if (!Array.isArray(targetProfile.apps)) targetProfile.apps = [];

  const idx = sourceProfile.apps.findIndex((a) => a?.id === appId);
  if (idx < 0) return { ok: false, reason: 'not-found' };

  const [app] = sourceProfile.apps.splice(idx, 1);
  const alreadyInTarget = targetProfile.apps.some((a) => a?.id === app.id);
  if (!alreadyInTarget) targetProfile.apps.push(app);
  return { ok: true, moved: app, deduplicated: alreadyInTarget };
}

/* ---------------- Developer Project Tracker ---------------- */

export const PROJECT_STATUSES = [
  { id: 'planning', label: 'Planning' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'completed', label: 'Completed' },
];

const STATUS_IDS = new Set(PROJECT_STATUSES.map((s) => s.id));

export function normalizeProject(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
  if (!name) return null;
  const status = STATUS_IDS.has(raw.status) ? raw.status : 'planning';

  let progress = null;
  if (raw.progress !== null && raw.progress !== undefined && raw.progress !== '') {
    const n = Number(raw.progress);
    if (Number.isFinite(n)) progress = Math.max(0, Math.min(100, Math.round(n)));
  }

  const stackArr = Array.isArray(raw.stack)
    ? raw.stack
    : String(raw.stack || '').split(',');
  const stack = [...new Set(stackArr.map((t) => String(t || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 10);

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : fallbackId || 'prj_' + Math.random().toString(36).slice(2, 10),
    name,
    desc: typeof raw.desc === 'string' ? raw.desc.trim().slice(0, 200) : '',
    status,
    stack,
    repoUrl: safeHttpUrl(raw.repoUrl || ''),
    liveUrl: safeHttpUrl(raw.liveUrl || ''),
    startDate: parseDayKey(raw.startDate) ? raw.startDate : '',
    deadline: parseDayKey(raw.deadline) ? raw.deadline : '',
    progress,
    notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 500) : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

export function filterProjects(list, query = '', statusFilter = 'all') {
  if (!Array.isArray(list)) return [];
  const q = String(query || '').trim().toLowerCase();
  return list.filter((p) => {
    if (!p) return false;
    if (statusFilter && statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (!q) return true;
    const hay = [p.name, p.desc, p.notes, ...(p.stack || [])].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function statusLabelOf(statusId) {
  return PROJECT_STATUSES.find((s) => s.id === statusId)?.label || 'Planning';
}
