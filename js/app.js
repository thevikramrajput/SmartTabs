import { note } from './quiet-errors.js'; // first: keeps handled failures off chrome://extensions
import * as store from './store.js';
import {
  normalizeUrl, prettyName, scanPage, resolveIcon, resolveLocalIcon,
  iconFromImageUrl, iconFromFile, letterTile, SOURCE_LABEL, ICON_PIPELINE,
} from './icons.js';
import { fetchCurrent, searchCities, currentPosition, iconSvg, describe } from './weather.js';
import { buildSettings } from './settings-ui.js';
import { uiConfirm, uiAlert } from './ui-dialog.js';
import { createWidgetLayer, WIDGET_TYPES, isKnownWidget } from './widgets.js';
import { createSearch, ENGINES } from './search.js';
import { flip, exit, measure, play, reducedMotion, attachRubberBand, attachSpotlight, positionSlidingPill, setOriginFromTrigger } from './motion.js';
import { openNotes, listNotes, NOTES_ICON } from './notes.js';
import { setClock24 } from './timefmt.js';
import { loadGoogleAccounts } from './google-widget.js';
import { checkForUpdate, dismissUpdate, currentVersion, REPO, UPDATES_CONFIGURED } from './updates.js';
import { canUpdateInPlace, installUpdate, forgetFolder, folderName, JUST_UPDATED } from './updater.js';
import { pictureColors, clockFillFor, swatchBg, BASE_SWATCHES } from './palette.js';
import { applyTheme, watchSystemTheme, ACCENT_PRESETS, normalizeHex } from './theme.js';
import { computeProductivityStats } from './productivity.js';
import { moveDockAppToMode } from './dev-helpers.js';
import {
  AI_PROVIDERS, AI_KEY_STORAGE_NOTICE,
  loadAiProviders, upsertAiProvider, deleteAiProvider, setActiveAiProvider,
  clearAiConfig, clearAiHistory, isAiConfigured, validateAiEndpoint,
  makeProviderId, sanitizeCustomHeaders, discoverProviderModels, testProviderConnection,
  sendAiRequest, loadRecentModels, recordRecentModel,
} from './ai-service.js';
import {
  buildOllamaOriginsGuide,
  filterChatModels,
  getRecommendedFallbacks,
  isLikelyChatModel,
  pickBestPrimaryAndBackups,
  probeAvailableModels,
} from './ai/model-probe.js';
import { ensureTabOriginPermission } from './ai/tab-context.js';
import {
  FAVICON_STORAGE_KEY, DEFAULT_FAVICON_HREF, MAX_LOOK_PRESETS,
  normalizeFaviconMode, isSafeFaviconDataUrl, validateFaviconBuffer,
  validateWallpaperFile, applyFaviconToHead,
  APPEARANCE_RESET_KEYS, WALLPAPER_RESET_KEYS, SEARCH_RESET_KEYS,
  PERSONALISATION_RESET_KEYS, resetSettingsKeys,
  createLookPreset, applyLookPreset,
} from './personalisation.js';
import { computeKeepWatchingLayout } from './keep-watching-layout.js';
import {
  normalizeBackendUrl, getSpotifyConnectionInfo,
  setSpotifyBackendUrl, connectSpotify, disconnectSpotify,
  requestBackendOriginPermission,
  SPOTIFY_DASHBOARD_URL, SPOTIFY_STATUS_LABELS, getSpotifyRedirectUri,
  getSpotifyAppConfig, saveSpotifyAppConfig, testSpotifyAppConfig, deleteSpotifyAppConfig,
} from './spotify-api.js';

// Built-in Notes app: a tile like any other, opening the notes overlay (newtab.html#notes).
const NOTES_URL = new URL('newtab.html#notes', location.href).href;
const notesApp = () => ({ id: 'notes_' + Math.random().toString(36).slice(2, 8), name: 'Notes', url: NOTES_URL, builtin: 'notes', icon: { kind: 'builtin', source: 'custom' } });
import {
  listWallpapers, getWallpaper, putWallpaper, deleteWallpaper, clearWallpapers, engineInstalled, downloadEngine, removeEngine, MODEL_SIZE_MB,
} from './wallstore.js';

const $ = (s, el = document) => el.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const ICON_TTL = 1000 * 60 * 60 * 24 * 30; // re-check cached icons monthly

const DEFAULT_SETTINGS = {
  brandfetchId: '',
  clock24: false,
  clockMini: false,    // small clock in the top bar instead of the big one
  night: false,
  barStyle: 'bar',     // 'bar' | 'drawer'
  barCount: 8,         // icons visible in the app bar
  barScale: 100,       // % size of the app bar and its icons
  showAdvanced: false,
  widgetsShown: true,      // top-right button shows / hides widgets
  productivityStrip: false, // optional compact daily summary pill (local data only)
  searchOn: true,          // search bar above the bar / Keep watching
  searchEngine: 'google',  // last service used in the search bar
  watchOn: true,           // Keep watching row; off gives widgets more room
  watchInWork: false,      // Keep watching also in Work mode
  continueWatching: true, // Keep watching: Prime Video
  watchNetflix: true,      // Keep watching: Netflix
  watchHotstar: true,      // Keep watching: JioHotstar
  modesOn: true,           // false = one mode: no Chill/Work switcher
  splitModes: false,       // "Separate setups": Chill and Work keep their own settings
  theme: 'dark',           // 'dark' | 'light' | 'system'
  accentColor: '#6366f1',  // DevTab accent colour
  faviconMode: 'default',  // 'default' | 'custom' | 'browser'
  updateCheck: false,      // isolated until a DevTab release repository is configured
  aiEnabled: false,        // opt-in AI assistant (disabled by default)
  aiKeepHistory: false,    // opt-in conversation history
  aiCtxTasks: false,       // opt-in context sharing flags (all false by default)
  aiCtxProjects: false,
  aiCtxNotes: false,
  aiCtxCalendar: false,
  spotifyAutoRefresh: true, // Spotify: poll Now Playing while tab visible
  spotifyShowRecent: true,  // Spotify: show Recently Played tab
  spotifyDefaultTab: 'now', // 'now' | 'recent' | 'library' | 'search'
  weatherOn: false,        // off until you turn it on (it needs a location)
  weatherUnit: 'celsius',  // 'celsius' | 'fahrenheit'
  weatherLoc: null,        // null = not set yet, { auto: true } = my location, else a city { name, lat, lon }
  clockScale: 100,     // % of the default clock size
  clockWeight: 400,    // 200–700 (variable font)
  clockColor: 'default', // 'default' (white, or dark on a light wallpaper) | 'white' | 'dark' | 'w0'–'w4' | 'custom'
  clockCustom: '#ffb36b',  // the colour picker's choice
  wallBlur: 0,             // 0–20: how much the wallpaper is blurred
  wallBrightness: 100,     // 50–130: wallpaper brightness percentage
  clockFade: 0,            // 0–100: how much the clock fades out toward its bottom
};

// Services that can show a "Keep watching" card. To add one: a content-script
// adapter (js/watch-<id>.js) plus an entry here.
const WATCH_SERVICES = [
  { id: 'prime', name: 'Prime Video', setting: 'continueWatching', color: '#1399ff', match: /primevideo\.com|amazon\.[a-z.]+\/(gp\/video|prime)/i },
  { id: 'netflix', name: 'Netflix', setting: 'watchNetflix', color: '#e50914', match: /netflix\.com/i },
  { id: 'hotstar', name: 'JioHotstar', setting: 'watchHotstar', color: '#1f6fe5', match: /hotstar\.com/i },
];
const watchKey = (id) => 'watch:' + id;


// The clock belongs to the wallpaper on each mode. profile.wallClocks[wallpaperId] keeps
// position (`top`), the CLOCK_KEYS, and whether the date shows. Switching pictures
// restores that picture's clock instead of carrying the last one over.
const CLOCK_KEYS = ['clock24', 'clockMini', 'clockScale', 'clockWeight', 'clockColor', 'clockCustom', 'clockFade'];
const activeOf = (st) => st.profiles.find((p) => p.id === st.activeProfile);
const wallKey = (p) => p?.wallpaper || 'builtin';
function clockDefaults(id) {
  const b = BUILTINS[id];
  const d = {};
  for (const k of CLOCK_KEYS) d[k] = DEFAULT_SETTINGS[k];
  if (b?.clockFade != null) d.clockFade = b.clockFade;
  return d;
}
function stashClock(st = state) {
  const p = st?.profiles && activeOf(st);
  if (!p) return;
  const id = wallKey(p);
  const prev = p.wallClocks?.[id] || {};
  const next = { ...prev };
  for (const k of CLOCK_KEYS) next[k] = st.settings[k];
  if ('showDate' in st.settings) next.showDate = st.settings.showDate;
  else delete next.showDate;
  p.wallClocks = { ...p.wallClocks, [id]: next };
}
function loadClock(st = state) {
  const p = activeOf(st);
  if (!p) return;
  const id = wallKey(p);
  const saved = p.wallClocks?.[id];
  const d = clockDefaults(id);
  for (const k of CLOCK_KEYS) st.settings[k] = saved && k in saved ? saved[k] : d[k];
  if (saved && 'showDate' in saved) st.settings.showDate = saved.showDate;
  else delete st.settings.showDate;
}

// Settings that always stay the same in both modes, even with separate setups.
const SHARED_KEYS = ['searchEngine', 'searchApps', 'searchNewTab', 'searchRemember', 'searchAnywhere', 'searchHints', 'modesOn', 'splitModes', 'showAdvanced', 'brandfetchId', 'weatherLoc', 'builtinClockTop', 'updateCheck'];

/**
 * Bring stored state up to date and line it up with the active mode:
 *  - wallpapers live on each mode (profile.wallpaper)
 *  - with separate setups, state.settings is the active mode's settings and
 *    the other mode's are kept in state.modeSettings.
 */
function normalize(st) {
  st = migrate(st);
  st.settings = { ...DEFAULT_SETTINGS, ...st.settings };
  // "No location" used to mean "my location": keep that for anyone who already had weather on.
  if (!st.wxLocSet) {
    if (st.settings.weatherOn && !st.settings.weatherLoc) st.settings.weatherLoc = { auto: true };
    st.wxLocSet = true;
  }
  // Notes sits in every mode once by default; after that, removing it is respected.
  for (const p of st.profiles) {
    p.apps = p.apps || [];
    // A widget type this build doesn't know (a newer backup, or a hand-edited one) is ignored.
    // Known widgets stay, and boot does not throw.
    if (Array.isArray(p.widgets)) p.widgets = p.widgets.filter((w) => w && isKnownWidget(w.type));
    if (!st.notesAdded && !p.apps.some((a) => a.builtin === 'notes')) p.apps.push(notesApp());
    for (const a of p.apps) if (a.builtin === 'notes') a.url = NOTES_URL; // the extension's address can change
  }
  st.notesAdded = true;
  // The search bar and Keep watching show or hide per mode (from the old shared switches).
  for (const p of st.profiles) {
    if (p.showSearch === undefined) p.showSearch = st.settings.searchOn !== false;
    if (p.showWatch === undefined) p.showWatch = st.settings.watchOn !== false && (p.id !== 'work' || !!st.settings.watchInWork);
  }
  // Older versions had one wallpaper for everything.
  const legacyWall = st.settings.wallpaper;
  for (const p of st.profiles) if (!p.wallpaper) p.wallpaper = legacyWall || 'builtin';
  delete st.settings.wallpaper;
  // Prairie became Chill's wallpaper: switch Chill over once if it still had the old default.
  if (!st.prairieDefault) {
    const chill = st.profiles.find((p) => p.id === 'chill');
    if (chill?.wallpaper === 'builtin') { chill.wallpaper = 'dusk'; if (chill.clock) delete chill.clock.top; }
    st.prairieDefault = true;
  }
  // Dusk replaced Prairie as Chill's built-in wallpaper.
  for (const p of st.profiles) if (p.wallpaper === 'prairie') p.wallpaper = 'dusk';
  if (!st.duskDefault) {
    const chill = st.profiles.find((p) => p.id === 'chill');
    if (chill?.wallpaper === 'dusk' && chill.clock?.clockFade == null) chill.clock = { ...chill.clock, clockFade: 30 };
    st.duskDefault = true;
  }
  // Which settings sections are open stays in this tab. A new tab starts with them closed.
  delete st.settings.openSections;
  st.modeSettings = st.modeSettings || {};
  for (const ms of Object.values(st.modeSettings)) delete ms.openSections;
  // Older saves kept one clock per mode. That clock stays with the wallpaper it was set on.
  for (const p of st.profiles) {
    if (p.wallClocks) continue;
    const snap = { ...(p.clock || {}) };
    // Without separate setups the shared settings are the active mode's clock, so the other mode keeps its own.
    const src = st.settings.splitModes
      ? (p.id === st.activeProfile ? st.settings : st.modeSettings[p.id])
      : (p.id === st.activeProfile ? st.settings : null);
    if (src) for (const k of CLOCK_KEYS) if (k in src) snap[k] = src[k];
    if (src && 'showDate' in src) snap.showDate = src.showDate;
    else if (!st.settings.splitModes && 'showDate' in st.settings) snap.showDate = st.settings.showDate;
    p.wallClocks = Object.keys(snap).length ? { [p.wallpaper || 'builtin']: snap } : {};
  }
  if (st.settings.splitModes && st.settingsMode && st.settingsMode !== st.activeProfile) {
    swapSettings(st, st.settingsMode, st.activeProfile);
  }
  if (st.settings.splitModes) st.settingsMode = st.activeProfile;
  loadClock(st);
  return st;
}

/** Park the current mode's settings and load the next mode's (keeping shared ones). */
function swapSettings(st, from, to) {
  st.modeSettings[from] = { ...st.settings };
  const next = st.modeSettings[to] ? { ...DEFAULT_SETTINGS, ...st.modeSettings[to] } : { ...st.settings };
  for (const k of SHARED_KEYS) next[k] = st.settings[k];
  st.settings = next;
  st.settingsMode = to;
}

/** Turning "Separate setups" on gives both modes a copy of the current settings. */
function setSplitModes(on) {
  state.settings.splitModes = on;
  if (on) {
    for (const p of state.profiles) state.modeSettings[p.id] = { ...state.settings };
    state.settingsMode = state.activeProfile;
  }
  save();
}

/** Re-apply everything that depends on settings (after a mode swap or sync). */
function applyAllSettings() {
  lastMinute = '';
  applyTheme(state.settings);
  applyFavicon();
  applyWidgetsShown();
  syncAiButton();
  applyTypeStyle();
  applyNight();
  renderProductivityStrip();
  refreshWeather();
  syncAdvanced();
}

let customFaviconDataUrl = '';
let customFaviconLoaded = false;
async function ensureCustomFavicon() {
  if (customFaviconLoaded) return customFaviconDataUrl;
  try {
    const got = await store.get(FAVICON_STORAGE_KEY);
    const val = got[FAVICON_STORAGE_KEY];
    customFaviconDataUrl = isSafeFaviconDataUrl(val) ? val : '';
  } catch {
    customFaviconDataUrl = '';
  }
  customFaviconLoaded = true;
  return customFaviconDataUrl;
}
function applyFavicon() {
  const mode = normalizeFaviconMode(state?.settings?.faviconMode);
  if (mode === 'custom' && !customFaviconLoaded) {
    ensureCustomFavicon().then((url) => applyFaviconToHead(document, mode, url));
    return;
  }
  applyFaviconToHead(document, mode, customFaviconDataUrl);
}
function readBlobAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error || new Error('Could not read file'));
    fr.readAsDataURL(file);
  });
}

function applyTypeStyle() {
  const st = state.settings, root = document.documentElement.style;
  document.body.classList.toggle('no-date', st.showDate === false);
  root.setProperty('--clock-scale', st.clockScale / 100);
  root.setProperty('--clock-weight', st.clockWeight);
  root.setProperty('--wall-blur', st.wallBlur || 0);
  root.setProperty('--wall-brightness', String((Number(st.wallBrightness) || 100) / 100));
  setClock24(st.clock24); // widgets, weather and Notes follow the clock's 12/24-hour choice
  root.setProperty('--bar-scale', st.barScale / 100);
  document.body.classList.toggle('clock-mini', !!st.clockMini);
  applyClockColor();
  if (typeof updateArrows === 'function') requestAnimationFrame(updateArrows);
  if (typeof fitTopbar === 'function') requestAnimationFrame(fitTopbar);
}

/* ============================ state ============================ */

// Two fixed modes. Each keeps its own list of apps.
const MODES = [
  {
    id: 'chill', name: 'Chill',
    icon: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-.6.8-.6 1.7 0 2.5M12 3.5c-.6.8-.6 1.7 0 2.5"/></svg>',
    defaults: [
      ['YouTube', 'https://www.youtube.com/'],
      ['Netflix', 'https://www.netflix.com/'],
      ['Prime Video', 'https://www.primevideo.com/'],
      ['Spotify', 'https://open.spotify.com/'],
    ],
  },
  {
    id: 'work', name: 'Work',
    icon: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5h18"/></g></svg>',
    defaults: [
      ['Gmail', 'https://mail.google.com/'],
      ['Calendar', 'https://calendar.google.com/'],
      ['GitHub', 'https://github.com/'],
      ['Notion', 'https://www.notion.so/'],
    ],
  },
];
const modeMeta = (id) => MODES.find((m) => m.id === id);
const MAX_MODES = 5;
const EXTRA_MODE_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>';

function freshState() {
  return {
    v: 2,
    settings: { ...DEFAULT_SETTINGS },
    activeProfile: 'chill',
    profiles: MODES.map((m) => ({
      id: m.id, name: m.name,
      apps: m.defaults.map(([name, url]) => ({ id: uid(), name, url, icon: null })),
      wallpaper: m.id === 'chill' ? 'dusk' : 'builtin',
      ...(m.id === 'chill' ? { clock: { clockFade: 30 } } : {}), // Dusk looks best with the clock fading into the hills
    })),
    prairieDefault: true, duskDefault: true, wxLocSet: true,
  };
}

// Older versions had "Person 1 / Person 2" profiles: turn them into Chill / Work,
// keeping every app (anything from extra profiles goes into Work).
function migrate(st) {
  if (st.v >= 2 && MODES.every((m) => st.profiles.some((p) => p.id === m.id))) return st;
  const old = st.profiles || [];
  const chillApps = old[0]?.apps || [];
  const workApps = old.slice(1).flatMap((p) => p.apps || []);
  const activeIdx = Math.max(0, old.findIndex((p) => p.id === st.activeProfile));
  return {
    ...st,
    v: 2,
    activeProfile: activeIdx === 0 ? 'chill' : 'work',
    profiles: [
      { id: 'chill', name: 'Chill', apps: chillApps },
      { id: 'work', name: 'Work', apps: workApps },
    ],
  };
}

let state;
const iconCache = new Map(); // appId -> data URL
const inflight = new Set();

const profile = () => state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0];
const findApp = (id) => profile().apps.find((a) => a.id === id);

let saveTimer = null;
let selfWrite = false;
function save() {
  stashClock();
  renderProductivityStrip();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    selfWrite = true;
    await store.set({ state });
    setTimeout(() => (selfWrite = false), 50);
  }, 60);
}

let prodStripEl = null;
function renderProductivityStrip() {
  if (!state) return;
  const on = !!state.settings.productivityStrip;
  if (!on) { if (prodStripEl) prodStripEl.hidden = true; return; }
  if (!prodStripEl) {
    prodStripEl = document.createElement('div');
    prodStripEl.className = 'prod-strip';
    prodStripEl.setAttribute('role', 'status');
    prodStripEl.setAttribute('aria-label', 'Daily productivity summary');
    const bar = $('.topbar');
    const profiles = $('#profiles');
    if (bar && profiles) profiles.after(prodStripEl);
    else if (bar) bar.append(prodStripEl);
  }
  const s = computeProductivityStats(profile()?.widgets || []);
  const parts = [];
  if (s.hasTodo) {
    parts.push(`<span class="ps-item"><b>${s.tasksDoneToday}</b> done</span>`);
    parts.push(`<span class="ps-item"><b>${s.tasksLeft}</b> left</span>`);
    if (s.tasksOverdue > 0) parts.push(`<span class="ps-item ps-warn"><b>${s.tasksOverdue}</b> overdue</span>`);
  }
  if (s.hasPomo) {
    const mins = s.focusMinutes ? ` · ${s.focusMinutes}m` : '';
    parts.push(`<span class="ps-item"><b>${s.focusSessions}</b> focus${mins}</span>`);
  }
  prodStripEl.innerHTML = parts.length
    ? parts.join('<span class="ps-sep" aria-hidden="true"></span>')
    : '<span class="ps-item ps-muted">Add a To-do or Pomodoro widget for stats</span>';
  prodStripEl.hidden = false;
}

async function loadIcons(apps) {
  const keys = apps.filter((a) => a.icon?.kind === 'data' && !iconCache.has(a.id)).map((a) => 'icon:' + a.id);
  if (!keys.length) return;
  const got = await store.get(keys);
  for (const [k, v] of Object.entries(got)) {
    iconCache.set(k.slice(5), v);
    showIcon(k.slice(5), v);
  }
}
// Icons drawn before their image loaded (e.g. in an app folder) catch up here.
function showIcon(id, src) {
  document.querySelectorAll(`img[data-app-icon="${CSS.escape(id)}"]`).forEach((img) => { img.src = src; });
}

/* ============================ clock ============================ */

const dateEl = $('#dateText');
const clockEl = $('#clock');
let lastMinute = '';
function tick() {
  const now = new Date();
  setClock24(state.settings.clock24); // every time on the page follows the clock's 12/24-hour choice
  let h = now.getHours();
  const m = String(now.getMinutes()).padStart(2, '0');
  if (!state.settings.clock24) h = h % 12 || 12;
  const hh = state.settings.clock24 ? String(h).padStart(2, '0') : String(h);
  const key = hh + ':' + m;
  if (key !== lastMinute) {
    lastMinute = key;
    clockEl.textContent = `${hh}:${m}`;
    dateEl.textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    document.title = 'New Tab';
    if (typeof fitTopbar === 'function') requestAnimationFrame(fitTopbar);
  }
  setTimeout(tick, 1000 - now.getMilliseconds() + 5);
}

/* ============================ top bar ============================ */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dockStack = $('#dockStack');

function moveThumb(animate = true) {
  const nav = $('#profiles');
  const thumb = nav.querySelector('.pill-thumb');
  const active = nav.querySelector('button[aria-pressed="true"]');
  if (!thumb || !active) return;
  nav.classList.toggle('no-anim', !animate);
  const from = { x: thumb._x ?? active.offsetLeft, w: thumb._w ?? active.offsetWidth };
  const to = { x: active.offsetLeft, w: active.offsetWidth };
  thumb.style.width = to.w + 'px';
  thumb.style.transform = `translateX(${to.x}px)`;
  thumb._x = to.x; thumb._w = to.w;
  if (!animate) { requestAnimationFrame(() => nav.classList.remove('no-anim')); return; }
  if (reducedMotion() || (from.x === to.x && from.w === to.w)) return;
  // Jelly: the thumb stretches across to the new mode, then its trailing edge catches up with a little bounce.
  const left = Math.min(from.x, to.x), span = Math.max(from.x + from.w, to.x + to.w) - left;
  thumb.getAnimations().forEach((an) => an.cancel());
  thumb.animate([
    { transform: `translateX(${from.x}px)`, width: from.w + 'px' },
    { transform: `translateX(${to.x > from.x ? from.x : left}px)`, width: span + 'px', offset: 0.45 },
    { transform: `translateX(${to.x}px)`, width: to.w + 'px' },
  ], { duration: 520, easing: 'cubic-bezier(.3, 1.25, .5, 1)' });
  active.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 380, delay: 120, easing: 'cubic-bezier(.3,1.4,.5,1)' });
}

const modesOn = () => state.settings.modesOn !== false;
// Per-mode switches: the search bar and Keep watching can be hidden in one mode and shown in another.
const searchShown = () => profile().showSearch !== false;
const watchShown = () => profile().showWatch !== false;

function renderProfiles() {
  const nav = $('#profiles');
  nav.hidden = !modesOn();
  nav.innerHTML = '<span class="pill-thumb" aria-hidden="true"></span>';
  for (const p of state.profiles) {
    const b = document.createElement('button');
    b.innerHTML = (modeMeta(p.id)?.icon || EXTRA_MODE_ICON) + '<span></span>';
    b.querySelector('span').textContent = p.name;
    b.title = `${p.name} mode`;
    b.dataset.mode = p.id;
    b.setAttribute('aria-pressed', String(p.id === state.activeProfile));
    b.addEventListener('click', () => {
      // Small window: the switch is one round button; tapping it opens the full switch first.
      if (document.body.classList.contains('tb-compact') && !nav.classList.contains('open')) {
        nav.classList.add('open');
        moveThumb(false);
        return;
      }
      nav.classList.remove('open');
      switchMode(p.id);
      requestAnimationFrame(() => moveThumb(false));
    });
    nav.append(b);
  }
  moveThumb(false);
  document.fonts?.ready.then(() => { moveThumb(false); fitTopbar(); }); // widths settle once Inter loads
  fitTopbar();
}

// The top bar keeps its height at any size, giving things up as the window narrows:
// 1. the mode switch shrinks to one round button (tap to open it),
// 2. the small clock drops the date,
// 3. the night button goes, then 4. the widgets button, and the small clock moves to the right end.
// The small clock stays centred until then.
const TB_CLASSES = ['tb-compact', 'tb-no-date', 'tb-no-night', 'tb-no-widgets', 'tb-clock-right'];
function fitTopbar() {
  const body = document.body, nav = $('#profiles'), time = $('.time');
  if (!state || !time) return;
  nav.classList.remove('open');
  body.classList.remove(...TB_CLASSES);
  const W = innerWidth, pad = 26, room = 16, btn = 44, btnGap = 10;
  const mini = body.classList.contains('clock-mini');
  const navOn = !nav.hidden;
  const fullNav = navOn ? nav.offsetWidth : 0;
  body.classList.add('tb-compact');
  const smallNav = navOn ? nav.offsetWidth : 0;
  body.classList.remove('tb-compact');
  // the small clock's width with and without the date
  const span = (els) => {
    const rs = els.filter((e) => e && e.offsetParent !== null).map((e) => e.getBoundingClientRect());
    return rs.length ? Math.max(...rs.map((x) => x.right)) - Math.min(...rs.map((x) => x.left)) : 0;
  };
  const withDate = mini ? span([...time.children]) : 0;
  const timeOnly = mini ? span([clockEl]) : 0;
  const levels = mini
    ? [[], ['tb-compact'], ['tb-compact', 'tb-no-date'], ['tb-compact', 'tb-no-date', 'tb-no-night'],
      ['tb-compact', 'tb-no-date', 'tb-no-night', 'tb-no-widgets', 'tb-clock-right']]
    : [[], ['tb-compact'], ['tb-compact', 'tb-no-night'], ['tb-compact', 'tb-no-night', 'tb-no-widgets']];
  const fits = (lv) => {
    const left = lv.includes('tb-compact') ? smallNav : fullNav;
    const nBtn = (lv.includes('tb-no-night') ? 0 : 1) + (lv.includes('tb-no-widgets') ? 0 : 1);
    const right = nBtn ? nBtn * btn + (nBtn - 1) * btnGap : 0;
    if (!mini) return pad + left + room + right + pad <= W;
    const cw = lv.includes('tb-no-date') ? timeOnly : withDate;
    if (lv.includes('tb-clock-right')) return true;
    return W / 2 - cw / 2 >= pad + left + room && W / 2 + cw / 2 <= W - pad - right - room;
  };
  const pick = levels.find(fits) || levels[levels.length - 1];
  body.classList.add(...pick);
  moveThumb(false);
}
addEventListener('resize', () => fitTopbar());
document.addEventListener('pointerdown', (e) => {
  const nav = $('#profiles');
  if (nav.classList.contains('open') && !nav.contains(e.target)) nav.classList.remove('open');
});

