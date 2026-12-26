# SmartTabs — Phase 4 Spotify Integration Implementation Plan

**Status:** Authoritative (supersedes all prior direct-extension PKCE / per-user Client ID Spotify plans and `docs/SPOTIFY_SETUP.md`).
**Current Implementation Status (Phase 4.4H.12):** Sub-phases `4.1`–`4.4` are implemented and covered by local mocked tests (`121` total: `115` pass, `0` fail, `6` skipped offline). Backend `smarttabs-auth` is initialized locally in Git (`main` @ `df1c151`, **not pushed**); disposable PG 18.3 concurrency tests (H.2.4/H.2.5), staging Supabase PostgREST HTTP tests (`6/6`, H.3B), and unauthenticated staging negative probes (H.4/H.5) passed. **Open gates:** `SEC-ROT-01` (HIGH, staging credential rotation), live authenticated Chrome E2E (`4.5` / `LIVE-CHROME` / `LIVE-SPOTIFY`), and Spotify Business Tier approval (`4.6` / `REL-01`). **Not production-ready.**
**Canonical Product Name:** SmartTabs (extension branch `devtab-2.0`; browser tab title stays `New Tab`).
**Hosting Model:** Single Vercel project (`smarttabs-auth`, separate Git repo) on Vercel's default stable domain (e.g., `https://<project>.vercel.app`), backed by Supabase PostgreSQL. Custom domains (`auth.smarttabs.app` / `api.smarttabs.app`) are a **future migration only**, not a prerequisite.

---

## 1. Architecture Summary

| Layer | Technology | Responsibility |
|---|---|---|
| Chrome Extension (`BetterTab/`) | MV3, Vanilla JS ES modules | Widget UI, Connect/Reconnect/Disconnect actions, opens hosted portal, polls pairing status, stores **only** SmartTabs session credential, calls SmartTabs backend API proxy |
| Hosted Portal (`smarttabs-auth/app/connect`) | Next.js (App Router) + TypeScript on Vercel | SmartTabs-branded Spotify connection page, official Spotify consent redirect, success/cancel/error states (never collects Spotify passwords) |
| Backend API (`smarttabs-auth/app/api/v1/spotify/*`) | Next.js Route Handlers / Vercel Functions | Server-side Authorization Code OAuth, extension pairing, AES-256-GCM token storage, single-flight token refresh, opaque hashed SmartTabs sessions, Spotify Web API proxy, rate limiting, structured logging |
| Database (`smarttabs-auth/migrations/`) | Supabase PostgreSQL (RLS enabled) | `spotify_connections`, `extension_sessions`, `oauth_transactions`, `spotify_api_cache` — accessed **strictly server-side** via service-role key |

### What Is Explicitly Out of Scope
- Per-user Spotify Developer apps, Client ID inputs, Client Secret inputs, or redirect URI inputs inside the extension.
- Direct Spotify OAuth (PKCE) or direct `api.spotify.com` calls from extension JavaScript.
- Storing Spotify access tokens, Spotify refresh tokens, Client Secret, encryption keys, or Supabase service-role credentials in Chrome storage or extension bundles.
- Spotify Web Playback SDK (would violate MV3 strict CSP `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` and turn SmartTabs into a streaming player). Controls operate on an **existing Spotify Connect device** (Desktop, Web Player, or Mobile).
- Playlist/library write scopes (`playlist-modify-*`, `user-library-modify`).
- Separate SmartTabs user account system or social features.
- Reintroducing YouTube Keep Watching (discontinued in Phase 3).

---

## 2. Preserved Verified Spotify Policy & API Facts (Dec 2026)

1. **Access Tiers (release gate):**
   - **Personal Tier (Development Mode):** Hobby, learning, and personal use. App owner requires **Spotify Premium**; limited to **app owner + up to 5 additional allowlisted users** (`6` total). Enforced on **API calls**, not only login (unlisted accounts receive `403`). One Personal Tier Client ID per developer.
   - **Business Tier (formerly Extended Quota):** Required for public end-user integrations. Requires a legally registered business entity, KYB verification, and manual Spotify review. The prior 250,000 MAU barrier has been removed.
   - **Partner Tier:** Strategic integrations built directly with Spotify.
   - **Updated Developer Terms date:** Existing developers are subject to Spotify's updated Developer Terms and Policy effective **January 7, 2027** — review before public launch.
   - **Hosted OAuth does NOT bypass tier limits.** Public availability remains gated until Business Tier approval is granted.
2. **Search Cap:** `GET /v1/search` is capped at **`limit=10` per type** (`track`, `artist`, `album`, `playlist`).
3. **Playback Controls:** Require **Spotify Premium** and an **active Spotify Connect device**. Free accounts or idle devices receive honest fallback states (`PREMIUM_REQUIRED` / `NO_ACTIVE_DEVICE`), never simulated playback.
4. **Library Read Endpoints:** `GET /v1/me/tracks` and `GET /v1/me/albums` remain active for reading with `user-library-read`. Write/contains endpoints moved to `/v1/me/library` and are not requested in Phase 4.
5. **Least-Privilege Scopes:**
   - `user-read-private` (profile display name & product tier)
   - `user-read-playback-state` (Now Playing & active Connect device)
   - `user-modify-playback-state` (Play/Pause/Next/Previous/Volume on existing device)
   - `user-read-recently-played` (Recently Played)
   - `playlist-read-private` (user playlists)
   - `user-library-read` (saved tracks & albums)
   - *(Optional only if genuinely needed: `user-read-email` — not requested by default.)*
