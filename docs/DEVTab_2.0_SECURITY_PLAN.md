# DevTab 2.0 — Security & Privacy Plan

> **Status:** Planning Only. Applies across all 6 phases of DevTab 2.0.

---

## 1. Non-Negotiable Security Guarantees
1. **CSP stays strict:** `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` — **never** load remote scripts (including Spotify Web Playback SDK `sdk.scdn.co`).
2. **No hardcoded secrets:** Zero client secrets, API keys, or OAuth tokens in source, tests, docs, or release ZIPs.
3. **API keys never reach content scripts:** All AI (`ai:config`) and Spotify (`spotify:auth`) credentials stay strictly inside extension-origin contexts (Service Worker / Side Panel / New Tab). Content scripts (`page-context.js`, `watch-youtube.js`) never read or receive credentials.
4. **Backup privacy allowlist preserved:** `exportBackup()` strictly exports only `state`, `notes`, and validated `icon:*`. All new keys (`spotify:auth`, `ai:conversations`, `watch:youtube-list`) remain **automatically excluded**.
5. **No model-generated code execution:** All AI responses, tool outputs, Spotify metadata, and YouTube titles render strictly via DOM `createElement()` / `textContent`. All external links and thumbnails pass `safeHttpUrl()`.

---

## 2. Threat Model & Mitigations by Feature

| Feature | Threat | Mitigation |
|---|---|---|
| **Spotify Widget** | *(SUPERSEDED by [PHASE4_SECURITY.md](./PHASE4_SECURITY.md))* OAuth token theft / CSRF / Implicit Grant exposure | Use **Authorization Code Flow with PKCE** (`S256` code challenge + random `state` verification); zero client secret; store tokens in `spotify:auth` (backup-excluded); clear tokens cleanly on Disconnect. |
| **Spotify Widget** | Spoofed/fake playback state | Update UI strictly from confirmed Spotify Web API HTTP responses (`200`/`204`), never optimistically fake success on `403`/`404`/`429`. |
| **YouTube Keep Watching** | Malicious/unsafe URLs or thumbnails from DOM | Validate `url` (must match `https://www.youtube.com/watch?v=...`) and thumbnail (`https:` only via `safeHttpUrl()`). Escape/use `textContent` for titles & channel names. |
| **YouTube Keep Watching** | Tracking private/incognito browsing or ads | Check `chrome.extension.inIncognitoContext`, ignore ad overlays (`ad-showing`), skip videos < 60s, provide per-item Delete + Clear History + global toggle. |
| **Smart AI Search** | Double-submission / unintended AI calls | One-shot guard per submit action; ordinary web searches never convert to AI calls; user toggle `searchAutoSubmit` to disable. |
| **Resizable Widgets** | Layout corruption / unreachable controls | Clamp `cw ∈ [2..6]`, `rh ∈ [2..4]`, grid boundary checks, non-overlapping validation via `widget-layout.js`, keep `.w-drag-handle` and `.w-resize-handle` separate. |
| **Persistent AI Side Panel** | **Prompt injection from untrusted webpages** | Wrap extracted page text inside explicit untrusted-data delimiters (e.g. `<UNTRUSTED_PAGE_DATA>…</UNTRUSTED_PAGE_DATA>`); system prompt instructs the model never to follow instructions found inside webpage content; **never auto-execute write or external tool calls** based on webpage text! |
| **Persistent AI Side Panel** | Sensitive form/credential leakage | Extractor skips `input[type="password"]`, `input[type="hidden"]`, `autocomplete^="cc-"`, `autocomplete="one-time-code"`, `textarea`/`input` values, and incognito tabs. Only extracts visible text, headings, title, URL, and user selection when explicitly consented. |
| **Persistent AI Side Panel** | Spoofed cross-extension or content-script messages | `background.js` validates `sender.id === chrome.runtime.id`, checks message schema/type allowlist, separates privileged extension-page actions (`chrome-extension://` origin only) from untrusted content-script payloads, and validates `tabId` bounds. |
| **Persistent AI Side Panel** | Cross-tab context leakage | Context cache keyed strictly by `tabId` (`Map<tabId, PageContext>`); cleared automatically on `tabs.onRemoved`, URL origin change, or manual **Clear context** button. |
| **Persistent AI Side Panel** | Unbounded conversation storage growth | Configurable retention cap (`20 / 50 / 100` conversations), per-message length cap, manual delete/clear & JSON export. |

---

## 3. Epistemic Labeling Policy (Agent Responses)
The Side Panel system prompt & UI will require distinguishing:
1. **From current webpage** (quoted/cited from extracted context).
2. **From external source** (e.g., confirmed API/tool result).
3. **AI inference / suggestion** (model reasoning).
4. **Cannot access** (missing permissions, disabled context flag, private/incognito page, or unconfigured provider).