let switching = false;
let switchTurn = 0;
let booted = false;   // no entrance animations on first paint

/** Effective CSS zoom factor of an element (supports --page-scale: 0.9 default). */
const zoomOf = (el) => {
  const z = el ? parseFloat(getComputedStyle(el).zoom) : 1;
  return Number.isFinite(z) && z > 0 ? z : 1;
};

/** Animate the bar from its old width to its new natural width (FLIP). */
function glideDockWidth(fromW) {
  dock.style.width = '';
  const z = zoomOf(dock);
  const toW = dock.getBoundingClientRect().width;
  if (Math.abs(toW - fromW) < 1) return;
  dock.style.width = (fromW / z) + 'px';
  dock.getBoundingClientRect();     // commit the starting width
  dock.classList.add('gliding');
  dock.style.width = (toW / z) + 'px';
  clearTimeout(glideDockWidth.t);
  glideDockWidth.t = setTimeout(() => {
    dock.classList.remove('gliding');
    dock.style.width = '';
    updateArrows();
  }, 520);
}
async function switchMode(id) {
  if (id === state.activeProfile || switching) return;
  switching = true;
  setDrawer(false);
  const prev = state.activeProfile;
  stashClock();
  state.activeProfile = id;
  if (state.settings.splitModes) swapSettings(state, prev, id);
  loadClock();
  document.body.dataset.mode = id;
  for (const b of $('#profiles').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === id));
  moveThumb(true);
  save();
  // Order: everything fades out, the new wallpaper starts blending in, then the apps
  // and widgets come back, and the clock (in the new mode's style) follows.
  const turn = ++switchTurn;
  document.body.classList.add('clock-out');
  const fromW = dock.getBoundingClientRect().width;
  dockStack.classList.add('mode-out');
  widgetLayer.classList.add('mode-out');
  await wait(220);
  lastMinute = '';
  applyTypeStyle();
  if (state.settings.splitModes) applyAllSettings();
  applySearchOn();
  let shown;
  const wallShown = new Promise((r) => { shown = r; });
  applyWallpaper(shown).catch(() => {}).finally(shown);
  await wallShown;
  widgets.reset();
  requestAnimationFrame(() => widgetLayer.classList.remove('mode-out'));
  await renderDock();
  await renderContinue();
  track.scrollLeft = 0;
  glideDockWidth(fromW);
  if (sdlg.open) settingsUI.refresh();
  syncAdvanced();
  requestAnimationFrame(() => dockStack.classList.remove('mode-out'));
  switching = false;
  await wait(250); // partway into the wallpaper blend
  if (turn === switchTurn) document.body.classList.remove('clock-out');
}

function applyWidgetsShown() {
  const on = state.settings.widgetsShown !== false;
  $('#widgetLayer').classList.toggle('hidden-widgets', !on);
  const b = $('#widgetsBtn');
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Hide widgets' : 'Show widgets';
  b.setAttribute('aria-label', b.title);
}
$('#widgetsBtn').addEventListener('click', () => {
  state.settings.widgetsShown = state.settings.widgetsShown === false;
  applyWidgetsShown();
  save();
});

function applyNight() {
  document.body.classList.toggle('night', !!state.settings.night);
  $('#nightBtn').setAttribute('aria-pressed', String(!!state.settings.night));
}
$('#nightBtn').addEventListener('click', () => {
  state.settings.night = !state.settings.night;
  applyNight();
  save();
});

/* ============================ dock ============================ */

const track = $('#track');
const dock = $('#dock');
const tip = $('#tip');

function iconSrc(app) {
  if (app.builtin === 'notes') return NOTES_ICON;
  if (!app.icon) return iconCache.get(app.id) || letterTile(app.name);
  if (app.icon.kind === 'remote') return app.icon.url;
  return iconCache.get(app.id) || letterTile(app.name);
}

function tileFor(app) {
  const a = document.createElement('a');
  a.className = 'tile';
  a.href = app.url;
  if (state.settings.appsNewTab && !app.builtin) { a.target = '_blank'; a.rel = 'noopener'; }
  a.dataset.id = app.id;
  a.setAttribute('role', 'listitem');
  a.setAttribute('aria-label', app.name);
  a.draggable = true;
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  if (app.icon?.kind === 'remote') img.referrerPolicy = 'strict-origin-when-cross-origin';
  img.src = iconSrc(app);
  img.addEventListener('error', () => {
    // Brandfetch hotlink failed (blocked / removed) → fall back to the site's own icon.
    if (app.icon?.kind === 'remote') {
      app.icon = null;
      app.bfMissAt = Date.now();
      img.src = letterTile(app.name);
      queueIcon(app, { skipBrandfetch: true });
    }
  }, { once: false });
  a.append(img);
  if (!app.icon || inflight.has(app.id)) a.classList.add('loading');
  return a;
}

const drawerEl = $('#drawer');
const drawerGrid = $('#drawerGrid');

function drawerButton() {
  const b = document.createElement('button');
  b.className = 'tile util drawer-btn';
  b.id = 'drawerBtn';
  b.setAttribute('aria-label', 'All apps');
  b.setAttribute('aria-expanded', String(dock.classList.contains('open')));
  b.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M6 15l6-6 6 6"/></svg>';
  b.addEventListener('click', () => setDrawer(!dock.classList.contains('open')));
  return b;
}

function setDrawer(open, { focus = false } = {}) {
  if (open && state.settings.barStyle !== 'drawer') open = false;
  dock.classList.toggle('open', open);
  drawerEl.inert = !open;
  $('#drawerBtn')?.setAttribute('aria-expanded', String(open));
  hideTip();
  if (open && focus) setTimeout(() => drawerGrid.querySelector('.tile')?.focus(), 60);
}

function renderDrawer(apps) {
  drawerGrid.innerHTML = '';
  $('#drawerTitle').textContent = `${profile().name} apps`;
  $('#drawerCount').textContent = `${apps.length} app${apps.length === 1 ? '' : 's'}`;
  for (const app of apps) {
    const item = document.createElement('div');
    item.className = 'drawer-item';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = app.name;
    item.append(tileFor(app), name);
    drawerGrid.append(item);
  }
}

function needsIcon(app) {
  if (!app.icon) return true;
  const src = app.icon.source;
  if (src === 'custom') return false;
  const stale = app.icon.kind === 'data' && Date.now() - (app.icon.at || 0) > ICON_TTL;
  const oldPipeline = (app.icon.pv || 1) < ICON_PIPELINE;
  // Try Brandfetch once for icons found before a client ID was set.
  // (App Store and site app icons still win, so those don't need it).
  const upgrade = state.settings.brandfetchId && !['brandfetch', 'appstore', 'touch', 'maskable'].includes(src) && !app.bfTriedAt;
  return stale || oldPipeline || upgrade;
}

// Ids of apps kept in a folder widget in this mode: they're shown there, not on the bar.
// App folders hold shortcuts: every app stays on the bar.
const barApps = () => profile().apps;

async function renderDock() {
  const apps = barApps();
  const { barStyle, barCount } = state.settings;
  const drawerMode = barStyle === 'drawer';
  await loadIcons(profile().apps);

  const animate = booted && !switching;
  const fromW = dock.getBoundingClientRect().width;
  const tiles = () => [...track.children, searchEl, continueEl];
  const tileKey = (el) => el.dataset.id || el.id || el.className;
  const before = animate ? measure(tiles(), tileKey) : null;

  dock.classList.toggle('style-drawer', drawerMode);
  dock.style.setProperty('--count', barCount);
  track.innerHTML = '';
  if (!apps.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.innerHTML = 'No apps yet. Press <b>+</b> to add some';
    track.append(e);
  }
  for (const app of drawerMode ? apps.slice(0, barCount) : apps) track.append(tileFor(app));
  if (drawerMode) {
    if (apps.length) track.append(drawerButton());
    renderDrawer(apps);
  } else {
    drawerGrid.innerHTML = '';
    setDrawer(false);
  }
  if (!apps.length) setDrawer(false);
  updateArrows();
  if (animate) {
    glideDockWidth(fromW);
    play(before, tiles(), { key: tileKey });
  }
  for (const app of apps) if (needsIcon(app)) queueIcon(app);
}

function refreshTile(app) {
  dock.querySelectorAll(`.tile[data-id="${app.id}"]`).forEach((old) => old.replaceWith(tileFor(app)));
}

/* ---------- icon queue (3 at a time) ---------- */

const queue = [];
let running = 0;
function queueIcon(app, opts = {}) {
  if (inflight.has(app.id)) return;
  inflight.add(app.id);
  dock.querySelectorAll(`.tile[data-id="${app.id}"]`).forEach((t) => t.classList.add('loading'));
  queue.push([app, opts]);
  pump();
}
function pump() {
  while (running < 3 && queue.length) {
    const [app, opts] = queue.shift();
    running++;
    fetchIconFor(app, opts).finally(() => { running--; inflight.delete(app.id); refreshTile(app); pump(); });
  }
}
async function fetchIconFor(app, { skipBrandfetch = false } = {}) {
  const bf = state.settings.brandfetchId;
  const recentMiss = app.bfMissAt && Date.now() - app.bfMissAt < ICON_TTL;
  if (bf) app.bfTriedAt = Date.now();
  try {
    const res = await resolveIcon(app.url, { brandfetchId: bf, skipBrandfetch: skipBrandfetch || recentMiss, name: app.name });
    await applyIcon(app, res);
  } catch (err) {
    note('icon lookup failed for', app.url, err); // it keeps its current icon
  }
}

async function applyIcon(app, res) {
  if (res.kind === 'remote') {
    app.icon = { kind: 'remote', url: res.url, source: res.source, at: Date.now(), pv: ICON_PIPELINE };
    iconCache.delete(app.id);
    await store.remove('icon:' + app.id);
  } else {
    app.icon = { kind: 'data', source: res.source, at: Date.now(), pv: ICON_PIPELINE };
    iconCache.set(app.id, res.dataUrl);
    showIcon(app.id, res.dataUrl);
    await store.set({ ['icon:' + app.id]: res.dataUrl });
  }
  if (res.source === 'brandfetch') delete app.bfMissAt;
  save();
}

/* ---------- carousel scrolling ---------- */

function updateArrows() {
  const max = track.scrollWidth - track.clientWidth;
  dock.classList.toggle('overflow-l', track.scrollLeft > 4);
  dock.classList.toggle('overflow-r', track.scrollLeft < max - 4);
}
track.addEventListener('scroll', updateArrows, { passive: true });
window.addEventListener('resize', () => { updateArrows(); hideTip(); });
const page = () => Math.max(track.clientWidth * 0.8, 120);
$('#arrowL').addEventListener('click', () => track.scrollBy({ left: -page() }));
$('#arrowR').addEventListener('click', () => track.scrollBy({ left: page() }));
track.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && track.scrollWidth > track.clientWidth) {
    e.preventDefault();
    track.scrollBy({ left: e.deltaY, behavior: 'auto' });
  }
}, { passive: false });

/* ---------- name tooltip ---------- */

function showTip(tile) {
  const app = findApp(tile.dataset.id);
  const label = app ? app.name : tile.getAttribute('aria-label');
  if (!label) return;
  tip.textContent = label;
  const r = tile.getBoundingClientRect();
  const wrap = tip.parentElement.getBoundingClientRect();
  const bar = dock.getBoundingClientRect();
  const z = zoomOf(tip);
  tip.style.left = ((r.left + r.width / 2 - wrap.left) / z) + 'px';
  tip.style.bottom = ((wrap.bottom - bar.top) / z + 12) + 'px';
  tip.classList.add('show');
}
const hideTip = () => tip.classList.remove('show');
const barTile = (el) => { const t = el.closest?.('.tile'); return t && !t.closest('.drawer') && !dock.classList.contains('open') ? t : null; };
dock.addEventListener('pointerover', (e) => { const t = barTile(e.target); if (t) showTip(t); else if (e.target.closest('.drawer')) hideTip(); });
dock.addEventListener('pointerout', (e) => { if (!e.relatedTarget || !dock.contains(e.relatedTarget.closest?.('.tile'))) hideTip(); });
dock.addEventListener('focusin', (e) => {
  const t = e.target.closest('.tile');
  if (!t) return;
  if (barTile(t)) showTip(t); else hideTip();
  t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
dock.addEventListener('focusout', hideTip);

document.addEventListener('pointerdown', (e) => {
  if (!dock.classList.contains('open')) return;
  if (dock.contains(e.target) || $('#menu').contains(e.target) || document.querySelector('dialog[open]')) return;
  setDrawer(false);
});

/* ---------- keyboard: TV-style left/right ---------- */

function allTiles() { return [...dock.querySelectorAll('.tile')].filter((t) => !t.closest('[inert]')); }
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || !$('#menu').hidden || !$('#engineOverlay').hidden) return;
  if (e.target.matches('input, textarea')) return;
  const open = dock.classList.contains('open');
  if (e.key === 'Escape' && open) { setDrawer(false); $('#drawerBtn')?.focus(); return; }
  if (e.key === 'ArrowUp' && state.settings.barStyle === 'drawer' && !open && dock.contains(document.activeElement)) {
    e.preventDefault(); setDrawer(true, { focus: true }); return;
  }
  const tiles = allTiles();
  const i = tiles.indexOf(document.activeElement);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const next = i < 0 ? (step > 0 ? 0 : tiles.length - 1) : Math.min(tiles.length - 1, Math.max(0, i + step));
    tiles[next]?.focus();
  } else if (e.key === 'Delete' && i >= 0 && tiles[i].dataset.id) {
    openEditor(findApp(tiles[i].dataset.id));
  }
});

/* ---------- drag to reorder ---------- */

let dragId = null;
const clearDropMarks = () => dock.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
dock.addEventListener('dragstart', (e) => {
  const t = e.target.closest('.tile[data-id]');
  if (!t) return;
  dragId = t.dataset.id;
  t.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/uri-list', t.href);
  e.dataTransfer.setData('application/x-app-id', dragId); // lets an app folder widget take it
  hideTip();
});
dock.addEventListener('dragover', (e) => {
  if (!dragId) return;
  const t = e.target.closest('.tile[data-id]');
  e.preventDefault();
  clearDropMarks();
  if (t && t.dataset.id !== dragId) {
    const r = t.getBoundingClientRect();
    t.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
  }
  // auto-scroll the bar near its edges
  if (track.contains(e.target)) {
    const tr = track.getBoundingClientRect();
    if (e.clientX < tr.left + 40) track.scrollLeft -= 12;
    else if (e.clientX > tr.right - 40) track.scrollLeft += 12;
  }
});
dock.addEventListener('drop', (e) => {
  if (!dragId) return;
  e.preventDefault();
  const t = dock.querySelector('.drop-before,.drop-after');
  if (t) {
    const apps = profile().apps;
    const from = apps.findIndex((a) => a.id === dragId);
    const [moved] = apps.splice(from, 1);
    let to = apps.findIndex((a) => a.id === t.dataset.id);
    if (t.classList.contains('drop-after')) to++;
    apps.splice(to, 0, moved);
    save();
    renderDock();
  }
});
dock.addEventListener('dragend', () => {
  dragId = null;
  dock.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging'));
  clearDropMarks();
});

/* ============================ context menu ============================ */

const menu = $('#menu');
let menuApp = null;
dock.addEventListener('contextmenu', (e) => {
  const t = e.target.closest('.tile[data-id]');
  if (!t) return;
  e.preventDefault();
  menuApp = findApp(t.dataset.id);
  const apps = barApps();
  const idx = apps.indexOf(menuApp);
  menu.querySelector('[data-act="left"]').disabled = idx === 0;
  menu.querySelector('[data-act="right"]').disabled = idx === apps.length - 1;
  const swapBtn = menu.querySelector('[data-act="swap-mode"]');
  const others = modesOn() ? state.profiles.filter((p) => p.id !== state.activeProfile) : [];
  if (swapBtn) {
    swapBtn.hidden = !others.length;
    if (others.length === 1) {
      swapBtn.textContent = `Move to ${others[0].name}`;
      swapBtn.dataset.mode = others[0].id;
    } else if (others.length > 1) {
      swapBtn.textContent = 'Move to…';
      delete swapBtn.dataset.mode;
    }
  }
  menu.querySelectorAll('.ctx-mode-pick, .ctx-mode-title').forEach((n) => n.remove());
  menu.querySelectorAll(':scope > button:not([data-act="swap-mode"]), :scope > hr').forEach((n) => { n.hidden = false; });
  menu.hidden = false;
  const { innerWidth: W, innerHeight: H } = window;
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = Math.min(e.clientX, W - mw - 8) + 'px';
  menu.style.top = Math.max(8, Math.min(e.clientY - mh, H - mh - 8)) + 'px';
  menu.querySelector('button:not(:disabled)').focus();
  hideTip();
});
const closeMenu = () => { menu.hidden = true; };
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) closeMenu(); });
window.addEventListener('blur', closeMenu);
menu.addEventListener('click', async (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act || !menuApp) return;
  closeMenu();
  const apps = profile().apps;
  const i = apps.indexOf(menuApp);
  switch (act) {
    case 'open-new': window.open(menuApp.url, '_blank', 'noopener'); break;
    case 'edit': openEditor(menuApp); break;
    case 'refetch':
      if (menuApp.icon?.source === 'custom') menuApp.icon = null;
      delete menuApp.bfMissAt;
      queueIcon(menuApp);
      break;
    case 'left': case 'right': {
      // Swap with the neighbour on the bar (skipping apps tucked in folders).
      const shown = barApps();
      const k = shown.indexOf(menuApp) + (act === 'left' ? -1 : 1);
      const j = apps.indexOf(shown[k]);
      if (j < 0) break;
      [apps[i], apps[j]] = [apps[j], apps[i]];
      save(); await renderDock();
      dock.querySelector(`.tile[data-id="${menuApp.id}"]`)?.focus();
      break;
    }
    case 'swap-mode': {
      const others = modesOn() ? state.profiles.filter((p) => p.id !== state.activeProfile) : [];
      if (!others.length) break;
      const targetId = e.target.closest('button')?.dataset.mode;
      if (targetId) {
        const target = others.find((p) => p.id === targetId);
        if (!target) break;
        const res = moveDockAppToMode(profile(), target, menuApp.id);
        if (res.ok) { save(); renderDock(); }
        break;
      }
      // Multiple destination modes (3–5): reopen menu in-place listing every target mode
      menu.querySelectorAll(':scope > button, :scope > hr').forEach((n) => { n.hidden = true; });
      const title = document.createElement('div');
      title.className = 'ctx-title ctx-mode-title';
      title.textContent = 'Move to';
      menu.append(title);
      for (const m of others) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ctx-mode-pick';
        b.setAttribute('role', 'menuitem');
        b.dataset.act = 'move-to-mode';
        b.dataset.mode = m.id;
        b.textContent = m.name;
        menu.append(b);
      }
      menu.hidden = false;
      menu.querySelector('.ctx-mode-pick')?.focus();
      break;
    }
    case 'move-to-mode': {
      const targetId = e.target.closest('button')?.dataset.mode;
      const target = state.profiles.find((p) => p.id === targetId && p.id !== state.activeProfile);
      if (!target) break;
      const res = moveDockAppToMode(profile(), target, menuApp.id);
      if (res.ok) { save(); renderDock(); }
      break;
    }
    case 'remove': removeApp(menuApp); break;
  }
});

async function removeApp(app) {
  const p = profile();
  p.apps = p.apps.filter((a) => a !== app);
  iconCache.delete(app.id);
  await store.remove('icon:' + app.id);
  save();
  renderDock();
}

/* ============================ add / edit dialog ============================ */

const dlg = $('#appDialog');
const f = {
  title: $('#appTitle'), url: $('#appUrl'), name: $('#appName'),
  prevIcon: $('#previewIcon'), prevName: $('#previewName'), prevSrc: $('#previewSrc'),
  err: $('#appError'), save: $('#appSave'), remove: $('#appRemove'),
  iconUrl: $('#iconUrl'), iconFile: $('#iconFile'), opts: $('.icon-opts'),
};
let draft = null;   // { app (existing or null), url, name, nameTouched, icon:{kind,url|dataUrl,source} }
let lookupSeq = 0;

function setPreview() {
  const img = draft.icon
    ? (draft.icon.kind === 'remote' ? draft.icon.url : draft.icon.dataUrl)
    : null;
  const spin = f.prevIcon.querySelector('.spinner');
  f.prevIcon.querySelectorAll('img').forEach((x) => x.remove());
  if (img) {
    const el = document.createElement('img');
    el.referrerPolicy = 'strict-origin-when-cross-origin';
    el.src = img;
    el.alt = '';
    f.prevIcon.prepend(el);
  }
  spin.hidden = !draft.busy;
  f.prevName.textContent = draft.name || (draft.url ? prettyName(draft.url) : 'New app');
  f.prevSrc.textContent = draft.busy ? 'Finding the best icon…'
    : draft.icon ? `Icon: ${SOURCE_LABEL[draft.icon.source] || draft.icon.source}`
      : 'Paste a link to find its icon';
  f.save.disabled = !!draft.busy || !f.url.value.trim();
}

function showError(msg) {
  f.err.textContent = msg || '';
  f.err.hidden = !msg;
}

function openEditor(app = null) {
  draft = {
    app,
    url: app?.url || '',
    name: app?.name || '',
    nameTouched: !!app,
    icon: app ? (app.icon?.kind === 'remote' ? { ...app.icon } : app.icon ? { ...app.icon, dataUrl: iconCache.get(app.id) } : null) : null,
    busy: false,
  };
  f.title.textContent = app ? 'Edit app' : 'Add an app';
  f.save.textContent = app ? 'Save' : 'Add';
  f.remove.hidden = !app;
  f.url.value = draft.url;
  f.name.value = draft.name;
  f.iconUrl.value = '';
  f.opts.open = false;
  showError('');
  setPreview();
  dlg.showModal();
  (app ? f.name : f.url).focus();
}

async function lookup() {
  let url;
  try { url = normalizeUrl(f.url.value); } catch (e) { if (f.url.value.trim()) showError(e.message); return; }
  showError('');
  if (url === draft.url && draft.icon) return;
  draft.url = url;
  const seq = ++lookupSeq;
  draft.busy = true;
  draft.icon = null;
  if (!draft.nameTouched) { draft.name = prettyName(url); f.name.value = draft.name; }
  setPreview();
  const page = await scanPage(url);
  if (seq !== lookupSeq) return;
  if (!draft.nameTouched && page.name) { draft.name = page.name; f.name.value = page.name; }
  const res = await resolveIcon(url, { brandfetchId: state.settings.brandfetchId, page, name: draft.name });
  if (seq !== lookupSeq) return;
  draft.icon = res;
  draft.busy = false;
  setPreview();
}

let urlTimer;
f.url.addEventListener('input', () => {
  f.save.disabled = !!draft.busy || !f.url.value.trim();
  clearTimeout(urlTimer);
  urlTimer = setTimeout(lookup, 650);
});
f.url.addEventListener('blur', () => { clearTimeout(urlTimer); lookup(); });
f.url.addEventListener('paste', () => { clearTimeout(urlTimer); setTimeout(lookup, 0); });
f.name.addEventListener('input', () => { draft.nameTouched = true; draft.name = f.name.value.trim(); setPreview(); });

async function withBusy(fn) {
  draft.busy = true; setPreview(); showError('');
  const seq = ++lookupSeq;
  try {
    const res = await fn();
    if (seq === lookupSeq) draft.icon = res;
  } catch (e) {
    showError(e.message || 'That image could not be loaded');
  } finally {
    if (seq === lookupSeq) { draft.busy = false; setPreview(); }
  }
}
$('#iconUrlBtn').addEventListener('click', () => withBusy(() => iconFromImageUrl(f.iconUrl.value)));
f.iconUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#iconUrlBtn').click(); } });
f.iconFile.addEventListener('change', () => { const file = f.iconFile.files[0]; f.iconFile.value = ''; withBusy(() => iconFromFile(file)); });
$('#iconAutoBtn').addEventListener('click', () => {
  let url;
  try { url = normalizeUrl(f.url.value); } catch (e) { showError(e.message); return; }
  draft.url = url;
  withBusy(() => resolveIcon(url, { brandfetchId: state.settings.brandfetchId, name: draft.name }));
});

$('#appCancel').addEventListener('click', () => { lookupSeq++; dlg.close(); });
f.remove.addEventListener('click', () => { if (draft.app) removeApp(draft.app); dlg.close(); });

$('#appForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  let url;
  try { url = normalizeUrl(f.url.value); } catch (err) { showError(err.message); return; }
  if (draft.busy) return;
  const name = (f.name.value.trim() || draft.name || prettyName(url)).slice(0, 28);
  const app = draft.app || { id: uid() };
  app.name = name;
  app.url = url;
  if (draft.icon && (draft.icon.kind === 'remote' || draft.icon.dataUrl)) {
    await applyIcon(app, draft.icon);
  } else {
    app.icon = null; // found in the background after saving
  }
  if (!draft.app) profile().apps.push(app);
  save();
  dlg.close();
  await renderDock();
  const tile = track.querySelector(`[data-id="${app.id}"]`);
  tile?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
});
/* ============================ + menu (apps / widgets) ============================ */

