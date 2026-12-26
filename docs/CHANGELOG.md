# Changelog

## Phase 5 — Final Polish, Full-Extension Regression QA, Docs Sync & Packaging Prep (2026-12-27)

### Polished
- **First-run AI onboarding (`sidepanel.html`, `sidepanel.js`, `app.js`):** Added `#emptySetupCard` with a 2-line setup guide (Gemini, OpenRouter, Ollama, LM Studio, Custom OpenAI-compatible URL) and a 1-click **Open Settings → AI** CTA that focuses an existing `newtab.html` tab navigated to `#settings-ai` (added `hashchange` listener in `app.js`).
- **Side Panel Light & Dark themes (`sidepanel.css`, `sidepanel.js`):** Deduplicated Phase 4.5E CSS rules, added full `:root[data-theme="light"]` tokens synced live with `chrome.storage.local['state'].settings`, verified zero horizontal overflow across `360px`, `380px`, and `520px` in both themes, and added `:focus-visible` outlines.
- **Safety polish (`app.js`, `sidepanel.js`):** Escaped provider IDs/labels with full HTML entity escaping inside `renderAiProviderSettings()` and defaulted Clear-confirmation modal focus to **Cancel** (`confirmCancel`).
- **Repeatable packager (`scripts/pack-smarttabs.mjs`):** Added clean Chrome Web Store packager script (excludes `.git/`, `docs/`, `.gitignore`, logs, envs, tests, and archives) and produced preview archive `dist/SmartTabs-1.0.1-rc2-preview.zip` (`105` files, `61` JS, `manifest.json` at root, `0` junk entries).
- **Documentation & sign-off runbook:** Synced `README.md`, `docs/AI_PROVIDER_SETUP.md`, `docs/AI_PRIVACY_AND_SECURITY.md`, `docs/CHANGELOG.md`, `docs/RELEASE_CHECKLIST.md`, and added root `FINAL_MANUAL_SIGNOFF.md`.

### Verification
- `node --check`: `61/61 OK, FAIL=0`; static security scan: `0` hits; `npm run typecheck`: exit `0`; `npm test`: `169` total (`163` pass, `0` fail, `6` skipped live-PG); `npm run build`: exit `0` (`34` routes); Chrome `159` MV3 full QA (New Tab + Side Panel `360/380/520 × Dark/Light` + IndexedDB vault + threads): `0` exceptions.
- `dist/DevTab-1.0.1-rc1.zip` preserved untouched; `SEC-ROT-01` remains `HIGH / OPEN`.

## Phase 4.5E — Encrypted Key Vault, Agent Orchestrator, Tools & Side Panel Polish (2026-12-26)

### Added
- `js/ai/key-vault.js` — Non-extractable **AES-GCM-256** key vault in IndexedDB (`smarttabs-ai-vault`) with fresh 12-byte IV and provider-scoped AAD; auto-migrates and deletes plaintext `apiKey` from `chrome.storage.local`.
- `js/ai/orchestrator.js` — Bounded Plan → Execute → Verify → Recover Agent Task Mode (`MAX_PLAN_STEPS = 6`, `MAX_AGENT_TOOL_CALLS = 10`, single `STALE_REFERENCE` re-inspect with fresh approval, fail-closed codes including `TAB_NOT_ATTACHED` and `INELIGIBLE_TAB`, navigation pause checkpoint, instant `AbortController` cancel).
- `js/ai/safe-markdown.js` — Pure-DOM safe Markdown renderer (`createElement` + `textContent`, `https://`-only links, Copy button on code blocks).
- Expanded allowlisted tools from `22` to **`29`** (`21` widget tools: added `pomodoro_status`, `pomodoro_control`, `apps_list`, `folder_add_link`, `dev_activity_summary`; `8` browser tools: added `page_extract_structured`, `tabs_compare_attached`).
- Side Panel UI polish: local conversation threads (`ai:threads`, backup-excluded), optional model quick-switcher, Agent Task Mode toggle (default unchecked), live plan panel, 5 quick action chips, navigation-resume modal, and collapsible tool cards.
- Added `smarttabs-auth/tests/ai-phase45e.test.mjs`; updated `smarttabs-auth/tests/ai-phase45c.test.mjs` (`16` → `21` widget tools).

