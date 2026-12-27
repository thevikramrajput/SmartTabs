// Pomodoro, quick capture, calendar, calendar agenda, and the day weather card.
import { uiConfirm } from './ui-dialog.js';
import * as store from './store.js';
import { openNotes, listNotes, addNoteFromCapture, titleOf, snippetOf, when, NOTES_LOGO } from './notes.js';
import { fetchForecast, searchCities, currentPosition, iconSvg, iconColor, skyOf, describe, kindOf } from './weather.js';
import { fmtTime as fmtClock } from './timefmt.js';
import { safeHttpUrl, localDayKey, pomoAdvance, pomoEnsureDay, pomoNextTickMs, pomoPhaseLen, filterNotes } from './productivity.js';
import { isValidGhUsername, safeGhDate, parseGitHubRepos, parseGitHubProfile, parseGitHubContributionsHtml } from './dev-helpers.js';

// Notes widgets redraw when notes change (here or in another tab).
const notesWidgets = new Set();
store.onChange?.((changes) => { if (changes.notes) for (const fn of [...notesWidgets]) fn(); });

const uid = () => Math.random().toString(36).slice(2, 10);
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const I = {
  pomo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="13" r="7.5"/><path d="M12 13V9.5M9 3.5h6"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M14 4v5h5M8 13h8M8 17h5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3.5v4M16 3.5v4"/></svg>',
  agenda: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M12 13v4M10 15h4"/></svg>',
  gh: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="4" width="4" height="4" rx="1.2" opacity=".35"/><rect x="10" y="4" width="4" height="4" rx="1.2"/><rect x="17" y="4" width="4" height="4" rx="1.2" opacity=".6"/><rect x="3" y="10" width="4" height="4" rx="1.2"/><rect x="10" y="10" width="4" height="4" rx="1.2" opacity=".35"/><rect x="17" y="10" width="4" height="4" rx="1.2"/><rect x="3" y="16" width="4" height="4" rx="1.2" opacity=".6"/><rect x="10" y="16" width="4" height="4" rx="1.2"/><rect x="17" y="16" width="4" height="4" rx="1.2" opacity=".35"/></svg>',
  wx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="8" cy="9" r="3"/><path d="M8 3.5v1.2M3.2 9H4.4M4.6 5.2l.8.8"/><path d="M7 18.5h10.2a3.6 3.6 0 0 0 .4-7.18 5.2 5.2 0 0 0-10 .9A3.1 3.1 0 0 0 7 18.5z"/></svg>',
};

function chime() {
  const ctx = new AudioContext();
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.value = 880;
  g.gain.setValueAtTime(0.05, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
  o.connect(g); g.connect(ctx.destination);
  o.start();
  o.stop(ctx.currentTime + 0.36);
  setTimeout(() => ctx.close(), 600);
}

/* ---------------- pomodoro ---------------- */

function pomoEnsure(d) {
  d.focus = d.focus || 25;
  d.short = d.short || 5;
  d.long = d.long || 15;
  d.every = d.every || 4;
  d.round = d.round || 0;
  pomoEnsureDay(d);
  if (!d.run) d.run = { phase: 'focus', left: pomoPhaseLen(d, 'focus'), running: false };
  return d.run;
}
const pomoSkip = new Map(); // widget id -> skip(), for the settings' Skip button
const pomoLen = (d, phase) => pomoPhaseLen(d, phase);
const phaseName = (p) => (p === 'focus' ? 'Focus' : p === 'long' ? 'Long break' : 'Break');

/* ---------------- calendar feed ---------------- */

function inZone(y, m, d, h, min, tz) {
  const guess = new Date(Date.UTC(y, m, d, h, min));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess);
  const n = (t) => +parts.find((p) => p.type === t).value;
  let hour = n('hour');
  if (hour === 24) hour = 0;
  const shown = Date.UTC(n('year'), n('month') - 1, n('day'), hour, n('minute'));
  return new Date(guess.getTime() - (shown - guess.getTime()));
}
function parseWhen(meta, value) {
  const tz = (meta.match(/TZID=([^;:]+)/) || [])[1];
  const allDay = /VALUE=DATE/i.test(meta) || /^\d{8}$/.test(value);
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  const y = +m[1], mo = +m[2] - 1, day = +m[3];
  if (allDay) return { date: new Date(y, mo, day), allDay: true };
  if (value.endsWith('Z')) return { date: new Date(Date.UTC(y, mo, day, +m[4], +m[5])), allDay: false };
  if (tz) { try { return { date: inZone(y, mo, day, +m[4], +m[5], tz), allDay: false }; } catch { /* fall through */ } }
  return { date: new Date(y, mo, day, +m[4] || 0, +m[5] || 0), allDay: false };
}
function parseIcs(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = []; continue; }
    if (line === 'END:VEVENT') {
      if (cur) events.push(cur);
      cur = null;
      continue;
    }
    if (cur) cur.push(line);
  }
  const clean = (s) => s.replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
  return events.map((rows) => {
    const field = (name) => rows.find((r) => r === name || r.startsWith(name + ';') || r.startsWith(name + ':'));
    const read = (name) => {
      const row = field(name);
      if (!row) return null;
      const i = row.indexOf(':');
      return { meta: row.slice(0, i), value: clean(row.slice(i + 1)) };
    };
    const start = read('DTSTART');
    const end = read('DTEND');
    const title = read('SUMMARY');
    if (!start || !title?.value) return null;
    const s = parseWhen(start.meta, start.value);
    const e = end ? parseWhen(end.meta, end.value) : null;
    if (!s) return null;
    const org = read('ORGANIZER');
    const who = (org?.meta.match(/CN="?([^";:]+)/) || [])[1] || '';
    return { title: title.value, loc: read('LOCATION')?.value || '', who, url: read('URL')?.value || '', start: s.date, end: e?.date || null, allDay: s.allDay };
  }).filter(Boolean);
}
const icsCache = new Map();
async function loadEvents(url) {
  const safe = safeHttpUrl(url);
  if (!safe) throw new Error('Invalid calendar address');
  const hit = icsCache.get(safe);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(safe, { credentials: 'omit', signal: ctrl.signal });
    if (!r.ok) throw new Error('Calendar unavailable');
    const events = parseIcs(await r.text());
    const entry = { at: Date.now(), events };
    icsCache.set(safe, entry);
    return entry;
  } finally {
    clearTimeout(tid);
  }
}
function onDay(ev, day) {
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const to = new Date(from); to.setDate(to.getDate() + 1);
  const end = ev.end || new Date(ev.start.getTime() + (ev.allDay ? 86400000 : 0));
  return ev.start < to && end > from;
}

/* ---------------- GitHub contributions & public profile/repos ---------------- */
// Read from github.com/users/<name>/contributions (public page) + optional unauthenticated
// GitHub REST API for public profile & repos. Cached in chrome.storage.local under `ghcache:*`
// (strictly excluded from exportBackup()'s allowlist) instead of raw localStorage.
const GH_TTL = 30 * 60 * 1000;
const ghKey = (user) => 'ghcache:' + user.toLowerCase();

async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { credentials: 'omit', ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(tid);
  }
}

async function clearGhCache(user) {
  const lower = String(user || '').toLowerCase();
  if (!lower) return;
  try { await store.remove([ghKey(lower), 'ghcache:meta:' + lower]); } catch { /* ignore */ }
}

async function ensureGitHubHostPermission(request = false) {
  const perms = globalThis.chrome?.permissions;
  if (!perms?.contains) return true;
  const req = { origins: ['https://github.com/*', 'https://api.github.com/*'] };
  try {
    if (await perms.contains(req)) return true;
    if (request && perms.request) return Boolean(await perms.request(req));
    return false;
  } catch {
    return false;
  }
}