// Popular picks. Chill leans to watching and social, Work to tools.
const POPULAR = {
  chill: [
    ['YouTube', 'https://www.youtube.com/'], ['Netflix', 'https://www.netflix.com/'], ['Prime Video', 'https://www.primevideo.com/'],
    ['Spotify', 'https://open.spotify.com/'], ['Instagram', 'https://www.instagram.com/'], ['WhatsApp', 'https://web.whatsapp.com/'],
    ['YouTube Music', 'https://music.youtube.com/'], ['X', 'https://x.com/'], ['Reddit', 'https://www.reddit.com/'],
    ['Twitch', 'https://www.twitch.tv/'], ['Disney+', 'https://www.disneyplus.com/'], ['JioHotstar', 'https://www.hotstar.com/'],
    ['Crunchyroll', 'https://www.crunchyroll.com/'], ['Apple TV', 'https://tv.apple.com/'], ['Pinterest', 'https://www.pinterest.com/'],
  ],
  work: [
    ['Gmail', 'https://mail.google.com/'], ['Calendar', 'https://calendar.google.com/'], ['Drive', 'https://drive.google.com/'],
    ['Docs', 'https://docs.google.com/'], ['Sheets', 'https://sheets.google.com/'], ['Notion', 'https://www.notion.so/'],
    ['Slack', 'https://app.slack.com/'], ['GitHub', 'https://github.com/'], ['Figma', 'https://www.figma.com/'],
    ['Claude', 'https://claude.ai/'], ['ChatGPT', 'https://chatgpt.com/'], ['LinkedIn', 'https://www.linkedin.com/'],
    ['Outlook', 'https://outlook.office.com/'], ['Teams', 'https://teams.microsoft.com/'], ['Zoom', 'https://app.zoom.us/'],
    ['Canva', 'https://www.canva.com/'], ['Trello', 'https://trello.com/'],
    ['Google Meet', 'https://meet.google.com/'], ['Gemini', 'https://gemini.google.com/'], ['Perplexity', 'https://www.perplexity.ai/'],
    ['Jira', 'https://www.atlassian.com/software/jira'], ['Asana', 'https://app.asana.com/'], ['Linear', 'https://linear.app/'],
    ['Miro', 'https://miro.com/'], ['Dropbox', 'https://www.dropbox.com/'], ['Airtable', 'https://airtable.com/'],
    ['ClickUp', 'https://app.clickup.com/'], ['Google Keep', 'https://keep.google.com/'], ['Microsoft 365', 'https://www.office.com/'],
    ['Stack Overflow', 'https://stackoverflow.com/'], ['Discord', 'https://discord.com/app'], ['Todoist', 'https://app.todoist.com/'],
  ],
};
const addSheet = $('#addSheet');
let popSet = 'chill';
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function openAddSheet(tab = 'apps') {
  setDrawer(false);
  closeSettings();
  popSet = state.activeProfile === 'work' ? 'work' : 'chill';
  showAddTab(tab);
  renderPopular();
  renderWidgetCards();
  addSheet.showModal();
}
function showAddTab(tab) {
  addSheet.querySelectorAll('#addTabs button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tab === tab)));
  addSheet.querySelectorAll('.as-pane').forEach((p) => {
    const was = p.hidden;
    p.hidden = p.dataset.pane !== tab;
    if (was && !p.hidden && !reducedMotion()) p.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
  });
}
addSheet.querySelectorAll('#addTabs button').forEach((b) => b.addEventListener('click', () => showAddTab(b.dataset.tab)));
$('#addClose').addEventListener('click', () => addSheet.close());
addSheet.addEventListener('click', (e) => { if (e.target === addSheet) addSheet.close(); }); // click on the backdrop
addSheet.addEventListener('close', () => { quick.seq++; resetQuick(); });

/* ---------- popular-pick icons: found like bar icons, cached briefly ---------- */
// Kept for two weeks then dropped; an icon moves to the app itself once it's added.
const POP_KEY = 'popicons';
const POP_TTL = 1000 * 60 * 60 * 24 * 14;
let popIcons = null;
let popSaveTimer;
const popQueue = [];
let popRunning = 0;
async function loadPopIcons() {
  if (popIcons) return popIcons;
  const all = (await store.get(POP_KEY))[POP_KEY] || {};
  popIcons = {};
  for (const [host, v] of Object.entries(all)) if (Date.now() - v.at < POP_TTL) popIcons[host] = v;
  if (Object.keys(popIcons).length !== Object.keys(all).length) savePopIcons();
  return popIcons;
}
function savePopIcons() {
  clearTimeout(popSaveTimer);
  popSaveTimer = setTimeout(() => store.set({ [POP_KEY]: popIcons }), 400);
}
const popSrc = (icon) => (icon.kind === 'remote' ? icon.url : icon.dataUrl);
// A saved pick is reusable once it has a plain icon (nothing drawn behind it).
const popFresh = (v) => v && Date.now() - v.at < POP_TTL && (v.icon?.kind === 'remote' || !!v.bare);
const popPending = new Set();
function queuePopIcon(name, url, host) {
  if (popPending.has(host)) return;
  popPending.add(host);
  popQueue.push([name, url, host]);
  pumpPop();
}
function pumpPop() {
  while (popRunning < 3 && popQueue.length) {
    const [name, url, host] = popQueue.shift();
    if (popFresh(popIcons[host])) { popPending.delete(host); continue; }
    popRunning++;
    resolveIcon(url, { brandfetchId: state.settings.brandfetchId, name, withBare: true })
      .then((res) => {
        if (res.source === 'letter') return;
        const { bare, ...icon } = res;
        popIcons[host] = { at: Date.now(), icon, bare: bare || '' };
        savePopIcons();
        const img = $('#popGrid').querySelector(`[data-host="${host}"] img`);
        if (img) { img.src = bare || popSrc(icon); img.parentElement.classList.add('full'); }
      })
      .catch(() => {})
      .finally(() => { popRunning--; popPending.delete(host); pumpPop(); });
  }
}

/* ---------- add a link, right in the sheet ---------- */
const quick = { seq: 0, url: '', icon: null, custom: false, busy: false, nameTouched: false };
const qUrl = $('#asUrl'), qName = $('#asName'), qBtn = $('#asAddBtn'), qIcon = $('#asAddIcon'), qNote = $('#asAddNote');
const ICON_SVG = qIcon.innerHTML;
function drawQuick(note) {
  qIcon.innerHTML = quick.busy && !quick.custom ? '<span class="spinner"></span>' : quick.icon ? '' : ICON_SVG;
  if (quick.icon && !(quick.busy && !quick.custom)) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'strict-origin-when-cross-origin';
    img.src = popSrc(quick.icon);
    qIcon.append(img);
  }
  qIcon.classList.toggle('full', !!quick.icon);
  qBtn.disabled = quick.busy || !qUrl.value.trim();
  const text = note || (quick.busy && !quick.custom ? 'Finding an icon…' : '');
  qNote.textContent = text;
  qNote.classList.toggle('error', !!note);
}
function resetQuick() {
  Object.assign(quick, { url: '', icon: null, custom: false, busy: false, nameTouched: false });
  qUrl.value = qName.value = '';
  $('#asIconUrl').value = '';
  closeIconMenu();
  drawQuick();
}
async function withQuick(fn) {
  const seq = ++quick.seq;
  quick.busy = true;
  drawQuick();
  let err = '';
  try {
    const icon = await fn();
    if (seq === quick.seq) { quick.icon = icon; quick.custom = true; }
  } catch (e) {
    err = e.message || 'That image could not be loaded';
  } finally {
    if (seq === quick.seq) { quick.busy = false; drawQuick(err); }
  }
}
async function quickLookup() {
  let url;
  try { url = normalizeUrl(qUrl.value); } catch (e) { if (qUrl.value.trim()) drawQuick(e.message); return; }
  if (url === quick.url && (quick.icon || quick.busy)) return;
  const seq = ++quick.seq;
  quick.url = url;
  quick.busy = !quick.custom;
  if (!quick.custom) quick.icon = null;
  if (!quick.nameTouched) qName.value = prettyName(url);
  drawQuick();
  const page = await scanPage(url);
  if (seq !== quick.seq) return;
  if (!quick.nameTouched && page.name) qName.value = page.name.slice(0, 28);
  const icon = quick.custom ? null : await resolveIcon(url, { brandfetchId: state.settings.brandfetchId, page, name: qName.value });
  if (seq !== quick.seq) return;
  if (!quick.custom && icon) quick.icon = icon;
  quick.busy = false;
  drawQuick();
}
let quickTimer;
qUrl.addEventListener('input', () => {
  qBtn.disabled = quick.busy || !qUrl.value.trim();
  clearTimeout(quickTimer);
  quickTimer = setTimeout(quickLookup, 650);
});
qUrl.addEventListener('paste', () => { clearTimeout(quickTimer); setTimeout(quickLookup, 0); });
qUrl.addEventListener('blur', () => { clearTimeout(quickTimer); quickLookup(); });
qName.addEventListener('input', () => { quick.nameTouched = true; });
const iconMenu = $('#asIconMenu');
function closeIconMenu() {
  iconMenu.hidden = true;
  $('#asIconUrlRow').hidden = true;
  qIcon.setAttribute('aria-expanded', 'false');
}
function openIconMenu() {
  iconMenu.hidden = false;
  qIcon.setAttribute('aria-expanded', 'true');
  // The sheet clips anything past its edge, and the button sits at the bottom, so the menu opens upward.
  const d = addSheet.getBoundingClientRect();
  const b = qIcon.getBoundingClientRect();
  const mw = iconMenu.offsetWidth, mh = iconMenu.offsetHeight;
  iconMenu.style.left = Math.max(8, Math.min(b.left - d.left, d.width - mw - 8)) + 'px';
  const above = b.top - d.top - 6 - mh;
  iconMenu.style.top = (above >= 8 ? above : b.bottom - d.top + 6) + 'px';
}
qIcon.addEventListener('click', () => (iconMenu.hidden ? openIconMenu() : closeIconMenu()));
document.addEventListener('pointerdown', (e) => {
  if (!iconMenu.hidden && !iconMenu.contains(e.target) && !qIcon.contains(e.target)) closeIconMenu();
});
addSheet.addEventListener('cancel', (e) => { if (!iconMenu.hidden) { e.preventDefault(); closeIconMenu(); } });
$('#asIconFileBtn').addEventListener('click', () => { closeIconMenu(); $('#asIconFile').click(); });
$('#asIconFile').addEventListener('change', () => {
  const file = $('#asIconFile').files[0];
  $('#asIconFile').value = '';
  if (file) withQuick(() => iconFromFile(file));
});
$('#asIconLink').addEventListener('click', () => {
  $('#asIconUrlRow').hidden = false;
  openIconMenu();
  $('#asIconUrl').focus();
});
$('#asIconUrlBtn').addEventListener('click', () => {
  closeIconMenu();
  withQuick(() => iconFromImageUrl($('#asIconUrl').value));
});
$('#asIconUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#asIconUrlBtn').click(); } });
$('#asAdd').addEventListener('submit', async (e) => {
  e.preventDefault();
  let url;
  try { url = normalizeUrl(qUrl.value); } catch (err) { drawQuick(err.message); return; }
  if (quick.busy) return;
  const app = { id: uid(), name: (qName.value.trim() || prettyName(url)).slice(0, 28), url, icon: null };
  if (quick.icon && (quick.custom || quick.url === url)) await applyIcon(app, quick.icon);
  profile().apps.push(app);
  save();
  resetQuick();
  drawQuick(`${app.name} added`);
  qNote.classList.remove('error');
  renderPopular();
  await renderDock();
});

