# SmartTabs — Release Checklist (`1.0.1`)

- [x] Extension JS syntax: `61/61` files pass `node --check` (`FAIL=0`)
- [x] Static security scan (`js/ai/*.js`, `js/sidepanel.js`): `0` hits for `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, `console.*`
- [x] Spotify isolation verified (all matches in AI/Side Panel code are blocklists/comments)
- [x] `manifest.json` MV3 valid (`name: "SmartTabs"`, `version: "1.0.1"`, `<all_urls>` removed, `17` narrow `host_permissions`, `tabs`/`debugger` optional only)
- [x] `newtab.html` keeps exact `<title>New Tab</title>`
- [x] AES-GCM-256 IndexedDB key vault (`smarttabs-ai-vault`) verified live in Chrome `159` MV3
- [x] `buildSafeExportData()` & `checkBackup()` privacy allowlist verified (excludes `ai:providers`, `ai:config`, `ai:activeProviderId`, `ai:history`, `ai:threads`, `smarttabs-ai-vault`, `spotify:session`, `ghcache:*`, `custom:favicon`, `wx:coords`, `watch:*`, auth tokens, ICS URLs)
- [x] Side Panel verified at `360px`, `380px`, and `520px` in both **Dark** and **Light** themes (`horizOverflow: false`, `0` console/page/SW errors)
- [x] Upstream updater isolated (`UPDATES_CONFIGURED = false`)
- [x] MIT `LICENSE` preserved
- [x] Backend checks green: `npm run typecheck` (`0`), `npm test` (`163` pass, `0` fail, `6` skipped live-PG), `npm run build` (`34` routes)
- [x] Baseline archive preserved untouched: `dist/DevTab-1.0.1-rc1.zip` (`8,462,439` B, SHA-256 `6AA58C35518373F0E787159E2C2152F6BC2D81E978C4650661E1244D1B52ADCF`)
- [x] Clean preview package generated via `scripts/pack-smarttabs.mjs`: `dist/SmartTabs-1.0.1-rc2-preview.zip` (`105` files, `61` JS, `manifest.json` at root, `0` junk entries)
- [ ] **Manual Sign-Off (Part A — 3 min):** Native desktop Chrome `tabs` & single-origin permission prompts (see `FINAL_MANUAL_SIGNOFF.md`)
- [ ] **Manual Sign-Off (Part B — 5 min):** Live external AI provider test (Summarize, Agent Task Mode approval/denial, multi-tab isolation — see `FINAL_MANUAL_SIGNOFF.md`)
- [ ] **Public Release Blocker (`SEC-ROT-01`, `HIGH / OPEN`):** Rotate previously exposed staging Spotify backend credentials and apply `015_spotify_byosa.sql` before public release
- [ ] **Owner Action:** Review uncommitted changes across both repos, commit, tag release, and publish
