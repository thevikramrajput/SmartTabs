# DevTab — Security Audit Report (Phase 7)

**Date:** 2026-12-19 | **Scope:** All 37 JS modules, `manifest.json`, `newtab.html`, `engine.html`, CSS, storage & backup logic.

---

## 1. Static Scan Summary

| Check | Result | Notes |
|---|---|---|
| `eval()` / `new Function()` | **0 hits** | Clean |
| `outerHTML` | **0 hits** | Clean |
| Hardcoded API keys / tokens (`sk-`, `AIza`, `ghp_`, `glpat-`) | **0 hits** | Clean |
| `console.log` / `warn` / `error` / `info` | **0 hits** | Only `console.debug` in `quiet-errors.js` |
| `window.postMessage` | **1 hit** | Strictly scoped to `location.origin` (`engine.js:36`) |
| `insertAdjacentHTML` | **2 hits** | Both static constants only (`widgets.js:668, 1163`) |
| `innerHTML` with template interpolation | **29 hits** | Reviewed: static SVGs/markup constants or escaped via `esc()`; dynamic text assigned via `textContent` |
| Raw `localStorage` | **1 module** | Fallback inside `store.js` + one-time legacy `removeItem('gh:...')` cleanup in `widgets-more.js` |

---

## 2. Manifest, Permissions & CSP Review

- **CSP:** `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` — no `unsafe-inline`, no `unsafe-eval`, no remote scripts. `'wasm-unsafe-eval'` is strictly required by ONNX Runtime Web (`vendor/ort/ort-wasm-simd-threaded.wasm`).
- **Permissions (`6`):** `storage`, `unlimitedStorage`, `favicon`, `geolocation`, `identity`, `declarativeNetRequestWithHostAccess` — all inherited from upstream BetterTab and actively used. **Zero new permissions added** across Phases 1–7.
- **`host_permissions: ["<all_urls>"]`:** **Medium (CWS review risk).** Required currently by automatic app-icon discovery (`icons.js`), user-supplied ICS calendar feeds, and self-hosted GitLab/Jira servers. *Recommendation before Chrome Web Store submission:* migrate arbitrary site fetches to optional host permissions requested at runtime.

---

## 3. Findings & Status

| Severity | Finding | Status |
|---|---|---|
| **Critical** | None discovered | — |
| **High** | Agenda ICS `ev.url` accepted arbitrary URL schemes | **Fixed (Phase 3)** — `safeHttpUrl()` |
| **High** | GitHub widget interpolated scraped `x.date` into `innerHTML` | **Fixed (Phase 4)** — DOM `createElement` + `safeGhDate()` |
| **High** | Upstream BetterTab updater could check/pull wrong repo | **Fixed (Phase 1)** — `UPDATES_CONFIGURED = false` |
| **High** | `exportBackup()` leaked `wx:coords`, `wx:cache`, `watch:*` | **Fixed (Phase 1)** — strict allowlist |
| **Medium** | Pinterest RSS `p.link` / `p.img` lacked `safeHttpUrl()` check & `noopener noreferrer` | **Fixed (Phase 7)** — `js/widgets.js:888-902` |
| **Medium** | GitLab `glProject()` unescaped host regex & missing URL checks | **Fixed (Phase 4)** — `escapeRegExp()` + `safeHttpUrl()` |
| **Medium** | Plaintext tokens in `chrome.storage.local` (`gitlab:auth`, `jira:auth`, `pinterest:auth`, `ai:config`) | **Documented & Mitigated** — excluded from backups; backend proxy architecture documented in `docs/AI_PRIVACY_AND_SECURITY.md` |
| **Medium** | Broad `<all_urls>` host permission | **Documented** — required by icon discovery & self-hosted instances |
| **Low** | Static `.woff2` unused font files (~122 KB) in source tree | **Excluded from release ZIP** (preserved in source) |
| **Informational** | `chrome.storage.local` fallback to `localStorage` in `store.js` when run outside extension context | Expected for non-extension test environments |

**Conclusion:** **0 unresolved Critical or High security issues.**