async function renderPopular({ fan = false } = {}) {
  const sets = $('#popSets');
  sets.innerHTML = '';
  for (const [id, label] of [['chill', 'Chill picks'], ['work', 'Work picks']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-checked', String(popSet === id));
    b.addEventListener('click', () => { if (popSet === id) return; popSet = id; renderPopular({ fan: true }); });
    sets.append(b);
  }
  $('#popTitle').textContent = modesOn() ? `Popular apps · adding to ${profile().name}` : 'Popular apps';
  const have = new Map(profile().apps.map((a) => [hostOf(a.url), a]));
  const cache = await loadPopIcons();
  const grid = $('#popGrid');
  grid.innerHTML = '';
  grid.append(notesPopItem());
  for (const [name, url] of POPULAR[popSet]) {
    const host = hostOf(url);
    const mine = have.get(host);
    const saved = cache[host];
    const hit = saved?.bare ? { kind: 'data', dataUrl: saved.bare }
      : mine?.icon ? { kind: 'remote', url: iconSrc(mine) } : saved?.icon;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.host = host;
    b.className = 'pop-item' + (have.has(host) ? ' added' : '');
    b.title = have.has(host) ? `Remove ${name} from your bar` : `Add ${name}`;
    b.setAttribute('aria-pressed', String(have.has(host)));
    b.innerHTML = `<span class="pop-icon${hit ? ' full' : ''}"><img alt=""></span><span class="pop-name"></span><span class="pop-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>`;
    b.querySelector('.pop-name').textContent = name;
    const img = b.querySelector('img');
    img.referrerPolicy = 'strict-origin-when-cross-origin';
    img.src = hit ? popSrc(hit) : `https://www.google.com/s2/favicons?domain=${host}&sz=64`;
    img.onerror = () => { img.onerror = null; img.parentElement.classList.add('full'); img.src = letterTile(name); };
    if (!popFresh(saved)) queuePopIcon(name, url, host);
    b.addEventListener('click', async () => {
      if (b.classList.contains('added')) {
        // Ticked: untick to take it off the bar.
        const p = profile();
        p.apps = p.apps.filter((a) => hostOf(a.url) !== host);
        popAnim(b, false);
        b.classList.remove('added');
        b.title = `Add ${name}`;
        b.setAttribute('aria-pressed', 'false');
        save();
        await renderDock();
        return;
      }
      const app = { id: uid(), name, url, icon: null };
      const cached = popIcons[host]?.icon;
      if (cached) await applyIcon(app, cached);
      profile().apps.push(app);
      popAnim(b, true);
      b.classList.add('added');
      b.title = `Remove ${name} from your bar`;
      b.setAttribute('aria-pressed', 'true');
      save();
      await renderDock();          // without a cached icon it's looked up in the background
    });
    grid.append(b);
  }
  // Switching between Chill and Work picks: the new ones fan in.
  if (fan && !reducedMotion()) [...grid.children].forEach((el, i) => el.animate(
    [{ opacity: 0, transform: 'translateY(10px) scale(.94)' }, { opacity: 1, transform: 'none' }],
    { duration: 380, delay: Math.min(i, 18) * 18, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
}

// Adding pops the icon up; removing gives it a little squash.
function popAnim(b, added) {
  if (reducedMotion()) return;
  const icon = b.querySelector('.pop-icon');
  icon.animate(added
    ? [{ transform: 'scale(1)' }, { transform: 'scale(.82)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }]
    : [{ transform: 'scale(1)' }, { transform: 'scale(.86)' }, { transform: 'scale(1)' }],
  { duration: added ? 420 : 300, easing: 'cubic-bezier(.3,1.4,.5,1)' });
}

// "Notes" in the add sheet: ticked when it's on the bar; tap to add it back or take it off.
function notesPopItem() {
  const b = document.createElement('button');
  b.type = 'button';
  const sync = () => {
    const on = profile().apps.some((a) => a.builtin === 'notes');
    b.className = 'pop-item builtin' + (on ? ' added' : '');
    b.title = on ? 'Remove Notes from your bar' : 'Add Notes';
    b.setAttribute('aria-pressed', String(on));
  };
  b.innerHTML = `<span class="pop-icon full"><img alt="" src="${NOTES_ICON}"></span><span class="pop-name">Notes</span><span class="pop-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>`;
  b.addEventListener('click', async () => {
    const apps = profile().apps;
    const i = apps.findIndex((a) => a.builtin === 'notes');
    if (i >= 0) apps.splice(i, 1); else apps.push(notesApp());
    popAnim(b, i < 0);
    sync();
    save();
    await renderDock();
  });
  sync();
  return b;
}

function renderWidgetCards() {
  const box = $('#widgetCards');
  box.innerHTML = '';
  for (const [type, t] of Object.entries(WIDGET_TYPES)) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'widget-card';
    card.innerHTML = '<span class="wc-name"></span><span class="wc-desc"></span>';
    card.querySelector('.wc-name').textContent = t.name;
    card.querySelector('.wc-desc').textContent = t.description;
    card.addEventListener('click', async () => {
      if (!reducedMotion()) await card.animate([{ transform: 'scale(1)' }, { transform: 'scale(.95)' }, { transform: 'scale(1.02)' }], { duration: 220, easing: 'cubic-bezier(.3,1.4,.5,1)' }).finished.catch(() => {});
      addSheet.close();
      if (state.settings.widgetsShown === false) { state.settings.widgetsShown = true; applyWidgetsShown(); }
      widgets.add(type);
    });
    box.append(card);
  }
}

$('#addBtn').addEventListener('click', () => openAddSheet());

/* ============================ settings ============================ */

const sdlg = $('#settingsDialog');
const ICON = {
  appearance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>',
  widgets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/></svg>',
  wallpaper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18l6-8 4 5 2.5-3L21 18z"/><circle cx="16.5" cy="7" r="1.6"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5"/></svg>',
  bar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="14" width="18" height="6" rx="2.5"/><rect x="5" y="4" width="5" height="5" rx="1.5"/><rect x="14" y="4" width="5" height="5" rx="1.5"/></svg>',
  watch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="5" width="18" height="12" rx="2.5"/><path d="M10 9l4 2-4 2z" fill="currentColor"/><path d="M8 20h8" stroke-linecap="round"/></svg>',
  weather: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.5" cy="8" r="3"/><path d="M8.5 2.5v1M3 8h1M4.6 4.1l.7.7"/><path d="M8 19h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 8 19z"/></svg>',
  modes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="3" fill="currentColor"/></svg>',
  about: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/></svg>',
  ai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.4l-1.9-5.3L5 10.2l5.1-1.9z"/><path d="M18.5 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>',
  spotify: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 1 1-.33-1.46c4.58-1.05 8.5-.6 11.66 1.33.36.22.47.68.25 1.03zm1.47-3.27a.94.94 0 0 1-1.29.3c-3.23-1.99-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.36-1.32 9.78-.68 13.5 1.61.44.27.58.85.31 1.29zm.13-3.4c-3.87-2.3-10.26-2.51-13.95-1.39a1.12 1.12 0 1 1-.65-2.15c4.24-1.29 11.29-1.04 15.74 1.6a1.12 1.12 0 1 1-1.14 1.94z"/></svg>',
  data: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/></svg>',
};
const pct = (v) => `${v}%`;
const typeSlider = (key, label, min, max, step, format) => ({
  type: 'slider', key, label, min, max, step, format, onChange: () => applyTypeStyle(),
});

// ---- The settings, by section. Add new settings here. ----
const THEME_LABELS = { dark: 'Dark', light: 'Light', system: 'System' };
function renderAccentPicker(el) {
  const st = state.settings;
  const current = normalizeHex(st.accentColor, '#6366f1');
  el.innerHTML = '<div class="s-label"><div class="s-title">Accent colour</div><div class="s-hint">Used for highlights, active controls and focus rings</div></div><div class="cc-row accent-row" role="radiogroup" aria-label="Accent colour"></div>';
  const row = el.querySelector('.accent-row');
  const mark = () => {
    const val = normalizeHex(st.accentColor, '#6366f1');
    const matched = ACCENT_PRESETS.some((p) => p.color === val);
    row.querySelectorAll('.cc-swatch').forEach((b) => {
      const id = b.dataset.id;
      b.setAttribute('aria-checked', String(id === 'custom' ? !matched : id === val));
    });
  };
  const pick = (hex) => {
    st.accentColor = normalizeHex(hex, '#6366f1');
    applyTheme(st);
    save();
    mark();
  };
  for (const p of ACCENT_PRESETS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'cc-swatch'; b.dataset.id = p.color; b.title = p.label;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-label', p.label);
    b.style.background = p.color;
    b.addEventListener('click', () => pick(p.color));
    row.append(b);
  }
  const lab = document.createElement('label');
  lab.className = 'cc-swatch cc-custom'; lab.dataset.id = 'custom'; lab.title = 'Pick custom accent colour';
  lab.setAttribute('role', 'radio');
  lab.style.setProperty('--cc', current);
  const inp = Object.assign(document.createElement('input'), { type: 'color', value: current });
  inp.setAttribute('aria-label', 'Pick custom accent colour');
  inp.addEventListener('input', () => { lab.style.setProperty('--cc', inp.value); pick(inp.value); });
  lab.append(inp);
  row.append(lab);
  mark();
}

const FAVICON_HINTS = {
  default: 'Shows the official SmartTabs icon on the new tab.',
  custom: 'Uses your uploaded PNG, ICO, SVG, JPG, or WebP icon (max 512 KB, stored locally on this device).',
  browser: 'Removes SmartTabs’s favicon so your browser chooses its own fallback appearance.',
};

function renderFaviconControl(el) {
  const st = state.settings;
  const mode = normalizeFaviconMode(st.faviconMode);
  el.innerHTML = `
    <div class="s-label">
      <div class="s-title">New Tab Favicon</div>
      <div class="s-hint fav-hint"></div>
    </div>
    <div class="fav-wrap">
      <div class="s-seg fav-seg" role="radiogroup" aria-label="New Tab Favicon">
        <button type="button" role="radio" data-mode="default">SmartTabs Default</button>
        <button type="button" role="radio" data-mode="custom">Custom Icon</button>
        <button type="button" role="radio" data-mode="browser">Browser Default</button>
      </div>
      <div class="fav-custom-box" hidden>
        <img class="fav-preview" alt="Custom favicon preview" width="24" height="24">
        <span class="fav-status"></span>
        <div class="fav-acts">
          <label class="btn sm ghost fav-upload-btn">Upload icon<input type="file" accept=".png,.ico,.svg,.jpg,.jpeg,.webp,image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,image/jpeg,image/webp" hidden></label>
          <button type="button" class="btn sm ghost fav-reset-btn">Reset</button>
        </div>
      </div>
      <p class="fav-err" role="alert" hidden></p>
    </div>`;

  const hintEl = el.querySelector('.fav-hint');
  const box = el.querySelector('.fav-custom-box');
  const preview = el.querySelector('.fav-preview');
  const statusEl = el.querySelector('.fav-status');
  const fileIn = el.querySelector('input[type="file"]');
  const resetBtn = el.querySelector('.fav-reset-btn');
  const errEl = el.querySelector('.fav-err');

  const sync = async () => {
    const cur = normalizeFaviconMode(st.faviconMode);
    hintEl.textContent = FAVICON_HINTS[cur];
    el.querySelectorAll('.fav-seg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === cur)));
    box.hidden = cur !== 'custom';
    if (cur === 'custom') {
      const url = await ensureCustomFavicon();
      if (url) {
        preview.src = url;
        preview.hidden = false;
        statusEl.textContent = 'Custom icon active';
        resetBtn.hidden = false;
      } else {
        preview.src = DEFAULT_FAVICON_HREF;
        preview.hidden = false;
        statusEl.textContent = 'No icon uploaded (using default)';
        resetBtn.hidden = true;
      }
    }
  };

  el.querySelectorAll('.fav-seg button').forEach((b) => {
    b.addEventListener('click', async () => {
      errEl.hidden = true;
      st.faviconMode = b.dataset.mode;
      save();
      if (st.faviconMode === 'custom') await ensureCustomFavicon();
      applyFavicon();
      sync();
      settingsUI.refresh();
    });
  });

  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    errEl.hidden = true;
    try {
      const buf = await f.arrayBuffer();
      const check = validateFaviconBuffer({ name: f.name, type: f.type, size: f.size }, buf);
      if (!check.ok) { errEl.textContent = check.reason; errEl.hidden = false; return; }
      const dataUrl = await readBlobAsDataUrl(new Blob([buf], { type: check.mime }));
      if (!isSafeFaviconDataUrl(dataUrl)) { errEl.textContent = 'Could not safely encode this icon.'; errEl.hidden = false; return; }
      customFaviconDataUrl = dataUrl;
      customFaviconLoaded = true;
      await store.set({ [FAVICON_STORAGE_KEY]: dataUrl });
      st.faviconMode = 'custom';
      save();
      applyFavicon();
      sync();
    } catch {
      errEl.textContent = 'Could not load that icon file.';
      errEl.hidden = false;
    }
  });

  resetBtn.addEventListener('click', async () => {
    errEl.hidden = true;
    customFaviconDataUrl = '';
    customFaviconLoaded = true;
    await store.remove(FAVICON_STORAGE_KEY);
    st.faviconMode = 'default';
    save();
    applyFavicon();
    sync();
    settingsUI.refresh();
  });

  sync();
}

function renderLookPresets(el) {
  state.lookPresets = Array.isArray(state.lookPresets) ? state.lookPresets : [];
  el.innerHTML = `
    <div class="s-label">
      <div class="s-title">Look presets</div>
      <div class="s-hint">Save reusable combinations of theme, accent, favicon, wallpaper tone and bar style. Separate from Chill/Work modes.</div>
    </div>
    <div class="lp-wrap">
      <div class="lp-add">
        <input type="text" class="s-input lp-name" maxlength="28" placeholder="Preset name (e.g. Focus Light)" aria-label="Preset name">
        <button type="button" class="btn sm ghost lp-save-btn">Save current</button>
      </div>
      <div class="lp-list"></div>
    </div>`;
  const inp = el.querySelector('.lp-name');
  const saveBtn = el.querySelector('.lp-save-btn');
  const listEl = el.querySelector('.lp-list');

  const draw = () => {
    listEl.innerHTML = '';
    saveBtn.disabled = state.lookPresets.length >= MAX_LOOK_PRESETS;
    if (!state.lookPresets.length) {
      const empty = document.createElement('div');
      empty.className = 's-hint';
      empty.textContent = 'No saved presets yet (up to 6).';
      listEl.append(empty);
      return;
    }
    for (const p of state.lookPresets) {
      const row = document.createElement('div');
      row.className = 'lp-row';
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'btn sm ghost lp-apply';
      applyBtn.textContent = p.name;
      applyBtn.title = `Apply preset “${p.name}”`;
      applyBtn.addEventListener('click', () => {
        if (!applyLookPreset(state.settings, p)) return;
        save();
        applyAllSettings();
        renderDock();
        settingsUI.refresh();
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn sm ghost lp-del';
      delBtn.setAttribute('aria-label', `Delete preset ${p.name}`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        state.lookPresets = state.lookPresets.filter((x) => x.id !== p.id);
        save();
        draw();
      });
      row.append(applyBtn, delBtn);
      listEl.append(row);
    }
  };

  const add = () => {
    if (state.lookPresets.length >= MAX_LOOK_PRESETS) return;
    const p = createLookPreset(inp.value, state.settings);
    if (!p) { inp.focus(); return; }
    state.lookPresets.push(p);
    inp.value = '';
    save();
    draw();
  };
  saveBtn.addEventListener('click', add);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  draw();
}

let spotifyStatusCache = 'Spotify not configured';
async function renderSpotifySettings(el) {
  let step = 1;
  let appMeta = null;
  let showSecret = false;
  let lastTestState = ''; // '' | 'valid' | 'invalid'

  el.innerHTML = `
    <div class="sps-wrap byosa-wrap">
      <div class="sps-status-row">
        <span class="sps-pill" data-state="not_configured"></span>
        <span class="sps-acct"></span>
      </div>

      <div class="s-label">
        <div class="s-title">SmartTabs Spotify Service URL</div>
        <div class="s-hint">HTTPS backend used for encrypted storage, OAuth callback, and API proxying. Controls playback on an existing Spotify Connect device (SmartTabs does not stream audio).</div>
      </div>
      <div class="sps-row">
        <input type="url" class="s-input sps-url" maxlength="160" placeholder="https://your-smarttabs-auth.vercel.app" aria-label="SmartTabs Spotify backend URL" autocomplete="off" spellcheck="false">
        <button type="button" class="btn sm ghost sps-save">Save</button>
        <span class="sps-saved-badge" hidden>Saved</span>
      </div>

      <nav class="byosa-steps" aria-label="Spotify setup steps">
        <button type="button" class="byosa-step" data-step="1">1. Intro</button>
        <button type="button" class="byosa-step" data-step="2">2. Guide</button>
        <button type="button" class="byosa-step" data-step="3">3. Credentials</button>
        <button type="button" class="byosa-step" data-step="4">4. Connect</button>
      </nav>

      <section class="byosa-pane" data-pane="1">
        <h4 class="byosa-h">Bring Your Own Spotify App (BYOSA)</h4>
        <p class="byosa-p">SmartTabs connects to Spotify using <strong>your own Spotify Developer application</strong>. You will need a Spotify account, create an app in the Spotify Developer Dashboard, copy its Client ID and Client Secret, and authorize your account.</p>
        <ul class="byosa-list">
          <li>Credentials are sent over HTTPS directly to your configured SmartTabs backend and encrypted server-side.</li>
          <li>Your Client Secret is <strong>never</strong> stored in Chrome storage, local storage, backups, or extension logs.</li>
          <li>Spotify Developer Dashboard and Personal-tier eligibility requirements still apply. BYOSA does not grant public distribution rights.</li>
        </ul>
        <div class="sps-acts">
          <a class="btn sm ghost" href="${SPOTIFY_DASHBOARD_URL}" target="_blank" rel="noopener noreferrer">Open Spotify Dashboard ↗</a>
          <button type="button" class="btn sm primary byosa-next" data-goto="2">Get started →</button>
        </div>
      </section>

      <section class="byosa-pane" data-pane="2" hidden>
        <h4 class="byosa-h">Create your Spotify Developer app</h4>
        <ol class="byosa-ol">
          <li>Sign in to the <strong>Spotify Developer Dashboard</strong>.</li>
          <li>Click <strong>Create app</strong> and enter a name (e.g. “My SmartTabs”) and short description.</li>
          <li>Open your new app and copy the <strong>Client ID</strong>.</li>
          <li>Click <strong>View client secret</strong> and copy the <strong>Client Secret</strong>.</li>
          <li>Open <strong>Settings</strong> in your Spotify app.</li>
          <li>Paste the <strong>exact Redirect URI</strong> shown below (must match character-for-character).</li>
          <li>Click <strong>Save</strong> in the Spotify Developer Dashboard.</li>
          <li>Select <strong>Web API</strong> if prompted, then return to SmartTabs.</li>
          <li>Continue to Step 3 to save and test your credentials.</li>
        </ol>
        <div class="byosa-uri-box">
          <div class="byosa-uri-label">Exact OAuth Redirect URI</div>
          <div class="sps-row">
            <input type="text" class="s-input byosa-uri" readonly value="" aria-label="Exact Spotify OAuth Redirect URI">
            <button type="button" class="btn sm ghost byosa-copy-uri">Copy</button>
          </div>
          <p class="s-hint byosa-uri-note"></p>
        </div>
        <div class="sps-acts">
          <button type="button" class="btn sm ghost byosa-next" data-goto="1">← Back</button>
          <button type="button" class="btn sm primary byosa-next" data-goto="3">Enter credentials →</button>
        </div>
      </section>

      <section class="byosa-pane" data-pane="3" hidden>
        <h4 class="byosa-h">Enter your Spotify app credentials</h4>
        <div class="s-label"><div class="s-title">Spotify Client ID</div><div class="s-hint byosa-saved-cid"></div></div>
        <input type="text" class="s-input byosa-cid" maxlength="32" placeholder="32-character hex Client ID" aria-label="Spotify Client ID" autocomplete="off" spellcheck="false">
        <div class="s-label"><div class="s-title">Spotify Client Secret</div><div class="s-hint">Masked by default. Cleared immediately after submission and never displayed again.</div></div>
        <div class="sps-row">
          <input type="password" class="s-input byosa-secret" maxlength="128" placeholder="Paste Client Secret" aria-label="Spotify Client Secret" autocomplete="off" spellcheck="false">
          <button type="button" class="btn sm ghost byosa-toggle-secret" aria-pressed="false">Show</button>
        </div>
        <div class="sps-acts">
          <button type="button" class="btn sm primary byosa-save-creds">Save Configuration</button>
          <button type="button" class="btn sm ghost byosa-test-creds">Test Configuration</button>
          <button type="button" class="btn sm danger-ghost byosa-del-creds" hidden>Remove</button>
        </div>
        <div class="sps-acts">
          <button type="button" class="btn sm ghost byosa-next" data-goto="2">← Back</button>
          <button type="button" class="btn sm ghost byosa-next" data-goto="4">Continue to Connect →</button>
        </div>
      </section>

      <section class="byosa-pane" data-pane="4" hidden>
        <h4 class="byosa-h">Authorize Spotify</h4>
        <p class="byosa-p byosa-conn-summary">Controls playback on an existing Spotify Connect device (desktop, web, or mobile). SmartTabs does not play audio inside the tab.</p>
        <div class="sps-acts">
          <button type="button" class="btn sm primary sps-connect">Connect Spotify</button>
          <button type="button" class="btn sm ghost byosa-next" data-goto="3">Update Credentials</button>
          <button type="button" class="btn sm danger-ghost sps-disconnect" hidden>Disconnect</button>
        </div>
        <div class="sps-acts">
          <button type="button" class="btn sm ghost byosa-next" data-goto="3">← Back</button>
        </div>
      </section>

      <p class="sps-msg" hidden></p>
    </div>`;

  const pill = el.querySelector('.sps-pill');
  const acct = el.querySelector('.sps-acct');
  const urlIn = el.querySelector('.sps-url');
  const saveBtn = el.querySelector('.sps-save');
  const savedBadge = el.querySelector('.sps-saved-badge');
  const uriIn = el.querySelector('.byosa-uri');
  const uriNote = el.querySelector('.byosa-uri-note');
  const copyUriBtn = el.querySelector('.byosa-copy-uri');
  const cidIn = el.querySelector('.byosa-cid');
  const savedCidEl = el.querySelector('.byosa-saved-cid');
  const secretIn = el.querySelector('.byosa-secret');
  const toggleSecretBtn = el.querySelector('.byosa-toggle-secret');
  const saveCredsBtn = el.querySelector('.byosa-save-creds');
  const testCredsBtn = el.querySelector('.byosa-test-creds');
  const delCredsBtn = el.querySelector('.byosa-del-creds');
  const connBtn = el.querySelector('.sps-connect');
  const discBtn = el.querySelector('.sps-disconnect');
  const msg = el.querySelector('.sps-msg');

  const showMsg = (text, err = false) => {
    msg.textContent = text;
    msg.classList.toggle('is-err', err);
    msg.hidden = !text;
  };

  const setStep = (n) => {
    step = Math.max(1, Math.min(4, Number(n) || 1));
    el.querySelectorAll('.byosa-pane').forEach((p) => { p.hidden = Number(p.dataset.pane) !== step; });
    el.querySelectorAll('.byosa-step').forEach((b) => { b.classList.toggle('is-active', Number(b.dataset.step) === step); b.setAttribute('aria-current', Number(b.dataset.step) === step ? 'step' : 'false'); });
  };

  let storedBackendUrl = '';
  const updateSavedBadge = () => {
    let inputNorm = '';
    try { inputNorm = urlIn.value.trim() ? normalizeBackendUrl(urlIn.value) : ''; } catch { inputNorm = ''; }
    savedBadge.hidden = !(storedBackendUrl && inputNorm && inputNorm === storedBackendUrl);
  };

  const syncUri = (backendUrl) => {
    let uri = '';
    try { uri = getSpotifyRedirectUri(backendUrl || ''); } catch { uri = ''; }
    uriIn.value = uri || '';
    uriIn.placeholder = uri ? '' : 'Enter your HTTPS backend URL above to reveal your exact Redirect URI';
    copyUriBtn.disabled = !uri;
    uriNote.textContent = uri
      ? 'Must match character-for-character in your Spotify Developer Dashboard settings.'
      : 'No callback URL is shown until a valid SmartTabs HTTPS backend URL is entered.';
  };

  const ensureBackendUrlSaved = async (permPromise = null) => {
    const raw = urlIn.value.trim();
    if (!raw) throw new Error('Enter your SmartTabs HTTPS backend URL above first.');
    const normalized = normalizeBackendUrl(raw);
    if (permPromise) {
      const granted = await permPromise;
      if (!granted) {
        throw new Error(`Host permission denied for ${normalized}. Allow access to communicate with your Spotify backend.`);
      }
    }
    if (normalized !== storedBackendUrl) {
      await setSpotifyBackendUrl(normalized);
      storedBackendUrl = normalized;
    }
    urlIn.value = normalized;
    syncUri(normalized);
    updateSavedBadge();
    return normalized;
  };

  const sync = async ({ fetchMeta = false } = {}) => {
    const info = await getSpotifyConnectionInfo();
    storedBackendUrl = info.backendUrl || '';
    if (document.activeElement !== urlIn) urlIn.value = storedBackendUrl;
    const effectiveUrl = urlIn.value.trim() || storedBackendUrl;
    syncUri(effectiveUrl);
    updateSavedBadge();

    if (fetchMeta && storedBackendUrl) {
      try {
        appMeta = await getSpotifyAppConfig({ backendUrl: storedBackendUrl });
        if (appMeta?.validation_status === 'invalid') lastTestState = 'invalid';
        else if (appMeta?.validation_status === 'valid') lastTestState = 'valid';
      } catch (e) {
        if (e?.code === 'backend_unavailable') lastTestState = 'backend_unavailable';
        appMeta = null;
      }
    }

    let derivedState = info.state;
    if (!storedBackendUrl && !urlIn.value.trim()) derivedState = 'not_configured';
    else if (lastTestState === 'backend_unavailable') derivedState = 'backend_unavailable';
    else if (lastTestState === 'invalid') derivedState = 'credentials_invalid';
    else if (info.state !== 'connected' && info.state !== 'reconnect_required' && info.state !== 'identity_key_lost') {
      derivedState = appMeta?.configured ? 'not_connected' : 'config_incomplete';
    }

    const label = SPOTIFY_STATUS_LABELS[derivedState] || info.label;
    spotifyStatusCache = label;
    pill.textContent = label;
    pill.dataset.state = derivedState;

    const who = [info.displayName, info.product ? info.product.toUpperCase() : ''].filter(Boolean).join(' · ');
    acct.textContent = who;

    savedCidEl.textContent = appMeta?.configured
      ? `Saved app: ${appMeta.client_id_masked} (${appMeta.validation_status})`
      : 'No Spotify app saved on the backend yet.';
    const hasUrl = Boolean(storedBackendUrl || urlIn.value.trim());
    testCredsBtn.disabled = !hasUrl || !appMeta?.configured;
    delCredsBtn.hidden = !appMeta?.configured;
    saveCredsBtn.disabled = !hasUrl;

    const connected = info.state === 'connected';
    connBtn.textContent = connected ? 'Reconnect' : (info.state === 'reconnect_required' ? 'Reconnect Spotify' : 'Connect Spotify');
    connBtn.disabled = !hasUrl || info.state === 'identity_key_lost' || !appMeta?.configured || lastTestState === 'invalid';
    discBtn.hidden = !connected && info.state !== 'reconnect_required';
    if (info.error && !msg.textContent) showMsg(info.error, true);
  };

  urlIn.addEventListener('input', () => {
    syncUri(urlIn.value);
    updateSavedBadge();
    const hasUrl = Boolean(urlIn.value.trim());
    saveCredsBtn.disabled = !hasUrl;
    testCredsBtn.disabled = !hasUrl || !appMeta?.configured;
  });

  el.querySelectorAll('.byosa-step').forEach((b) => b.addEventListener('click', () => setStep(b.dataset.step)));
  el.querySelectorAll('.byosa-next').forEach((b) => b.addEventListener('click', async () => {
    const goto = Number(b.dataset.goto);
    if (goto === 4 && urlIn.value.trim()) {
      const permP = requestBackendOriginPermission(urlIn.value);
      try { await ensureBackendUrlSaved(permP); } catch { /* surface cleanly on Step 4 */ }
    }
    setStep(goto);
  }));

  copyUriBtn.addEventListener('click', async () => {
    if (!uriIn.value) return;
    try {
      await navigator.clipboard.writeText(uriIn.value);
      showMsg('Redirect URI copied to clipboard.');
    } catch {
      uriIn.select();
      showMsg('Select and copy the Redirect URI manually.');
    }
  });

  toggleSecretBtn.addEventListener('click', () => {
    showSecret = !showSecret;
    secretIn.type = showSecret ? 'text' : 'password';
    toggleSecretBtn.textContent = showSecret ? 'Hide' : 'Show';
    toggleSecretBtn.setAttribute('aria-pressed', String(showSecret));
  });

  saveBtn.addEventListener('click', () => {
    // Synchronous MV3 optional single-origin host permission request BEFORE any await!
    const raw = urlIn.value.trim();
    const permP = raw ? requestBackendOriginPermission(raw) : null;
    return (async () => {
      showMsg('');
      lastTestState = '';
      try {
        if (!raw) {
          await setSpotifyBackendUrl('');
          storedBackendUrl = '';
          updateSavedBadge();
          syncUri('');
          showMsg('Backend URL cleared.');
          await sync({ fetchMeta: false });
          settingsUI.refresh();
          return;
        }
        await ensureBackendUrlSaved(permP);
        showMsg('Backend URL saved. Continue the setup wizard below.');
        await sync({ fetchMeta: true });
        settingsUI.refresh();
      } catch (e) {
        showMsg(e?.message || 'Invalid backend URL.', true);
      }
    })();
  });

  saveCredsBtn.addEventListener('click', () => {
    // Synchronous MV3 optional host permission request BEFORE any await!
    const permP = urlIn.value.trim() ? requestBackendOriginPermission(urlIn.value) : null;
    const cid = cidIn.value.trim();
    const sec = secretIn.value.trim();
    // Always wipe Client Secret from the DOM immediately after capturing for HTTPS submission
    secretIn.value = '';
    showSecret = false;
    secretIn.type = 'password';
    toggleSecretBtn.textContent = 'Show';
    toggleSecretBtn.setAttribute('aria-pressed', 'false');
    return (async () => {
      showMsg('');
      try {
        const backendUrl = await ensureBackendUrlSaved(permP);
        appMeta = await saveSpotifyAppConfig({ clientId: cid, clientSecret: sec }, { backendUrl });
        cidIn.value = '';
        lastTestState = '';
        showMsg('Credentials encrypted and saved on the backend. Run Test Configuration next.');
        await sync();
        settingsUI.refresh();
      } catch (e) {
        showMsg(e?.message || 'Could not save Spotify credentials.', true);
      }
    })();
  });

  testCredsBtn.addEventListener('click', () => {
    const permP = urlIn.value.trim() ? requestBackendOriginPermission(urlIn.value) : null;
    return (async () => {
      showMsg('');
      testCredsBtn.disabled = true;
      try {
        const backendUrl = await ensureBackendUrlSaved(permP);
        const res = await testSpotifyAppConfig({ backendUrl });
        lastTestState = res.valid ? 'valid' : 'invalid';
        if (appMeta) appMeta.validation_status = res.validation_status;
        showMsg(res.message, !res.valid);
        await sync();
        settingsUI.refresh();
      } catch (e) {
        showMsg(e?.message || 'Could not validate Spotify credentials.', true);
      } finally {
        testCredsBtn.disabled = !appMeta?.configured;
      }
    })();
  });

  delCredsBtn.addEventListener('click', async () => {
    if (!(await uiConfirm({ title: 'Remove saved Spotify app?', message: 'Deletes your encrypted Client ID and Secret from the backend. Other SmartTabs users and data are unaffected.', confirmLabel: 'Remove', danger: true }))) return;
    showMsg('');
    try {
      await deleteSpotifyAppConfig();
      appMeta = null;
      lastTestState = '';
      showMsg('Saved Spotify app configuration removed.');
      await sync();
      settingsUI.refresh();
    } catch (e) {
      showMsg(e?.message || 'Could not remove credentials.', true);
    }
  });

  connBtn.addEventListener('click', () => {
    const permP = urlIn.value.trim() ? requestBackendOriginPermission(urlIn.value) : null;
    return (async () => {
      showMsg('');
      connBtn.disabled = true;
      pill.textContent = SPOTIFY_STATUS_LABELS.oauth_pending;
      pill.dataset.state = 'oauth_pending';
      try {
        const normalized = await ensureBackendUrlSaved(permP);
        await connectSpotify(normalized);
        showMsg('Spotify connected. Add the Spotify widget via + → Widgets.');
      } catch (e) {
        showMsg(e?.message || 'Spotify authorization failed.', true);
      } finally {
        await sync();
        settingsUI.refresh();
      }
    })();
  });

  discBtn.addEventListener('click', async () => {
    if (!(await uiConfirm({ title: 'Disconnect Spotify?', message: 'Disconnects your Spotify session and clears cached data from this browser. Your installation identity and other SmartTabs data remain untouched.', confirmLabel: 'Disconnect', danger: true }))) return;
    await disconnectSpotify({ keepBackendUrl: true });
    showMsg('Spotify disconnected.');
    await sync();
    settingsUI.refresh();
  });

  setStep(1);
  await sync({ fetchMeta: false });
}

const SETTINGS = [
  {
    id: 'appearance',
    title: 'Appearance',
    icon: ICON.appearance,
    summary: () => `${THEME_LABELS[state.settings.theme] || 'Dark'} theme`,
    items: [
      {
        type: 'segment', key: 'theme', label: 'Theme',
        hint: () => (state.settings.theme === 'system' ? 'Follows your operating system preference' : `Using ${THEME_LABELS[state.settings.theme] || 'Dark'} mode`),
        options: [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }],
        onChange: () => applyTheme(state.settings),
      },
      { type: 'custom', render: renderAccentPicker, refresh: (el) => { if (!el.contains(document.activeElement)) renderAccentPicker(el); } },
      { type: 'custom', render: renderFaviconControl, refresh: (el) => { if (!el.contains(document.activeElement)) renderFaviconControl(el); } },
      { type: 'custom', render: renderLookPresets, refresh: (el) => { if (!el.contains(document.activeElement)) renderLookPresets(el); } },
      {
        type: 'buttons', label: 'Reset appearance',
        hint: 'Resets theme, accent and favicon only. Your tasks, notes, projects and apps stay untouched.',
        buttons: [{
          label: 'Reset appearance',
          onClick: async () => {
            if (!(await uiConfirm({ title: 'Reset appearance?', message: 'Theme, accent colour and New Tab favicon return to SmartTabs defaults. Your tasks, notes, projects, widgets and apps are not affected.', confirmLabel: 'Reset appearance' }))) return;
            resetSettingsKeys(state.settings, DEFAULT_SETTINGS, APPEARANCE_RESET_KEYS);
            save();
            applyTheme(state.settings);
            applyFavicon();
            settingsUI.refresh();
          },
        }],
      },
    ],
  },
  {
    id: 'wallpaper',
    title: 'Wallpaper',
    icon: ICON.wallpaper,
    summary: () => `${modesOn() ? profile().name + ': ' : ''}${currentWallRec?.name || BUILTINS[profile().wallpaper]?.name || 'Mountains'}${state.settings.wallBlur ? ' · blurred' : ''}`,
    items: [
      {
        type: 'custom',
        render: (el) => { el.innerHTML = '<div class="s-hint wall-for" id="wallFor"></div><div class="wall-grid" id="wallGrid"></div>'; },
        refresh: () => { $('#wallFor').textContent = modesOn() ? `Wallpaper for ${profile().name} mode` : 'Wallpaper'; renderWallGrid(); },
      },
      {
        type: 'custom',
        render: (el) => {
          // A drop-down: the name and its state; the description and buttons open below it.
          el.innerHTML = `<details class="engine-dd">
            <summary><span class="s-title">3D Wallpaper Engine</span><span class="engine-state" id="engineState"></span>
              <svg class="chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6"/></svg></summary>
            <div class="engine-body">
              <p class="engine-desc" id="engineSub"></p>
              <div class="engine-progress" id="engineProg" hidden><span></span></div>
              <div class="engine-btns" id="engineActions"></div>
            </div></details>`;
        },
        refresh: () => renderEngineRow(),
      },
      { type: 'slider', key: 'wallBlur', label: 'Wallpaper blur', advanced: true, min: 0, max: 20, step: 1, format: (v) => (+v ? String(v) : 'Off'), onChange: () => applyTypeStyle() },
      { type: 'slider', key: 'wallBrightness', label: 'Wallpaper brightness', advanced: true, min: 50, max: 130, step: 5, format: pct, onChange: () => applyTypeStyle() },
      {
        type: 'buttons', label: 'Reset wallpaper effects', advanced: true,
        buttons: [{
          label: 'Reset effects',
          onClick: () => {
            resetSettingsKeys(state.settings, DEFAULT_SETTINGS, WALLPAPER_RESET_KEYS);
            save(); applyTypeStyle(); settingsUI.refresh();
          },
        }],
      },
    ],
  },
  {
    id: 'clock',
    title: 'Clock',
    icon: ICON.clock,
    summary: () => (state.settings.clockMini ? 'Small, in the top bar' : `At ${currentClockTop()}% · ${state.settings.clockScale}% size`) + ` · ${state.settings.clock24 ? '24' : '12'}-hour`,
    items: [
      // Everyday: Position, Size, 24-hour time. Advanced adds Weight, Fade, Colour and the rest.
      {
        type: 'slider', label: 'Position', hint: 'Saved with this wallpaper, along with the rest of the clock', min: 2, max: 40, step: 0.5, format: pct,
        get: currentClockTop, set: setClockTop, off: () => !!state.settings.clockMini,
      },
      { ...typeSlider('clockScale', 'Size', 50, 150, 1, pct), off: () => !!state.settings.clockMini },
      { ...typeSlider('clockWeight', 'Weight', 200, 700, 1), advanced: true, off: () => !!state.settings.clockMini },
      {
        type: 'slider', label: 'Fade', hint: 'Fades out toward the bottom, into the scene', advanced: true, min: 0, max: 100, step: 5, format: (v) => (+v ? v + '%' : 'Off'),
        get: () => state.settings.clockFade ?? 0, set: (v) => { state.settings.clockFade = +v; applyClockColor(); save(); },
        off: () => !!state.settings.clockMini,
      },
      { type: 'custom', advanced: true, render: renderClockColors, refresh: (el) => { if (!el.contains(document.activeElement)) renderClockColors(el); } },
      {
        type: 'toggle', key: 'clock24', label: '24-hour time',
        hint: () => (state.settings.clock24 ? 'Like 15:45, here and in widgets and weather' : 'Off: 12-hour, like 3:45 pm, everywhere'),
        onChange: (v) => { setClock24(v); lastMinute = ''; widgets.reset(); },
      },
      {
        type: 'toggle', label: 'Show date', advanced: true, hint: 'The day and date above the time',
        get: () => state.settings.showDate !== false, set: (v) => { state.settings.showDate = v; save(); }, onChange: () => applyTypeStyle(),
      },
      {
        type: 'toggle', key: 'clockMini', label: 'Small, in the top bar', advanced: true,
        hint: 'In line with the mode switch',
        onChange: () => { applyTypeStyle(); settingsUI.refresh(); },
      },
      { type: 'buttons', buttons: [{ label: 'Reset clock', onClick: resetClock }] },
    ],
  },
  {
    id: 'search',
    title: 'Search',
    icon: ICON.search,
    summary: () => (!searchShown() ? (modesOn() ? `Off in ${profile().name}` : 'Off') : `${(ENGINES.find((e) => e.id === state.settings.searchEngine) || ENGINES[0]).name}${state.settings.searchApps === false ? '' : ' · finds your apps too'}`),
    items: [
      {
        type: 'toggle', label: 'Show search bar',
        hint: () => (modesOn() ? `Just for ${profile().name} mode` : ''),
        get: () => searchShown(), set: (v) => { profile().showSearch = v; save(); },
        onChange: () => applySearchOn(),
      },
      {
        type: 'custom', when: () => searchShown(),
        render: (el) => { el.innerHTML = '<div class="s-label"><div class="s-title">Search with</div><div class="s-hint">You can also pick it in the search bar</div></div><select class="s-select" id="engineSelect"></select>'; el.querySelector('select').addEventListener('change', (e) => { state.settings.searchEngine = e.target.value; save(); searchUI.refresh(); settingsUI.refresh(); }); },
        refresh: () => {
          const sel = $('#engineSelect');
          if (!sel.options.length) for (const e of ENGINES) sel.add(new Option(e.name, e.id));
          sel.value = state.settings.searchEngine || 'google';
        },
      },
      {
        type: 'toggle', label: 'Remember last service', advanced: true, when: () => searchShown(),
        hint: () => (state.settings.searchRemember === false ? 'Each new tab starts with the service above' : 'The one you pick in the search bar becomes the default'),
        get: () => state.settings.searchRemember !== false, set: (v) => { state.settings.searchRemember = v; save(); },
      },
      {
        type: 'toggle', label: 'Find my apps', advanced: true, when: () => searchShown(),
        hint: 'Show your apps that match as you type',
        get: () => state.settings.searchApps !== false, set: (v) => { state.settings.searchApps = v; save(); }, onChange: () => searchUI.refresh(),
      },
      {
        type: 'segment', label: 'Open in', advanced: true, when: () => searchShown(),
        options: [{ value: false, label: 'Same tab' }, { value: true, label: 'New tab' }],
        get: () => !!state.settings.searchNewTab, set: (v) => { state.settings.searchNewTab = v; save(); },
      },
      {
        type: 'toggle', label: 'Start typing anywhere', advanced: true, when: () => searchShown(),
        hint: 'Typing on the page jumps into search. / always works',
        get: () => state.settings.searchAnywhere !== false, set: (v) => { state.settings.searchAnywhere = v; save(); },
      },
      {
        type: 'toggle', label: 'Keyboard hints', advanced: true, when: () => searchShown(),
        hint: 'The Enter / Shift + Enter line under the search bar',
        get: () => state.settings.searchHints !== false, set: (v) => { state.settings.searchHints = v; save(); }, onChange: () => searchUI.refresh(),
      },
      {
        type: 'buttons', label: 'Reset search preferences', advanced: true,
        buttons: [{
          label: 'Reset search',
          onClick: async () => {
            if (!(await uiConfirm({ title: 'Reset search preferences?', message: 'Resets default search engine and search bar preferences only. Your apps and widgets stay untouched.', confirmLabel: 'Reset search' }))) return;
            resetSettingsKeys(state.settings, DEFAULT_SETTINGS, SEARCH_RESET_KEYS);
            save(); searchUI.refresh(); settingsUI.refresh();
          },
        }],
      },
    ],
  },
  {
    id: 'appbar',
    title: 'App bar',
    icon: ICON.bar,
    summary: () => `${state.settings.barStyle === 'drawer' ? 'Drawer' : 'Bar'} · ${state.settings.barCount} icons · ${state.settings.barScale}% size`,
    items: [
      {
        type: 'segment', key: 'barStyle', label: 'Style',
        hint: () => (state.settings.barStyle === 'drawer' ? 'First apps in the bar, the arrow opens the rest' : 'Scrolls sideways when apps don’t fit'),
        options: [{ value: 'bar', label: 'Bar' }, { value: 'drawer', label: 'Drawer' }],
        onChange: () => renderDock(),
      },
      { type: 'slider', key: 'barScale', label: 'Bar size', min: 70, max: 150, step: 1, format: pct, onChange: () => applyTypeStyle() },
      { type: 'slider', key: 'barCount', label: 'Icons shown', min: 3, max: 16, step: 1, advanced: true, onChange: () => renderDock() },
      {
        type: 'toggle', key: 'appsNewTab', label: 'Open apps in a new tab', advanced: true,
        hint: 'Keeps this page open behind them', onChange: () => renderDock(),
      },
      {
        type: 'text', key: 'brandfetchId', label: 'Brandfetch client ID', advanced: true,
        placeholder: 'Optional',
        hint: 'Extra icon source. Free ID at developers.brandfetch.com',
        onChange: () => {
          for (const p of state.profiles) for (const a of p.apps) { delete a.bfTriedAt; delete a.bfMissAt; }
          renderDock();
        },
      },
      {
        type: 'buttons', label: 'App icons', hint: 'Look up every icon in this mode again', advanced: true,
        buttons: [{
          label: 'Refresh icons',
          onClick: (btn) => {
            for (const a of profile().apps) { if (a.icon?.source === 'custom') continue; delete a.bfMissAt; queueIcon(a); }
            btn.textContent = 'Refreshing…';
            setTimeout(() => { btn.textContent = 'Refresh icons'; }, 1500);
          },
        }],
      },
    ],
  },
  {
    id: 'widgets',
    title: 'Widgets',
    icon: ICON.widgets,
    advanced: true,
    summary: () => (state.settings.widgetsFree ? 'Move freely' : 'Snap to grid'),
    items: [
      {
        type: 'toggle', key: 'widgetsFree', label: 'Move widgets freely',
        hint: () => (state.settings.widgetsFree ? 'Widgets stay exactly where you drop them' : 'Widgets snap to an invisible grid that shows while you move them'),
        onChange: () => widgets.render(),
      },
      {
        type: 'toggle', key: 'widgetsShown', label: 'Show widgets',
        hint: 'Also toggleable from the top-right dashboard button',
        onChange: () => applyWidgetsShown(),
      },
      {
        type: 'toggle', key: 'productivityStrip', label: 'Show productivity overview',
        hint: 'Compact daily summary of tasks and focus time (local only)',
        onChange: () => renderProductivityStrip(),
      },
      {
        type: 'buttons', label: 'Reset personalisation',
        hint: 'Resets appearance, favicon, wallpaper effects, bar size and visibility. Never deletes tasks, notes, projects, apps or integrations.',
        buttons: [{
          label: 'Reset personalisation',
          onClick: async () => {
            if (!(await uiConfirm({ title: 'Reset personalisation settings?', message: 'Resets theme, accent, favicon mode, wallpaper effects, bar style/size and widget visibility. Your tasks, notes, projects, apps, wallpapers and integrations stay untouched.', confirmLabel: 'Reset settings' }))) return;
            resetSettingsKeys(state.settings, DEFAULT_SETTINGS, PERSONALISATION_RESET_KEYS);
            save(); applyAllSettings(); renderDock(); widgets.render(); settingsUI.refresh();
          },
        }],
      },
    ],
  },
  {
    id: 'watching',
    title: 'Keep watching',
    icon: ICON.watch,
    summary: () => {
      if (!watchShown()) return modesOn() ? `Off in ${profile().name}` : 'Off';
      const on = WATCH_SERVICES.filter((svc) => state.settings[svc.setting] !== false).map((svc) => svc.name);
      return on.length ? on.join(', ') : 'Off';
    },
    items: [
      {
        type: 'toggle', label: 'Show Keep watching',
        hint: () => (modesOn() ? `Just for ${profile().name} mode` : 'Pick up shows where you left off'),
        get: () => watchShown(),
        set: (v) => {
          // Keep watching takes room from the bottom of the widget area: refuse while widgets fill it.
          if (v && !roomForWatch()) {
            uiAlert({ title: 'No room for Keep watching', message: 'Your widgets fill the space Keep watching needs. Remove some widgets to turn on Keep watching.' });
            return;
          }
          profile().showWatch = v; save();
        },
        onChange: () => renderContinue(),
      },
    ].concat(WATCH_SERVICES.map((svc) => ({
      type: 'toggle', key: svc.setting, label: svc.name, advanced: true, when: () => watchShown(),
      hint: {
        prime: 'Your last show with time left',
        netflix: 'Artwork appears once you’ve browsed Netflix in this browser',
        hotstar: 'Best effort: JioHotstar’s pages change often',
      }[svc.id],
      onChange: async (on) => { if (!on) await store.remove(watchKey(svc.id)); renderContinue(); },
    }))),
  },
  {
    id: 'weather',
    title: 'Weather',
    icon: ICON.weather,
    summary: () => (state.settings.weatherOn
      ? `${state.settings.weatherUnit === 'fahrenheit' ? '°F' : '°C'} · ${locName() || 'No location set'}`
      : 'Off'),
    items: [
      { type: 'toggle', key: 'weatherOn', label: 'Show weather', hint: () => (state.settings.weatherOn && !state.settings.weatherLoc ? 'Choose a location below to see it' : 'Next to the date'), onChange: () => { refreshWeather(true); settingsUI.refresh(); } },
      {
        type: 'segment', key: 'weatherUnit', label: 'Units',
        options: [{ value: 'celsius', label: '°C' }, { value: 'fahrenheit', label: '°F' }],
        onChange: () => refreshWeather(true),
      },
      { type: 'custom', render: renderLocationRow, refresh: refreshLocationRow },
    ],
  },
  {
    id: 'modes',
    title: 'Modes',
    icon: ICON.modes,
    summary: () => {
      if (!modesOn()) return 'One mode';
      const n = state.profiles.length;
      return `${n} modes · ${state.settings.splitModes ? 'separate setups' : 'shared setup'}`;
    },
    items: [
      {
        type: 'toggle', key: 'modesOn', label: 'Mode switcher',
        hint: () => (modesOn() ? 'Switch between Chill, Work and any extra modes from the top left' : `Off: one mode, using your ${profile().name} apps and wallpaper`),
        onChange: () => { renderProfiles(); syncAdvanced(); renderContinue(); applyWallpaper(); },
      },
      {
        type: 'custom', advanced: true, when: modesOn,
        render: (el) => { el.innerHTML = '<div class="s-label"><div class="s-title">Extra modes</div><div class="s-hint">Up to 5 modes in total, each with its own apps, wallpaper and widgets</div></div><div class="mode-list" id="modeList"></div>'; },
        refresh: renderModeList,
      },
      {
        type: 'toggle', label: 'Separate setups', advanced: true, when: modesOn,
        hint: 'Each mode keeps its own app bar, weather and night mode. Wallpapers and the clock are always separate.',
        get: () => !!state.settings.splitModes,
        set: (v) => { setSplitModes(v); syncAdvanced(); },
      },
    ],
  },
  {
    id: 'data',
    title: 'Backup',
    icon: ICON.data,
    advanced: true,
    summary: () => 'Save or restore your apps and settings',
    items: [
      {
        type: 'buttons', label: 'Backup file', hint: 'Apps, modes and settings (not wallpapers)',
        buttons: [
          { label: 'Export', onClick: exportBackup },
          { label: 'Import', file: true, accept: 'application/json', onFile: importBackup },
        ],
      },
      {
        type: 'buttons', label: 'Start over', hint: 'Apps, modes, widgets, notes, wallpapers and settings',
        buttons: [{ label: 'Reset everything', kind: 'danger-ghost', onClick: resetEverything }],
      },
    ],
  },
  {
    id: 'spotify',
    title: 'Spotify',
    icon: ICON.spotify,
    summary: () => spotifyStatusCache,
    items: [
      {
        type: 'custom',
        render: renderSpotifySettings,
        refresh: (el) => { if (!el.contains(document.activeElement)) renderSpotifySettings(el); },
      },
      {
        type: 'toggle', key: 'spotifyShowRecent', label: 'Show Recently Played tab',
        hint: 'Display the Recent tab inside the Spotify widget.',
      },
      {
        type: 'toggle', key: 'spotifyAutoRefresh', label: 'Auto-refresh playback',
        hint: 'Polls active Spotify Connect playback every 10s while this tab is visible.',
      },
      {
        type: 'segment', key: 'spotifyDefaultTab', label: 'Default widget tab',
        options: [
          { value: 'now', label: 'Now' },
          { value: 'recent', label: 'Recent' },
          { value: 'library', label: 'Library' },
          { value: 'search', label: 'Search' },
        ],
      },
      {
        type: 'buttons', label: 'Clear Spotify session',
        hint: 'Disconnects and clears the SmartTabs session, backend URL and cached Spotify data from this device (excluded from backups). See docs/PHASE4_BACKEND_SETUP.md.',
        buttons: [{
          label: 'Disconnect & clear', kind: 'danger',
          onClick: async () => {
            if (!(await uiConfirm({ title: 'Clear Spotify session?', message: 'Disconnects your Spotify session and removes the backend URL and cache from this browser.', confirmLabel: 'Clear data', danger: true }))) return;
            await disconnectSpotify({ keepBackendUrl: false });
            spotifyStatusCache = 'Backend URL missing';
            settingsUI.refresh();
          },
        }],
      },
    ],
  },
  {
    id: 'ai',
    title: 'AI',
    icon: ICON.ai,
    summary: () => (state.settings.aiEnabled ? 'Enabled (opt-in)' : 'Off'),
    items: [
      {
        type: 'toggle', key: 'aiEnabled', label: 'Enable AI Assistant',
        hint: 'Opt-in helper for tasks, notes, projects and code. Disabled by default. Shortcut: Ctrl/⌘+Shift+A.',
        onChange: () => { syncAiButton(); settingsUI.refresh(); },
      },
      {
        type: 'custom',
        when: () => !!state.settings.aiEnabled,
        render: renderAiProviderSettings,
        refresh: (el) => { if (!el.contains(document.activeElement)) renderAiProviderSettings(el); },
      },
      {
        type: 'toggle', key: 'aiCtxTasks', label: 'Share active tasks',
        when: () => !!state.settings.aiEnabled,
        hint: 'Off by default. Sends only incomplete task titles, priority and due dates.',
      },
      {
        type: 'toggle', key: 'aiCtxProjects', label: 'Share project summaries',
        when: () => !!state.settings.aiEnabled,
        hint: 'Off by default. Sends project names, status, stack and optional progress.',
      },
      {
        type: 'toggle', key: 'aiCtxNotes', label: 'Share recent note excerpts',
        when: () => !!state.settings.aiEnabled,
        hint: 'Off by default. Sends brief excerpts of up to 5 recent notes.',
      },
      {
        type: 'toggle', key: 'aiCtxCalendar', label: 'Share marked calendar dates',
        when: () => !!state.settings.aiEnabled,
        hint: 'Off by default. Never shares secret ICS calendar URLs.',
      },
      {
        type: 'toggle', key: 'aiKeepHistory', label: 'Keep conversation history',
        when: () => !!state.settings.aiEnabled,
        hint: 'Off by default. Stored locally only and excluded from backups.',
      },
      {
        type: 'buttons', label: 'AI data & privacy',
        when: () => !!state.settings.aiEnabled,
        hint: 'API keys stay in local browser storage (excluded from backups). See docs/AI_PRIVACY_AND_SECURITY.md.',
        buttons: [
          {
            label: 'Clear history',
            onClick: async () => { await clearAiHistory(); uiAlert({ title: 'History cleared', message: 'Local AI conversation history has been deleted.' }); },
          },
          {
            label: 'Disconnect provider', kind: 'danger',
            onClick: async () => {
              if (!(await uiConfirm({ title: 'Disconnect AI provider?', message: 'Deletes your stored provider settings, endpoint and API key from this browser.', confirmLabel: 'Disconnect', danger: true }))) return;
              await clearAiConfig();
              settingsUI.refresh();
            },
          },
        ],
      },
    ],
  },
  {
    id: 'about',
    title: 'About',
    icon: ICON.about,
    summary: () => `SmartTabs ${appVersion}${UPDATES_CONFIGURED && updateFound ? ` · ${updateFound.version} is out` : ''}`,
    items: [
      {
        type: 'toggle', key: 'updateCheck', label: 'Tell me about new versions',
        when: () => UPDATES_CONFIGURED,
        hint: 'Checks GitHub once a day and shows a small notice',
        onChange: (v) => { if (v) showUpdate(); else hideUpdate(); },
      },
      {
        type: 'buttons', label: 'Updates',
        hint: () => (UPDATES_CONFIGURED ? updateHint : 'Automatic update checks are disabled until a SmartTabs release repository is configured.'),
        when: () => UPDATES_CONFIGURED,
        buttons: [
          { label: 'Check now', onClick: async () => {
            updateHint = 'Checking…'; settingsUI.refresh();
            try {
              updateFound = await checkForUpdate({ force: true, ignoreDismissed: true });
              updateHint = updateFound ? `SmartTabs ${updateFound.version} is out` : `You have the latest version (${appVersion})`;
              if (updateFound) showUpdate({ again: true });
            } catch { updateHint = 'Couldn’t reach GitHub. Try again later.'; }
            settingsUI.refresh();
          } },
          { label: 'Releases', onClick: () => { if (REPO) window.open(`https://github.com/${REPO}/releases`, '_blank', 'noopener'); } },
        ],
      },
      {
        type: 'buttons', label: 'Install here', when: () => canUpdateInPlace(),
        hint: () => (updateFolder ? `Updates install into your “${updateFolder}” folder. Update now installs the latest version from GitHub.` : 'Update now installs the latest version from GitHub. The first time, it asks for the folder SmartTabs is installed in.'),
        buttons: [
          { label: 'Update now', kind: 'primary', onClick: async () => {
            try { updateFound = await checkForUpdate({ force: true, ignoreDismissed: true }); } catch { updateFound = null; }
            if (!updateFound) { updateHint = `You have the latest version (${appVersion})`; settingsUI.refresh(); return; }
            showUpdate({ again: true });
            await runUpdate(updateFound, $('#updNote'), null);
          } },
          { label: 'Forget folder', onClick: async () => { await forgetFolder(); updateFolder = ''; settingsUI.refresh(); } },
        ],
      },
      {
        type: 'custom', when: () => !UPDATES_CONFIGURED,
        render: (el) => {
          el.innerHTML = '<div class="s-label"><div class="s-title">Updates</div><div class="s-hint">Automatic updates are disabled in this build.</div></div>';
        },
      },
    ],
  },
];

let settingsUI = { refresh() {} };

function setClockTop(v) {
  applyClockTop(v);
  const p = profile();
  const id = wallKey(p);
  p.wallClocks = { ...p.wallClocks, [id]: { ...p.wallClocks?.[id], top: v } };
  save();
}

/** Settings → Clock → Reset: everything in the section back to how it starts, for this mode.
    Position and fade go back to what the current wallpaper comes with. */
async function resetClock() {
  if (!(await uiConfirm({ title: 'Reset the clock?', message: 'Position, size, weight, fade, colour, 24-hour time, date and small clock go back to how they started.', confirmLabel: 'Reset' }))) return;
  const st = state.settings, p = profile();
  const id = wallKey(p);
  for (const k of ['clockScale', 'clockWeight', 'clockColor', 'clockCustom', 'clockMini', 'clock24']) st[k] = DEFAULT_SETTINGS[k];
  delete st.showDate;
  st.clockFade = BUILTINS[id]?.clockFade ?? currentWallRec?.clockFade ?? 0;
  if (p.wallClocks?.[id]) delete p.wallClocks[id].top;
  stashClock();
  setClock24(st.clock24); lastMinute = '';
  applyTypeStyle(); applyClockTop();
  save(); widgets.reset(); settingsUI.refresh();
}

function stripSensitiveStateFields(rawState) {
  if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) return rawState;
  if (!Array.isArray(rawState.profiles)) return rawState;
  return {
    ...rawState,
    profiles: rawState.profiles.map((p) => {
      if (!p || typeof p !== 'object' || !Array.isArray(p.widgets)) return p;
      return {
        ...p,
        widgets: p.widgets.map((w) => {
          // Calendar secret ICS URL stays on this computer only (strip even if empty/null/non-string).
          if (w?.type === 'agenda' && w.data && typeof w.data === 'object' && !Array.isArray(w.data) && Object.hasOwn(w.data, 'url')) {
            const data = { ...w.data };
            delete data.url;
            return { ...w, data };
          }
          return w;
        }),
      };
    }),
  };
}

/**
 * Shared strict privacy-safe allowlist for both normal backup export and crash recovery export.
 * Excludes opaque Spotify session credentials, legacy Spotify auth keys, tokens, credentials,
 * AI config/keys, installation identity/private-key material, wx:coords, wx:cache, watch:* history,
 * popicons, updater keys, and any unknown future storage keys.
 */
function buildSafeExportData(all, { includeBrokenState = false } = {}) {
  const src = all && typeof all === 'object' ? all : {};
  const out = {};
  if (includeBrokenState) {
    if (Object.hasOwn(src, 'state') && src.state !== undefined) {
      out.state = stripSensitiveStateFields(src.state);
    }
    if (Object.hasOwn(src, 'broken:state') && src['broken:state'] !== undefined) {
      out['broken:state'] = stripSensitiveStateFields(src['broken:state']);
    }
  } else if (src.state && typeof src.state === 'object' && !Array.isArray(src.state)) {
    out.state = stripSensitiveStateFields(src.state);
  }
  if (src.notes && typeof src.notes === 'object' && !Array.isArray(src.notes)) out.notes = src.notes;
  for (const [k, v] of Object.entries(src)) {
    if (/^icon:[\w-]{1,60}$/.test(k) && typeof v === 'string' && v.startsWith('data:image/') && v.length < 3e6) {
      out[k] = v;
    }
  }
  return out;
}

async function exportBackup() {
  const all = await store.getAll();
  const out = buildSafeExportData(all);
  const blob = new Blob([JSON.stringify({ smartTabs: 1, devTab: 1, ...out }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'smarttabs-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function resetEverything() {
  if (!(await uiConfirm({
    title: 'Reset everything?',
    message: 'SmartTabs goes back to brand new. Apps, modes, widgets, notes, wallpapers and settings are removed. This can’t be undone.',
    confirmLabel: 'Reset everything',
    danger: true,
  }))) return;
  clearTimeout(saveTimer);
  selfWrite = true;
  await store.clear();
  await clearWallpapers().catch(() => {});
  await removeEngine().catch(() => {});
  location.reload();
}
/**
 * What a backup may restore, checked before anything is saved. Only three things come in: the
 * main state (apps, modes, widgets, settings), notes, and app icons. Everything else in the file
 * (update records, sign-ins, caches) is ignored: those belong to this computer only, and a file
 * from someone else must never be able to set them (e.g. where Update now downloads from).
 * Throws when the file isn't a usable backup, so a broken file can't leave the new tab blank.
 */
function checkBackup(data) {
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(data) || !obj(data.state)) throw new Error('not a backup');
  const st = data.state;
  if (!Array.isArray(st.profiles) || !st.profiles.length || st.profiles.length > 20) throw new Error('no modes');
  for (const p of st.profiles) {
    if (!obj(p) || typeof p.id !== 'string' || !p.id || p.id.length > 60) throw new Error('bad mode');
    if (p.apps != null && !Array.isArray(p.apps)) throw new Error('bad apps');
    if (p.widgets != null && !Array.isArray(p.widgets)) throw new Error('bad widgets');
    p.apps = (p.apps || []).filter((a) => obj(a) && typeof a.id === 'string' && typeof a.url === 'string');
    // Unknown widget types are skipped so the rest of the backup still imports.
    p.widgets = (p.widgets || []).filter((w) => obj(w) && typeof w.id === 'string' && typeof w.type === 'string' && isKnownWidget(w.type));
    if (typeof p.name !== 'string') p.name = p.id;
  }
  if (st.settings != null && !obj(st.settings)) throw new Error('bad settings');
  if (!st.profiles.some((p) => p.id === st.activeProfile)) st.activeProfile = st.profiles[0].id;
  const out = { state: st };
  if (obj(data.notes) && Array.isArray(data.notes.list)) {
    out.notes = { ...data.notes, list: data.notes.list.filter((n) => obj(n) && typeof n.id === 'string') };
  }
  for (const [k, v] of Object.entries(data)) {
    if (/^icon:[\w-]{1,60}$/.test(k) && typeof v === 'string' && v.startsWith('data:image/') && v.length < 3e6) out[k] = v;
  }
  return out;
}

async function importBackup(file) {
  let data;
  try {
    data = checkBackup(JSON.parse(await file.text()));
  } catch {
    uiAlert({ title: 'Can’t import this file', message: 'That file isn’t a backup from this new tab page, or it’s damaged. Choose a file made with Export.' });
    return;
  }
  await store.set(data);
  location.reload();
}

function initSettings() {
  settingsUI = buildSettings($('#settingsBody'), SETTINGS, {
    settings: () => state.settings,
    save,
    openSections: () => [],
    setOpenSections: () => {},
  });
  syncAdvanced();
}
function syncAdvanced() {
  $('#showAdvanced').checked = !!state.settings.showAdvanced;
  sdlg.classList.toggle('show-adv', !!state.settings.showAdvanced);
  // With separate setups, show which mode's settings are being edited.
  const chip = $('#spMode');
  chip.hidden = !state.settings.splitModes || !modesOn();
  chip.textContent = `${profile().name} mode`;
}
$('#showAdvanced').addEventListener('change', () => {
  state.settings.showAdvanced = $('#showAdvanced').checked;
  save(); syncAdvanced(); settingsUI.refresh();
});

/* open / close: origin-aware expand out of the trigger button */
function openSettings() {
  if (sdlg.open) return;
  setDrawer(false);
  settingsUI.refresh();
  sdlg.show();
  setOriginFromTrigger(sdlg, $('#settingsBtn'));
  requestAnimationFrame(() => requestAnimationFrame(() => sdlg.classList.add('in')));
}
function closeSettings() {
  if (!sdlg.open || !sdlg.classList.contains('in')) return;
  setOriginFromTrigger(sdlg, $('#settingsBtn'));
  sdlg.classList.remove('in');
  const done = () => { if (!sdlg.classList.contains('in')) sdlg.close(); };
  sdlg.addEventListener('transitionend', done, { once: true });
  setTimeout(done, 480);
}
$('#settingsBtn').addEventListener('click', () => (sdlg.open && sdlg.classList.contains('in') ? closeSettings() : openSettings()));
$('#settingsClose').addEventListener('click', closeSettings);
document.addEventListener('pointerdown', (e) => {
  if (!sdlg.open) return;
  const t = e.target;
  if (sdlg.contains(t) || t.closest('#settingsBtn') || t.closest('dialog[open]:not(#settingsDialog)') || t.closest('#menu')) return;
  if (!$('#engineOverlay').hidden) return;
  closeSettings();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sdlg.open && !document.querySelector('dialog[open]:not(#settingsDialog)')) closeSettings(); });

function renderModeList() {
  const box = $('#modeList');
  if (!box) return;
  box.innerHTML = '';
  for (const p of state.profiles.filter((x) => !modeMeta(x.id))) {
    const row = document.createElement('div');
    row.className = 'mode-row';
    const input = document.createElement('input');
    input.type = 'text'; input.className = 's-input'; input.maxLength = 16; input.value = p.name;
    input.setAttribute('aria-label', 'Mode name');
    input.addEventListener('change', () => { p.name = input.value.trim() || 'Mode'; save(); renderProfiles(); settingsUI.refresh(); });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn sm danger-ghost'; del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!(await uiConfirm({ title: `Delete “${p.name}”?`, message: `${p.apps.length ? `Its ${p.apps.length} app${p.apps.length === 1 ? '' : 's'} and widgets are` : 'Its widgets are'} deleted too. Your other modes aren’t affected.`, confirmLabel: 'Delete mode', danger: true }))) return;
      if (state.activeProfile === p.id) await switchMode('chill');
      state.profiles = state.profiles.filter((x) => x !== p);
      delete state.modeSettings?.[p.id];
      await store.remove(p.apps.map((a) => 'icon:' + a.id));
      save(); renderProfiles(); settingsUI.refresh();
    });
    row.append(input, del);
    box.append(row);
  }
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'btn sm ghost';
  const full = state.profiles.length >= MAX_MODES;
  add.textContent = full ? 'You have 5 modes' : 'Add a mode';
  add.disabled = full;
  add.addEventListener('click', () => {
    const id = 'm_' + uid();
    const n = state.profiles.length + 1;
    state.profiles.push({ id, name: `Mode ${n}`, apps: [], wallpaper: 'builtin', widgets: [] });
    if (state.settings.splitModes) state.modeSettings[id] = { ...state.settings };
    save(); renderProfiles(); settingsUI.refresh();
    box.querySelector('.mode-row:last-of-type input')?.select();
  });
  box.append(add);
}

/* ============================ wallpaper ============================ */

// Built-in wallpapers. fg: a cut-out picture drawn over the clock; mask: the same photo again,
// cut to the mask's shape (white = in front of the clock).
const BUILTINS = {
  builtin: { name: 'Mountains', bg: 'assets/wallpaper.jpg', fg: 'assets/wallpaper-fg.webp', thumb: 'assets/wallpaper-thumb.jpg' },
  dusk: { name: 'Dusk', bg: 'assets/wallpaper-dusk.jpg', fg: 'assets/wallpaper-dusk-fg.webp', thumb: 'assets/wallpaper-dusk-thumb.jpg', clockTop: 20, clockFade: 30 },
  glen: { name: 'Glen', bg: 'assets/wallpaper-glen.jpg', fg: 'assets/wallpaper-glen-fg.webp', thumb: 'assets/wallpaper-glen-thumb.jpg', clockTop: 13.5, clockFade: 20 },
  mist: { name: 'Mist', bg: 'assets/wallpaper-mist.jpg', fg: 'assets/wallpaper-mist-fg.webp', thumb: 'assets/wallpaper-mist-thumb.jpg', clockTop: 10, clockFade: 20 },
};
const DEFAULT_CLOCK_TOP = 14; // vh
let currentWallRec = null;    // the saved record of the wallpaper on screen (null = built-in)

// The mode's own position, else the one saved with its wallpaper.
function currentClockTop() {
  const p = profile();
  const id = wallKey(p);
  const own = p.wallClocks?.[id]?.top;
  if (own != null) return own;
  if (!BUILTINS[id] && currentWallRec) return currentWallRec.clockTop ?? DEFAULT_CLOCK_TOP;
  const b = BUILTINS[id];
  if (b?.clockTop != null) return b.clockTop;
  if (id === 'builtin' && state.settings.builtinClockTop != null) return state.settings.builtinClockTop;
  return DEFAULT_CLOCK_TOP;
}
// A wallpaper you haven't adjusted yet uses the fade it was saved with.
function tuneUnsavedWallClock() {
  const p = profile();
  const id = wallKey(p);
  if (p.wallClocks?.[id] || !currentWallRec || currentWallRec.clockFade == null) return;
  state.settings.clockFade = currentWallRec.clockFade;
  applyClockColor();
}
// The clock's spot is a % of the wallpaper's height, not the window's. The wallpaper fills the
// window and is cropped to fit, so on a wider or taller screen (a 16:10 laptop vs a 16:9 monitor)
// the hills land at a different height in the window. Measuring from the picture keeps the clock
// in the same place in the scene on every screen, and its size follows the picture too.
function applyClockTop(v = currentClockTop()) {
  const root = document.documentElement.style;
  const iw = wallBg.naturalWidth, ih = wallBg.naturalHeight, W = innerWidth, H = innerHeight;
  if (!iw || !ih) { root.setProperty('--clock-top', v + 'vh'); root.removeProperty('--wall-h'); return; }
  const dh = ih * Math.max(W / iw, H / ih);   // the picture's height on screen (object-fit: cover)
  const y = (H - dh) * 0.42;                   // how far it's shifted up (object-position: 50% 42%)
  root.setProperty('--clock-top', (y + (v / 100) * dh) + 'px');
  root.setProperty('--wall-h', dh + 'px');
}
addEventListener('resize', () => applyClockTop());
const wallBg = $('#wallBg'), wallFg = $('#wallFg');
let shownWall = null;
let wallUrls = [];

const loadImg = (el, src) => new Promise((resolve) => {
  el.onload = () => resolve(); el.onerror = () => resolve();
  el.src = src;
});

// Text that sits right on the wallpaper (date, clock, "Keep watching") turns dark when the
// picture behind it is light, so it stays readable on a white or pale wallpaper.
function readWallBrightness() {
  try {
    const W = 96, H = Math.max(24, Math.round(96 * innerHeight / innerWidth));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    // Same crop as the page: cover, centred at 50% 42%.
    const iw = wallBg.naturalWidth, ih = wallBg.naturalHeight;
    if (!iw || !ih) return;
    const k = Math.max(W / iw, H / ih), dw = iw * k, dh = ih * k;
    g.drawImage(wallBg, (W - dw) * 0.5, (H - dh) * 0.42, dw, dh);
    if (!wallFg.classList.contains('none') && wallFg.naturalWidth) g.drawImage(wallFg, (W - dw) * 0.5, (H - dh) * 0.42, dw, dh);
    const band = (y0, y1, x0 = 0.2, x1 = 0.8) => {
      const d = g.getImageData(Math.round(W * x0), Math.round(H * y0), Math.max(1, Math.round(W * (x1 - x0))), Math.max(1, Math.round(H * (y1 - y0)))).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      return sum / (d.length / 4);
    };
    document.body.classList.toggle('wall-light-top', band(0.05, 0.55) > 0.68);   // date and clock
    document.body.classList.toggle('wall-light-bottom', band(0.62, 0.86) > 0.68); // Keep watching label
    applyClockColor();
  } catch { /* a picture we can't read: keep the usual white text */ }
}
// Five colours taken from the wallpaper, for the clock's colour choices.
// Picked by how much of the picture they cover (more vivid counts more), kept apart from each
// other, and lifted to a readable brightness.
let wallPalette = [];
function readWallPalette() {
  wallPalette = pictureColors(wallBg);
  applyClockColor();
  if (sdlg.open) settingsUI.refresh();
}

/** The clock's colour: Default (the usual soft white), Dark, a wallpaper colour, or your own. */
function clockFill() {
  return clockFillFor(state.settings.clockColor || 'default', wallPalette, state.settings.clockCustom);
}
/** The colour actually showing: 'white', 'dark', or a colour choice ('w0'–'w4', 'custom').
    Default follows the wallpaper (dark on a light one). The small clock is only ever white or dark. */
function clockTone() {
  const c = state.settings.clockColor || 'default';
  const lightWall = document.body.classList.contains('wall-light-top');
  if (c === 'white' || c === 'dark') return c;
  if (c === 'default' || state.settings.clockMini) return lightWall ? 'dark' : 'white';
  return c;
}
function applyClockColor() {
  const tone = clockTone();
  const fill = tone === 'white' || tone === 'dark' ? null : clockFill();
  document.body.classList.toggle('clock-tint', !!fill);
  document.body.classList.toggle('clock-dark', tone === 'dark'); // clock, date and weather
  if (fill) document.documentElement.style.setProperty('--clock-fill', fill);
  const fade = (state.settings.clockFade ?? 0) / 100;
  document.body.classList.toggle('clock-fade-off', !fade);
  document.documentElement.style.setProperty('--clock-fade', fade);
}

function renderClockColors(el) {
  const st = state.settings;
  const opts = [
    ...BASE_SWATCHES,
    ...wallPalette.map((c, i) => ({ id: 'w' + i, label: `From the wallpaper (${c})`, bg: swatchBg(c) })),
  ];
  const mini = !!st.clockMini;
  el.innerHTML = `<div class="s-label"><div class="s-title">Colour</div><div class="s-hint">${mini ? 'White or dark in the top bar' : 'Five picked from your wallpaper, or choose your own'}</div></div><div class="cc-row" role="radiogroup" aria-label="Clock colour"></div>`;
  const row = el.querySelector('.cc-row');
  // The swatch that's showing is the one ticked, so a clock that turned dark on a light wallpaper shows Dark.
  const mark = () => { const t = clockTone(); row.querySelectorAll('.cc-swatch').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === t))); };
  const pick = (id) => {
    // White or Dark matching what the wallpaper picks anyway stays automatic, so it keeps following the wallpaper.
    const auto = document.body.classList.contains('wall-light-top') ? 'dark' : 'white';
    st.clockColor = (id === 'white' || id === 'dark') && id === auto ? 'default' : id;
    applyClockColor(); save(); mark();
  };
  for (const o of opts) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'cc-swatch'; b.dataset.id = o.id; b.title = o.label;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-label', o.label);
    b.style.background = o.bg;
    b.addEventListener('click', () => pick(o.id));
    // the small clock in the top bar is only white or dark
    if (mini && o.id !== 'white' && o.id !== 'dark') { b.disabled = true; b.classList.add('off'); }
    row.append(b);
  }
  // 6th: your own colour
  const lab = document.createElement('label');
  lab.className = 'cc-swatch cc-custom'; lab.dataset.id = 'custom'; lab.title = 'Pick your own colour';
  lab.setAttribute('role', 'radio');
  lab.style.setProperty('--cc', st.clockCustom || '#ffb36b');
  const inp = Object.assign(document.createElement('input'), { type: 'color', value: st.clockCustom || '#ffb36b' });
  inp.setAttribute('aria-label', 'Pick your own colour');
  inp.addEventListener('input', () => { st.clockCustom = inp.value; lab.style.setProperty('--cc', inp.value); pick('custom'); });
  inp.addEventListener('click', () => { if (st.clockColor !== 'custom') pick('custom'); });
  lab.append(inp);
  if (mini) { inp.disabled = true; lab.classList.add('off'); }
  row.append(lab);
  mark();
}

