# DevTab 2.0 — Architecture Document

> **Status:** Planning Only (No source code modified). **Base release:** `DevTab 1.0.1-rc1` (`main` at `9c8de2b`).
> **Branch isolation requirement:** Before implementing Phase 1 of DevTab 2.0, create a dedicated branch (`git checkout -b devtab-2.0`) so `1.0.1-rc1` (`main`) stays completely untouched.

---

## 1. Current Repository Baseline (Verified Against Source)

| Subsystem | Current Files | Current Architecture & Findings |
|---|---|---|
| **Manifest & CSP** | `manifest.json` | MV3, version `1.0.1`, `6` permissions (`storage`, `unlimitedStorage`, `favicon`, `geolocation`, `identity`, `declarativeNetRequestWithHostAccess`), `host_permissions: ["<all_urls>"]`, CSP: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`. **No `sidePanel`, `activeTab`, `tabs`, or `scripting` permissions.** |
| **Background SW** | `js/background.js` (47 lines) | Classic MV3 service worker handling **only** `gmail-slot` messages (with `sender.id === chrome.runtime.id && !sender.tab?.url?.startsWith('http')`) and DNR session rule removing `www-authenticate` on Gmail Atom feed. |
| **Widget Registry & Layout** | `js/widgets.js` (2,543 lines), `js/widget-layout.js` (146 lines), `js/projects-widget.js`, `js/widgets-more.js`, `js/team-widgets.js`, `js/google-widget.js` | **15 registered types** (14 original BetterTab + `projects` from Phase 4). Discrete sizes (`2x2`, `2x4`, `4x2`, `4x4`, legacy `6x4` mapped to `4x4`) styled via `.widget.size-*` CSS classes (`styles.css:1512-1516`). Hold-and-drag via `.w-drag-handle` + `planMove()` / `stepMove()`. **No corner resize handles yet.** |
| **Spotify Integration** | *(None — dock shortcut only)* | **Verified finding:** No Spotify widget, OAuth flow, or Web API code currently exists. Only dock URL shortcuts (`['Spotify', 'https://open.spotify.com/']`) exist in `app.js:297, 1203`. DevTab 2.0 Feature 1 will introduce a **new** `spotify` widget (`16`th type). |
| **Keep Watching** | `js/watch-core.js`, `js/watch-prime.js`, `js/watch-netflix.js`, `js/watch-hotstar.js`, `js/app.js:3075-3180`, `styles.css:637-735` | Shared `window.BetterTabWatch` tracker saves **one record per service** (`watch:prime`, `watch:netflix`, `watch:hotstar`). **Note:** `app.js:3524` explicitly runs `store.remove('watch:youtube');` on every `boot()`! Cards have a fixed `width: 330px` in a left-aligned horizontal flex row (`.continue-row`). |
| **Search & AI Routing** | `js/search.js`, `js/ai-router.js` | 15 search engines (including Claude, ChatGPT, Gemini w/ clipboard copy, Perplexity) + explicit slash commands (`/gpt`, `/claude`, `/gemini`, `/perplexity`/`/px`, `/gh`, `/yt`, `/g`, `/ai`, `/task`, `/tasks`, `/projects`). **No automatic query submission beyond target URL parameters.** |
| **AI Service, Context & UI** | `js/ai-service.js`, `js/ai-context.js`, `js/ai-assistant.js` | Provider-independent adapter (`openai`, `gemini`, `custom` HTTPS/loopback), opt-in context minimiser (4 flags, all default `false`), lazy-loaded slide-over drawer scoped strictly to `newtab.html` only. History stored as single flat array `ai:history` (max 40 msgs). **No Side Panel, no multi-conversation threads, no tool-calling loop, no webpage context extraction.** |
| **Storage & Backup** | `js/store.js`, `js/wallstore.js`, `js/app.js` (`exportBackup`/`checkBackup`) | `chrome.storage.local` keys: `state`, `notes`, `icon:*` (exported/imported via strict allowlist); device-local excluded keys: `custom:favicon`, `ai:config`, `ai:history`, `ghcache:*`, `gitlab:auth`, `jira:auth`, `pinterest:auth`, `gacc:*`, `wx:*`, `watch:*`, `broken:state`. IndexedDB `bettertab` v1 & `bettertab-updater` v1. Cache Storage `bettertab-engine-v2`. |

---

## 2. Target DevTab 2.0 Architecture

```mermaid
flowchart TB
  subgraph NewTab["newtab.html (Dashboard)"]
    KW["Adaptive Keep Watching\n(CSS Grid/Flex + ResizeObserver)"]
    WL["Resizable Widget Grid\n(colSpan/rowSpan + corner handles)"]
    SR["Smart AI Search Bar\n(URL params + safe submit strategy)"]
    SPW["New Spotify Widget\n(PKCE OAuth + Web API Connect)"]
  end

  subgraph Sites["Webpage Content Scripts"]
    WC["watch-core.js\n(Prime, Netflix, Hotstar + NEW watch-youtube.js)"]
    CTX["page-context.js (opt-in)\n(Title, URL, selection, headings, safe text)"]
  end

  subgraph Extension["Extension-Origin Core"]
    BG["background.js (MV3 SW)\n• Gmail slot proxy\n• Side Panel toggle\n• Validated message router\n• Tab-isolated context bridge"]
    SP["sidepanel.html / js/sidepanel.js\n• Persistent across browsing\n• Multi-conversation threads\n• Tool-based Agent loop\n• Explicit write confirmation"]
    AI["js/ai-service.js + js/ai-tools.js\n(API keys never leave extension origin)"]
  end

  subgraph Storage["chrome.storage.local & IDB"]
    ST["state (layouts, modes, widget spans)"]
    WCH["watch:* + watch:youtube-list"]
    AIS["ai:config + ai:conversations (backup-excluded)"]
    SPO["spotify:auth (PKCE tokens, backup-excluded)"]
  end

  WC --> WCH
  WCH --> KW
  CTX -->|"Validated msg (untrusted data)"| BG
  BG -->|"Tab-scoped context"| SP
  SP --> AI
  AI --> AIS
  SP -->|"Confirmed tool calls"| ST
  SPW --> SPO
  WL --> ST