6. **Common Spotify Troubleshooting Notes (preserved from retired `SPOTIFY_SETUP.md`):**
   - `403 Forbidden`: Check allowlist (Personal Tier), missing scope, or Business Tier status.
   - `404 NO_ACTIVE_DEVICE`: User must open Spotify on desktop, web, or phone and start playback once so a Connect device registers.
   - `403 PREMIUM_REQUIRED`: Free-tier accounts can browse read-only endpoints (where allowed) and open links in Spotify, but playback commands require Premium.
   - `429 Too Many Requests`: Respect `Retry-After` header and pause outbound calls during cooldown; never retry aggressively.
   - Exact HTTPS redirect URI matching is strictly enforced by Spotify.

---

## 3. Sub-Phase Plan (Phase 4.1 – 4.6)

| Sub-phase | Name | Scope & Exit Criteria |
|---|---|---|
| **4.1** | Architecture Reset, Repository Audit & Backend Foundation | Supersede old direct-extension docs; delete obsolete `docs/SPOTIFY_SETUP.md`; create separate `smarttabs-auth` Git repo with Next.js + TypeScript, env validation, server-only Supabase client, SQL migration (`001_spotify_init.sql` + RLS), crypto/hash helpers, structured logger, rate limiter, error envelope, health endpoint, and architecture/security docs. No OAuth routes yet. |
| **4.2** | Vercel Hosted Spotify OAuth & Secure Extension Pairing | Implement `POST /api/v1/spotify/connect`, `/connect` hosted portal, `GET /api/v1/spotify/callback`, and `GET /api/v1/spotify/connect/status`. Validate state/expiry/single-use/pairing secret hash. Verify **real** end-to-end OAuth flow on Vercel default production URL + cancel, invalid state, expired, and replay tests. |
| **4.3** | Secure Token Management & Spotify API Proxy | Implement AES-256-GCM token persistence w/ key version, centralized single-flight refresh, opaque hashed SmartTabs sessions (rotation + revocation), centralized Spotify client/cache/error normalizer, and all `/api/v1/spotify/*` routes (`me`, `player`, `play`, `pause`, `next`, `previous`, `volume`, `recently-played`, `playlists`, `library`, `search`, `session/refresh`, `disconnect`). Cross-user isolation tests pass. |
| **4.4** | SmartTabs Spotify Widget Integration | Replace `js/spotify-api.js` with thin backend proxy client (zero Spotify tokens in Chrome). Refactor `js/spotify-widget.js` & `js/app.js` Settings panel to remove Client ID / Redirect URI inputs and wire Connect/Reconnect/Disconnect to hosted portal + pairing poll. Preserve `.spw-*` styles, `2×2`–`6×6` resizing, Chill/Work isolation, drag-and-drop, responsive reflow, themes, 90% scale, and strict backup allowlist. |
| **4.5** | Security, Reliability & Full Integration QA | Auth replay/substitution/mismatch tests; token-leakage audit across Chrome storage, messages, URLs, logs, backups, bundles; API mocks + controlled live tests; reliability matrix (401/403/429/5xx, backend/Supabase down, restarts); responsive UI matrix (`320px`–`1920px`). |
| **4.6** | Spotify Approval Readiness & Public Release Preparation | Business Tier application package (description, screenshots, OAuth journey, scopes, data flow, retention/deletion, Privacy Policy, ToS, support contact); production Vercel + Supabase + redirect URI checklist; monitoring; public release gate remains closed until approval is confirmed. |

---

## 4. Extension Files Lifecycle

| File | Plan |
|---|---|
| `docs/SPOTIFY_SETUP.md` | **Deleted in Phase 4.1** after preserving technical facts above |
| `js/install-identity.js` | **Added in Phase 4.4A/4.4B** — non-extractable ECDSA P-256 identity in IndexedDB + PoP v3 signing |
| `js/spotify-api.js` | **Replaced in Phase 4.4D** with hosted proxy client; hardened in 4.4D.2 (`QA-01`), 4.4F (`E-10`), 4.4G (`F1-04`), and 4.4H.11 (`EXT-AUD-01`) |
| `js/spotify-widget.js` | **Refactored in Phase 4.4D** for hosted proxy + cleaned in 4.4H.12 (`EXT-AUD-03`: removed stale `Client ID missing`, dead `token_expired`, and `Personal Tier` copy) |
| `js/widgets.js`, `js/widget-layout.js` | **Retained** (existing `spotify` registration & `2×2`–`6×6` constraints) |
| `devtab.css` (`.spw-*`, `.sps-*`) | **Retained**; stale `.sps-pill` selectors removed and `connecting`/`identity_key_lost` styled in 4.4H.12 (`EXT-AUD-04`) |
| `js/app.js` (Spotify settings + exports) | **Wired in Phase 4.4D** to hosted Connect/Reconnect/Disconnect; shared safe-export allowlist (`buildSafeExportData`) added for `exportBackup()` and `showRecovery()` in 4.4H.11 (`EXT-AUD-02`) |
| `manifest.json` (`identity` permission) | **Retained** — actively used by `js/pinterest.js` |

---

## 5. Companion Documents
- [PHASE4_BACKEND_SETUP.md](./PHASE4_BACKEND_SETUP.md) — Vercel + Supabase + env vars + Spotify Dashboard setup
- [PHASE4_OAUTH_FLOW.md](./PHASE4_OAUTH_FLOW.md) — Hosted Authorization Code flow & secure extension pairing
- [PHASE4_SECURITY.md](./PHASE4_SECURITY.md) — Threat model, encryption, session design, ownership checks & API contract