addEventListener('resize', () => { clearTimeout(readWallBrightness.t); readWallBrightness.t = setTimeout(readWallBrightness, 300); });

// Opening a new tab: the clock starts held (hidden, class="time clock-hold" in newtab.html) and
// rises only once it's in its real place: the wallpaper has loaded (its size sets the clock's spot
// and size, its brightness the colour) and the fonts are in. Showing it before then made it jump.
let clockShown = false;
function showClockFirst() {
  if (clockShown) return;
  clockShown = true;
  const time = $('.time');
  const fonts = document.fonts?.ready || Promise.resolve();
  Promise.race([fonts, wait(600)]).then(() => {
    applyClockTop();
    requestAnimationFrame(() => {
      time.classList.remove('clock-hold');
      time.style.animation = 'none'; // start the rise from the top now that it's visible
      void time.offsetWidth;
      time.style.animation = '';
    });
  });
}

// Same entrance as a new tab: the clock rises into its place for this picture.
function replayClockEntrance() {
  const time = $('.time');
  if (!time) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    time.classList.add('clock-hold');
    void time.offsetWidth;
  }
  loadClock();
  tuneUnsavedWallClock();
  lastMinute = '';
  readWallBrightness();
  readWallPalette();
  applyTypeStyle();
  applyClockTop();
  if (sdlg.open) settingsUI.refresh();
  if (reduce) return;
  time.classList.remove('clock-hold');
  time.style.animation = 'none';
  void time.offsetWidth;
  time.style.animation = '';
}

