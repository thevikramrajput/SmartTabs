# DevTab — Release Checklist (`1.0.1-rc1`)

- [x] Phase 0–6 implementation plans & QA reports created
- [x] Zero hardcoded secrets (`sk-`, `AIza`, `ghp_`, `glpat-`) in `js/*.js`
- [x] Zero `eval` / `new Function` / `outerHTML` / `console.log`
- [x] All `37` JS files pass `node --check`
- [x] CSS brace balance verified (`styles.css`, `engine.css`, `devtab.css`)
- [x] `manifest.json` MV3 valid, `6` permissions unchanged, `4/4` RGBA PNG icons valid
- [x] Upstream BetterTab updater isolated (`UPDATES_CONFIGURED = false`)
- [x] MIT `LICENSE` and Rahul Codes upstream attribution preserved
- [x] `exportBackup()` privacy allowlist verified (excludes `custom:favicon`, `ai:*`, `ghcache:*`, `wx:coords`, `watch:*`, auth tokens, ICS URLs)
- [x] Release ZIP built & extracted to clean temp dir for independent validation (`dist/DevTab-1.0.1-rc1.zip`)
- [ ] **BLOCKER before 1.0.0 stable / CWS publish:** Manual interactive QA pass in Google Chrome (new install, reload, restart, all 15 widgets, drag-and-drop, favicon modes, AI drawer, themes, 320px–1920px viewports, DevTools console & service worker check)
- [ ] Initialize Git repository and tag release commit (user action — not done automatically)
- [ ] Optional before CWS review: migrate `<all_urls>` to optional runtime host permissions
