// First-class Spotify widget for SmartTabs (DevTab 2.0 Phase 4).
// Uses Spotify Connect Web API to control an existing Spotify device (NO Web Playback SDK).
// Never injects untrusted API strings via innerHTML; validates all external URLs & artwork.
import {
  SPOTIFY_OPEN_URL, safeSpotifyUrl, safeSpotifyImageUrl,
  getSpotifyConnectionInfo, connectSpotify, onSpotifyAuthChange,
  getPlaybackState, playPlayback, pausePlayback, nextTrack, previousTrack, setVolume,
  getRecentlyPlayed, getPlaylists, getSavedTracks, getSavedAlbums, searchSpotify,
} from './spotify-api.js';

const I_SPOTIFY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 1 1-.33-1.46c4.58-1.05 8.5-.6 11.66 1.33.36.22.47.68.25 1.03zm1.47-3.27a.94.94 0 0 1-1.29.3c-3.23-1.99-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.36-1.32 9.78-.68 13.5 1.61.44.27.58.85.31 1.29zm.13-3.4c-3.87-2.3-10.26-2.51-13.95-1.39a1.12 1.12 0 1 1-.65-2.15c4.24-1.29 11.29-1.04 15.74 1.6a1.12 1.12 0 1 1-1.14 1.94z"/></svg>';
const I_PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7z"/></svg>';
const I_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/></svg>';
const I_PREV = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="2.4" height="14" rx="1"/><path d="M18.2 5.4v13.2a.7.7 0 0 1-1.08.58L8.4 12.58a.7.7 0 0 1 0-1.16l8.72-6.6a.7.7 0 0 1 1.08.58z"/></svg>';
const I_NEXT = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="16.6" y="5" width="2.4" height="14" rx="1"/><path d="M5.8 5.4v13.2a.7.7 0 0 0 1.08.58l8.72-6.6a.7.7 0 0 0 0-1.16L6.88 4.82A.7.7 0 0 0 5.8 5.4z"/></svg>';
const I_VOL = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
const I_EXT = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5M10 14L19 5M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/></svg>';
const I_REF = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>';
const I_NOTE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>';

const POLL_MS = 10000;
const SEARCH_DEBOUNCE_MS = 350;
const VOL_DEBOUNCE_MS = 220;

const fmtMs = (ms) => {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
};

const timeAgo = (ts) => {
  if (!ts) return '';
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

const el = (tag, cls = '', text = '') => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== '') n.textContent = text;
  return n;
};

const makeArt = (src, cls = 'spw-art') => {
  const wrap = el('div', cls);
  const safe = safeSpotifyImageUrl(src);
  if (safe) {
    const img = document.createElement('img');
    img.src = safe;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => { wrap.innerHTML = I_NOTE; };
    wrap.append(img);
  } else {
    wrap.innerHTML = I_NOTE;
  }
  return wrap;
};

const makeLink = (url, cls, label, children = []) => {
  const a = el('a', cls);
  const href = safeSpotifyUrl(url) || SPOTIFY_OPEN_URL;
  a.href = href;
  if (href.startsWith('https://')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  if (label) a.setAttribute('aria-label', label);
  a.append(...children);
  return a;
};

const makeSkeletonList = (rows = 4) => {
  const list = el('div', 'spw-skel-list');
  list.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < rows; i++) {
    const row = el('div', 'spw-skel-row');
    row.append(el('div', 'spw-skel spw-skel-art'), el('div', 'spw-skel-lines'));
    const lines = row.lastChild;
    lines.append(el('div', 'spw-skel spw-skel-l1'), el('div', 'spw-skel spw-skel-l2'));
    list.append(row);
  }
  return list;
};

const makeEmpty = (title, hint, actions = []) => {
  const box = el('div', 'spw-state');
  box.append(el('div', 'spw-state-title', title));
  if (hint) box.append(el('div', 'spw-state-hint', hint));
  if (actions.length) {
    const row = el('div', 'spw-state-acts');
    for (const act of actions) row.append(act);
    box.append(row);
  }
  return box;
};

const makeBtn = (label, cls, onClick) => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