// onShow runs as soon as the new picture starts showing; the promise settles once the blend is done.
// rise: wallpaper choice only. The clock keeps its old look until the crossfade, then rises in.
async function applyWallpaper(onShow, { rise = false } = {}) {
  let id = profile().wallpaper || 'builtin';
  let pick = BUILTINS[id] || BUILTINS.builtin, urls = [];
  let rec = null;
  if (!BUILTINS[id]) {
    try {
      const w = await getWallpaper(id);
      if (w?.bg) {
        rec = w;
        const bg = URL.createObjectURL(w.bg);
        const fg = w.fg ? URL.createObjectURL(w.fg) : null;
        urls = [bg, fg].filter(Boolean);
        pick = { bg, fg };
      } else { id = 'builtin'; pick = BUILTINS.builtin; }
    } catch { id = 'builtin'; pick = BUILTINS.builtin; }
  }
  currentWallRec = rec;
  if (!rise) tuneUnsavedWallClock();
  if (id === shownWall) { urls.forEach(URL.revokeObjectURL); applyClockTop(); onShow?.(); return; }
  const first = shownWall === null;
  shownWall = id;
  // A copy of the old picture stays on top while the new one loads underneath, then fades away.
  const ghosts = first ? [] : [wallBg, wallFg].filter((el) => !el.classList.contains('none')).map((el) => {
    const g = el.cloneNode();
    g.removeAttribute('id');
    el.after(g);
    return g;
  });
  await Promise.all(ghosts.map((g) => g.decode().catch(() => {})));
  wallFg.classList.remove('ready');
  const fgSrc = pick.fg || (pick.mask ? pick.bg : null);
  wallFg.style.webkitMaskImage = wallFg.style.maskImage = pick.mask ? `url("${pick.mask}")` : '';
  await Promise.all([
    loadImg(wallBg, pick.bg),
    fgSrc ? loadImg(wallFg, fgSrc) : Promise.resolve(),
  ]);
  wallFg.classList.toggle('none', !fgSrc);
  if (!rise) {
    readWallBrightness();
    readWallPalette();
    applyClockTop();
    if (sdlg.open) settingsUI.refresh();
    onShow?.();
    showClockFirst(); // first load only: the clock appears now, in its place
  }
  requestAnimationFrame(() => {
    if (rise) {
      replayClockEntrance();
      save();
      onShow?.();
    }
    wallBg.classList.add('ready'); wallFg.classList.add('ready');
    ghosts.forEach((g) => g.classList.remove('ready'));
  });
  await wait(first ? 0 : 1100);
  ghosts.forEach((g) => g.remove());
  wallUrls.forEach(URL.revokeObjectURL);
  wallUrls = urls;
}

// Keep the clock you set on this picture. The next picture fades in, and its clock rises
// the way it does when a new tab opens. Nothing else on the page moves.
function useWallpaper(id) {
  const p = profile();
  if ((p.wallpaper || 'builtin') === id) return;
  stashClock();
  p.wallpaper = id;
  applyWallpaper(null, { rise: true });
}

/* wallpaper settings */
let thumbUrls = [];
async function renderWallGrid() {
  const grid = $('#wallGrid');
  thumbUrls.forEach(URL.revokeObjectURL); thumbUrls = [];
  let mine = [];
  try { mine = await listWallpapers(); } catch { /* storage unavailable */ }
  const items = [...['dusk', 'glen', 'mist', 'builtin'].map((id) => ({ id, name: BUILTINS[id].name, thumb: BUILTINS[id].thumb })),
    ...mine.map((w) => { const u = URL.createObjectURL(w.thumb); thumbUrls.push(u); return { id: w.id, name: w.name, thumb: u, mine: true, clockFade: w.clockFade }; })];
  grid.innerHTML = '';
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wall-item';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String((profile().wallpaper || 'builtin') === it.id));
    b.title = it.name;
    const im = document.createElement('img'); im.src = it.thumb; im.alt = '';
    const nm = document.createElement('span'); nm.className = 'wi-name'; nm.textContent = it.name;
    b.append(im, nm);
    if (it.mine) {
      const x = document.createElement('span');
      x.className = 'wi-x'; x.title = 'Delete';
      x.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!(await uiConfirm({ title: `Delete “${it.name}”?`, message: 'Modes using it switch back to Mountains.', confirmLabel: 'Delete wallpaper', danger: true }))) return;
        await deleteWallpaper(it.id);
        for (const p of state.profiles) if (p.wallpaper === it.id) {
          if (p.wallClocks) delete p.wallClocks[it.id];
          p.wallpaper = 'builtin';
        }
        loadClock();
        applyTypeStyle();
        save(); applyWallpaper();
        renderWallGrid();
      });
      b.append(x);
    }
    b.addEventListener('click', () => {
      useWallpaper(it.id);
      grid.querySelectorAll('.wall-item').forEach((el) => el.setAttribute('aria-checked', String((profile().wallpaper || 'builtin') === it.id && el === b)));
    });
    grid.append(b);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'wall-item wall-add';
  add.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg><span>Add your own</span>';
  add.title = 'Use a photo from your computer';
  add.addEventListener('click', () => wallFile.click());
  grid.append(add);
}

// One file picker for "Add your own" that outlives grid redraws.
const wallFile = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
document.body.append(wallFile);
wallFile.addEventListener('change', async () => {
  const f = wallFile.files?.[0];
  wallFile.value = '';
  if (!f) return;
  const check = validateWallpaperFile({ name: f.name, type: f.type, size: f.size });
  if (!check.ok) {
    uiAlert({ title: 'Can’t use this image', message: check.reason });
    return;
  }
  const label = $('.wall-add span');
  if (label) label.textContent = 'Adding…';
  try {
    const rec = await photoWallpaper(f);
    await putWallpaper(rec);
    useWallpaper(rec.id);
  } catch {
    uiAlert({ title: 'Can’t use this image', message: 'Choose a JPG, PNG or WebP photo.' });
  }
  renderWallGrid();
});

// A plain photo wallpaper: no cut-out, so the clock sits in front of it.
async function photoWallpaper(f) {
  const bmp = await createImageBitmap(f);
  const fit = async (max, q) => {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.convertToBlob({ type: 'image/jpeg', quality: q });
  };
  const [bg, thumb] = [await fit(3840, 0.9), await fit(360, 0.8)];
  bmp.close?.();
  const name = (f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'My photo').slice(0, 24);
  return { id: 'wp_' + Math.random().toString(36).slice(2, 10), name, createdAt: Date.now(), kind: 'photo', bg, fg: null, thumb };
}

let engineBusy = false;
async function renderEngineRow() {
  const box = $('#engineActions'), sub = $('#engineSub');
  if (engineBusy) return;
  const installed = await engineInstalled();
  $('#engineState').textContent = installed ? 'Installed' : 'Not installed';
  box.innerHTML = '';
  const mk = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + cls; b.textContent = label; b.addEventListener('click', fn); box.append(b); return b; };
  if (installed) {
    sub.textContent = `Turns your photo into a wallpaper with the clock behind the scene. Uses about ${MODEL_SIZE_MB} MB. Removing it keeps the wallpapers you’ve made.`;
    mk('Open', 'primary sm', openEngine);
    mk('Remove', 'ghost sm engine-remove', async () => {
      if (!(await uiConfirm({ title: 'Remove the 3D Wallpaper Engine?', message: `Frees about ${MODEL_SIZE_MB} MB. Wallpapers you’ve made stay, and you can download it again any time.`, confirmLabel: 'Remove', danger: true }))) return;
      await removeEngine();
      renderEngineRow();
    });
  } else {
    sub.textContent = `Turn your own photos into wallpapers with the clock behind the scene. Optional ${MODEL_SIZE_MB} MB download.`;
    mk('Download', 'primary sm', async (e) => {
      engineBusy = true;
      const btn = e.currentTarget, bar = $('#engineProg');
      btn.disabled = true; bar.hidden = false;
      try {
        await downloadEngine((p) => {
          bar.firstElementChild.style.width = `${(p * 100).toFixed(1)}%`;
          btn.textContent = `${Math.round(p * 100)}%`;
        });
      } catch (err) {
        sub.textContent = `Download failed (${err.message}). Check your connection and try again.`;
        engineBusy = false; bar.hidden = true;
        btn.disabled = false; btn.textContent = 'Retry';
        return;
      }
      engineBusy = false; bar.hidden = true;
      renderEngineRow();
    });
  }
}

/* ============================ engine overlay ============================ */

const engineOverlay = $('#engineOverlay');
const engineFrame = $('#engineFrame');
function openEngine() {
  closeSettings();
  setDrawer(false);
  engineFrame.src = 'engine.html?overlay=1';
  engineOverlay.hidden = false;
  engineFrame.addEventListener('load', () => engineFrame.focus(), { once: true });
}
function closeEngine() {
  if (engineOverlay.hidden) return;
  engineOverlay.hidden = true;
  engineFrame.src = 'about:blank'; // frees the model's memory
}
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== engineFrame.contentWindow) return;
  if (e.data?.type === 'bettertab-engine-close') closeEngine();
  if (e.data?.type === 'bettertab-engine-saved') { applyWallpaper(); setTimeout(closeEngine, 700); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !engineOverlay.hidden) closeEngine(); });
engineOverlay.addEventListener('click', (e) => { if (e.target === engineOverlay) closeEngine(); });

/* ============================ weather ============================ */

const WX_KEY = 'wx:cache';
const WX_TTL = 15 * 60 * 1000;
const wxEl = $('#weather');
let wxBusy = false;

async function weatherCoords() {
  const loc = state.settings.weatherLoc;
  if (!loc) return null;                  // no location chosen yet: nothing to show, nothing asked
  if (!loc.auto) return { lat: loc.lat, lon: loc.lon, name: loc.name };
  try {
    const pos = await currentPosition();
    await store.set({ 'wx:coords': pos });
    return { ...pos, name: '' };
  } catch {
    const saved = (await store.get('wx:coords'))['wx:coords'];
    return saved ? { ...saved, name: '' } : null;
  }
}

function paintWeather(w) {
  if (!w || !state.settings.weatherOn) { wxEl.hidden = true; return; }
  $('#wxIcon').innerHTML = iconSvg(w.code, w.isDay);
  $('#wxTemp').textContent = `${Math.round(w.temp)}°${w.unit === 'fahrenheit' ? 'F' : 'C'}`;
  wxEl.title = [describe(w.code), w.name].filter(Boolean).join(' · ');
  wxEl.hidden = false;
  fitTopbar();
}

async function refreshWeather(force = false) {
  if (!state.settings.weatherOn) { wxEl.hidden = true; fitTopbar(); return; }
  const unit = state.settings.weatherUnit;
  const loc = state.settings.weatherLoc;
  const locKey = !loc ? 'none' : loc.auto ? 'auto' : `${loc.lat},${loc.lon}`;
  const cached = (await store.get(WX_KEY))[WX_KEY];
  const fits = cached && cached.unit === unit && cached.locKey === locKey;
  if (fits) paintWeather(cached);          // show the last reading straight away
  if (!force && fits && Date.now() - cached.at < WX_TTL) return;
  if (wxBusy) return;
  wxBusy = true;
  try {
    const c = await weatherCoords();
    if (!c) { if (!fits) wxEl.hidden = true; return; }
    const now = await fetchCurrent(c.lat, c.lon, unit);
    const w = { ...now, unit, locKey, name: c.name, at: Date.now() };
    await store.set({ [WX_KEY]: w });
    paintWeather(w);
  } catch {
    if (!fits) wxEl.hidden = true;        // offline: keep whatever we had
  } finally {
    wxBusy = false;
  }
}
setInterval(() => refreshWeather(), WX_TTL);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWeather(); });

/* weather location row (rendered inside Settings) */
function renderLocationRow(el) {
  el.innerHTML = `<div class="loc-line">
      <div class="s-label"><div class="s-title">Location</div><div class="s-hint" id="locLabel"></div></div>
      <button type="button" class="btn sm ghost" id="useMyLoc">Use my location</button>
    </div>
    <div class="city-search">
      <input type="text" class="s-input" id="citySearch" placeholder="Search a city" spellcheck="false">
      <button type="button" class="btn sm ghost" id="citySearchBtn">Search</button>
    </div>
    <div class="city-results" id="cityResults"></div>`;
  el.querySelector('#useMyLoc').addEventListener('click', async () => {
    const btn = el.querySelector('#useMyLoc');
    btn.disabled = true; btn.textContent = 'Finding you…';
    try {
      const pos = await currentPosition();   // the browser asks for permission here
      await store.set({ 'wx:coords': pos });
      state.settings.weatherLoc = { auto: true };
      save(); refreshWeather(true);
    } catch {
      $('#locLabel').textContent = 'Couldn’t get your location. Allow it for this page, or search a city.';
      btn.disabled = false; btn.textContent = 'Use my location';
      return;
    }
    settingsUI.refresh();
  });
  el.querySelector('#citySearchBtn').addEventListener('click', runCitySearch);
  el.querySelector('#citySearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runCitySearch(); } });
}
const locName = () => { const l = state.settings.weatherLoc; return !l ? '' : l.auto ? 'My location' : l.name; };
function refreshLocationRow() {
  const loc = state.settings.weatherLoc, btn = $('#useMyLoc');
  $('#locLabel').textContent = !loc ? 'Not set: use your location or search a city'
    : loc.auto ? 'Your current location' : `${loc.name}${loc.detail ? ', ' + loc.detail : ''}`;
  // Always there; shows when it's the one in use.
  const on = !!loc?.auto;
  btn.disabled = on;
  btn.textContent = on ? 'Using my location' : 'Use my location';
  btn.setAttribute('aria-pressed', String(on));
}
async function runCitySearch() {
  const q = $('#citySearch').value.trim();
  const box = $('#cityResults');
  if (q.length < 2) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="msg">Searching…</div>';
  try {
    const list = await searchCities(q);
    box.innerHTML = list.length ? '' : '<div class="msg">No places found</div>';
    for (const c of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.name;
      const d = document.createElement('span');
      d.textContent = c.detail;
      b.append(d);
      b.addEventListener('click', () => {
        state.settings.weatherLoc = { name: c.name, detail: c.detail, lat: c.lat, lon: c.lon };
        box.innerHTML = '';
        $('#citySearch').value = '';
        save(); settingsUI.refresh(); refreshWeather(true);
      });
      box.append(b);
    }
  } catch {
    box.innerHTML = '<div class="msg">Couldn’t search right now. Check your connection.</div>';
  }
}

/* ============================ keep watching ============================ */

const WATCH_MAX_AGE = 1000 * 60 * 60 * 24 * 21; // hide after 3 weeks
const MAX_CARDS = 3;
const continueEl = $('#continue');
const continueRow = $('#continueRow');

// Keep watching scrolls sideways when its cards don't fit the bar's width:
// faded edges and arrows show where more cards are; trackpad swipes (sideways or up/down) scroll it.
// Adaptive Keep Watching layout: centres cards when they fit, scales card & thumbnail sizes
// smoothly by item count and viewport width, and switches to horizontal scrolling on overflow.
function applyKeepWatchingLayout() {
  const count = continueRow.children.length;
  const cw = continueEl.clientWidth || continueRow.clientWidth;
  const lay = computeKeepWatchingLayout(cw, count);
  continueEl.dataset.kwMode = lay.mode;
  continueEl.dataset.kwCount = String(lay.count);
  if (lay.mode === 'empty') return;
  continueEl.style.setProperty('--kw-card-w', `${lay.cardWidth}px`);
  continueEl.style.setProperty('--kw-thumb-w', `${lay.thumbWidth}px`);
  continueEl.style.setProperty('--kw-thumb-h', `${lay.thumbHeight}px`);
  continueEl.style.setProperty('--kw-gap', `${lay.gap}px`);
  continueEl.style.setProperty('--kw-pad-x', `${lay.paddingX}px`);
  continueEl.style.setProperty('--kw-group-w', `${lay.groupWidth}px`);
}

function updateContinueEdges() {
  applyKeepWatchingLayout();
  const max = Math.max(0, continueRow.scrollWidth - continueRow.clientWidth);
  const canScroll = max > 4;
  continueEl.classList.toggle('overflow-l', canScroll && continueRow.scrollLeft > 4);
  continueEl.classList.toggle('overflow-r', canScroll && continueRow.scrollLeft < max - 4);
  // Fade the cards that cross a scrollable edge (see .watch-card.at-edge in styles.css).
  const row = continueRow.getBoundingClientRect();
  const cz = zoomOf(continueRow);
  const fl = canScroll && continueRow.scrollLeft > 4, fr = canScroll && continueRow.scrollLeft < max - 4;
  for (const card of continueRow.children) {
    const r = card.getBoundingClientRect();
    const a = fl ? (row.left - r.left) / cz : -9999, b = fr ? (row.right - r.left) / cz : 9999;
    const edge = (fl || fr) && (a > -72 || b < r.width / cz + 72);
    card.classList.toggle('at-edge', edge);
    if (edge) { card.style.setProperty('--fa', a + 'px'); card.style.setProperty('--fb', b + 'px'); }
  }
}
continueRow.addEventListener('scroll', updateContinueEdges, { passive: true });
new ResizeObserver(() => requestAnimationFrame(updateContinueEdges)).observe(continueEl);
new MutationObserver(() => requestAnimationFrame(updateContinueEdges)).observe(continueRow, { childList: true });
continueRow.addEventListener('wheel', (e) => {
  if (continueRow.scrollWidth <= continueRow.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  e.preventDefault();
  continueRow.scrollBy({ left: e.deltaY, behavior: 'auto' });
}, { passive: false });
continueEl.querySelectorAll('.cw-arrow').forEach((b) => b.addEventListener('click', () => {
  const step = Math.max(continueRow.clientWidth * 0.8, 200);
  continueRow.scrollBy({ left: b.classList.contains('left') ? -step : step });
}));

function timeLeft(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m}m left`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m left` : `${h}h left`;
}

function episodeLabel(rec) {
  if (typeof rec.episode === 'string') return rec.episode;          // older saves ("S3 E2")
  if (rec.season && rec.episode) return `S${rec.season} E${rec.episode}`;
  if (rec.episode) return `E${rec.episode}`;
  return '';                                                       // a movie or video
}

function serviceIcon(svc) {
  for (const p of state.profiles) {
    for (const a of p.apps) {
      if (svc.match.test(a.url)) {
        if (a.icon?.kind === 'remote') return a.icon.url;
        if (iconCache.has(a.id)) return iconCache.get(a.id);
      }
    }
  }
  return null;
}

async function renderContinue() {
  const shown = watchShown(); // per mode
  const on = !shown ? [] : WATCH_SERVICES.filter((svc) => state.settings[svc.setting] !== false);
  const got = on.length ? await store.get(on.map((svc) => watchKey(svc.id))) : {};
  const items = on
    .map((svc) => ({ svc, rec: got[watchKey(svc.id)] }))
    .filter(({ rec }) => {
      if (!rec?.url || !rec.duration) return false;
      const pct = rec.position / rec.duration;
      return pct > 0.01 && pct < 0.95
        && Date.now() - rec.updatedAt < WATCH_MAX_AGE
        && !(rec.dismissedAt && rec.dismissedAt >= rec.updatedAt);
    })
    .sort((a, b) => b.rec.updatedAt - a.rec.updatedAt)
    .slice(0, MAX_CARDS);

  const quiet = dockStack.classList.contains('mode-out');
  await flip(() => [searchEl, continueEl, ...continueRow.children],
    () => {
      continueEl.hidden = !items.length;
      continueRow.replaceChildren(...items.map((it) => watchCard(it.svc, it.rec)));
    },
    { key: (el) => el.dataset.key || el.id || el, enter: !quiet && booted });
  continueRow.scrollLeft = 0;
  applyKeepWatchingLayout();
  requestAnimationFrame(updateContinueEdges);
  setTimeout(updateContinueEdges, 450); // after the cards' entrance animation
}

function watchShelfHeight() {
  if (continueEl.hidden) return 0;
  const cs = getComputedStyle(continueEl);
  const localH = continueEl.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  return localH * zoomOf(continueEl);
}

function dockTopWithoutWatch() {
  return dockStack.getBoundingClientRect().top + watchShelfHeight();
}

// Would the widgets still fit with Keep watching showing? Measured by showing a stand-in card for
// a moment (and putting things back) in the same frame, so nothing flashes on screen.
function roomForWatch() {
  let top;
  if (!continueEl.hidden) top = dockStack.getBoundingClientRect().top;
  else {
    const kids = [...continueRow.children];
    continueEl.hidden = false;
    continueRow.replaceChildren(watchCard(WATCH_SERVICES[0], { url: '#', title: ' ', position: 1, duration: 2, updatedAt: Date.now() }));
    top = dockStack.getBoundingClientRect().top;
    continueRow.replaceChildren(...kids);
    continueEl.hidden = true;
  }
  return widgets.fitsAbove(top - 14); // same 14px gap as getBounds
}

function watchCard(svc, rec) {
  const pct = rec.position / rec.duration;
  const card = document.createElement('a');
  card.className = 'watch-card';
  card.dataset.key = svc.id;
  const safeHref = /^https?:\/\//i.test(String(rec.url || '')) ? rec.url : '#';
  card.href = safeHref;
  card.title = `Continue ${rec.title}${episodeLabel(rec) ? ' — ' + episodeLabel(rec) : ''}${rec.episodeTitle ? ': ' + rec.episodeTitle : ''}`;

  const thumb = document.createElement('div');
  thumb.className = 'wc-thumb';
  const play = '<svg class="wc-play" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  if (rec.poster) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = rec.poster;
    img.onerror = () => { thumb.innerHTML = play; };
    thumb.append(img);
  } else {
    thumb.innerHTML = play;
  }

  const body = document.createElement('div');
  body.className = 'wc-body';
  const service = document.createElement('div');
  service.className = 'wc-service';
  const badge = document.createElement('span');
  badge.className = 'wc-badge';
  badge.style.background = svc.color;
  const icon = serviceIcon(svc);
  if (icon) { const i = document.createElement('img'); i.alt = ''; i.src = icon; badge.append(i); }
  else badge.innerHTML = '<svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path fill="#fff" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  service.append(badge, document.createTextNode(svc.name));

  const title = document.createElement('div');
  title.className = 'wc-title';
  title.textContent = rec.title;
  const ep = document.createElement('div');
  ep.className = 'wc-ep';
  ep.textContent = [episodeLabel(rec) || rec.sub, timeLeft(rec.duration - rec.position)].filter(Boolean).join(' · ');
  const bar = document.createElement('div');
  bar.className = 'wc-bar';
  bar.innerHTML = `<span style="width:${(pct * 100).toFixed(1)}%"></span>`;
  body.append(service, title, ep, bar);

  const x = document.createElement('button');
  x.className = 'wc-x';
  x.type = 'button';
  x.setAttribute('aria-label', 'Dismiss');
  x.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';
  x.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    card.style.pointerEvents = 'none';
    await exit(card);
    await store.set({ [watchKey(svc.id)]: { ...rec, dismissedAt: Date.now() } });
    renderContinue();
  });

  card.append(thumb, body, x);
  return card;
}