function requestGitHubHostPermissionNow() {
  const perms = globalThis.chrome?.permissions;
  if (!perms?.request) return Promise.resolve(true);
  try {
    return Promise.resolve(perms.request({ origins: ['https://github.com/*', 'https://api.github.com/*'] }))
      .then((ok) => Boolean(ok))
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

async function loadContrib(user, force = false) {
  const safeUser = isValidGhUsername(user);
  if (!safeUser) throw new Error('Invalid GitHub username.');
  const key = ghKey(safeUser);
  // One-time cleanup of legacy raw localStorage entry
  try { localStorage.removeItem('gh:' + safeUser.toLowerCase()); } catch { /* ignore */ }
  if (force) {
    await clearGhCache(safeUser);
  } else {
    try {
      const hit = (await store.get(key))[key];
      if (hit && Date.now() - hit.at < GH_TTL && Array.isArray(hit.days) && hit.days.length) return hit;
    } catch { /* no cache */ }
  }
  const hasPerm = await ensureGitHubHostPermission(false);
  if (!hasPerm) {
    throw new Error('GitHub access is disabled. Reload SmartTabs in chrome://extensions or allow https://github.com in Site access.');
  }
  let r;
  try {
    r = await fetchWithTimeout(
      `https://github.com/users/${encodeURIComponent(safeUser)}/contributions`,
      { headers: { Accept: 'text/html,application/xhtml+xml' } }
    );
  } catch {
    throw new Error('Could not reach GitHub. Reload SmartTabs in chrome://extensions and check your connection.');
  }
  if (r.status === 404) throw new Error(`No GitHub user "${safeUser}" found (404).`);
  if (r.status === 429) throw new Error('GitHub rate limit reached. Try again later.');
  if (!r.ok) throw new Error(`Couldn’t reach GitHub (HTTP ${r.status}).`);
  const parsed = parseGitHubContributionsHtml(await r.text());
  if (!parsed.days.length) throw new Error('Couldn’t read that contribution graph.');
  const data = { at: Date.now(), user: safeUser, days: parsed.days, total: parsed.total };
  try { await store.set({ [key]: data }); } catch { /* full */ }
  return data;
}

async function loadGitHubMeta(user, force = false) {
  const safeUser = isValidGhUsername(user);
  if (!safeUser) return { profile: null, repos: [], rateLimited: false, at: 0 };
  const key = 'ghcache:meta:' + safeUser.toLowerCase();
  if (!force) {
    try {
      const hit = (await store.get(key))[key];
      if (hit && Date.now() - hit.at < GH_TTL) return hit;
    } catch { /* ignore */ }
  }
  const headers = { Accept: 'application/vnd.github+json' };
  let prRes, rpRes;
  try {
    [prRes, rpRes] = await Promise.all([
      fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(safeUser)}`, { headers }),
      fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(safeUser)}/repos?sort=updated&per_page=8`, { headers }),
    ]);
  } catch {
    return { profile: null, repos: [], rateLimited: false, error: 'network', at: Date.now() };
  }
  const rateLimited = prRes.status === 429 || rpRes.status === 429 || prRes.status === 403 || rpRes.status === 403;
  if (rateLimited) return { profile: null, repos: [], rateLimited: true, at: Date.now() };
  const profile = prRes.ok ? parseGitHubProfile(await prRes.json().catch(() => null)) : null;
  const repos = rpRes.ok ? parseGitHubRepos(await rpRes.json().catch(() => [])) : [];
  const data = { at: Date.now(), profile, repos, rateLimited: false };
  try { await store.set({ [key]: data }); } catch { /* full */ }
  return data;
}
function contribStreak(days) {
  let i = days.length - 1;
  if (i >= 0 && !days[i].level) i--; // today can still be empty
  let n = 0;
  for (; i >= 0 && days[i].level; i--) n++;
  return n;
}

const wxCache = new Map();

