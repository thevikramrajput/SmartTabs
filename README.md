<p align="center"><img src="assets/logo.png" width="112" height="112" alt="DevTab logo"></p>

<h1 align="center">DevTab</h1>

<p align="center"><b>A minimal, developer-focused Chrome new-tab workspace.</b></p>

<p align="center">
  <img src="assets/icon128.png" width="0" height="0" alt="">
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/version-1.0.1--rc1-6366f1" alt="Version 1.0.1-rc1">
</p>

> **Upstream attribution:** DevTab is built on top of the open-source [BetterTab](https://github.com/rahul-codes-insta/better-tab) Chrome extension created by [Rahul Codes](https://github.com/rahul-codes-insta) and released under the [MIT License](LICENSE). All original copyright and license notices are preserved.

---

## Status

**DevTab `1.0.1-rc1` (Phases 1–7 complete, pending final manual Chrome QA before `1.0.0` stable/publish):**

- **Phase 1 — Foundation & Branding:** DevTab identity & icon set (`16/32/48/128`), Dark/Light/System themes + accent colour, isolated upstream updater, strict privacy-safe backup export allowlist.
- **Phase 2 — UI Redesign & Drag-and-Drop:** `devtab.css` design system, Hold & Drag widget rearrangement (`js/widget-layout.js`) with live displacement, keyboard Arrow repositioning & `Position…` menu, redesigned two-column Settings sidebar + search.
- **Phase 3 — Productivity Upgrade:** Upgraded To-do (priority, due dates, categories, descriptions, filters, undo delete, safe drag/dblclick), Pomodoro (reliable timestamp catch-up, midnight rollover, zero idle loop, `todayMinutes`), Notes (search, autosave status, markdown shortcuts), Quick Capture (`+ To-do`, `→ Note`, recent history), Calendar/Agenda (`Today` jump, refresh/retry, `safeHttpUrl()`), optional local-only Productivity Overview strip.
- **Phase 4 — Developer Workspace:** Hardened GitHub widget (safe DOM rendering, `ghcache:*` storage, optional public Repos/Both views, `429`/timeout handling), hardened GitLab/Jira (`safeHttpUrl()`, `escapeRegExp()`, timeouts), local-first **Projects** widget (`15` total widget types), App Folder cross-mode drop fix, Dock multi-mode `swap-mode` fix.
- **Phase 5 — Personalisation:** `Settings → Appearance → New Tab Favicon` (`DevTab Default`, validated `Custom Icon`, `Browser Default`), wallpaper brightness & upload validation, Look Presets (up to 6), safe non-destructive reset controls.
- **Phase 6 — Optional AI & Integrations:** Disabled by default (`aiEnabled: false`), lazy-loaded AI Assistant drawer, explicit slash-command launchers (`/gpt`, `/claude`, `/gemini`, `/perplexity`, `/gh`, `/yt`, `/g`, `/ai`, `/task`, `/tasks`, `/projects`), provider-independent adapter (OpenAI-compatible, Gemini, Custom HTTPS / localhost), opt-in context minimisation, draft-before-save task cards.
- **Phase 7 — Final QA & Release Prep:** Security audit (`0` Critical/High issues; hardened Pinterest RSS URLs), performance audit, release packaging (`dist/DevTab-1.0.1-rc1.zip`, independently verified), installation & privacy documentation.

See [`docs/INSTALLATION.md`](docs/INSTALLATION.md), [`docs/PRIVACY.md`](docs/PRIVACY.md), [`docs/AI_PROVIDER_SETUP.md`](docs/AI_PROVIDER_SETUP.md), [`docs/CHANGELOG.md`](docs/CHANGELOG.md), and [`docs/PHASE7_QA_REPORT.md`](docs/PHASE7_QA_REPORT.md).

## Install in Chrome (Load unpacked)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select the folder that has **`manifest.json` directly inside it** (next to `assets`, `js`, and `vendor`).
3. Open a new tab and choose **Keep it** if Chrome asks.

There is no build step — edit a file, click **↻ Reload** on the extension card, and open a new tab.

## Preserved Features (from BetterTab)

- Layered hero clock behind built-in and custom 3D wallpapers (plus top-bar mini clock)
- On-device **3D Wallpaper Engine** (optional ~27 MB Depth Anything V2 Small ONNX model)
- App dock (`Bar` and `Drawer` modes), automatic 6-step icon discovery, drag-to-reorder, and keyboard navigation
- Unified search bar with 15 engines (Google, Claude, ChatGPT, Gemini, Perplexity, YouTube, GitHub, and more)
- Modes/profiles (`Chill`, `Work`, up to 5 modes) with optional separate setups
- 14 widgets: To-do, World clock, App folder, Pinterest, Pomodoro, Notes, Sticky note, Calendar, Events (ICS), GitHub contributions, Weather, GitLab, Jira, and Gmail accounts
- Built-in Notes overlay app (`#notes`)
- Optional Keep watching integrations (Prime Video, Netflix, JioHotstar)
- Dynamic declarative settings panel with Advanced toggle
- Privacy-safe JSON backup export/import and recovery screen

## Privacy & Permissions

DevTab has no backend, analytics, or tracking. All settings, notes, widgets, wallpapers, and integration tokens stay local in your browser.

| Permission | Purpose |
| --- | --- |
| `storage`, `unlimitedStorage` | Save settings, notes, widgets, cached icons, and wallpapers locally |
| `favicon` | Show site icons for your apps |
| `geolocation` | Local weather, only if you choose **Use my location** |
| `identity` | Optional Pinterest OAuth sign-in |
| `declarativeNetRequestWithHostAccess` | Prevents browser Basic auth popups during silent Gmail account slot checks |
| `<all_urls>` | Discover app icons from user-added sites and run optional Keep watching content scripts |

## Acknowledgements

- **[BetterTab](https://github.com/rahul-codes-insta/better-tab)** by **Rahul Codes** (MIT License) — original extension architecture and codebase
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT) — runs the depth model locally
- [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) (Apache-2.0) — powers the 3D Wallpaper Engine
- [Open-Meteo](https://open-meteo.com/) — weather data
- [Oswald](https://fonts.google.com/specimen/Oswald) and [Inter](https://rsms.me/inter/) fonts (SIL Open Font License)

## License

Released under the [MIT License](LICENSE). Original copyright notice: `Copyright (c) 2026 Rahul Codes`.