/* ============================ search ============================ */

const searchEl = $('#search');
let tabEngine = null;
const searchUI = createSearch({
  root: searchEl,
  // Apps from every mode, the current mode's first, without duplicates.
  getApps: () => {
    const seen = new Set();
    const order = [profile(), ...state.profiles.filter((p) => p !== profile())];
    return order.flatMap((p) => p.apps).filter((a) => (seen.has(a.url) ? false : seen.add(a.url)));
  },
  iconFor: (a) => iconSrc(a),
  // With "Remember last service" off, a pick in the bar lasts for this tab only.
  getEngine: () => tabEngine || state?.settings?.searchEngine || 'google',
  setEngine: (id) => { if (state.settings.searchRemember === false) tabEngine = id; else { tabEngine = null; state.settings.searchEngine = id; save(); } },
  getOptions: () => ({
    apps: state?.settings?.searchApps !== false,
    newTab: !!state?.settings?.searchNewTab,
    anywhere: state?.settings?.searchAnywhere !== false,
    hints: state?.settings?.searchHints !== false,
  }),
  onCommand: (cmd) => handleAiSearchCommand(cmd),
});

let aiBtnEl = null;
function syncAiButton() {
  const on = !!state?.settings?.aiEnabled;
  if (!on) { if (aiBtnEl) aiBtnEl.hidden = true; return; }
  if (!aiBtnEl) {
    aiBtnEl = document.createElement('button');
    aiBtnEl.type = 'button';
    aiBtnEl.id = 'aiBtn';
    aiBtnEl.className = 'round-btn ai-launch-btn';
    aiBtnEl.title = 'AI Assistant (Ctrl/⌘+Shift+A)';
    aiBtnEl.setAttribute('aria-label', 'Open AI Assistant');
    aiBtnEl.innerHTML = ICON.ai;
    aiBtnEl.addEventListener('click', () => launchAiAssistant());
    const night = $('#nightBtn');
    if (night) night.before(aiBtnEl);
    else $('.topbar')?.append(aiBtnEl);
  }
  aiBtnEl.hidden = false;
}

const aiHostCtx = () => ({
  getSettings: () => state?.settings || {},
  getWidgets: () => profile()?.widgets || [],
  getNotes: () => listNotes(),
  approveTaskDraft: (draft) => widgets.addTodoDraft(draft),
  openAiSettings: () => { openSettings(); settingsUI.select?.('ai'); },
});

// Redirect New Tab AI trigger & /ai commands strictly to the Native Chrome Side Panel (no duplicate drawer).
function launchAiAssistant(opts = {}) {
  const promptText = typeof opts.prompt === 'string' && opts.prompt.trim()
    ? opts.prompt.trim()
    : (opts.localCommand === 'overdue'
      ? 'List my overdue To-do tasks.'
      : opts.localCommand === 'tasks'
        ? 'List my active To-do tasks.'
        : opts.localCommand === 'projects'
          ? 'Summarize my SmartTabs projects.'
          : opts.draftTask
            ? `Create a To-do task titled "${opts.draftTask}" (ask for approval before saving).`
            : '');
  try {
    chrome?.runtime?.sendMessage?.({
      type: 'open-sidepanel',
      ...(promptText ? { prompt: promptText, autoSend: Boolean(opts.autoSend) } : {}),
    }, () => {
      if (chrome.runtime.lastError) {
        uiAlert({
          title: 'Open SmartTabs AI Side Panel',
          message: 'Click the SmartTabs icon in the Chrome toolbar to open the native Side Panel AI assistant.',
        });
      }
    });
  } catch {
    uiAlert({
      title: 'Open SmartTabs AI Side Panel',
      message: 'Click the SmartTabs icon in the Chrome toolbar to open the native Side Panel AI assistant.',
    });
  }
}

function handleAiSearchCommand(cmd) {
  if (!cmd) return;
  if (cmd.kind === 'local-tasks') {
    launchAiAssistant({ localCommand: cmd.command === '/overdue' ? 'overdue' : 'tasks' });
  } else if (cmd.kind === 'local-projects') {
    launchAiAssistant({ localCommand: 'projects' });
  } else if (cmd.kind === 'draft-task') {
    launchAiAssistant(cmd.query ? { draftTask: cmd.query } : { prompt: 'Draft a task for: ' });
  } else if (cmd.kind === 'ai') {
    launchAiAssistant(cmd.query ? { prompt: cmd.query, autoSend: !!state?.settings?.aiEnabled } : {});
  }
}

document.addEventListener('keydown', (e) => {
  if (!state?.settings?.aiEnabled) return;
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    launchAiAssistant();
  }
});

function renderAiProviderSettings(el) {
  el.innerHTML = '<div class="s-hint">Loading AI provider settings…</div>';
  loadAiProviders().then(({ providers, activeProviderId }) => {
    if (!el.isConnected) return;
    let editId = activeProviderId || (providers[0]?.id ?? '');
    let isNew = !providers.length;
    let showKey = false;
    let discoveredModels = [];
    let probeResults = new Map();
    let probeAbort = null;
    let showNonChat = false;
    let pickerOpen = false;
    let pickerLoading = false;
    let activeRowIdx = -1;
    let recentModels = [];
    let ollamaGuideOpen = false;
    let draftFallbacks = [];
    const autoDiscoveredFor = new Set();

    const makeEmptyProvider = () => ({
      id: makeProviderId(),
      type: 'openai',
      label: 'OpenAI-compatible',
      endpoint: AI_PROVIDERS.openai.defaultEndpoint,
      model: AI_PROVIDERS.openai.defaultModel,
      fallbackModels: [],
      apiKey: '',
      allowLocalNetwork: false,
      customHeaders: {},
    });

    const currentEditing = () => {
      if (isNew) return makeEmptyProvider();
      return providers.find((p) => p.id === editId) || providers[0] || makeEmptyProvider();
    };

    const syncDraftFromCurrent = () => {
      const cur = currentEditing();
      draftFallbacks = Array.isArray(cur.fallbackModels) ? [...cur.fallbackModels] : [];
      discoveredModels = [];
      probeResults = new Map();
      pickerOpen = false;
      ollamaGuideOpen = false;
      if (probeAbort) { probeAbort.abort(); probeAbort = null; }
    };
    syncDraftFromCurrent();

    const draw = (statusText = '', isErr = false) => {
      const cur = currentEditing();
      const preset = AI_PROVIDERS[cur.type] || AI_PROVIDERS.openai;
      const escAttr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const listHtml = providers.length
        ? providers.map((p) => {
            const activeMark = p.id === activeProviderId ? ' (Active)' : '';
            const selCls = !isNew && p.id === cur.id ? ' is-selected' : '';
            return `<button type="button" class="ai-prov-chip${selCls}" data-pid="${escAttr(p.id)}">${escAttr(p.label)}${activeMark}</button>`;
          }).join('')
        : '<span class="s-hint">No providers saved yet.</span>';

      el.innerHTML = `
        <div class="ai-cfg-box">
          <div class="ai-warn" role="note">${AI_KEY_STORAGE_NOTICE}</div>
          <div class="ai-prov-bar">
            <div class="ai-prov-list"><span class="ai-prov-pill" aria-hidden="true"></span>${listHtml}</div>
            <div class="ai-prov-bar-acts">
              <button type="button" class="btn sm ghost ai-add-prov">+ Add provider</button>
              <button type="button" class="btn sm primary ai-open-sp">Open Side Panel</button>
            </div>
          </div>
          <div class="ai-cfg-row">
            <label class="ai-cfg-lab">Provider type
              <select class="s-select ai-type">
                ${Object.values(AI_PROVIDERS).map((p) => `<option value="${p.id}">${p.label}</option>`).join('')}
              </select>
            </label>
            <label class="ai-cfg-lab">Display name
              <input type="text" class="s-input ai-label" maxlength="60" placeholder="My provider">
              <span class="ai-field-msg ai-msg-label"></span>
            </label>
          </div>
          <div class="ai-model-section">
            <div class="ai-cfg-lab">Model identifier (searchable picker — manual typing supported)
              <div class="ai-model-combo">
                <input type="text" class="s-input ai-model" maxlength="120" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="Type or pick a model name">
                <div class="ai-model-popover" role="listbox" hidden></div>
              </div>
              <span class="ai-field-msg ai-msg-model"></span>
            </div>
            <div class="ai-model-tools">
              <button type="button" class="btn sm ghost ai-discover-models">Load models</button>
              <button type="button" class="btn sm ghost ai-probe-models">Check available models</button>
              <button type="button" class="btn sm ghost ai-autoselect-models" disabled data-disabled-reason="Run Check available models first to find working models" title="Run Check available models first to find working models">Auto-select best</button>
              <label class="ai-nonchat-toggle">
                <input type="checkbox" class="ai-show-nonchat"> Show non-chat models
              </label>
            </div>
            <div class="ai-backups-box">
              <span class="ai-backups-lab">Backup / fallback models (auto-failover on 404/429/5xx/timeout):</span>
              <div class="ai-backups-list"></div>
            </div>
          </div>
          <label class="ai-cfg-lab">Endpoint URL (HTTPS remote; http://localhost allowed for local)
            <input type="url" class="s-input ai-ep" maxlength="300" placeholder="https://api.openai.com/v1">
            <span class="ai-field-msg ai-msg-ep"></span>
          </label>
          <div class="ai-ollama-guide-slot"></div>
          <label class="ai-cfg-lab ai-lan-wrap">
            <input type="checkbox" class="ai-lan"> Allow local-network HTTP (RFC1918 LAN IPs)
          </label>
          <label class="ai-cfg-lab">API key (optional for Ollama / LM Studio)
            <div class="sps-row">
              <input type="${showKey ? 'text' : 'password'}" class="s-input ai-key" autocomplete="off" spellcheck="false" placeholder="Stored locally only (excluded from backups)">
              <button type="button" class="btn sm ghost ai-toggle-key">${showKey ? 'Hide' : 'Show'}</button>
            </div>
            <span class="ai-field-msg ai-msg-key"></span>
          </label>
          <label class="ai-cfg-lab ai-hdr-wrap" ${cur.type === 'custom' ? '' : 'hidden'}>Optional custom headers (JSON object, safe headers only)
            <input type="text" class="s-input ai-hdrs" autocomplete="off" spellcheck="false" placeholder='{"X-Custom-Header":"value"}'>
          </label>
          <div class="ai-freellm-wrap" ${cur.type === 'custom' ? '' : 'hidden'}>
            <button type="button" class="btn sm ghost ai-fill-freellm">Quick-fill FreeLLMAPI (Local: localhost:3001/v1)</button>
          </div>
          <p class="s-hint ai-cfg-status${isErr ? ' err' : ''}"></p>
          <div class="ai-cfg-acts">
            <button type="button" class="btn sm primary ai-save-cfg">Save provider</button>
            <button type="button" class="btn sm ghost ai-set-active" ${isNew || cur.id === activeProviderId ? 'hidden' : ''}>Set active</button>
            <button type="button" class="btn sm ghost ai-test-cfg">Test connection</button>
          </div>
          <div class="ai-danger-zone" ${isNew ? 'hidden' : ''}>
            <div class="ai-dz-text">
              <span class="ai-dz-title">Danger zone</span>
              <span class="ai-dz-sub">Permanently removes this provider profile and its encrypted API key.</span>
            </div>
            <button type="button" class="btn sm danger-ghost ai-del-cfg">Delete provider</button>
          </div>
        </div>`;

      const typeSel = el.querySelector('.ai-type');
      const labelIn = el.querySelector('.ai-label');
      const modelIn = el.querySelector('.ai-model');
      const popover = el.querySelector('.ai-model-popover');
      const probeBtn = el.querySelector('.ai-probe-models');
      const autoBtn = el.querySelector('.ai-autoselect-models');
      const nonChatCb = el.querySelector('.ai-show-nonchat');
      const backupsList = el.querySelector('.ai-backups-list');
      const ollamaSlot = el.querySelector('.ai-ollama-guide-slot');
      const epIn = el.querySelector('.ai-ep');
      const lanIn = el.querySelector('.ai-lan');
      const keyIn = el.querySelector('.ai-key');
      const hdrWrap = el.querySelector('.ai-hdr-wrap');
      const freeLlmWrap = el.querySelector('.ai-freellm-wrap');
      const hdrIn = el.querySelector('.ai-hdrs');
      const status = el.querySelector('.ai-cfg-status');
      const msgLabel = el.querySelector('.ai-msg-label');
      const msgModel = el.querySelector('.ai-msg-model');
      const msgEp = el.querySelector('.ai-msg-ep');
      const msgKey = el.querySelector('.ai-msg-key');
      const provListEl = el.querySelector('.ai-prov-list');
      const provPillEl = el.querySelector('.ai-prov-pill');

      attachSpotlight(el, '.ai-cfg-box, .ai-backups-box, .ai-ollama-guide');
      attachRubberBand(popover);

      const syncProvPill = () => {
        const sel = provListEl?.querySelector('.ai-prov-chip.is-selected');
        if (sel && provPillEl) positionSlidingPill(provPillEl, sel, provListEl);
        else if (provPillEl) provPillEl.style.opacity = '0';
      };

      const setMsg = (node, txt, kind = '') => {
        if (!node) return;
        node.textContent = txt || '';
        node.className = `ai-field-msg${kind ? ` is-${kind}` : ''}`;
      };

      const validateFieldsInline = () => {
        const p = AI_PROVIDERS[typeSel.value] || AI_PROVIDERS.openai;
        const lbl = labelIn.value.trim();
        setMsg(msgLabel, lbl ? 'Looks good' : 'Optional — defaults to provider name', lbl ? 'ok' : '');
        const mdl = modelIn.value.trim();
        setMsg(msgModel, mdl ? (isLikelyChatModel(mdl) ? 'Chat model ready' : 'Non-chat model — may not reply in chat') : 'Enter or pick a model name', mdl ? (isLikelyChatModel(mdl) ? 'ok' : 'warn') : 'warn');
        const epVal = epIn.value.trim() || p.defaultEndpoint;
        const epChk = validateAiEndpoint(epVal, { allowLocalNetwork: lanIn.checked });
        setMsg(msgEp, epChk.ok ? 'Valid endpoint' : epChk.reason, epChk.ok ? 'ok' : 'err');
        const keyVal = keyIn.value.trim();
        if (p.needsKey) {
          setMsg(msgKey, keyVal.length >= 8 ? 'Key ready (encrypted on save)' : 'API key required for this cloud provider', keyVal.length >= 8 ? 'ok' : 'err');
        } else {
          setMsg(msgKey, keyVal ? 'Optional key provided' : 'Optional — not required for local servers', 'ok');
        }
      };

      let visibleRowIds = [];
      const selectPrimaryModel = (id) => {
        modelIn.value = id;
        draftFallbacks = draftFallbacks.filter((x) => x !== id);
        pickerOpen = false;
        activeRowIdx = -1;
        popover.hidden = true;
        modelIn.setAttribute('aria-expanded', 'false');
        recordRecentModel(cur.id, id).then((list) => { recentModels = list; }).catch(() => {});
        renderBackups();
        validateFieldsInline();
      };

      const updateFlipPlacement = () => {
        const rect = modelIn.getBoundingClientRect();
        const modal = el.closest('dialog.settings');
        const modalBottom = modal ? modal.getBoundingClientRect().bottom : innerHeight;
        popover.classList.toggle('is-flip-up', modalBottom - rect.bottom < 250 && rect.top > 260);
      };

      typeSel.value = cur.type;
      labelIn.value = cur.label;
      modelIn.value = cur.model;
      epIn.value = cur.endpoint;
      lanIn.checked = Boolean(cur.allowLocalNetwork);
      keyIn.value = cur.apiKey || '';
      nonChatCb.checked = showNonChat;
      hdrIn.value = cur.customHeaders && Object.keys(cur.customHeaders).length ? JSON.stringify(cur.customHeaders) : '';
      status.textContent = statusText || (isAiConfigured(cur) ? 'Configured locally. Never sent until you click Send.' : `Set endpoint${preset.needsKey ? ' and API key' : ''} to enable ${preset.label}.`);

      const makeBadge = (text, cls = '') => {
        const span = document.createElement('span');
        span.className = `ai-mbadge${cls ? ` ${cls}` : ''}`;
        span.textContent = text;
        return span;
      };

      const renderBackups = () => {
        backupsList.replaceChildren();
        if (!draftFallbacks.length) {
          const empty = document.createElement('span');
          empty.className = 's-hint';
          empty.textContent = 'No backups set yet. Click "Load models" or "+ Backup" in the picker.';
          backupsList.append(empty);
          return;
        }
        draftFallbacks.forEach((m, idx) => {
          const chip = document.createElement('span');
          chip.className = 'ai-fb-chip';
          const lbl = document.createElement('span');
          lbl.className = 'ai-fb-label';
          lbl.textContent = `#${idx + 1} ${m}`;
          chip.append(lbl);
          if (idx > 0) {
            const up = document.createElement('button');
            up.type = 'button';
            up.className = 'ai-fb-act';
            up.title = 'Move up';
            up.textContent = '↑';
            up.addEventListener('click', () => {
              const t = draftFallbacks[idx - 1];
              draftFallbacks[idx - 1] = m;
              draftFallbacks[idx] = t;
              renderBackups();
              renderPopover();
            });
            chip.append(up);
          }
          if (idx < draftFallbacks.length - 1) {
            const dn = document.createElement('button');
            dn.type = 'button';
            dn.className = 'ai-fb-act';
            dn.title = 'Move down';
            dn.textContent = '↓';
            dn.addEventListener('click', () => {
              const t = draftFallbacks[idx + 1];
              draftFallbacks[idx + 1] = m;
              draftFallbacks[idx] = t;
              renderBackups();
              renderPopover();
            });
            chip.append(dn);
          }
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'ai-fb-act is-rm';
          rm.title = `Remove ${m}`;
          rm.textContent = '×';
          rm.addEventListener('click', () => {
            draftFallbacks = draftFallbacks.filter((x) => x !== m);
            renderBackups();
            renderPopover();
          });
          chip.append(rm);
          backupsList.append(chip);
        });
      };

      const renderPopover = () => {
        const q = modelIn.value.trim().toLowerCase();
        const pool = filterChatModels(
          [
            ...recentModels,
            ...(modelIn.value.trim() ? [modelIn.value.trim()] : []),
            ...draftFallbacks,
            ...discoveredModels,
          ],
          { includeNonChat: showNonChat }
        );
        const filtered = q && discoveredModels.length ? pool.filter((id) => id.toLowerCase().includes(q)) : pool;
        const workingCount = [...probeResults.values()].filter((r) => r.status === 'working').length;
        autoBtn.disabled = workingCount === 0;
        if (workingCount === 0) {
          autoBtn.dataset.disabledReason = 'Run Check available models first to find working models';
          autoBtn.title = autoBtn.dataset.disabledReason;
        } else {
          delete autoBtn.dataset.disabledReason;
          autoBtn.title = 'Select fastest working model as Primary and next working models as Backups';
        }

        modelIn.setAttribute('aria-expanded', String(pickerOpen));
        popover.hidden = !pickerOpen;
        if (!pickerOpen) return;
        updateFlipPlacement();
        popover.replaceChildren();
        visibleRowIds = [];

        if (pickerLoading) {
          for (let i = 0; i < 4; i++) {
            const sk = document.createElement('div');
            sk.className = 'ai-skeleton-row';
            popover.append(sk);
          }
          return;
        }

        if (!filtered.length) {
          const empty = document.createElement('div');
          empty.className = 'ai-mp-empty';
          const p = document.createElement('span');
          p.textContent = discoveredModels.length
            ? 'No matching models. Enable "Show non-chat models" or keep typing a model ID manually.'
            : 'Discover models from your provider to see chat & working badges, or type a model ID directly.';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn sm primary';
          btn.textContent = 'Load models now';
          btn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            runDiscovery({ manual: true });
          });
          empty.append(p, btn);
          popover.append(empty);
          return;
        }

        const primaryId = modelIn.value.trim();
        const recentSet = new Set(recentModels);
        const recentHits = filtered.filter((id) => recentSet.has(id));
        const otherHits = filtered.filter((id) => !recentSet.has(id));

        const appendRow = (id) => {
          const rowIndex = visibleRowIds.length;
          visibleRowIds.push(id);
          const row = document.createElement('div');
          row.className = `ai-mp-row${rowIndex === activeRowIdx ? ' is-active' : ''}`;
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', String(id === primaryId));

          const main = document.createElement('div');
          main.className = 'ai-mp-main';
          const name = document.createElement('span');
          name.className = 'ai-mp-name';
          name.textContent = id;
          const badges = document.createElement('div');
          badges.className = 'ai-mp-badges';
          if (id === primaryId) badges.append(makeBadge('Primary', 'is-primary'));
          const fbIdx = draftFallbacks.indexOf(id);
          if (fbIdx >= 0) badges.append(makeBadge(`Backup #${fbIdx + 1}`, 'is-backup'));
          if (recentSet.has(id)) badges.append(makeBadge('Recent', 'is-muted'));
          if (!isLikelyChatModel(id)) badges.append(makeBadge('Non-chat', 'is-muted'));
          const pr = probeResults.get(id);
          if (pr) {
            if (pr.status === 'working') badges.append(makeBadge(`Working ${pr.latencyMs}ms`, 'is-ok'));
            else if (pr.status === 'rate_limited') badges.append(makeBadge('429', 'is-warn'));
            else if (pr.status === 'timeout') badges.append(makeBadge('Timeout', 'is-warn'));
            else badges.append(makeBadge(pr.reason || 'Unavailable', 'is-err'));
          }
          main.append(name, badges);

          const acts = document.createElement('div');
          acts.className = 'ai-mp-acts';
          const bBtn = document.createElement('button');
          bBtn.type = 'button';
          bBtn.className = 'btn sm ghost ai-mp-btn';
          bBtn.textContent = fbIdx >= 0 ? 'Remove' : '+ Backup';
          if (id === primaryId) {
            bBtn.disabled = true;
            bBtn.dataset.disabledReason = 'Primary model is already selected';
            bBtn.title = bBtn.dataset.disabledReason;
          } else if (fbIdx < 0 && draftFallbacks.length >= 5) {
            bBtn.disabled = true;
            bBtn.dataset.disabledReason = 'Maximum of 5 backup models reached';
            bBtn.title = bBtn.dataset.disabledReason;
          }
          const toggleBackup = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (id === modelIn.value.trim()) return;
            if (draftFallbacks.includes(id)) {
              draftFallbacks = draftFallbacks.filter((x) => x !== id);
            } else if (draftFallbacks.length < 5) {
              draftFallbacks.push(id);
            }
            renderBackups();
            renderPopover();
          };
          bBtn.addEventListener('pointerdown', toggleBackup);
          bBtn.addEventListener('mousedown', toggleBackup);
          acts.append(bBtn);

          const pickRow = (ev) => {
            if (ev.target?.closest?.('.ai-mp-btn')) return;
            ev.preventDefault();
            selectPrimaryModel(id);
          };
          row.addEventListener('pointerdown', pickRow);
          row.addEventListener('mousedown', pickRow);
          row.append(main, acts);
          popover.append(row);
        };

        if (recentHits.length) {
          const h = document.createElement('div');
          h.className = 'ai-mp-section-lbl';
          h.textContent = 'Recently used';
          popover.append(h);
          recentHits.slice(0, 5).forEach(appendRow);
        }
        if (otherHits.length) {
          const h = document.createElement('div');
          h.className = 'ai-mp-section-lbl';
          h.textContent = recentHits.length ? 'Available models' : 'Models';
          popover.append(h);
          otherHits.slice(0, 80).forEach(appendRow);
        }
      };

      const renderOllamaGuide = () => {
        ollamaSlot.replaceChildren();
        if (typeSel.value !== 'ollama') return;
        const guide = buildOllamaOriginsGuide();
        const details = document.createElement('details');
        details.className = 'ai-ollama-guide';
        details.open = ollamaGuideOpen;
        details.addEventListener('toggle', () => { ollamaGuideOpen = details.open; });

        const sum = document.createElement('summary');
        sum.textContent = 'How to connect Ollama (local setup & CORS)';
        details.append(sum);

        const body = document.createElement('div');
        body.className = 'ai-og-body';
        const noteP = document.createElement('p');
        noteP.className = 's-hint';
        noteP.textContent = `Extension origin: ${guide.origin} · API key is optional and not required for local Ollama.`;
        body.append(noteP);

        const ol = document.createElement('ol');
        ol.className = 'ai-og-steps';
        for (const s of guide.steps) {
          const li = document.createElement('li');
          li.textContent = s;
          ol.append(li);
        }
        body.append(ol);

        const addCmd = (title, cmd) => {
          const wrap = document.createElement('div');
          wrap.className = 'ai-og-cmd';
          const head = document.createElement('div');
          head.className = 'ai-og-cmd-head';
          const lbl = document.createElement('span');
          lbl.textContent = title;
          const cp = document.createElement('button');
          cp.type = 'button';
          cp.className = 'btn sm ghost ai-og-copy';
          cp.textContent = 'Copy';
          cp.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(cmd);
              cp.textContent = 'Copied';
              setTimeout(() => { cp.textContent = 'Copy'; }, 1200);
            } catch { /* ignore */ }
          });
          head.append(lbl, cp);
          const pre = document.createElement('pre');
          pre.textContent = cmd;
          wrap.append(head, pre);
          body.append(wrap);
        };

        addCmd('Windows (PowerShell — persistent)', guide.winPersistentCmd);
        addCmd('Windows (PowerShell — current session)', guide.winSessionCmd);
        addCmd('macOS', guide.macCmd);
        addCmd('Linux', guide.linuxCmd);

        const grantBtn = document.createElement('button');
        grantBtn.type = 'button';
        grantBtn.className = 'btn sm primary ai-og-grant';
        grantBtn.textContent = 'Grant local access & Load models';
        grantBtn.addEventListener('click', async () => {
          let origin = '';
          try { origin = new URL(epIn.value.trim() || AI_PROVIDERS.ollama.defaultEndpoint).origin; } catch { /* ignore */ }
          if (origin) {
            await ensureTabOriginPermission(origin, { request: true }).catch(() => false);
          }
          await runDiscovery({ manual: true });
        });
        body.append(grantBtn);
        details.append(body);
        ollamaSlot.append(details);
      };

      const collect = () => {
        let customHeaders = {};
        if (typeSel.value === 'custom' && hdrIn.value.trim()) {
          try {
            customHeaders = sanitizeCustomHeaders(JSON.parse(hdrIn.value));
          } catch {
            throw new Error('Custom headers must be a valid JSON object.');
          }
        }
        return {
          id: isNew ? makeProviderId() : cur.id,
          type: typeSel.value,
          label: labelIn.value.trim() || AI_PROVIDERS[typeSel.value].label,
          model: modelIn.value.trim(),
          fallbackModels: [...draftFallbacks],
          endpoint: epIn.value.trim() || AI_PROVIDERS[typeSel.value].defaultEndpoint,
          apiKey: keyIn.value.trim(),
          allowLocalNetwork: lanIn.checked,
          customHeaders,
        };
      };

      const runDiscovery = async ({ manual = false } = {}) => {
        if (manual) {
          pickerOpen = true;
          pickerLoading = true;
          renderPopover();
          status.classList.remove('err');
          status.textContent = 'Checking available models…';
        }
        try {
          const next = collect();
          const models = await discoverProviderModels(next);
          if (!el.isConnected) return;
          discoveredModels = models;
          pickerLoading = false;
          const chatOnly = filterChatModels(models, { includeNonChat: false });
          if (chatOnly.length && !modelIn.value.trim()) modelIn.value = chatOnly[0];
          if (!draftFallbacks.length && chatOnly.length > 1) {
            draftFallbacks = getRecommendedFallbacks(next.type, modelIn.value.trim(), models);
            renderBackups();
          }
          if (manual) {
            pickerOpen = true;
            status.textContent = models.length
              ? `Found ${chatOnly.length} chat model(s) (${models.length} total).`
              : 'Connected, but no models were returned.';
          }
          validateFieldsInline();
          renderPopover();
        } catch (e) {
          if (!el.isConnected) return;
          pickerLoading = false;
          if (typeSel.value === 'ollama') {
            ollamaGuideOpen = true;
            renderOllamaGuide();
          }
          if (manual) {
            status.classList.add('err');
            status.textContent = e?.message || 'Could not list models.';
          }
          renderPopover();
        }
      };

      renderBackups();
      renderPopover();
      renderOllamaGuide();
      validateFieldsInline();
      requestAnimationFrame(syncProvPill);
      loadRecentModels(cur.id).then((list) => {
        recentModels = list;
        if (pickerOpen) renderPopover();
      }).catch(() => {});

      labelIn.addEventListener('input', validateFieldsInline);
      epIn.addEventListener('input', validateFieldsInline);
      epIn.addEventListener('blur', validateFieldsInline);
      lanIn.addEventListener('change', validateFieldsInline);
      keyIn.addEventListener('input', validateFieldsInline);
      keyIn.addEventListener('blur', validateFieldsInline);

      modelIn.addEventListener('focus', () => { activeRowIdx = -1; pickerOpen = true; renderPopover(); });
      modelIn.addEventListener('input', () => { activeRowIdx = -1; pickerOpen = true; validateFieldsInline(); renderPopover(); });
      modelIn.addEventListener('keydown', (ev) => {
        if (!pickerOpen && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
          pickerOpen = true;
          renderPopover();
          return;
        }
        if (!pickerOpen) return;
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          if (visibleRowIds.length) activeRowIdx = (activeRowIdx + 1) % visibleRowIds.length;
          renderPopover();
        } else if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          if (visibleRowIds.length) activeRowIdx = (activeRowIdx - 1 + visibleRowIds.length) % visibleRowIds.length;
          renderPopover();
        } else if (ev.key === 'Enter' && activeRowIdx >= 0 && visibleRowIds[activeRowIdx]) {
          ev.preventDefault();
          selectPrimaryModel(visibleRowIds[activeRowIdx]);
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          pickerOpen = false;
          activeRowIdx = -1;
          popover.hidden = true;
          modelIn.setAttribute('aria-expanded', 'false');
        }
      });
      modelIn.addEventListener('blur', () => { setTimeout(() => { pickerOpen = false; popover.hidden = true; modelIn.setAttribute('aria-expanded', 'false'); }, 180); });
      nonChatCb.addEventListener('change', () => {
        showNonChat = nonChatCb.checked;
        pickerOpen = true;
        renderPopover();
      });

      el.querySelectorAll('.ai-prov-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          isNew = false;
          editId = chip.dataset.pid;
          showKey = false;
          syncDraftFromCurrent();
          draw();
        });
      });

      el.querySelector('.ai-add-prov').addEventListener('click', () => {
        isNew = true;
        showKey = false;
        syncDraftFromCurrent();
        draw('New provider profile ready. Choose a type and click Save provider.');
      });

      el.querySelector('.ai-open-sp').addEventListener('click', () => {
        try {
          chrome?.runtime?.sendMessage?.({ type: 'open-sidepanel' }, () => {
            if (chrome.runtime.lastError) {
              status.textContent = 'Click the SmartTabs toolbar icon to open the Side Panel.';
            }
          });
        } catch {
          status.textContent = 'Click the SmartTabs toolbar icon to open the Side Panel.';
        }
      });

      el.querySelector('.ai-toggle-key').addEventListener('click', () => {
        showKey = !showKey;
        keyIn.type = showKey ? 'text' : 'password';
        el.querySelector('.ai-toggle-key').textContent = showKey ? 'Hide' : 'Show';
      });

      typeSel.addEventListener('change', () => {
        const nextPreset = AI_PROVIDERS[typeSel.value] || AI_PROVIDERS.openai;
        labelIn.value = nextPreset.label;
        modelIn.value = nextPreset.defaultModel;
        epIn.value = nextPreset.defaultEndpoint;
        // Clear masked API key cleanly when switching provider types (prevents bleed into Ollama/LM Studio)
        keyIn.value = '';
        keyIn.type = 'password';
        showKey = false;
        el.querySelector('.ai-toggle-key').textContent = 'Show';
        discoveredModels = [];
        probeResults = new Map();
        draftFallbacks = getRecommendedFallbacks(typeSel.value, nextPreset.defaultModel);
        hdrWrap.hidden = typeSel.value !== 'custom';
        if (freeLlmWrap) freeLlmWrap.hidden = typeSel.value !== 'custom';
        ollamaGuideOpen = false;
        renderBackups();
        renderPopover();
        renderOllamaGuide();
      });

      el.querySelector('.ai-fill-freellm')?.addEventListener('click', () => {
        typeSel.value = 'custom';
        labelIn.value = 'FreeLLMAPI (Local)';
        epIn.value = 'http://localhost:3001/v1';
        keyIn.value = '';
        if (!modelIn.value.trim()) modelIn.value = 'auto';
        status.classList.remove('err');
        status.textContent = 'Pre-filled FreeLLMAPI local endpoint (http://localhost:3001/v1). Click Save provider, then Load models.';
      });

      el.querySelector('.ai-save-cfg').addEventListener('click', async () => {
        try {
          const next = collect();
          const chk = validateAiEndpoint(next.endpoint, { allowLocalNetwork: next.allowLocalNetwork });
          if (!chk.ok) { status.textContent = chk.reason; status.classList.add('err'); return; }
          const saved = await upsertAiProvider(next, { setActive: isNew || next.id === activeProviderId });
          await recordRecentModel(next.id, next.model).catch(() => {});
          providers = saved.providers;
          activeProviderId = saved.activeProviderId;
          editId = next.id;
          isNew = false;
          draw('Provider saved locally.');
        } catch (e) {
          status.textContent = e?.message || 'Could not save provider.';
          status.classList.add('err');
        }
      });

      el.querySelector('.ai-set-active').addEventListener('click', async () => {
        if (isNew) return;
        await setActiveAiProvider(cur.id);
        activeProviderId = cur.id;
        draw(`${cur.label} is now the active provider.`);
      });

      el.querySelector('.ai-del-cfg').addEventListener('click', async () => {
        if (isNew) return;
        if (!(await uiConfirm({ title: 'Delete AI provider?', message: `Removes "${cur.label}" and its local API key from Chrome storage.`, confirmLabel: 'Delete', danger: true }))) return;
        const nextState = await deleteAiProvider(cur.id);
        providers = nextState.providers;
        activeProviderId = nextState.activeProviderId;
        editId = activeProviderId || (providers[0]?.id ?? '');
        isNew = !providers.length;
        syncDraftFromCurrent();
        draw('Provider deleted.');
      });

      el.querySelector('.ai-discover-models').addEventListener('click', () => runDiscovery({ manual: true }));

      probeBtn.addEventListener('click', async () => {
        if (probeAbort) {
          probeAbort.abort();
          probeAbort = null;
          probeBtn.textContent = 'Check available models';
          status.textContent = 'Model availability check stopped.';
          return;
        }
        let next;
        try { next = collect(); } catch (e) { status.classList.add('err'); status.textContent = e.message; return; }
        probeAbort = new AbortController();
        probeBtn.textContent = 'Stop check';
        status.classList.remove('err');
        status.textContent = 'Probing up to 8 chat models…';
        try {
          if (!discoveredModels.length) {
            try { discoveredModels = await discoverProviderModels(next); } catch { /* probe configured models anyway */ }
          }
          probeResults = new Map();
          const pool = [next.model, ...draftFallbacks, ...discoveredModels].filter(Boolean);
          await probeAvailableModels({
            providerConfig: next,
            models: pool,
            signal: probeAbort.signal,
            onProgress: (entry, all, total) => {
              probeResults.set(entry.model, entry);
              status.textContent = `Checked ${all.length}/${total}: ${entry.model} → ${entry.status.replace('_', ' ')}`;
              pickerOpen = true;
              renderPopover();
            },
          });
          const best = pickBestPrimaryAndBackups([...probeResults.values()]);
          status.textContent = best
            ? `Check complete: ${best.workingCount} working model(s). Fastest: ${best.primary}.`
            : 'Check complete: no working models responded. See badges in picker.';
          pickerOpen = true;
          renderPopover();
        } catch (e) {
          status.classList.add('err');
          status.textContent = e?.message || 'Model check failed.';
        } finally {
          probeAbort = null;
          probeBtn.textContent = 'Check available models';
        }
      });

      autoBtn.addEventListener('click', () => {
        const best = pickBestPrimaryAndBackups([...probeResults.values()]);
        if (!best) return;
        modelIn.value = best.primary;
        draftFallbacks = best.fallbackModels;
        renderBackups();
        renderPopover();
        status.classList.remove('err');
        status.textContent = `Selected primary "${best.primary}" with ${best.fallbackModels.length} backup(s). Click Save provider to persist.`;
      });

      el.querySelector('.ai-test-cfg').addEventListener('click', async () => {
        status.classList.remove('err');
        status.textContent = 'Testing connection…';
        try {
          const next = collect();
          const res = await testProviderConnection(next);
          if (res.models?.length) {
            discoveredModels = res.models;
            if (!draftFallbacks.length) draftFallbacks = getRecommendedFallbacks(next.type, modelIn.value.trim(), res.models);
            renderBackups();
            renderPopover();
          }
          status.textContent = res.message || 'Connection succeeded.';
        } catch (e) {
          if (typeSel.value === 'ollama') {
            ollamaGuideOpen = true;
            renderOllamaGuide();
          }
          status.classList.add('err');
          status.textContent = e?.message || 'Connection test failed.';
        }
      });

      // Auto-discover once per provider edit session when endpoint + key/local are ready
      const sessionKey = `${cur.id}:${cur.type}`;
      if (!isNew && !autoDiscoveredFor.has(sessionKey) && isAiConfigured(cur)) {
        autoDiscoveredFor.add(sessionKey);
        setTimeout(() => { if (el.isConnected) runDiscovery({ manual: false }); }, 150);
      }
    };

    draw();
  });
}
function applySearchOn() {
  const hide = !searchShown(); // per mode
  if (searchEl.hidden === hide) return;
  flip(() => [searchEl, continueEl], () => { searchEl.hidden = hide; }, { enter: booted });
}