```

---

## 3. Feature-Level Architectural Decisions

### 3.1 Adaptive Keep Watching Layout
- Replace fixed `330px` left-aligned flex strip with responsive centering container (`justify-content: center` when items fit; smooth horizontal scroll + edge fade masks when overflowing).
- Dynamic card widths via `clamp(240px, var(--wc-card-w), 360px)` driven by item count (`1`, `2`, `3`, `4+`) and container width measured via a dedicated `ResizeObserver` on `.continue-scroll`.
- Keep `dockTopWithoutWatch()` / `roomForWatch()` accurate so widget grid bottom boundary never overlaps Keep Watching cards.

### 3.2 Resizable Widgets
- Keep existing `w.size` (`2x2`, `2x4`, `4x2`, `4x4`) **100% readable** for backward compatibility.
- Add optional grid-unit overrides `w.cw` (columns: `2..6`, default from `CELLS[w.size][0]`) and `w.rh` (rows: `2..4`, default from `CELLS[w.size][1]`), applying inline CSS width/height expressions (`calc(cw * var(--wu) + (cw - 1) * var(--wg))`) and `data-cw`/`data-rh` container styling.
- Distinct corner `.w-resize-handle` (bottom-right, plus optional bottom-left on right-aligned cards) completely separate from `.w-drag-handle` and `.w-head`.
- Live collision validation using `widget-layout.js` (`fitsAt()` / `takenBy()`), clamping to usable viewport/grid bounds, per-mode isolation (`Chill` / `Work`), and keyboard Arrow-key resizing when handle is focused.

### 3.3 YouTube Keep Watching
- **Honest API reality:** Google/YouTube Data API v3 does **not** provide unauthorized or public access to a user's full account watch history. Therefore YouTube tracking uses a **local content script (`js/watch-youtube.js`)** reusing `window.BetterTabWatch` (`js/watch-core.js`) to track videos actually watched in Chrome.
- Remove `store.remove('watch:youtube');` from `js/app.js:3524`.
- Store recent YouTube history in **`watch:youtube-list`** (array, capped at `10` videos, deduplicated by video ID) plus keep `watch:youtube` updated with the most recent video.
- Support: thumbnail (`i.ytimg.com` validated via `safeHttpUrl()`), title, channel name, progress %, resume timestamp (`&t=<sec>s`), last-watched timestamp, individual item remove, **Clear YouTube history**, and graceful unavailable/private thumbnail fallback.
- Add `watchYouTube: true` toggle in `Settings → Keep watching` alongside Prime Video, Netflix, and JioHotstar.

### 3.4 Advanced Spotify Widget (New `spotify` Widget — 16th Type)
> **SUPERSEDED:** Direct extension-side PKCE OAuth and `spotify:auth` storage below are superseded by the hosted Vercel + Supabase architecture in [PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md](./PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md). Non-OAuth facts (Web Playback SDK exclusion, Spotify Connect model, tier limits) remain valid.
- **Honest 2025–2026 Spotify policy & MV3 reality:**
  - Spotify **deprecated Implicit Grant**; requires **Authorization Code Flow with PKCE** (`chrome.identity.launchWebAuthFlow` + HTTPS redirect URI — **no client secret required**).
  - Under Spotify's restructured **Personal Tier** (formerly Development Mode): developer app owner **must hold Spotify Premium**, max **5 authorized test users**, and playback endpoints require an **active Spotify Premium account + active Connect device**.
  - **Web Playback SDK (`https://sdk.scdn.co/spotify-player.js`) cannot run inside MV3 extension pages** without violating `script-src 'self'` CSP. DevTab will **not** weaken CSP; instead it controls playback via **Spotify Web API Connect endpoints** (`GET /me/player`, `PUT /me/player/play`, `PUT /me/player/pause`, `POST /me/player/next`, `POST /me/player/previous`, `PUT /me/player/seek`, `PUT /me/player/volume`, `GET /me/player/recently-played`, `GET /me/playlists`).
  - Free-tier / no-active-device accounts receive honest, graceful fallback (display current/recent tracks & playlists where permitted, open track in Spotify, **never simulate playback**).
  - Tokens stored under **`spotify:auth`** (excluded from `exportBackup()`), refreshed automatically via PKCE refresh token.