export const extraWidgets = {
  pomodoro: {
    name: 'Pomodoro',
    description: 'Focus timer with breaks. A line runs around the edge as time passes.',
    icon: I.pomo,
    hideName: true, // the timer says what it is
    theme: {}, // its own look ("Default"): solid dark with a blue progress edge
    size: '2x2',
    sizes: ['2x2', '2x4', '4x2', '4x4'],
    create: () => ({ focus: 25, short: 5, long: 15, every: 4, chime: true, goal: 8 }),
    mount(body, w, api) {
      const d = w.data;
      if (d.auto !== undefined) { d.autoBreak = d.autoFocus = !!d.auto; delete d.auto; } // older single switch
      const run = pomoEnsure(d);
      // Catch up silently on mount if a running timer finished while the tab was closed
      const initAdv = pomoAdvance(d, Date.now());
      if (initAdv.changed) api.save();

      body.innerHTML = `
        <div class="pm">
          <button type="button" class="pm-skip"><span class="pm-skip-label">Skip to break</span><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M6 6l6 6-6 6M13 6l6 6-6 6"/></svg></button>
          <div class="pm-time">25:00</div>
          <div class="pm-dots" aria-hidden="true"></div>
          <div class="pm-phase"></div>
          <button type="button" class="pm-go">Start</button>
          <input class="pm-task" type="text" maxlength="60" placeholder="What are you focusing on?" aria-label="Focus task">
          <div class="pm-meta"></div>
          <div class="pm-notice" role="status" aria-live="polite" hidden></div>
        </div>`;
      const $ = (c) => body.querySelector(c);
      const time = $('.pm-time'), phase = $('.pm-phase'), go = $('.pm-go'), dots = $('.pm-dots'), meta = $('.pm-meta'), task = $('.pm-task');
      const skipBtn = $('.pm-skip'), skipLabel = $('.pm-skip-label'), notice = $('.pm-notice');
      task.value = d.task || '';
      task.hidden = d.showTask === false;
      task.addEventListener('change', () => { d.task = task.value.trim(); api.save(); });
      dots.hidden = d.showDots === false;

      // A line around the widget's edge, starting at the top middle and running clockwise.
      const card = body.closest('.widget');
      const NS = 'http://www.w3.org/2000/svg';
      const ring = document.createElementNS(NS, 'svg');
      ring.setAttribute('class', 'pm-ring');
      ring.setAttribute('aria-hidden', 'true');
      ring.innerHTML = '<path class="pm-ring-track" pathLength="100"/><path class="pm-ring-line" pathLength="100"/>';
      if (d.ring !== false) card?.append(ring);
      function shapeRing() {
        if (!card || !body.isConnected) return;
        const W = card.clientWidth, H = card.clientHeight;
        const r = Math.max(0, parseFloat(getComputedStyle(card).borderTopLeftRadius) - 3);
        const i = 3, x0 = i, y0 = i, x1 = W - i, y1 = H - i, mid = W / 2;
        const dpath = `M${mid},${y0} H${x1 - r} A${r},${r} 0 0 1 ${x1},${y0 + r} V${y1 - r} A${r},${r} 0 0 1 ${x1 - r},${y1} H${x0 + r} A${r},${r} 0 0 1 ${x0},${y1 - r} V${y0 + r} A${r},${r} 0 0 1 ${x0 + r},${y0} Z`;
        ring.setAttribute('viewBox', `0 0 ${W} ${H}`);
        ring.querySelectorAll('path').forEach((p) => p.setAttribute('d', dpath));
      }
      const ro = card ? new ResizeObserver(() => { if (!body.isConnected) { ro.disconnect(); ring.remove(); return; } shapeRing(); }) : null;
      if (ro && card) ro.observe(card);

      let tickTimer = 0;
      let noticeTimer = 0;
      let titleTimer = 0;

      function showNotice(text) {
        notice.textContent = text;
        notice.hidden = false;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
        // Subtle tab-title cue without requiring extra browser notification permissions
        const origTitle = document.title;
        if (origTitle && !origTitle.startsWith('⏰')) {
          document.title = `⏰ ${text} · ${origTitle}`;
          clearTimeout(titleTimer);
          titleTimer = setTimeout(() => {
            if (document.title.startsWith('⏰ ')) document.title = origTitle;
          }, 6000);
        }
      }

      function cleanup() {
        clearTimeout(tickTimer); tickTimer = 0;
        clearTimeout(noticeTimer);
        clearTimeout(titleTimer);
        ro?.disconnect();
        ring.remove();
        document.removeEventListener('visibilitychange', onVis);
      }

      function left() {
        return d.run.running && typeof d.run.endsAt === 'number'
          ? Math.max(0, Math.ceil((d.run.endsAt - Date.now()) / 1000))
          : d.run.left;
      }
      function fmtFocusMins(mins) {
        if (!mins) return '';
        if (mins < 60) return `${mins}m`;
        const h = Math.floor(mins / 60), m = mins % 60;
        return m ? `${h}h ${m}m` : `${h}h`;
      }
      function paint() {
        const r = d.run;
        const secs = left();
        const total = pomoLen(d, r.phase);
        const m = Math.floor(secs / 60), s = secs % 60;
        time.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        phase.textContent = phaseName(r.phase).toUpperCase();
        const next = r.phase !== 'focus' ? 'focus' : ((d.round || 0) + 1) % d.every === 0 ? 'long' : 'short';
        const skipTo = `Skip to ${phaseName(next).toLowerCase()}`;
        if (skipLabel.textContent !== skipTo) { skipLabel.textContent = skipTo; skipBtn.setAttribute('aria-label', skipTo); }
        go.textContent = r.running ? 'Pause' : (secs === total ? 'Start' : 'Resume');
        go.classList.toggle('running', r.running);
        card?.classList.toggle('pm-break', r.phase !== 'focus');
        const done = r.phase === 'long' ? d.every : (d.round || 0) % d.every;
        if (dots.childElementCount !== d.every) dots.innerHTML = '<i></i>'.repeat(d.every);
        [...dots.children].forEach((x, i) => x.classList.toggle('on', i < done));
        ring.querySelector('.pm-ring-line').style.strokeDashoffset = String(100 - (100 * (total - secs)) / total);
        ring.querySelector('.pm-ring-line').style.opacity = secs >= total ? '0' : '1';
        const goal = d.goal || 0;
        const countTxt = goal ? `${d.today || 0} of ${goal} today` : `${d.today || 0} session${d.today === 1 ? '' : 's'} today`;
        const minsTxt = fmtFocusMins(d.todayMinutes || 0);
        meta.textContent = minsTxt ? `${countTxt} · ${minsTxt}` : countTxt;
      }

      function scheduleTick() {
        clearTimeout(tickTimer); tickTimer = 0;
        if (!body.isConnected) return cleanup();
        const delay = pomoNextTickMs(d.run, Date.now());
        if (delay == null) return; // Zero idle polling when paused!
        tickTimer = setTimeout(() => {
          if (!body.isConnected) return cleanup();
          const res = pomoAdvance(d, Date.now());
          if (res.changed) api.save();
          if (res.completedNow && res.live) {
            if (d.chime !== false) { try { chime(); } catch { /* no audio */ } }
            showNotice(res.finishedPhase === 'focus' ? 'Focus complete' : 'Break over');
          }
          paint();
          scheduleTick();
        }, delay);
      }

      function skip() {
        const wasFocus = d.run.phase === 'focus';
        if (wasFocus) {
          d.round = (d.round || 0) + 1;
          d.today = (d.today || 0) + 1;
          d.todayMinutes = (d.todayMinutes || 0) + Math.max(1, Number(d.focus) || 25);
          d.run.phase = d.round % d.every === 0 ? 'long' : 'short';
        } else {
          d.run.phase = 'focus';
        }
        d.run.left = pomoLen(d, d.run.phase);
        d.run.running = false;
        delete d.run.endsAt;
        if (d.run.phase === 'focus' ? d.autoFocus : d.autoBreak) {
          d.run.endsAt = Date.now() + d.run.left * 1000;
          d.run.running = true;
        }
        api.save();
        paint();
        scheduleTick();
      }
      function start() {
        pomoEnsureDay(d, Date.now());
        d.run.endsAt = Date.now() + d.run.left * 1000;
        d.run.running = true;
        api.save();
        paint();
        scheduleTick();
      }
      function onVis() {
        if (!body.isConnected) return cleanup();
        if (document.hidden) { clearTimeout(tickTimer); tickTimer = 0; return; }
        const res = pomoAdvance(d, Date.now());
        if (res.changed) api.save();
        if (res.completedNow && res.live && d.chime !== false) {
          try { chime(); } catch { /* no audio */ }
          showNotice(res.finishedPhase === 'focus' ? 'Focus complete' : 'Break over');
        }
        paint();
        scheduleTick();
      }
      document.addEventListener('visibilitychange', onVis);

      go.addEventListener('click', () => {
        if (d.run.running) {
          d.run.left = left();
          d.run.running = false;
          delete d.run.endsAt;
          api.save();
          paint();
          scheduleTick();
        } else {
          start();
        }
      });
      skipBtn.addEventListener('click', skip);
      pomoSkip.set(w.id, skip);
      paint();
      scheduleTick();
    },
    chips: (w) => [
      { label: 'Edge line', title: 'A line around the edge that fills as time passes', get: () => w.data.ring !== false, set: (v) => { w.data.ring = v; } },
      { label: 'Dots', title: 'Finished focus sessions in this round', get: () => w.data.showDots !== false, set: (v) => { w.data.showDots = v; } },
      { label: 'Focus task', title: 'A line for what you are working on (bigger sizes)', get: () => w.data.showTask !== false, set: (v) => { w.data.showTask = v; } },
      { label: 'Chime', get: () => w.data.chime !== false, set: (v) => { w.data.chime = v; } },
    ],
    settings: (w) => {
      const d = w.data;
      // Changing a length resets the waiting (not running) timer to it.
      const fresh = () => { const run = d.run; if (run && !run.running) run.left = pomoLen(d, run.phase); };
      const preset = () => [d.focus, d.short, d.long].join('/');
      return [
        {
          label: 'Preset', choice: [['25/5/15', 'Classic'], ['50/10/20', 'Deep'], ['15/3/10', 'Quick']],
          hint: 'Classic 25/5 · Deep 50/10 · Quick 15/3', redraw: true,
          get: () => preset(), set: (v) => { [d.focus, d.short, d.long] = v.split('/').map(Number); fresh(); },
        },
        { label: 'Focus', redraw: true, stepper: { min: 5, max: 120, step: 5, unit: 'min' }, get: () => d.focus || 25, set: (v) => { d.focus = v; fresh(); } },
        { label: 'Break', redraw: true, stepper: { min: 1, max: 30, step: 1, unit: 'min' }, get: () => d.short || 5, set: (v) => { d.short = v; fresh(); } },
        { label: 'Long break', redraw: true, stepper: { min: 5, max: 60, step: 5, unit: 'min' }, get: () => d.long || 15, set: (v) => { d.long = v; fresh(); } },
        { label: 'Long break after', stepper: { min: 2, max: 8, step: 1, unit: 'sessions' }, get: () => d.every || 4, set: (v) => { d.every = v; } },
        { label: 'Daily goal', stepper: { min: 0, max: 16, step: 1, unit: 'sessions', zero: 'Off' }, get: () => d.goal ?? 8, set: (v) => { d.goal = v; } },
        { label: 'Start breaks on their own', get: () => !!d.autoBreak, set: (v) => { d.autoBreak = v; } },
        { label: 'Start focus on its own', hint: 'After a break ends', get: () => !!d.autoFocus, set: (v) => { d.autoFocus = v; } },
        {
          actions: [
            { label: 'Skip', run: () => { pomoSkip.get(w.id)?.(); } },
            { label: 'Reset', title: 'Back to the start of a focus session', run: () => { d.run = { phase: 'focus', left: (d.focus || 25) * 60, running: false }; d.round = 0; } },
            { label: 'Clear', title: 'Clear today’s session count', disabled: () => !d.today && !d.todayMinutes, run: () => { d.today = 0; d.todayMinutes = 0; } },
          ],
        },
      ];
    },
  },

  notes: {
    name: 'Notes',
    description: 'Your starred and latest notes from the Notes app. Click one to open it.',
    icon: `<img src="${NOTES_LOGO}" alt="">`,
    hideName: true, // it has its own heading with the Notes logo
    theme: {}, // its own look ("Default"): warm paper
    size: '2x2', // new ones start small
    sizes: ['2x2', '2x4', '4x2', '4x4'],
    create: () => ({ show: 'all' }),
    mount(body, w, api) {
      const d = w.data;
      const star = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M12 3.8l2.5 5.1 5.6.8-4 3.9 1 5.6-5.1-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.8z"/></svg>';
      const findIco = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5"/></g></svg>';
      body.innerHTML = `
        <div class="nw">
          <div class="nw-head">
            <button type="button" class="nw-title">Notes</button>
            <span class="nw-count"></span>
            <button type="button" class="nw-find-btn" aria-label="Search notes" title="Search notes">${findIco}</button>
            <button type="button" class="nw-new" aria-label="New note" title="New note"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg></button>
          </div>
          <input class="nw-search" type="search" placeholder="Filter notes…" aria-label="Filter notes" hidden>
          <ul class="nw-list"></ul>
          <div class="nw-empty" hidden></div>
        </div>`;
      const list = body.querySelector('.nw-list');
      const empty = body.querySelector('.nw-empty');
      const findBtn = body.querySelector('.nw-find-btn');
      const searchIn = body.querySelector('.nw-search');
      let q = '';
      findBtn.addEventListener('click', () => {
        searchIn.hidden = !searchIn.hidden;
        if (!searchIn.hidden) searchIn.focus();
        else if (q) { q = ''; searchIn.value = ''; draw(); }
      });
      searchIn.addEventListener('input', () => { q = searchIn.value; draw(); });
      searchIn.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); q = ''; searchIn.value = ''; searchIn.hidden = true; draw(); }
      });
      body.querySelector('.nw-title').addEventListener('click', () => openNotes());
      body.querySelector('.nw-new').addEventListener('click', () => openNotes(null, { create: true }));
      let first = true;
      async function draw() {
        if (!body.isConnected && !first) { notesWidgets.delete(draw); return; }
        const all = await listNotes();
        const base = d.show === 'starred' ? all.filter((n) => n.star) : all;
        const notes = filterNotes(base, q);
        body.querySelector('.nw-count').textContent = all.length ? String(all.length) : '';
        empty.hidden = notes.length > 0;
        empty.textContent = q.trim()
          ? 'No matching notes.'
          : d.show === 'starred' && all.length
            ? 'No starred notes yet. Star one in Notes.'
            : 'No notes yet. Press + to write one.';
        list.replaceChildren(...notes.slice(0, 12).map((n, i) => {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'nw-note' + (n.star ? ' starred' : '');
          b.innerHTML = `<span class="nw-row"><b></b>${n.star ? `<i class="nw-star" aria-label="Starred">${star}</i>` : ''}<time></time></span><span class="nw-snip"></span>`;
          b.querySelector('b').textContent = titleOf(n);
          b.querySelector('time').textContent = when(n.at);
          b.querySelector('.nw-snip').textContent = snippetOf(n) || '';
          b.title = `Open “${titleOf(n)}”`;
          b.addEventListener('click', () => openNotes(n.id));
          if (first) b.style.animationDelay = `${i * 45}ms`;
          li.append(b);
          return li;
        }));
        list.classList.toggle('fan', first);
        first = false;
        requestAnimationFrame(trim);
      }
      // Only whole notes: hide any that would be cut off at the bottom.
      function trim() {
        const max = list.clientHeight + 1;
        for (const li of list.children) { li.hidden = false; }
        for (const li of list.children) { if (li.offsetTop + li.offsetHeight > max) li.hidden = true; }
      }
      const ro = new ResizeObserver(() => { if (!body.isConnected) { ro.disconnect(); return; } trim(); });
      ro.observe(list);
      body.querySelector('.nw').classList.toggle('no-snip', d.snippets === false);
      body.querySelector('.nw').classList.toggle('no-time', d.times === false);
      notesWidgets.add(draw);
      draw();
    },
    chips: (w) => [
      { label: 'Preview', title: 'A line of each note under its title', get: () => w.data.snippets !== false, set: (v) => { w.data.snippets = v; } },
      { label: 'Time', title: 'When each note was last changed', get: () => w.data.times !== false, set: (v) => { w.data.times = v; } },
    ],
    settings: (w) => [
      { label: 'Show', choice: [['all', 'Recent'], ['starred', 'Starred']], hint: 'Starred notes are always first', get: () => w.data.show || 'all', set: (v) => { w.data.show = v; } },
      { note: 'Click a note to open it in Notes. Star notes there with ☆ (or ⌘D).' },
      { actions: [{ label: 'New note', run: () => { openNotes(null, { create: true }); } }, { label: 'Open Notes', run: () => { openNotes(); } }] },
    ],
  },

  capture: {
    // (kept as "capture" so existing notes carry over)
    name: 'Sticky note',
    editFocus: '.sn-text', // Settings just puts you in the note
    description: 'A sticky note. Tap and type. Right-click to change its colour.',
    icon: I.note,
    hideName: true,
    size: '2x2',
    sizes: ['2x2', '2x4', '4x2', '4x4'],
    // Right-click colours (pastels)
    colors: [
      ['#f6d47a', 'Butter'], ['#f7bfa6', 'Peach'], ['#f5bcd3', 'Rose'], ['#d3c3f3', 'Lavender'],
      ['#b4d8f6', 'Sky'], ['#b5e3c8', 'Mint'], ['#d7e6ad', 'Pistachio'], ['#ece5d8', 'Paper'],
    ],
    create: () => ({ text: '', color: '#f6d47a', at: Date.now() }),
    mount(body, w, api) {
      const d = w.data;
      // Older Quick capture data: the draft plus kept notes become the note's text.
      if (d.text == null) {
        d.text = [d.draft, ...(d.notes || []).map((n) => n.text)].filter((t) => t && t.trim()).join('\n\n');
        d.at = d.notes?.[0]?.at || Date.now();
        delete d.draft; delete d.notes;
      }
      d.recent = Array.isArray(d.recent) ? d.recent.slice(0, 5) : [];
      const card = body.closest('.widget');
      if (card) card.style.setProperty('--note', d.color || '#f6d47a');
      const ideas = ['Write something worth remembering', 'A thought, a list, a reminder…', 'What’s on your mind?', 'Jot it down before it’s gone'];
      body.innerHTML = `
        <textarea class="sn-text" maxlength="2000" aria-label="Sticky note"></textarea>
        <div class="sn-recent" hidden></div>
        <div class="sn-bar">
          <time class="sn-date"></time>
          <span class="sn-state" aria-live="polite"></span>
          <div class="sn-acts">
            <button type="button" class="sn-act sn-hist" title="Recent captures" aria-label="Recent captures" hidden>Recent</button>
            <button type="button" class="sn-act sn-to-todo" title="Send to To-do widget">+ To-do</button>
            <button type="button" class="sn-act sn-to-note" title="Save as a note">→ Note</button>
          </div>
        </div>`;
      const text = body.querySelector('.sn-text'), date = body.querySelector('.sn-date');
      const stateEl = body.querySelector('.sn-state');
      const histBox = body.querySelector('.sn-recent');
      const histBtn = body.querySelector('.sn-hist');
      const todoBtn = body.querySelector('.sn-to-todo');
      const noteBtn = body.querySelector('.sn-to-note');
      text.placeholder = ideas[(w.id.charCodeAt(w.id.length - 1) || 0) % ideas.length];
      text.value = d.text;
      const paintDate = () => { date.textContent = new Date(d.at || Date.now()).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
      let flashT = 0;
      const flash = (msg) => {
        stateEl.textContent = msg;
        clearTimeout(flashT);
        flashT = setTimeout(() => { stateEl.textContent = ''; }, 2000);
      };
      const pushRecent = (val) => {
        const clean = val.trim();
        if (!clean) return;
        d.recent = [{ id: uid(), text: clean.slice(0, 400), at: Date.now() }, ...d.recent.filter((x) => x.text !== clean)].slice(0, 5);
        histBtn.hidden = !d.recent.length;
      };
      const paintRecent = () => {
        histBtn.hidden = !d.recent.length;
        if (histBox.hidden) return;
        histBox.innerHTML = '';
        if (!d.recent.length) { histBox.hidden = true; return; }
        for (const r of d.recent) {
          const row = document.createElement('div');
          row.className = 'sn-rec-row';
          row.innerHTML = '<button type="button" class="sn-rec-txt" title="Restore capture"></button><button type="button" class="sn-rec-del" aria-label="Delete capture">×</button>';
          row.querySelector('.sn-rec-txt').textContent = r.text.replace(/\s+/g, ' ');
          row.querySelector('.sn-rec-txt').addEventListener('click', () => {
            text.value = r.text;
            d.text = r.text;
            d.at = Date.now();
            histBox.hidden = true;
            paintDate();
            api.save();
            flash('Restored');
          });
          row.querySelector('.sn-rec-del').addEventListener('click', () => {
            d.recent = d.recent.filter((x) => x.id !== r.id);
            api.save();
            paintRecent();
          });
          histBox.append(row);
        }
      };
      histBtn.addEventListener('click', () => { histBox.hidden = !histBox.hidden; paintRecent(); });
      todoBtn.addEventListener('click', () => {
        const val = text.value.trim();
        if (!val) { flash('Type something first'); text.focus(); return; }
        if (!api.addTodoTask?.(val)) { flash('Add a To-do widget first'); return; }
        pushRecent(val);
        text.value = '';
        d.text = '';
        d.at = Date.now();
        api.save();
        paintDate();
        flash('Added to To-do');
      });
      noteBtn.addEventListener('click', async () => {
        const val = text.value.trim();
        if (!val) { flash('Type something first'); text.focus(); return; }
        await addNoteFromCapture(val);
        pushRecent(val);
        text.value = '';
        d.text = '';
        d.at = Date.now();
        api.save();
        paintDate();
        flash('Saved to Notes');
      });

      let t = 0, pending = false;
      const flush = () => {
        if (!pending) return;
        pending = false;
        clearTimeout(t);
        api.save();
        stateEl.textContent = 'Saved';
        clearTimeout(flashT);
        flashT = setTimeout(() => { stateEl.textContent = ''; }, 1400);
      };
      text.addEventListener('input', () => {
        d.text = text.value;
        d.at = Date.now();
        pending = true;
        stateEl.textContent = 'Saving…';
        paintDate();
        clearTimeout(t);
        t = setTimeout(flush, 400);
      });
      text.addEventListener('blur', flush);
      text.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); flush(); }
      });
      paintDate();
      histBtn.hidden = !d.recent.length;
    },
  },

  calendar: {
    name: 'Calendar',
    description: 'This week or month, with reminders on the days you mark.',
    icon: I.cal,
    hideName: true, // the month says what it is
    theme: {}, // its own look ("Default"): frosted grey glass
    size: '2x2', // new ones start small
    sizes: ['2x2', '4x2', '4x4'],
    create: () => ({ marks: {}, view: 'week' }),
    mount(body, w, api) {
      const d = w.data;
      d.marks = d.marks || {};
      // Older versions marked days in five colors; now a day is simply marked (a white dot).
      for (const k of Object.keys(d.marks)) d.marks[k] = true;
      let sel = new Date();          // the selected day (today to start)
      let cursor = new Date();       // the month shown in Monthly
      const gear = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></g></svg>';
      const remIcon = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="14" height="14" rx="2.5"/><path d="M13 21l2-4 5.5-5.5a1.6 1.6 0 0 0-2.3-2.3L12.7 14.7l-1.2 4.3z"/></g></svg>';
      body.innerHTML = `
        <div class="cal">
          <div class="cal-top">
            <div class="cal-tabs" role="tablist" aria-label="Calendar view"><button type="button" role="tab" data-v="week">Weekly</button><button type="button" role="tab" data-v="month">Monthly</button></div>
            <button type="button" class="cal-gear" aria-label="Calendar settings">${gear}</button>
          </div>
          <div class="cal-head"><button type="button" class="cal-arrow" data-step="-1" aria-label="Previous">‹</button><span class="cal-month"></span><button type="button" class="cal-today" hidden>Today</button><button type="button" class="cal-arrow" data-step="1" aria-label="Next">›</button><span class="cal-num"></span></div>
          <div class="cal-days"></div>
          <div class="cal-foot">
            <button type="button" class="cal-rem">${remIcon}<span></span></button>
          </div>
        </div>`;
      const root = body.querySelector('.cal');
      const days = body.querySelector('.cal-days');
      const letters = () => (d.monday ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S']);
      const startOfWeek = (date) => { const x = new Date(date.getFullYear(), date.getMonth(), date.getDate()); x.setDate(x.getDate() - (d.monday ? (x.getDay() + 6) % 7 : x.getDay())); return x; };
      const view = () => (d.view === 'month' ? 'month' : 'week');

      function dayButton(date, out) {
        const key = dayKey(date);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cal-d' + (out ? ' out' : '') + (key === dayKey(new Date()) ? ' today' : '') + (key === dayKey(sel) ? ' sel' : '') + (d.marks[key] ? ' marked' : '');
        b.innerHTML = '<span></span><i aria-hidden="true"></i>';
        b.firstChild.textContent = String(date.getDate());
        b.setAttribute('aria-label', date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) + (d.marks[key] ? ', marked' : ''));
        b.setAttribute('aria-pressed', String(key === dayKey(sel)));
        // Click picks a day; clicking the picked day again marks or unmarks it.
        b.addEventListener('click', () => {
          if (key === dayKey(sel)) toggleMark(); else { sel = date; if (view() === 'month' && out) cursor = new Date(date.getFullYear(), date.getMonth(), 1); draw(); }
        });
        return b;
      }
      function toggleMark() {
        const key = dayKey(sel);
        if (d.marks[key]) delete d.marks[key]; else d.marks[key] = true;
        api.save();
        draw();
      }

      function draw() {
        root.dataset.view = view();
        body.querySelectorAll('.cal-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === view())));
        const shown = view() === 'month' ? cursor : sel;
        const monthEl = body.querySelector('.cal-month');
        const yr = shown.getFullYear() !== new Date().getFullYear() ? ` ${shown.getFullYear()}` : '';
        // Long names ("September") switch to the short form when they don't fit.
        fitMonth = () => {
          monthEl.textContent = shown.toLocaleDateString(undefined, { month: 'long' }) + yr;
          if (monthEl.scrollWidth > monthEl.clientWidth + 1) monthEl.textContent = shown.toLocaleDateString(undefined, { month: 'short' }) + yr;
        };
        requestAnimationFrame(fitMonth);
        body.querySelector('.cal-num').textContent = String(sel.getDate());
        days.innerHTML = letters().map((l) => `<span class="cal-l">${l}</span>`).join('');
        if (view() === 'week') {
          const s0 = startOfWeek(sel);
          for (let i = 0; i < 7; i++) { const x = new Date(s0); x.setDate(s0.getDate() + i); days.append(dayButton(x, false)); }
        } else {
          const y = cursor.getFullYear(), m = cursor.getMonth();
          const s0 = startOfWeek(new Date(y, m, 1));
          for (let i = 0; i < 42; i++) { const x = new Date(s0); x.setDate(s0.getDate() + i); days.append(dayButton(x, x.getMonth() !== m)); }
        }
        const marked = !!d.marks[dayKey(sel)];
        body.querySelector('.cal-rem span').textContent = marked ? 'Remove reminder' : 'Add reminder';
        body.querySelector('.cal-rem').classList.toggle('on', marked);
        const now = new Date();
        const away = view() === 'month'
          ? (cursor.getFullYear() !== now.getFullYear() || cursor.getMonth() !== now.getMonth())
          : (dayKey(sel) !== dayKey(now));
        body.querySelector('.cal-today').hidden = !away;
      }

      body.querySelector('.cal-today').addEventListener('click', () => {
        const now = new Date();
        sel = now;
        cursor = new Date(now.getFullYear(), now.getMonth(), 1);
        draw();
      });
      body.querySelectorAll('.cal-tabs button').forEach((b) => b.addEventListener('click', () => {
        d.view = b.dataset.v;
        if (d.view === 'month') cursor = new Date(sel.getFullYear(), sel.getMonth(), 1);
        api.save(); draw();
      }));
      body.querySelectorAll('.cal-arrow').forEach((b) => b.addEventListener('click', () => {
        const step = +b.dataset.step;
        if (view() === 'month') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + step, 1);
        else sel = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate() + 7 * step);
        draw();
      }));
      // Check again once the font has loaded and whenever the widget changes size.
      let fitMonth = () => {};
      document.fonts?.ready.then(() => fitMonth());
      const ro = new ResizeObserver(() => { if (!body.isConnected) { ro.disconnect(); return; } fitMonth(); });
      ro.observe(root);
      body.querySelector('.cal-gear').addEventListener('click', () => api.openSettings?.());
      body.querySelector('.cal-rem').addEventListener('click', toggleMark);
      draw();
    },
    settings: (w) => [
      { label: 'View', choice: [['week', 'Weekly'], ['month', 'Monthly']], get: () => (w.data.view === 'month' ? 'month' : 'week'), set: (v) => { w.data.view = v; } },
      { label: 'Week starts on', choice: [['sun', 'Sunday'], ['mon', 'Monday']], get: () => (w.data.monday ? 'mon' : 'sun'), set: (v) => { w.data.monday = v === 'mon'; } },
      { note: 'Click a day to pick it; click it again, or use Add reminder, to mark it with a dot.' },
      {
        actions: [{
          label: 'Clear marked days', disabled: () => !Object.keys(w.data.marks || {}).length,
          run: () => { w.data.marks = {}; },
        }],
      },
    ],
  },

  agenda: {
    // (kept as "agenda" so existing widgets carry over)
    name: 'Events',
    description: 'This week at a glance and the day’s events, from your calendar.',
    icon: I.agenda,
    theme: {}, // its own look ("Default"): warm paper
    size: '2x2', // new ones start small
    sizes: ['2x2', '2x4', '4x2', '4x4'],
    create: () => ({}),
    mount(body, w, api) {
      const d = w.data;
      const today = new Date();
      const dayKey = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
      let sel = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      let events = null;
      let updatedAt = 0;
      // the week (Monday first) around the chosen day
      const weekOf = (x) => {
        const mon = new Date(x); mon.setDate(x.getDate() - ((x.getDay() + 6) % 7));
        return [...Array(7)].map((_, i) => { const y = new Date(mon); y.setDate(mon.getDate() + i); return y; });
      };
      const REF_ICO = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M20 11a8 8 0 1 0-2.3 5.7L20 14M20 7v4h-4"/></svg>';
      body.innerHTML = `<div class="ev"><div class="ev-week"><div class="ev-month-row"><div class="ev-month"></div><div class="ev-tools"><button type="button" class="ev-today-btn" hidden>Today</button><button type="button" class="ev-refresh-btn" aria-label="Refresh events" title="Refresh events" hidden>${REF_ICO}</button></div></div><div class="ev-days" role="tablist" aria-label="This week"></div></div><div class="ev-list"></div></div>`;
      const month = body.querySelector('.ev-month'), daysEl = body.querySelector('.ev-days'), list = body.querySelector('.ev-list');
      const todayBtn = body.querySelector('.ev-today-btn');
      const refreshBtn = body.querySelector('.ev-refresh-btn');
      todayBtn.addEventListener('click', () => { sel = new Date(today.getFullYear(), today.getMonth(), today.getDate()); drawWeek(); drawList(); });
      refreshBtn.addEventListener('click', () => { if (!d.url) return; icsCache.delete(safeHttpUrl(d.url)); fetchNow(); });

      function drawWeek() {
        const week = weekOf(sel);
        month.textContent = sel.toLocaleDateString(undefined, { month: 'long' });
        todayBtn.hidden = dayKey(sel) === dayKey(today);
        refreshBtn.hidden = !d.url;
        if (updatedAt) refreshBtn.title = `Updated ${fmtClock(updatedAt, { minutes: 'auto' })} · Click to refresh`;
        daysEl.innerHTML = '';
        for (const day of week) {
          const b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('role', 'tab');
          const isToday = dayKey(day) === dayKey(today), isSel = dayKey(day) === dayKey(sel);
          b.className = 'ev-day' + (isToday ? ' today' : '') + (isSel ? ' sel' : '') + (day < today && !isToday ? ' past' : '');
          b.setAttribute('aria-selected', String(isSel));
          b.innerHTML = '<span class="ev-wd"></span><span class="ev-num"></span><i class="ev-dot"></i>';
          b.querySelector('.ev-wd').textContent = day.toLocaleDateString(undefined, { weekday: 'narrow' });
          b.querySelector('.ev-num').textContent = day.getDate();
          b.querySelector('.ev-dot').hidden = !events?.some((ev) => onDay(ev, day));
          b.setAttribute('aria-label', (isToday ? 'Today, ' : '') + day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
          b.addEventListener('click', () => { sel = day; drawWeek(); drawList(); });
          daysEl.append(b);
        }
      }

      const hue = (t) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
      const fmtTime = (x) => fmtClock(x, { minutes: 'auto' });

      function drawList() {
        list.innerHTML = '';
        if (!d.url) {
          // Not connected yet: the setup sits in the middle of the widget.
          list.innerHTML = '<div class="ev-setup"><p>See your week and the day’s events here.</p><button type="button" class="ev-connect">Connect to calendar</button></div>';
          list.querySelector('button').addEventListener('click', () => api.connect?.());
          return;
        }
        if (!events) { list.innerHTML = '<div class="ev-note">Loading events…</div>'; return; }
        const items = events.filter((ev) => onDay(ev, sel)).sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
        if (!items.length) {
          const n = document.createElement('div');
          n.className = 'ev-note';
          n.textContent = dayKey(sel) === dayKey(today) ? 'Nothing else today' : `Nothing on ${sel.toLocaleDateString(undefined, { weekday: 'long' })}`;
          list.append(n);
          return;
        }
        const now = Date.now();
        for (const ev of items) {
          // Security: allow ONLY safe http: / https: event URLs from external ICS feeds.
          // If an event has no URL, keep the Google Calendar day fallback. If it has an unsafe
          // protocol (e.g. javascript:, data:, file:), render a non-clickable row.
          const rawUrl = String(ev.url || '').trim();
          const safeUrl = rawUrl ? safeHttpUrl(rawUrl) : 'https://calendar.google.com/calendar/u/0/r/day';
          const rowEl = document.createElement(safeUrl ? 'a' : 'div');
          rowEl.className = 'ev-row' + (safeUrl ? '' : ' ev-nolink');
          if (safeUrl) {
            rowEl.href = safeUrl;
            rowEl.target = '_blank';
            rowEl.rel = 'noopener noreferrer';
          }
          const who = ev.who || ev.loc;
          const end = ev.end || new Date(ev.start.getTime() + 3600000);
          const live = !ev.allDay && ev.start <= now && end > now;
          const soon = !ev.allDay && ev.start > now && ev.start - now < 30 * 60000;
          rowEl.innerHTML = `<span class="ev-av"><span></span>${live || soon ? `<i class="${live ? 'live' : 'soon'}"></i>` : ''}</span><span class="ev-main"><b></b><small></small></span>${safeUrl ? '<svg class="ev-chev" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6"/></svg>' : ''}`;
          rowEl.querySelector('.ev-av').style.setProperty('--h', hue(who || ev.title));
          rowEl.querySelector('.ev-av span').textContent = (who || ev.title).trim().charAt(0).toUpperCase();
          rowEl.querySelector('b').textContent = ev.title;
          rowEl.querySelector('small').textContent = [ev.allDay ? 'All day' : fmtTime(ev.start), d.places === false ? '' : who].filter(Boolean).join(' • ');
          if (live) rowEl.title = 'Happening now';
          list.append(rowEl);
        }
      }

      function fetchNow() {
        if (!d.url) return;
        refreshBtn.classList.add('spin');
        loadEvents(d.url).then((res) => {
          if (!body.isConnected) return;
          refreshBtn.classList.remove('spin');
          events = res.events;
          updatedAt = res.at;
          drawWeek(); drawList();
        }).catch(() => {
          if (!body.isConnected) return;
          refreshBtn.classList.remove('spin');
          list.innerHTML = '<div class="ev-setup" role="alert"><p>Couldn’t reach your calendar.</p><div class="ev-err-acts"><button type="button" class="ev-connect ev-retry">Retry</button><button type="button" class="ev-connect ev-cfg">Settings</button></div></div>';
          list.querySelector('.ev-retry').addEventListener('click', () => { icsCache.delete(safeHttpUrl(d.url)); events = null; drawList(); fetchNow(); });
          list.querySelector('.ev-cfg').addEventListener('click', () => api.connect?.());
        });
      }

      drawWeek();
      drawList();
      if (d.url) fetchNow();
    },
    // Right-click → Settings, or the button in the widget: connect a calendar in a few steps.
    connect: {
      title: 'Connect your calendar',
      render(box, w, { done, close }) {
        const d = w.data;
        box.innerHTML = `
          <p class="cal-path" aria-label="Where to find it">
            <span>Settings</span><i>›</i><span>Settings for my calendars</span><i>›</i><span>Your calendar</span><i>›</i><span>Integrate calendar</span>
          </p>
          <ol class="wcn-steps cal-steps">
            <li><b>Open Google Calendar settings</b>
              <a class="cal-open" href="https://calendar.google.com/calendar/r/settings" target="_blank" rel="noopener">Open settings ↗</a>
              <small>On a computer. It opens in a new tab.</small></li>
            <li><b>Click your calendar in the left bar</b>
              <small>Scroll the left bar down to <em>Settings for my calendars</em> and click the calendar you want (it’s usually your name).</small></li>
            <li><b>Scroll down to “Integrate calendar”</b>
              <small>It’s near the bottom of that calendar’s page.</small></li>
            <li><b>Copy “Secret address in iCal format”</b>
              <small>Click the copy button next to it. Use the <em>secret</em> one, not the “Public address”.</small></li>
            <li><b>Paste it here</b></li>
          </ol>
          <input class="w-input wcn-input" type="url" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" aria-label="Calendar address">
          <p class="wcn-hint">The link stays on this computer. Keep it private: anyone with it can see your events.</p>
          <details class="cal-other">
            <summary>Using Outlook or Apple Calendar?</summary>
            <p><b>Outlook:</b> Settings › Calendar › Shared calendars › <em>Publish a calendar</em>. Pick your calendar and “Can view all details”, press Publish, then copy the <em>ICS</em> link.</p>
            <p><b>Apple (iCloud):</b> in the Calendar app, click the share icon next to the calendar, turn on <em>Public Calendar</em> and copy the link.</p>
          </details>
          <div class="wcn-actions">
            ${d.url ? '<button type="button" class="btn danger-ghost wcn-off">Disconnect</button>' : ''}
            <span></span>
            <button type="button" class="btn ghost wcn-cancel">Cancel</button>
            <button type="button" class="btn primary wcn-go">${d.url ? 'Save' : 'Connect'}</button>
          </div>`;
        const input = box.querySelector('input'), hint = box.querySelector('.wcn-hint'), go = box.querySelector('.wcn-go');
        input.value = d.url || '';
        setTimeout(() => input.focus(), 50);
        const submit = async () => {
          const url = input.value.trim().replace(/^webcal:/i, 'https:');
          if (!/^https:\/\//i.test(url)) { hint.textContent = 'Paste the full address, starting with https://'; hint.classList.add('err'); return; }
          go.disabled = true; go.textContent = 'Checking…';
          icsCache.delete(safeHttpUrl(url));
          try { await loadEvents(url); } catch {
            go.disabled = false; go.textContent = d.url ? 'Save' : 'Connect';
            hint.textContent = 'That address didn’t work. Make sure it’s the secret iCal address, not the public one.';
            hint.classList.add('err');
            return;
          }
          d.url = url;
          done();
        };
        go.addEventListener('click', submit);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        box.querySelector('.wcn-cancel').addEventListener('click', close);
        box.querySelector('.wcn-off')?.addEventListener('click', () => { delete d.url; done(); });
      },
    },
    chips: (w) => [
      { label: 'Who / where', title: 'The organiser or place under each event', get: () => w.data.places !== false, set: (v) => { w.data.places = v; } },
    ],
    settings: (w) => [
      {
        actions: [
          { label: 'Refresh now', disabled: () => !w.data.url, run: () => { icsCache.delete(safeHttpUrl(w.data.url)); } },
          { label: 'Open Calendar', run: () => { open('https://calendar.google.com/calendar/u/0/r/week', '_blank', 'noopener'); } },
        ],
      },
    ],
  },

  github: {
    name: 'GitHub',
    description: 'Contribution graph, streak, public profile and recent repositories.',
    icon: I.gh,
    hideName: true,
    theme: {}, // its own look ("Default"): white
    size: '4x2',
    sizes: ['2x4', '4x2', '4x4'],
    create: () => ({ view: 'contrib' }),
    mount(body, w, api) {
      const d = w.data;
      const safeUser = isValidGhUsername(d.user);
      if (!safeUser) {
        body.innerHTML = `<div class="gh-setup"><span class="gh-logo">${I.gh}</span><p>Your GitHub contributions and recent repos, right on your new tab.</p><button type="button">Connect GitHub</button></div>`;
        body.querySelector('button').addEventListener('click', () => api.connect?.());
        return;
      }
      const view = d.view === 'repos' || d.view === 'both' ? d.view : 'contrib';
      const REF_ICO = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M20 11a8 8 0 1 0-2.3 5.7L20 14M20 7v4h-4"/></svg>';
      body.innerHTML = `
        <div class="gh gh-v-${view}">
          <div class="gh-head">
            <b class="gh-total">–</b>
            <span class="gh-sub">contributions in the last year</span>
            <button type="button" class="gh-refresh" aria-label="Refresh GitHub data" title="Refresh">${REF_ICO}</button>
          </div>
          <div class="gh-grid" aria-hidden="true"></div>
          <ul class="gh-repos" hidden></ul>
          <p class="gh-note" hidden></p>
          <div class="gh-foot">
            <a class="gh-user" target="_blank" rel="noopener noreferrer"></a>
            <span class="gh-streak"><b>–</b> day streak</span>
          </div>
        </div>`;
      const grid = body.querySelector('.gh-grid');
      const reposEl = body.querySelector('.gh-repos');
      const noteEl = body.querySelector('.gh-note');
      const totalEl = body.querySelector('.gh-total');
      const subEl = body.querySelector('.gh-sub');
      const refBtn = body.querySelector('.gh-refresh');
      const userEl = body.querySelector('.gh-user');
      const profileUrl = `https://github.com/${encodeURIComponent(safeUser)}`;
      userEl.textContent = '@' + safeUser;
      userEl.href = profileUrl;
      body.querySelector('.gh-foot').hidden = d.showUser === false && d.showStreak === false;
      userEl.hidden = d.showUser === false;
      body.querySelector('.gh-streak').hidden = d.showStreak === false || view === 'repos';
      grid.hidden = view === 'repos';

      let contrib = null;
      // As many weeks as fit across, newest on the right; one column per week, Sunday at the top.
      function draw() {
        if (!contrib || grid.hidden) return;
        const h = grid.clientHeight, wd = grid.clientWidth;
        if (!h || !wd) return;
        const gap = Math.max(2, Math.round(h * 0.035));
        const cell = (h - gap * 6) / 7;
        const weeks = Math.max(1, Math.floor((wd + gap) / (cell + gap)));
        const last = contrib.days[contrib.days.length - 1];
        const lastDow = new Date(last.date + 'T00:00').getDay();
        const n = (weeks - 1) * 7 + lastDow + 1;
        const shown = contrib.days.slice(-n);
        grid.style.setProperty('--cell', cell + 'px');
        grid.style.setProperty('--gap', gap + 'px');
        grid.style.gridTemplateColumns = `repeat(${weeks}, var(--cell))`;
        // Safe DOM creation (no HTML string interpolation of scraped dates)
        const frag = document.createDocumentFragment();
        for (const x of shown) {
          const i = document.createElement('i');
          const lvl = Math.min(4, Math.max(0, Number(x.level) || 0));
          i.className = `l${lvl}`;
          const dt = safeGhDate(x.date);
          if (dt) i.setAttribute('title', dt);
          frag.append(i);
        }
        grid.replaceChildren(frag);
      }

      function paintRepos(meta) {
        if (view === 'contrib') { reposEl.hidden = true; return; }
        if (meta.rateLimited) {
          noteEl.hidden = false;
          noteEl.textContent = view === 'both'
            ? 'Repos paused (GitHub API rate limit). Showing contributions graph.'
            : 'GitHub API rate limit reached. Try again later.';
          reposEl.hidden = true;
          return;
        }
        if (meta.profile && view === 'repos') {
          totalEl.textContent = String(meta.profile.publicRepos);
          subEl.textContent = 'public repos';
        }
        if (!meta.repos.length) {
          noteEl.hidden = false;
          noteEl.textContent = 'No public repositories found.';
          reposEl.hidden = true;
          return;
        }
        noteEl.hidden = true;
        reposEl.hidden = false;
        const max = view === 'both' ? 4 : 8;
        reposEl.replaceChildren(...meta.repos.slice(0, max).map((repo) => {
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.className = 'gh-repo';
          a.href = repo.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          const top = document.createElement('span');
          top.className = 'gh-repo-top';
          const nm = document.createElement('b');
          nm.textContent = repo.name;
          top.append(nm);
          if (repo.stars > 0) {
            const st = document.createElement('span');
            st.className = 'gh-repo-stat';
            st.textContent = `★ ${repo.stars}`;
            top.append(st);
          }
          a.append(top);
          if (repo.desc || repo.lang) {
            const sub = document.createElement('span');
            sub.className = 'gh-repo-sub';
            sub.textContent = [repo.lang, repo.desc].filter(Boolean).join(' · ');
            a.append(sub);
          }
          li.append(a);
          return li;
        }));
      }

      const ro = new ResizeObserver(() => { if (!body.isConnected) { ro.disconnect(); return; } draw(); });
      ro.observe(grid);

      async function run(force = false) {
        refBtn.classList.add('spin');
        try {
          if (view !== 'repos') {
            contrib = await loadContrib(safeUser, force);
            if (!body.isConnected) return;
            totalEl.textContent = contrib.total.toLocaleString();
            subEl.textContent = 'contributions in the last year';
            body.querySelector('.gh-streak b').textContent = String(contribStreak(contrib.days));
            refBtn.title = `Updated ${fmtClock(contrib.at, { minutes: 'auto' })} · Click to refresh`;
            draw();
          }
          if (view !== 'contrib') {
            const meta = await loadGitHubMeta(safeUser, force);
            if (!body.isConnected) return;
            if (view === 'repos' && meta.at) refBtn.title = `Updated ${fmtClock(meta.at, { minutes: 'auto' })} · Click to refresh`;
            paintRepos(meta);
          }
        } catch (e) {
          if (!body.isConnected) return;
          body.innerHTML = `<div class="gh-setup" role="alert"><p></p><div class="ev-err-acts"><button type="button" class="gh-retry">Retry</button><button type="button" class="gh-cfg">Check username</button></div></div>`;
          body.querySelector('p').textContent = e.message || 'Couldn’t reach GitHub.';
          body.querySelector('.gh-retry').addEventListener('click', () => { w._force = true; api.refresh?.(); });
          body.querySelector('.gh-cfg').addEventListener('click', () => api.connect?.());
        } finally {
          refBtn.classList.remove('spin');
        }
      }

      refBtn.addEventListener('click', () => run(true));
      const force = !!w._force; delete w._force;
      run(force);
    },
    connect: {
      title: 'Connect GitHub',
      render(box, w, { done, close }) {
        const d = w.data;
        box.innerHTML = `
          <ol class="wcn-steps">
            <li>Type your GitHub username, the name after <b>github.com/</b>.</li>
            <li>Press Show. No sign-in needed: it reads your public contribution graph and public repos.</li>
          </ol>
          <input class="w-input wcn-input" type="text" placeholder="username" aria-label="GitHub username" spellcheck="false" autocapitalize="off">
          <p class="wcn-hint">Private contributions count only if “Private contributions” is turned on in your GitHub profile settings.</p>
          <div class="wcn-actions">
            ${d.user ? '<button type="button" class="btn danger-ghost wcn-off">Disconnect</button>' : ''}
            <span></span>
            <button type="button" class="btn ghost wcn-cancel">Cancel</button>
            <button type="button" class="btn primary wcn-go">Show</button>
          </div>`;
        const input = box.querySelector('input'), hint = box.querySelector('.wcn-hint'), go = box.querySelector('.wcn-go');
        input.value = d.user || '';
        setTimeout(() => input.focus(), 50);
        const submit = () => {
          // Synchronous MV3 permission request fallback if user revoked github.com Site access
          const permP = requestGitHubHostPermissionNow();
          const name = isValidGhUsername(input.value);
          if (!name) { hint.textContent = 'That doesn’t look like a GitHub username.'; hint.classList.add('err'); return; }
          go.disabled = true; go.textContent = 'Checking…';
          return (async () => {
            const granted = await permP;
            if (!granted) {
              go.disabled = false; go.textContent = 'Show';
              hint.textContent = 'Allow access to github.com in Chrome extension Site access, then retry.';
              hint.classList.add('err');
              return;
            }
            try { await loadContrib(name, true); } catch (e) {
              go.disabled = false; go.textContent = 'Show';
              hint.textContent = e.message; hint.classList.add('err');
              return;
            }
            if (d.user && d.user.toLowerCase() !== name.toLowerCase()) {
              await clearGhCache(d.user);
            }
            d.user = name;
            done();
          })();
        };
        go.addEventListener('click', submit);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        box.querySelector('.wcn-cancel').addEventListener('click', close);
        box.querySelector('.wcn-off')?.addEventListener('click', () => { delete d.user; done(); });
      },
    },
    chips: (w) => [
      { label: 'Username', get: () => w.data.showUser !== false, set: (v) => { w.data.showUser = v; } },
      { label: 'Streak', get: () => w.data.showStreak !== false, set: (v) => { w.data.showStreak = v; } },
    ],
    settings: (w) => [
      {
        label: 'View', choice: [['contrib', 'Graph'], ['repos', 'Repos'], ['both', 'Both']],
        get: () => (w.data.view === 'repos' || w.data.view === 'both' ? w.data.view : 'contrib'),
        set: (v) => { w.data.view = v; },
      },
      {
        actions: [
          { label: 'Refresh now', disabled: () => !w.data.user, run: () => { w._force = true; } },
          { label: 'Open profile', disabled: () => !w.data.user, run: () => { const u = isValidGhUsername(w.data.user); if (u) open(`https://github.com/${encodeURIComponent(u)}`, '_blank', 'noopener,noreferrer'); } },
        ],
      },
    ],
  },

  forecast: {
    name: 'Weather',
    description: 'Now, the hours and days ahead, and how it feels outside.',
    icon: I.wx,
    theme: {}, // its own look ("Default"): a sky that follows the weather
    hideName: true,
    size: '2x2', // new ones start small
    sizes: ['2x2', '4x2', '4x4'],
    create: () => ({ mode: 'today' }),
    mount(body, w, api) {
      const d = w.data;
      const card = body.closest('.widget');
      body.innerHTML = `
        <div class="wx2">
          <div class="wx2-top">
            <div class="wx2-left">
              <div class="wx2-place"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.6 3.4 3.9 10.2c-.8.3-.7 1.4.1 1.6l6.6 1.6 1.6 6.6c.2.8 1.3.9 1.6.1l6.8-16.7a.3.3 0 0 0 0-.4z"/></svg><span class="wx2-name">Weather</span></div>
              <div class="wx2-temp">–°</div>
            </div>
            <div class="wx2-right">
              <span class="wx2-icon"></span>
              <div class="wx2-cond"></div>
              <div class="wx2-hl"></div>
            </div>
          </div>
          <div class="wx2-hours"></div>
          <div class="wx2-details"></div>
          <div class="wx2-days"></div>
        </div>
        <div class="wx2-empty" hidden><span class="wx2-icon"></span><p>Pick a city, or allow location.</p><button type="button">Choose a city</button></div>`;
      const box = body.querySelector('.wx2');
      const empty = body.querySelector('.wx2-empty');
      empty.querySelector('button').addEventListener('click', () => api.openSettings?.());
      const hours = body.querySelector('.wx2-hours'), details = body.querySelector('.wx2-details'), days = body.querySelector('.wx2-days');
      const unit = () => (api.settings?.().weatherUnit === 'fahrenheit' ? 'fahrenheit' : 'celsius');
      const deg = (n) => (n == null ? '–' : `${Math.round(n)}°`);
      const hourLabel = (iso) => fmtClock(new Date(iso), { minutes: false });
      async function place() {
        if (d.place) return d.place;
        const saved = api.settings?.().weatherLoc;
        if (saved && !saved.auto) return saved; // a city picked in Settings → Weather
        const pos = await currentPosition();
        return { ...pos, name: 'My location' };
      }
      const big = w.size === '4x4', tall = w.size === '2x4', wide = w.size === '4x2';

      function paint(fx, name) {
        box.hidden = false; empty.hidden = true;
        const sky = skyOf(fx.code, fx.isDay);
        card?.setAttribute('data-sky', sky);
        body.querySelector('.wx2-name').textContent = name || 'Weather';
        body.querySelector('.wx2-place svg').style.display = d.place || (api.settings?.().weatherLoc && !api.settings().weatherLoc.auto) ? 'none' : '';
        body.querySelector('.wx2-temp').textContent = deg(fx.temp);
        body.querySelector('.wx2-icon').innerHTML = iconColor(fx.code, fx.isDay);
        body.querySelector('.wx2-cond').textContent = describe(fx.code);
        const today = fx.daily[0];
        body.querySelector('.wx2-hl').textContent = today ? `H:${deg(today.high)}  L:${deg(today.low)}` : '';

        // hours ahead (wide and big), or the days strip when the wide size is set to Days
        hours.innerHTML = '';
        const daysStrip = wide && d.mode === 'days';
        if (wide || big) {
          if (daysStrip) {
            for (const day of fx.daily.slice(0, 6)) hours.append(col(dayName(day.date), iconColor(day.code, true), deg(day.high), day.rain));
          } else {
            const now = Date.now();
            const next = fx.hourly.filter((h) => new Date(h.time).getTime() >= now - 30 * 60 * 1000).slice(0, big ? 7 : 6);
            const sunset = today?.sunset && new Date(today.sunset), sunrise = fx.daily[1]?.sunrise && new Date(fx.daily[1].sunrise);
            next.forEach((h, i) => {
              const at = new Date(h.time);
              hours.append(col(i === 0 ? 'Now' : hourLabel(h.time), iconColor(h.code, h.isDay), deg(i === 0 ? fx.temp : h.temp), h.rain));
              const nx = next[i + 1] && new Date(next[i + 1].time);
              for (const [t, label] of [[sunset, 'Sunset'], [sunrise, 'Sunrise']]) {
                if (t && nx && t > at && t <= nx && hours.children.length < next.length) {
                  hours.append(col(fmtClock(t), SUNMARK[label], label, null, 'mark'));
                }
              }
            });
            while (hours.children.length > next.length) hours.lastChild.remove();
          }
        }

        // how it feels (tall and big)
        details.innerHTML = '';
        if (tall || big) {
          const uv = today?.uv;
          const tiles = [
            ['Feels like', deg(fx.feels), fx.feels != null && Math.round(fx.feels) !== Math.round(fx.temp) ? (fx.feels < fx.temp ? 'Feels cooler' : 'Feels warmer') : 'Same as actual'],
            ['Humidity', fx.humidity == null ? '–' : `${Math.round(fx.humidity)}%`, fx.humidity >= 70 ? 'Muggy' : fx.humidity <= 30 ? 'Dry' : 'Comfortable'],
            ['Wind', fx.wind == null ? '–' : `${Math.round(fx.wind)}`, fx.windUnit],
            ['UV index', uv == null ? '–' : String(Math.round(uv)), uv == null ? '' : uv < 3 ? 'Low' : uv < 6 ? 'Moderate' : uv < 8 ? 'High' : 'Very high'],
          ];
          for (const [label, value, sub] of tiles) {
            const t = document.createElement('div');
            t.className = 'wx2-tile';
            t.innerHTML = '<span class="wx2-tl"></span><b></b><small></small>';
            t.querySelector('.wx2-tl').textContent = label;
            t.querySelector('b').textContent = value;
            t.querySelector('small').textContent = sub;
            details.append(t);
          }
        }

        // the days ahead, with a bar for each day's range (tall and big)
        days.innerHTML = '';
        if (tall || big) {
          const list = fx.daily.slice(0, 4);
          const lo = Math.min(...list.map((x) => x.low)), hi = Math.max(...list.map((x) => x.high));
          const span = Math.max(1, hi - lo);
          for (const day of list) {
            const r = document.createElement('div');
            r.className = 'wx2-day';
            r.innerHTML = `<span class="wx2-dn"></span><span class="wx2-di">${iconColor(day.code, true)}</span><span class="wx2-dr"></span><span class="wx2-lo"></span><span class="wx2-bar"><i></i></span><span class="wx2-hi"></span>`;
            r.querySelector('.wx2-dn').textContent = dayName(day.date);
            r.querySelector('.wx2-dr').textContent = day.rain >= 30 ? `${day.rain}%` : '';
            r.querySelector('.wx2-lo').textContent = deg(day.low);
            r.querySelector('.wx2-hi').textContent = deg(day.high);
            const bar = r.querySelector('.wx2-bar i');
            bar.style.left = `${((day.low - lo) / span) * 100}%`;
            bar.style.right = `${((hi - day.high) / span) * 100}%`;
            days.append(r);
          }
        }
      }
      const SUNMARK = {
        Sunset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17a6 6 0 0 1 12 0z" fill="#FFB627"/><path d="M3 17h18M12 3.5V8M10 6l2 2 2-2" stroke="#FFD27A" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
        Sunrise: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17a6 6 0 0 1 12 0z" fill="#FFC93C"/><path d="M3 17h18M12 3.5V8M10 5.5l2-2 2 2" stroke="#FFD27A" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
      };
      function dayName(date) {
        const at = new Date(date + 'T12:00:00');
        return dayKey(at) === dayKey(new Date()) ? 'Today' : at.toLocaleDateString(undefined, { weekday: 'short' });
      }
      function col(top, icon, temp, rain, extra = '') {
        const c = document.createElement('div');
        c.className = 'wx2-hour' + (extra ? ' ' + extra : '');
        c.innerHTML = `<span class="wx2-hh"></span><span class="wx2-rain"></span><span class="wx2-ico">${icon}</span><span class="wx2-ht"></span>`;
        c.querySelector('.wx2-hh').textContent = top;
        c.querySelector('.wx2-rain').textContent = rain >= 30 ? `${rain}%` : '';
        c.querySelector('.wx2-ht').textContent = temp;
        return c;
      }
      async function load() {
        try {
          const p = await place();
          const key = `${p.lat.toFixed(2)},${p.lon.toFixed(2)},${unit()}`;
          let fx = wxCache.get(key);
          if (!fx || Date.now() - fx.at > 15 * 60 * 1000) {
            fx = { at: Date.now(), data: await fetchForecast(p.lat, p.lon, unit()) };
            wxCache.set(key, fx);
          }
          if (body.isConnected) paint(fx.data, p.name);
        } catch {
          if (!body.isConnected) return;
          box.hidden = true;
          empty.hidden = false;
          empty.querySelector('.wx2-icon').innerHTML = iconColor(2, true);
        }
      }
      load();
    },
    settings: (w) => [
      ...(w.size === '4x2' ? [{ label: 'Forecast', hint: 'What the row under the temperature shows', choice: [['today', 'Hours'], ['days', 'Days']], get: () => w.data.mode || 'today', set: (v) => { w.data.mode = v; } }] : []),
      {
        label: 'Location',
        hint: w.data.place ? w.data.place.name : 'Same as the weather next to the date',
        custom(box, changed, redrawMenu) {
          box.className = 'wxw-loc';
          const input = document.createElement('input');
          input.type = 'search';
          input.className = 'w-input';
          input.placeholder = 'Search a city';
          input.maxLength = 40;
          input.setAttribute('aria-label', 'Search a city');
          const list = document.createElement('div');
          list.className = 'wc-results';
          list.hidden = true;
          let timer;
          input.addEventListener('input', () => {
            clearTimeout(timer);
            const q = input.value.trim();
            list.innerHTML = '';
            list.hidden = q.length < 2;
            if (q.length < 2) return;
            timer = setTimeout(async () => {
              const found = await searchCities(q).catch(() => []);
              list.innerHTML = found.length ? '' : '<div class="wc-none">No city found.</div>';
              for (const c of found.slice(0, 5)) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'wc-result';
                b.innerHTML = '<span class="wc-r-name"></span><span class="wc-r-sub"></span>';
                b.firstChild.textContent = c.name;
                b.lastChild.textContent = c.detail || '';
                b.addEventListener('click', () => { w.data.place = { name: c.name, lat: c.lat, lon: c.lon }; changed(); redrawMenu(); });
                list.append(b);
              }
            }, 280);
          });
          box.append(input, list);
          if (w.data.place) {
            const mine = document.createElement('button');
            mine.type = 'button';
            mine.className = 'w-chip';
            mine.textContent = 'Use the page’s location';
            mine.addEventListener('click', () => { delete w.data.place; changed(); redrawMenu(); });
            box.append(mine);
          }
        },
      },
    ],
  },
};