/* ============================ widgets ============================ */

const widgetLayer = $('#widgetLayer');
// Edge stacks stop just above the bar and the Keep watching cards.
function updateWidgetBounds() {
  const top = dockStack.getBoundingClientRect().top;
  const wz = zoomOf(widgetLayer);
  widgetLayer.style.setProperty('--w-bottom', Math.max(120, (innerHeight - top) / wz + 14) + 'px');
  if (state) widgets.render(); // the grid ends just above the bar
}
addEventListener('resize', updateWidgetBounds);
new ResizeObserver(updateWidgetBounds).observe(dockStack);
// Opening a tab: the widgets are placed once, with everything around them ready, then fade in.
let widgetsShown = false;
function showWidgetsFirst() {
  if (widgetsShown) return;
  widgetsShown = true;
  updateWidgetBounds(); // measures the bar and Keep watching, then lays the widgets out
  requestAnimationFrame(() => {
    widgetLayer.classList.add('w-enter');
    widgetLayer.classList.remove('w-hold');
    setTimeout(() => widgetLayer.classList.remove('w-enter'), 600);
  });
}
const widgets = createWidgetLayer({
  layer: widgetLayer,
  getList: () => (profile().widgets = profile().widgets || []),
  save,
  getSettings: () => state.settings,
  apps: { all: () => profile().apps, onBar: barApps, icon: iconSrc, changed: () => renderDock() },
  // The other modes, for a widget's right-click "Move to …".
  modes: {
    others: () => (modesOn() ? state.profiles.filter((p) => p.id !== state.activeProfile).map((p) => ({ id: p.id, name: p.name })) : []),
    listOf: (id) => { const p = state.profiles.find((x) => x.id === id); return p ? (p.widgets = p.widgets || []) : null; },
  },
  // Imaginary rounded rectangle: under the mode switcher, above the search bar and app dock.
  // Keep watching floats centered over the bottom rail and must NOT shrink this grid
  // (shrinking bottom height scales cell width down too, pulling left/right widgets inward).
  getBounds: () => {
    const topEl = $('#profiles').hidden ? $('#nightBtn') : $('#profiles');
    const right = $('#nightBtn').getBoundingClientRect().right || innerWidth - 16;
    const left = $('#profiles').hidden ? innerWidth - right : $('#profiles').getBoundingClientRect().left;
    return {
      left,
      right,
      top: topEl.getBoundingClientRect().bottom + 14,
      bottom: dockTopWithoutWatch() - 14,
    };
  },
});

/* ============================ boot ============================ */

// Look again when you come back to the tab (e.g. after opening Gmail).
document.addEventListener('visibilitychange', () => { if (!document.hidden && state) addGoogleFolder(); });
// The first time Gmail accounts are found on this browser, a "Gmail accounts" widget is added
// for them (once; remove it and it stays gone, and it's always in + → Widgets).
async function addGoogleFolder() {
  if (state.gaccAdded) return;
  const list = await loadGoogleAccounts().catch(() => []);
  if (!list.length) return; // not signed in to Gmail yet: try again later
  state.gaccAdded = true;
  save();
  if (!state.profiles.some((p) => (p.widgets || []).some((w) => w.type === 'gaccounts'))) {
    if (state.settings.widgetsShown === false) { state.settings.widgetsShown = true; applyWidgetsShown(); }
    widgets.add('gaccounts');
  }
}

/* ---------- "A new version is out" (js/updates.js) ---------- */
let appVersion = '', updateFound = null, updateHint = 'Checks for a new version once a day', updateFolder = '';
folderName().then((n) => { updateFolder = n; }).catch(() => {});
currentVersion().then((v) => { appVersion = v; });
function hideUpdate() {
  const el = $('#updNote');
  if (!el) return;
  el.classList.remove('in');
  setTimeout(() => el.remove(), 300);
}
const X_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';
const NOTE_SUB = (inPlace) => (inPlace
  ? 'Installs in a few seconds. Your settings, notes and wallpapers stay.'
  : 'Download it, unzip it over your SmartTabs folder, then press ↻ on the extensions page.');

/** The update card: DevTab's icon, the version change, a progress bar while it installs. */
async function showUpdate({ again = false } = {}) {
  if (!UPDATES_CONFIGURED || state.settings.updateCheck === false) return;
  const rel = again ? updateFound : await checkForUpdate().catch(() => null);
  if (!rel) return;
  updateFound = rel;
  $('#updNote')?.remove();
  const el = document.createElement('div');
  el.id = 'updNote';
  el.className = 'upd-note';
  el.setAttribute('role', 'status');
  const inPlace = canUpdateInPlace();
  el.innerHTML = `
    <div class="upd-top">
      <img class="upd-logo" src="assets/icon48.png" alt="">
      <div class="upd-titles"><span class="upd-kicker">Update available</span><b class="upd-title"></b><span class="upd-ver"></span></div>
      <button type="button" class="upd-x" aria-label="Dismiss until the next version" title="Dismiss until the next version">${X_ICON}</button>
    </div>
    <p class="upd-sub"></p>
    <div class="upd-bar" hidden><span></span></div>
    <div class="upd-btns">${inPlace ? '<button type="button" class="upd-btn primary wide" data-k="go">Update now</button>' : ''}<a class="upd-btn" target="_blank" rel="noopener" data-k="notes">What’s new</a><a class="upd-btn${inPlace ? '' : ' primary'}" target="_blank" rel="noopener" data-k="dl">Download</a></div>`;
  el.querySelector('.upd-title').textContent = `SmartTabs ${rel.version}`;
  el.querySelector('.upd-ver').textContent = appVersion ? `You have ${appVersion}` : '';
  el.querySelector('.upd-sub').textContent = NOTE_SUB(inPlace);
  el.querySelector('[data-k="notes"]').href = rel.notes;
  el.querySelector('[data-k="dl"]').href = rel.download;
  el.querySelector('[data-k="go"]')?.addEventListener('click', (e) => runUpdate(rel, el, e.currentTarget));
  el.querySelector('.upd-x').addEventListener('click', () => { dismissUpdate(rel.version); hideUpdate(); });
  document.body.append(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
}

// Before the folder picker opens (first time only): say exactly which folder to choose.
const askForFolder = () => uiConfirm({
  title: 'Choose your SmartTabs folder',
  message: 'Next, pick the folder SmartTabs is installed in: the one you chose with “Load unpacked”, with manifest.json inside. Then allow SmartTabs to edit it.\n\nNot sure where it is? Open chrome://extensions, click Details on SmartTabs and look at “Loaded from”.',
  confirmLabel: 'Choose folder',
});

// "Update now" (js/updater.js): writes the new release into the DevTab folder, then reloads.
async function runUpdate(rel, note, btn) {
  const sub = note?.querySelector('.upd-sub'), bar = note?.querySelector('.upd-bar');
  const say = (t, bad = false) => { if (sub) { sub.textContent = t; sub.classList.toggle('upd-err', bad); } else if (bad) uiAlert({ title: 'Couldn’t update', message: t }); };
  const progress = (f) => {
    if (!bar) return;
    bar.hidden = f == null;
    if (f != null) bar.firstElementChild.style.width = `${Math.round(f * 100)}%`;
  };
  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
  note?.classList.add('busy');
  try {
    await installUpdate(rel, (t, f) => { say(t); progress(f); }, { beforePick: askForFolder });
    note?.classList.add('done');
  } catch (e) {
    note?.classList.remove('busy');
    progress(null);
    if (btn) { btn.disabled = false; btn.textContent = 'Update now'; }
    if (e?.name === 'AbortError') { say(NOTE_SUB(true)); return; } // closed the folder picker
    say(`${e?.message || 'The update didn’t finish.'} You can also use Download.`, true);
  }
}
// After an update: a short confirmation on the next new tab.
async function sayUpdated() {
  const v = (await store.get(JUST_UPDATED))[JUST_UPDATED];
  if (!v) return;
  store.remove(JUST_UPDATED);
  if (v !== appVersion && v !== (await currentVersion())) return; // didn't take (e.g. not reloaded from that folder)
  const el = document.createElement('div');
  el.className = 'upd-note upd-done';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="upd-top"><img class="upd-logo" src="assets/icon48.png" alt=""><div class="upd-titles"><span class="upd-kicker upd-ok">Updated</span><b class="upd-title"></b><span class="upd-ver">Your settings, notes and wallpapers are all here.</span></div></div>`;
  el.querySelector('.upd-title').textContent = `SmartTabs ${v}`;
  document.body.append(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 400); }, 5000);
}

async function boot() {
  store.remove('watch:youtube'); // Remove any leftover YouTube Keep Watching records safely
  store.remove('gacc:seen');     // the old Gmail-page account list (accounts now come from Gmail's feed)
  const got = await store.get('state');
  const firstNotes = !got.state?.notesAdded; // Notes was just added to the bar: keep that
  state = normalize(got.state?.profiles ? got.state : freshState());
  if (state !== got.state || firstNotes) await store.set({ state });
  // Load every mode's icons before widgets draw, so app folders show real icons, not letters.
  await loadIcons(state.profiles.flatMap((p) => p.apps));
  document.body.dataset.mode = state.activeProfile;
  applyTheme(state.settings);
  watchSystemTheme(() => state?.settings);
  applyFavicon();
  applyTypeStyle();
  initSettings();
  applyWallpaper();
  applyNight();
  applyWidgetsShown();
  syncAiButton();
  renderProductivityStrip();
  applySearchOn(); searchUI.refresh();
  tick();
  renderProfiles();
  await renderDock();
  // The widgets' area ends above the bar and Keep watching: lay them out once those are drawn.
  await renderContinue().catch(() => {});
  showWidgetsFirst();
  refreshWeather();
  addGoogleFolder();
  setTimeout(showClockFirst, 1500); // a wallpaper that never loads still gets its clock
  setTimeout(showWidgetsFirst, 1500); // and widgets show even if something above got stuck
  setTimeout(() => showUpdate(), 1500); // after the page has settled
  setTimeout(() => sayUpdated(), 900);

  setTimeout(() => { booted = true; }, 600);
  // Notes opens from its tile, search or a folder via #notes.
  const notesFromHash = () => {
    if (location.hash !== '#notes') return;
    history.replaceState(null, '', location.pathname + location.search);
    openNotes();
  };
  addEventListener('hashchange', notesFromHash);
  notesFromHash();
  // Keep several open tabs in sync, and pick up Prime Video progress live.
  store.onChange(async (changes) => {
    if (changes[FAVICON_STORAGE_KEY]) {
      const next = changes[FAVICON_STORAGE_KEY].newValue;
      customFaviconDataUrl = isSafeFaviconDataUrl(next) ? next : '';
      customFaviconLoaded = true;
      applyFavicon();
      if (sdlg.open) settingsUI.refresh();
    }
    if (Object.keys(changes).some((k) => k.startsWith('watch:') && k !== 'watch:netflix-art')) renderContinue();
    if (!changes.state || selfWrite) return;
    const fresh = (await store.get('state')).state;
    if (!fresh) return;
    state = normalize(fresh);
    applyTheme(state.settings);
    applyFavicon();
    applyTypeStyle();
    renderContinue();
    refreshWeather();
    applyWallpaper();
    syncAdvanced();
    if (sdlg.open) settingsUI.refresh();
    document.body.dataset.mode = state.activeProfile;
    iconCache.clear();
    applyNight();
    applyWidgetsShown();
    applySearchOn();
    searchUI.refresh();
    renderProfiles();
    if (!document.activeElement?.closest?.('.widget')) widgets.reset();
    if (!document.querySelector('dialog[open]')) renderDock();
    loadIcons(state.profiles.flatMap((p) => p.apps)); // folders in other spots catch up too
  });
}
// If DevTab can't start (saved data damaged in some unexpected way), show a way out instead of
// a blank new tab: save a copy of what's there, or start fresh. Notes and wallpapers are kept.
function showRecovery(err) {
  note('SmartTabs could not start', err);
  if (document.getElementById('btRecover')) return;
  const box = document.createElement('div');
  box.id = 'btRecover';
  box.className = 'bt-recover';
  box.innerHTML = `<div class="bt-recover-card" role="alertdialog" aria-labelledby="btRecoverTitle">
      <h2 id="btRecoverTitle">SmartTabs couldn’t start</h2>
      <p>Your saved setup looks damaged. You can keep a copy of it, then start fresh. Your notes and wallpapers stay.</p>
      <div class="bt-recover-btns"><button type="button" data-k="save">Save a copy</button><button type="button" class="primary" data-k="fresh">Start fresh</button></div>
    </div>`;
  box.querySelector('[data-k="save"]').addEventListener('click', async () => {
    const all = await store.getAll().catch(() => ({}));
    // EXT-AUD-02: Never dump raw storage — apply strict safe-export allowlist (excludes
    // Spotify session/auth credentials, tokens, identity/key material, and ICS URLs).
    const safe = buildSafeExportData(all, { includeBrokenState: true });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(safe, null, 1)], { type: 'application/json' }));
    a.download = 'smarttabs-damaged-setup.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  box.querySelector('[data-k="fresh"]').addEventListener('click', async () => {
    const old = (await store.get('state').catch(() => ({}))).state;
    await store.set({ 'broken:state': old ?? null, state: freshState() });
    location.reload();
  });
  document.body.append(box);
}

function openSettingsAiFromHash() {
  if (location.hash === '#settings-ai') {
    openSettings();
    settingsUI?.select?.('ai');
  }
}
addEventListener('hashchange', openSettingsAiFromHash);

boot().then(() => {
  openSettingsAiFromHash();
}).catch(showRecovery);
