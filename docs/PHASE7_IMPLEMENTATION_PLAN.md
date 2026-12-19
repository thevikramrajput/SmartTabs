# DevTab — Phase 7 Implementation Plan: Final QA, Security, Performance & Release Preparation

> **Hardening phase only.** No new major features, no redesign, no permission additions, no external publishing.
> **Date:** 2026-12-19 | **Current Version:** `1.0.1` (retained until manual Chrome QA completes).

---

## 1. Architecture Summary
- **Manifest V3**, vanilla ES modules (37 files in `js/`), zero build step, zero npm dependencies.
- **Entry surfaces:** `newtab.html` (`js/app.js`), `engine.html` (`js/engine.js`), MV3 service worker (`js/background.js`), 3 streaming content scripts (`watch-prime.js`, `watch-core.js` + `watch-netflix.js`, `watch-hotstar.js`).
- **Widgets:** 15 registered types (`todo`, `worldclock`, `folder`, `pinterest`, `pomodoro`, `notes`, `capture`, `calendar`, `agenda`, `github`, `forecast`, `gitlab`, `jira`, `gaccounts`, `projects`).
- **Storage:** `chrome.storage.local` (`state`, `notes`, `icon:*`, device-local `custom:favicon`, `ai:config`, `ai:history`, `ghcache:*`, `gitlab:auth`, `jira:auth`, `pinterest:auth`, `gacc:*`, `wx:*`, `watch:*`), IndexedDB `bettertab` v1 & `bettertab-updater` v1, Cache Storage `bettertab-engine-v2`.

## 2. Findings & Proposed Actions
1. **Security (High/Medium):** Validate Pinterest RSS `p.link` and `p.img` via `safeHttpUrl()` + add `rel="noopener noreferrer"` in `js/widgets.js`. *(Fixed in Phase 7.)*
2. **Release packaging:** Exclude `docs/`, `.gitignore`, and 7 unused static `.woff2` fonts (~122 KB) from the distributable ZIP only (leaving source tree intact so nothing is unexpectedly deleted!).
3. **Documentation:** Create `SECURITY_AUDIT.md`, `PERFORMANCE_AUDIT.md`, `INSTALLATION.md`, `PRIVACY.md`, `RELEASE_CHECKLIST.md`, `PHASE7_QA_REPORT.md`; update `README.md`, `CHANGELOG.md`, `EXISTING_FEATURES_AUDIT.md`.
4. **Release blocker:** Live Google Chrome manual verification (not executable here because Chrome remote debugging is unavailable) must be completed by the maintainer before tagging/publishing.

## 3. Files Expected to Change / Create
- **Modify:** `js/widgets.js` (Pinterest `safeHttpUrl`), `README.md`, `docs/CHANGELOG.md`, `docs/EXISTING_FEATURES_AUDIT.md`.
- **Create:** `docs/PHASE7_IMPLEMENTATION_PLAN.md`, `docs/SECURITY_AUDIT.md`, `docs/PERFORMANCE_AUDIT.md`, `docs/INSTALLATION.md`, `docs/PRIVACY.md`, `docs/RELEASE_CHECKLIST.md`, `docs/PHASE7_QA_REPORT.md`.
- **Release ZIP:** `C:\Users\vikra\Downloads\Projects\BetterTab\dist\DevTab-1.0.1-rc1.zip` (validated in separate temp folder).