## Phases 4.5B–4.5D.4 — Native Side Panel, Tools, DOM Perception & Permission Hardening (2026-12-26)

### Added & Hardened
- **Phase 4.5B:** Native Chrome Side Panel (`sidepanel.html/css/js`) and 6 provider adapters (`openai`, `gemini` header-only key, `openrouter`, `ollama`, `lmstudio`, `custom`) with abortable streaming controller.
- **Phase 4.5C:** Provider-independent bounded tool loop, initial `16` widget tools, explicit Tab Picker (`tabs` optional permission), `<untrusted_page_content>` fencing, and approval gating.
- **Phase 4.5D / D.1:** DOM-first perception (`__smarttabsIsoRefs45d`), `6` safe browser action tools, live structural fingerprint + `formEl` revalidation, and one-time contextual approval tokens (`60s` TTL, default focus **Deny**).
- **Phase 4.5D.2 / D.3:** Removed `<all_urls>` and default loopback origins from `manifest.json`; replaced with `17` narrow `host_permissions` + single-origin `optional_host_permissions`; hardened `isEligibleTabUrl()` against userinfo, raw-authority percent-encoding, and trailing-dot FQDNs (`spotify.com.`).
- **Phase 4.5D.4:** Verified `11/11` adversarial isolation checks and local-HTTP outbound isolation (`PARTIALLY VALIDATED`; native desktop permission dialogs and live external LLM provider remain owner manual sign-off checks).

## Phase 7 — Final QA, Security Audit, Performance & Release Prep (2026-12-19)

### Fixed
- **Pinterest RSS URL sanitization (`js/widgets.js`):** Validated external RSS `p.link` and `p.img` strictly with `safeHttpUrl()` and added `rel="noopener noreferrer"` before rendering pin cards.

### Release & Documentation
- Created `docs/PHASE7_IMPLEMENTATION_PLAN.md`, `docs/SECURITY_AUDIT.md`, `docs/PERFORMANCE_AUDIT.md`, `docs/INSTALLATION.md`, `docs/PRIVACY.md`, `docs/RELEASE_CHECKLIST.md`, and `docs/PHASE7_QA_REPORT.md`.
- Built baseline archive `dist/DevTab-1.0.1-rc1.zip` (`8,462,439` B, SHA-256 `6AA58C35518373F0E787159E2C2152F6BC2D81E978C4650661E1244D1B52ADCF`, retained intact).

## Phases 1–6 — Branding, Redesign, Productivity, Developer Workspace, Personalisation & Initial AI (2026-12-19)

- **Phase 6:** Opt-in AI Assistant foundation, slash-command router (`/gpt`, `/claude`, `/gemini`, `/px`, `/gh`, `/yt`, `/g`, `/ai`, `/task`, `/tasks`, `/projects`), context minimiser.
- **Phase 5:** New Tab Favicon modes, Look Presets (up to 6), wallpaper brightness slider, upload pre-validation, safe non-destructive resets.
- **Phase 4:** Developer Workspace — local-first **Projects** widget, hardened GitHub/GitLab/Jira widgets, App Folder cross-mode drop & Dock multi-mode `swap-mode` fixes.
- **Phase 3:** Upgraded To-do, timestamp-driven Pomodoro, Notes search/autosave/shortcuts, Quick Capture history, Calendar/Agenda `Today` & `safeHttpUrl()`.
- **Phase 2:** `devtab.css` design system, Hold & Drag widget grid (`js/widget-layout.js`), two-column searchable Settings panel.
- **Phase 1:** Branding & icons, Dark/Light/System themes + accent presets, upstream updater isolation (`UPDATES_CONFIGURED = false`), strict privacy-safe backup export allowlist.