export const spotifyWidgets = {
  spotify: {
    name: 'Spotify',
    description: 'Control an active Spotify Connect device, browse recently played tracks, playlists, library and search.',
    icon: I_SPOTIFY,
    hideName: true,
    theme: {},
    size: '4x2',
    sizes: ['2x2', '2x4', '4x2', '4x4'],
    create: () => ({ tab: '' }),
    mount(body, w, api) {
      const settings = () => api.settings?.() || {};
      const showRecent = () => settings().spotifyShowRecent !== false;
      const autoRefreshOn = () => settings().spotifyAutoRefresh !== false;
      const validTabs = () => (showRecent() ? ['now', 'recent', 'library', 'search'] : ['now', 'library', 'search']);

      const initialTab = w.data.tab || settings().spotifyDefaultTab || 'now';
      let activeTab = validTabs().includes(initialTab) ? initialTab : 'now';
      let libTab = 'playlists'; // playlists | tracks | albums
      let searchType = 'track';
      let searchQuery = '';
      let searchSeq = 0;
      let searchTimer = 0;
      let volTimer = 0;
      let cmdBusy = false;
      let pollTimer = 0;
      let progTimer = 0;
      let lastPlayback = null;
      let authInfo = { state: 'not_configured', label: 'Backend URL missing' };

      const root = el('div', 'spw');
      const head = el('div', 'spw-head');
      const brand = el('div', 'spw-brand');
      brand.innerHTML = `<span class="spw-logo">${I_SPOTIFY}</span><b class="spw-title">Spotify</b>`;
      const devBadge = el('span', 'spw-device-pill');
      devBadge.hidden = true;
      const refBtn = el('button', 'spw-icon-btn spw-refresh');
      refBtn.type = 'button';
      refBtn.innerHTML = I_REF;
      refBtn.setAttribute('aria-label', 'Refresh Spotify');
      refBtn.title = 'Refresh';
      const openBtn = makeLink(SPOTIFY_OPEN_URL, 'spw-icon-btn spw-open-ext', 'Open Spotify');
      openBtn.innerHTML = I_EXT;
      openBtn.title = 'Open Spotify';
      head.append(brand, devBadge, refBtn, openBtn);

      const tabsEl = el('div', 'spw-tabs');
      tabsEl.setAttribute('role', 'tablist');
      tabsEl.setAttribute('aria-label', 'Spotify views');

      const pane = el('div', 'spw-pane');
      pane.setAttribute('role', 'tabpanel');

      const live = el('div', 'spw-sr');
      live.setAttribute('role', 'status');
      live.setAttribute('aria-live', 'polite');

      root.append(head, tabsEl, pane, live);
      body.append(root);

      const announce = (msg) => { live.textContent = msg; };

      const TAB_LABELS = { now: 'Now', recent: 'Recent', library: 'Library', search: 'Search' };

      function renderTabs() {
        const list = validTabs();
        if (!list.includes(activeTab)) activeTab = 'now';
        tabsEl.replaceChildren(...list.map((id) => {
          const b = el('button', 'spw-tab', TAB_LABELS[id]);
          b.type = 'button';
          b.setAttribute('role', 'tab');
          b.dataset.tab = id;
          b.setAttribute('aria-selected', String(id === activeTab));
          b.tabIndex = id === activeTab ? 0 : -1;
          b.addEventListener('click', () => switchTab(id));
          b.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const i = list.indexOf(id);
            const next = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
            switchTab(next);
            tabsEl.querySelector(`[data-tab="${next}"]`)?.focus();
          });
          return b;
        }));
      }

      function switchTab(id) {
        if (activeTab === id) return;
        activeTab = id;
        w.data.tab = id;
        api.save();
        renderTabs();
        syncPolling();
        loadActiveTab(false);
      }

      function stopTimers() {
        clearInterval(pollTimer); pollTimer = 0;
        clearInterval(progTimer); progTimer = 0;
      }

      function isAlive() {
        if (!root.isConnected) {
          stopTimers();
          clearTimeout(searchTimer);
          clearTimeout(volTimer);
          unsubAuth();
          document.removeEventListener('visibilitychange', onVis);
          return false;
        }
        return true;
      }

      function syncPolling() {
        stopTimers();
        if (!root.isConnected || document.hidden) return;
        const connected = authInfo.state === 'connected';
        if (!connected || activeTab !== 'now') return;
        if (autoRefreshOn()) {
          pollTimer = setInterval(() => {
            if (!isAlive() || document.hidden || activeTab !== 'now') return;
            loadNowPlaying(true, { silent: true });
          }, POLL_MS);
        }
        progTimer = setInterval(() => {
          if (!isAlive() || document.hidden || !lastPlayback?.isPlaying || activeTab !== 'now') return;
          updateProgressBarOnly();
        }, 1000);
      }

      function updateProgressBarOnly() {
        if (!lastPlayback || !lastPlayback.durationMs) return;
        const fill = pane.querySelector('.spw-prog-fill');
        const cur = pane.querySelector('.spw-time-cur');
        if (!fill || !cur) return;
        const elapsed = Date.now() - lastPlayback.timestamp;
        const pos = Math.min(lastPlayback.durationMs, lastPlayback.progressMs + (lastPlayback.isPlaying ? elapsed : 0));
        fill.style.width = `${Math.min(100, (pos / lastPlayback.durationMs) * 100).toFixed(1)}%`;
        cur.textContent = fmtMs(pos);
      }

      function openSpotifySettings() {
        document.getElementById('settingsBtn')?.click();
        setTimeout(() => {
          const btn = document.querySelector('.sp-nav-item[data-id="spotify"]');
          btn?.click();
        }, 60);
      }

      function renderDisconnected() {
        devBadge.hidden = true;
        tabsEl.hidden = true;
        const stateMap = {
          not_configured: {
            title: 'Spotify not configured',
            hint: 'Complete the setup wizard in Settings → Spotify using your own Spotify Developer app (BYOSA). Controls playback on an existing Spotify Connect device.',
            primary: 'Open setup wizard',
            openSettings: true,
          },
          config_incomplete: {
            title: 'Configuration incomplete',
            hint: 'Finish entering your Spotify Client ID, Client Secret, and exact Redirect URI in Settings → Spotify.',
            primary: 'Finish setup',
            openSettings: true,
          },
          credentials_invalid: {
            title: 'Credentials invalid',
            hint: 'Spotify rejected your Client ID or Client Secret. Update them in Settings → Spotify and run Test Configuration.',
            primary: 'Update credentials',
            openSettings: true,
          },
          oauth_pending: {
            title: 'OAuth authorization pending',
            hint: 'Finish authorizing SmartTabs in your browser tab, then return here.',
            primary: 'Open Spotify Settings',
            openSettings: true,
          },
          session_expired: {
            title: 'Session expired',
            hint: 'Your SmartTabs Spotify session expired. Reconnect to resume controlling your Spotify Connect device.',
            primary: 'Reconnect Spotify',
            openSettings: false,
          },
          reconnect_required: {
            title: 'Reconnection required',
            hint: authInfo.error || 'Spotify authorization needs to be renewed. Reconnect to continue.',
            primary: 'Reconnect Spotify',
            openSettings: false,
          },
          backend_unavailable: {
            title: 'Backend unavailable',
            hint: 'Could not reach the SmartTabs Spotify backend. Check your backend URL and network connection.',
            primary: 'Open Spotify Settings',
            openSettings: true,
          },
          rate_limited: {
            title: 'Spotify API rate limited',
            hint: 'Too many requests to Spotify. Wait a moment before retrying.',
            primary: 'Retry',
            retry: true,
          },
          identity_key_lost: {
            title: 'Identity key missing',
            hint: 'This browser’s signing key is missing. Open Settings → Spotify for recovery instructions.',
            primary: 'Open Spotify Settings',
            openSettings: true,
          },
        };
        const meta = stateMap[authInfo.state] || {
          title: 'Spotify account not connected',
          hint: authInfo.error || 'Authorize your Spotify account to control playback on an existing Spotify device (desktop, web, or mobile). SmartTabs does not stream audio.',
          primary: 'Connect Spotify',
          openSettings: false,
        };
        const acts = [];
        if (meta.openSettings) {
          acts.push(makeBtn(meta.primary, 'spw-btn spw-btn-primary', openSpotifySettings));
        } else if (meta.retry) {
          acts.push(makeBtn(meta.primary, 'spw-btn spw-btn-primary', () => refreshAll(true)));
          acts.push(makeBtn('Settings', 'spw-btn', openSpotifySettings));
        } else {
          acts.push(makeBtn(meta.primary, 'spw-btn spw-btn-primary', async () => {
            try {
              await connectSpotify();
              await refreshAll(true);
            } catch (e) {
              pane.replaceChildren(makeEmpty('Connection failed', e?.message || 'Could not connect to Spotify.', acts));
            }
          }));
          acts.push(makeBtn('Settings', 'spw-btn', openSpotifySettings));
        }
        pane.replaceChildren(makeEmpty(meta.title, meta.hint, acts));
      }

      function renderError(err, retryFn) {
        const isReconnect = err?.code === 'reconnect_required' || err?.code === 'not_connected';
        const isNotCfg = err?.code === 'not_configured';
        const acts = [];
        if (isNotCfg || isReconnect) {
          acts.push(makeBtn(isNotCfg ? 'Open Settings' : 'Reconnect', 'spw-btn spw-btn-primary', async () => {
            if (isNotCfg) return openSpotifySettings();
            try {
              await connectSpotify();
              await refreshAll(true);
            } catch { openSpotifySettings(); }
          }));
        } else if (retryFn) {
          acts.push(makeBtn('Retry', 'spw-btn spw-btn-primary', retryFn));
        }
        if (err?.code === 'no_active_device' || err?.code === 'premium_required') {
          acts.push(makeLink(SPOTIFY_OPEN_URL, 'spw-btn', 'Open Spotify', [document.createTextNode('Open Spotify')]));
        }
        const titles = {
          premium_required: 'Premium required for playback',
          no_active_device: 'No active Spotify device',
          rate_limited: 'Rate limited',
          forbidden: 'Access forbidden',
          reconnect_required: 'Session expired',
          identity_key_lost: 'Identity key missing',
          upstream_error: 'Spotify unavailable',
          retry_later: 'Updating session…',
          not_configured: 'Backend URL missing',
        };
        pane.replaceChildren(makeEmpty(titles[err?.code] || 'Spotify unavailable', err?.message || 'Please try again.', acts));
      }

      async function runPlaybackCmd(fn, label) {
        if (cmdBusy) return;
        cmdBusy = true;
        pane.querySelectorAll('.spw-ctrl').forEach((b) => { b.disabled = true; });
        try {
          await fn();
          announce(label);
          setTimeout(() => { if (isAlive() && activeTab === 'now') loadNowPlaying(true, { silent: true }); }, 420);
        } catch (err) {
          if (err?.code === 'premium_required' || err?.code === 'no_active_device' || err?.code === 'forbidden' || err?.code === 'reconnect_required') {
            renderError(err, () => loadNowPlaying(true));
          } else {
            const note = pane.querySelector('.spw-cmd-msg');
            if (note) { note.textContent = err?.message || 'Command failed'; note.hidden = false; }
          }
          announce(err?.message || 'Playback command failed');
        } finally {
          cmdBusy = false;
          pane.querySelectorAll('.spw-ctrl').forEach((b) => { b.disabled = false; });
        }
      }

      async function loadNowPlaying(force = false, { silent = false } = {}) {
        if (!silent) {
          const sk = el('div', 'spw-now spw-now-skel');
          sk.append(el('div', 'spw-skel spw-skel-cover'), el('div', 'spw-skel-lines'));
          sk.lastChild.append(el('div', 'spw-skel spw-skel-l1'), el('div', 'spw-skel spw-skel-l2'), el('div', 'spw-skel spw-skel-l2'));
          pane.replaceChildren(sk);
        }
        try {
          const pb = await getPlaybackState({ force });
          if (!isAlive() || activeTab !== 'now') return;
          lastPlayback = pb;
          if (!pb) {
            devBadge.hidden = true;
            pane.replaceChildren(makeEmpty(
              'Nothing playing',
              'Start Spotify on desktop, web, or mobile to view and control playback here.',
              [
                makeLink(SPOTIFY_OPEN_URL, 'spw-btn spw-btn-primary', 'Open Spotify', [document.createTextNode('Open Spotify')]),
                makeBtn('Refresh', 'spw-btn', () => loadNowPlaying(true)),
              ]
            ));
            return;
          }
          if (pb.device?.name) {
            devBadge.hidden = false;
            devBadge.textContent = pb.device.name;
            devBadge.title = `Controlling Spotify Connect device: ${pb.device.name}${pb.device.type ? ` (${pb.device.type})` : ''}`;
          } else {
            devBadge.hidden = true;
          }

          const card = el('div', 'spw-now');
          const artLink = makeLink(pb.track.url, 'spw-cover-link', `Open ${pb.track.name} in Spotify`, [makeArt(pb.track.image, 'spw-cover')]);
          const meta = el('div', 'spw-now-meta');
          const titleLink = makeLink(pb.track.url, 'spw-track-title', pb.track.name, [document.createTextNode(pb.track.name)]);
          const sub = el('div', 'spw-track-sub', [pb.track.artists, pb.track.album].filter(Boolean).join(' · '));
          const status = el('div', 'spw-play-status', pb.isPlaying
            ? `Playing on ${pb.device?.name || 'Spotify Connect'}`
            : `Paused on ${pb.device?.name || 'Spotify Connect'}`);

          const ctrls = el('div', 'spw-ctrls');
          const prevB = el('button', 'spw-ctrl');
          prevB.type = 'button'; prevB.innerHTML = I_PREV; prevB.setAttribute('aria-label', 'Previous track');
          prevB.addEventListener('click', () => runPlaybackCmd(() => previousTrack(), 'Previous track'));

          const playB = el('button', 'spw-ctrl spw-ctrl-main');
          playB.type = 'button';
          playB.innerHTML = pb.isPlaying ? I_PAUSE : I_PLAY;
          playB.setAttribute('aria-label', pb.isPlaying ? 'Pause' : 'Play');
          playB.addEventListener('click', () => runPlaybackCmd(() => (pb.isPlaying ? pausePlayback() : playPlayback()), pb.isPlaying ? 'Paused' : 'Playing'));

          const nextB = el('button', 'spw-ctrl');
          nextB.type = 'button'; nextB.innerHTML = I_NEXT; nextB.setAttribute('aria-label', 'Next track');
          nextB.addEventListener('click', () => runPlaybackCmd(() => nextTrack(), 'Next track'));

          ctrls.append(prevB, playB, nextB);

          if (pb.device?.volumePercent != null) {
            const volWrap = el('label', 'spw-vol');
            volWrap.innerHTML = I_VOL;
            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = '0';
            slider.max = '100';
            slider.value = String(pb.device.volumePercent);
            slider.setAttribute('aria-label', 'Spotify device volume');
            slider.addEventListener('input', () => {
              clearTimeout(volTimer);
              volTimer = setTimeout(() => runPlaybackCmd(() => setVolume(slider.value), `Volume ${slider.value}%`), VOL_DEBOUNCE_MS);
            });
            volWrap.append(slider);
            ctrls.append(volWrap);
          }

          const cmdMsg = el('div', 'spw-cmd-msg');
          cmdMsg.hidden = true;
          meta.append(titleLink, sub, status, ctrls, cmdMsg);

          const prog = el('div', 'spw-prog');
          const curT = el('span', 'spw-time-cur', fmtMs(pb.progressMs));
          const bar = el('div', 'spw-prog-bar');
          const fill = el('span', 'spw-prog-fill');
          fill.style.width = pb.durationMs > 0 ? `${Math.min(100, (pb.progressMs / pb.durationMs) * 100).toFixed(1)}%` : '0%';
          bar.append(fill);
          const durT = el('span', 'spw-time-dur', fmtMs(pb.durationMs));
          prog.append(curT, bar, durT);

          card.append(artLink, meta, prog);
          pane.replaceChildren(card);
        } catch (err) {
          if (!isAlive() || activeTab !== 'now') return;
          if (!silent) renderError(err, () => loadNowPlaying(true));
        }
      }

      function renderMediaList(items, { emptyTitle, emptyHint, subtitleFn, metaFn }) {
        if (!items.length) {
          pane.replaceChildren(makeEmpty(emptyTitle, emptyHint));
          return;
        }
        const ul = el('ul', 'spw-list');
        for (const it of items) {
          const li = el('li');
          const link = makeLink(it.url, 'spw-item', `${it.name} — open in Spotify`);
          const text = el('div', 'spw-item-text');
          text.append(el('div', 'spw-item-title', it.name));
          const s = subtitleFn(it);
          if (s) text.append(el('div', 'spw-item-sub', s));
          link.append(makeArt(it.image, 'spw-item-art'), text);
          const m = metaFn ? metaFn(it) : '';
          if (m) link.append(el('span', 'spw-item-meta', m));
          li.append(link);
          ul.append(li);
        }
        pane.replaceChildren(ul);
      }

      async function loadRecent(force = false) {
        pane.replaceChildren(makeSkeletonList(4));
        try {
          const items = await getRecentlyPlayed({ limit: 15, force });
          if (!isAlive() || activeTab !== 'recent') return;
          renderMediaList(items, {
            emptyTitle: 'No recently played tracks',
            emptyHint: 'Play music on Spotify and refresh to see recent tracks.',
            subtitleFn: (it) => [it.artists, it.album].filter(Boolean).join(' · '),
            metaFn: (it) => timeAgo(it.playedAt),
          });
        } catch (err) {
          if (!isAlive() || activeTab !== 'recent') return;
          renderError(err, () => loadRecent(true));
        }
      }

      async function loadLibrary(force = false) {
        const subTabs = el('div', 'spw-subtabs');
        for (const [id, label] of [['playlists', 'Playlists'], ['tracks', 'Tracks'], ['albums', 'Albums']]) {
          const b = el('button', 'spw-subtab', label);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(libTab === id));
          b.addEventListener('click', () => { libTab = id; loadLibrary(false); });
          subTabs.append(b);
        }
        const listSlot = el('div', 'spw-lib-slot');
        listSlot.append(makeSkeletonList(3));
        pane.replaceChildren(subTabs, listSlot);

        try {
          let data;
          if (libTab === 'playlists') data = await getPlaylists({ limit: 20, force });
          else if (libTab === 'tracks') data = await getSavedTracks({ limit: 20, force });
          else data = await getSavedAlbums({ limit: 20, force });
          if (!isAlive() || activeTab !== 'library') return;

          const items = data.items || [];
          if (!items.length) {
            listSlot.replaceChildren(makeEmpty(`No saved ${libTab}`, `Your Spotify ${libTab} list is empty.`));
            return;
          }
          const ul = el('ul', 'spw-list');
          for (const it of items) {
            const li = el('li');
            const link = makeLink(it.url, 'spw-item', `${it.name} — open in Spotify`);
            const text = el('div', 'spw-item-text');
            text.append(el('div', 'spw-item-title', it.name));
            const sub = libTab === 'playlists' ? it.owner : (libTab === 'tracks' ? [it.artists, it.album].filter(Boolean).join(' · ') : it.artists);
            if (sub) text.append(el('div', 'spw-item-sub', sub));
            link.append(makeArt(it.image, 'spw-item-art'), text);
            const count = libTab === 'playlists' && it.trackCount != null ? `${it.trackCount}` : (libTab === 'albums' && it.totalTracks != null ? `${it.totalTracks}` : '');
            if (count) link.append(el('span', 'spw-item-meta', count));
            li.append(link);
            ul.append(li);
          }
          listSlot.replaceChildren(ul);
        } catch (err) {
          if (!isAlive() || activeTab !== 'library') return;
          renderError(err, () => loadLibrary(true));
        }
      }

      function renderSearchView() {
        const form = el('form', 'spw-search-form');
        const input = document.createElement('input');
        input.type = 'search';
        input.className = 'spw-search-in';
        input.placeholder = 'Search Spotify (max 10)…';
        input.maxLength = 100;
        input.value = searchQuery;
        input.setAttribute('aria-label', 'Search Spotify');

        const sel = document.createElement('select');
        sel.className = 'spw-search-type';
        sel.setAttribute('aria-label', 'Search type');
        for (const [val, label] of [['track', 'Tracks'], ['artist', 'Artists'], ['album', 'Albums'], ['playlist', 'Playlists']]) {
          const opt = document.createElement('option');
          opt.value = val; opt.textContent = label;
          sel.append(opt);
        }
        sel.value = searchType;

        const resBox = el('div', 'spw-search-res');
        form.append(input, sel);
        pane.replaceChildren(form, resBox);

        const execSearch = async (force = false) => {
          const q = input.value.trim();
          searchQuery = q;
          if (!q) {
            resBox.replaceChildren(makeEmpty('Search Spotify', 'Find tracks, artists, albums or playlists (up to 10 results per search).'));
            return;
          }
          const mySeq = ++searchSeq;
          resBox.replaceChildren(makeSkeletonList(3));
          try {
            const res = await searchSpotify(q, searchType, { force });
            if (!isAlive() || mySeq !== searchSeq || activeTab !== 'search') return;
            if (!res.items.length) {
              resBox.replaceChildren(makeEmpty('No results', `No ${searchType}s matched “${q}”.`));
              return;
            }
            const ul = el('ul', 'spw-list');
            for (const it of res.items) {
              const li = el('li');
              const link = makeLink(it.url, 'spw-item', `${it.name} — open in Spotify`);
              const text = el('div', 'spw-item-text');
              text.append(el('div', 'spw-item-title', it.name));
              const sub = res.type === 'track' ? [it.artists, it.album].filter(Boolean).join(' · ')
                : res.type === 'playlist' ? it.owner
                  : res.type === 'album' ? it.artists
                    : (it.genres || []).join(', ');
              if (sub) text.append(el('div', 'spw-item-sub', sub));
              link.append(makeArt(it.image, 'spw-item-art'), text);
              li.append(link);
              ul.append(li);
            }
            resBox.replaceChildren(ul);
          } catch (err) {
            if (!isAlive() || mySeq !== searchSeq || activeTab !== 'search') return;
            resBox.replaceChildren(makeEmpty('Search failed', err?.message || 'Please retry.', [makeBtn('Retry', 'spw-btn spw-btn-primary', () => execSearch(true))]));
          }
        };

        input.addEventListener('input', () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => execSearch(false), SEARCH_DEBOUNCE_MS);
        });
        sel.addEventListener('change', () => {
          searchType = sel.value;
          clearTimeout(searchTimer);
          execSearch(false);
        });
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          clearTimeout(searchTimer);
          execSearch(true);
        });

        execSearch(false);
      }

      function loadActiveTab(force = false) {
        if (activeTab === 'now') return loadNowPlaying(force);
        if (activeTab === 'recent') return loadRecent(force);
        if (activeTab === 'library') return loadLibrary(force);
        renderSearchView();
      }

      async function refreshAll(force = false) {
        authInfo = await getSpotifyConnectionInfo();
        if (!isAlive()) return;
        if (authInfo.state !== 'connected') {
          stopTimers();
          renderDisconnected();
          return;
        }
        tabsEl.hidden = false;
        renderTabs();
        syncPolling();
        loadActiveTab(force);
      }

      refBtn.addEventListener('click', () => {
        refBtn.classList.add('spin');
        setTimeout(() => refBtn.classList.remove('spin'), 450);
        refreshAll(true);
      });

      const onVis = () => {
        if (!isAlive()) return;
        if (document.hidden) stopTimers();
        else {
          syncPolling();
          if (activeTab === 'now' && authInfo.state === 'connected') {
            loadNowPlaying(false, { silent: true });
          }
        }
      };
      document.addEventListener('visibilitychange', onVis);

      const unsubAuth = onSpotifyAuthChange(() => {
        if (isAlive()) refreshAll(false);
      });

      renderTabs();
      refreshAll(false);
    },
  },
};