### 3.5 Smart AI Search Submission
- Build a **provider capability strategy table** inside `js/ai-router.js`:
  - **Perplexity** (`perplexity.ai/search?q=`): natively auto-submits via URL parameter.
  - **ChatGPT** (`chatgpt.com/?q=`): official URL parameter prefills prompt (optional user-configured `submit=true`? Fallback cleanly if site ignores it — **no brittle primary DOM selectors!**).
  - **Claude** (`claude.ai/new?q=`): prefill URL parameter; no documented auto-submit parameter → graceful prefill fallback with clear hint.
  - **Gemini** (`gemini.google.com/app`): no documented auto-submit parameter → copies query to clipboard + opens Gemini with clear notice.
  - **DevTab AI (`/ai`):** submits directly into DevTab's persistent Side Panel / AI Assistant with zero double-send (one-shot idempotency token).
- Add `Settings → Search → Auto-submit AI searches` (`searchAiAutoSubmit: true`, disableable) and strictly preserve normal web search & app launching.

### 3.6 Persistent Agentic AI Assistant (Highest Priority)
- **Chrome Side Panel API (`chrome.sidePanel`, Chrome 114+):** Requires adding `"sidePanel"` permission and `"side_panel": { "default_path": "sidepanel.html" }` in `manifest.json`.
- **Tab-isolated context sharing:**
  - Minimal-permission approach (pending user approval): `"activeTab"` + `"scripting"` for **explicit click-to-read** current page extraction (preferred privacy option), OR optional `"tabs"` for automatic tab-switch title/URL awareness.
  - Content extractor (`js/page-context.js`) skips all `input[type="password"]`, credit card/payment inputs (`autocomplete^="cc-"`), hidden inputs, and incognito tabs.
- **Persistent multi-conversation storage (`ai:conversations`):**
  - Separate from `state` and strictly excluded from `exportBackup()`.
  - Supports multiple threads, tab-scoped vs global threads, create, rename, delete, search, export JSON, timestamps, and configurable retention cap (`20 / 50 / 100` threads or manual clear).
- **Tool-based Agent architecture (`js/ai-tools.js`):**
  - Read-only local tools (auto-run with consent): `summarize_page`, `explain_selection`, `answer_from_page`, `extract_structured`, `search_tasks`, `search_projects`, `generate_plan`.
  - Write/external tools (**explicit confirmation card required**): `create_todo_task`, `create_note`, `search_web` (opens tab or calls configured search).
  - Strict epistemic labeling in responses: **From webpage** vs **From external source** vs **AI inference** vs **Cannot access**.
- **Existing `newtab.html` AI drawer** stays compatible and can share `ai-service.js` / `ai-conversations` / `ai-tools.js` (or offer an "Open in Side Panel" button!).
