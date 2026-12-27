<p align="center"><img src="assets/logo.png" width="112" height="112" alt="SmartTabs logo"></p>

<h1 align="center">SmartTabs</h1>

<p align="center"><b>A minimal, privacy-first, developer-focused Chrome new-tab workspace with an optional native Side Panel AI assistant.</b></p>

<p align="center">
  <a href="https://github.com/thevikramrajput/SmartTabs/archive/refs/heads/main.zip"><img src="https://img.shields.io/badge/Download-SmartTabs%20ZIP%20(v1.0.1)-6366f1?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download SmartTabs ZIP"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/version-1.0.1-6366f1" alt="Version 1.0.1">
</p>

---

## Status

**SmartTabs `1.0.1` (Phase 5 complete — offline/headless QA verified; pending final 10-minute desktop Chrome sign-off and backend `SEC-ROT-01` rotation before public release):**

- **Workspace & Core Features (Phases 1–5):** SmartTabs branding & icon set (`16/32/48/128`), Dark/Light/System themes + accent colours, layered hero clock behind built-in & custom **3D Wallpaper Engine** photos, unified search bar (`15` engines + slash commands), App Dock (`Bar`/`Drawer`), up to `5` Modes/Profiles, Hold & Drag widget grid, customizable **New Tab Favicon**, and **16 widgets** (To-do, World Clock, App Folder, Pinterest, Pomodoro, Notes + `#notes` overlay, Sticky Note/Quick Capture, Calendar, Events ICS, GitHub, Weather, GitLab, Jira, Gmail Accounts, Projects, and optional Spotify BYOSA).
- **Optional SmartTabs AI Side Panel (Phases 4.5B–4.5E & Phase 5+):** Disabled / opt-in by default with zero background LLM calls. Supports **6 provider types** (OpenAI-compatible, Google Gemini, OpenRouter, Ollama, LM Studio, Custom OpenAI-compatible URL), **AES-GCM-256 encrypted local API key vault** (`smarttabs-ai-vault` IndexedDB), automatic **fallback/backup models**, live model availability checking + built-in **Ollama setup guide**, an enlarged Settings modal with a searchable opaque model picker & recent models (`ai:recentModels`, backup-excluded), tactile motion (respecting `prefers-reduced-motion`), Dark & Light theme sync, first-run `Open Settings → AI` onboarding, local conversation threads (`ai:threads`, backup-excluded), pure-DOM safe Markdown, instant `open <app/site>` fast-path with auto-attach for agent-opened tabs, **Agent Task Mode** (bounded Plan → Execute → Verify → Recover with same-origin navigation auto-resume), **30 allowlisted tools** (`21` widget + `9` safe browser actions), smarter **`LOW`-risk classification** for benign media/navigation controls, memory-only **session site trust** (`Allow on <host> (session)` / `Revoke trust`), and opt-in **`Auto`** mode for routine safe actions — while keeping destructive/sensitive actions, form submissions, and unpermitted cross-origin navigations strictly gated.

See [`docs/INSTALLATION.md`](docs/INSTALLATION.md), [`docs/PRIVACY.md`](docs/PRIVACY.md), [`docs/AI_PROVIDER_SETUP.md`](docs/AI_PROVIDER_SETUP.md), [`docs/AI_PRIVACY_AND_SECURITY.md`](docs/AI_PRIVACY_AND_SECURITY.md), [`docs/CHANGELOG.md`](docs/CHANGELOG.md), and [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md).

## Install in Chrome (Load unpacked)

1. **[Download SmartTabs ZIP (v1.0.1)](https://github.com/thevikramrajput/SmartTabs/archive/refs/heads/main.zip)** and extract it to a permanent folder.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the extracted folder (`SmartTabs-main`) that has **`manifest.json` directly inside it** (next to `assets`, `js`, and `vendor`).
4. Open a new tab and choose **Keep it** if Chrome asks.

There is no build step — edit a file, click **↻ Reload** on the extension card, and open a new tab.

To create a clean Web Store-ready archive from the workspace root:

```powershell
node scripts/pack-smarttabs.mjs SmartTabs-1.0.1.zip
```

## Privacy & Permissions

SmartTabs core workspace features have **zero analytics, zero telemetry, and zero YouTube tracking**. Settings, notes, widgets, wallpapers, and local integration configs stay in your browser. The **optional Spotify BYOSA integration** routes through a separate hosted backend (`smarttabs-auth`) so Spotify secrets and tokens remain server-side; Spotify is **permanently isolated** from the AI Side Panel and all AI tools.

`<all_urls>` has been **removed**. SmartTabs declares strictly **17 narrow integration origins** plus on-demand optional permissions:

| Permission | Purpose |
| --- | --- |
| `storage`, `unlimitedStorage` | Save settings, notes, widgets, cached icons, and wallpapers locally |
| `favicon` | Show site icons for your apps |
| `geolocation` | Local weather, only if you choose **Use my location** |
| `identity` | Optional Pinterest OAuth sign-in |
| `declarativeNetRequestWithHostAccess` | Prevents browser Basic auth popups during silent Gmail account slot checks |
| `sidePanel`, `activeTab`, `scripting` | Native SmartTabs AI Side Panel and user-initiated inspection/actions on explicitly attached tabs |
| `tabs` *(optional)* | Requested **only** when clicking **Attach tabs** in the Side Panel |
| `debugger` *(optional, unused)* | Reserved optional declaration; never requested or used |
| `host_permissions` (`17` origins) | Narrow allowlist for Gmail, GitHub, GitLab, Atlassian/Jira, Open-Meteo, Pinterest, iTunes, Google Favicons, Hugging Face, OpenAI, Gemini, and OpenRouter |
| `optional_host_permissions` (`https://*/*`, `http://*/*`) | Requested **one single origin at a time** when attaching a tab (never `<all_urls>`, loopback excluded from defaults) |

## Acknowledgements

- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT) — runs the depth model locally
- [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) (Apache-2.0) — powers the 3D Wallpaper Engine
- [Open-Meteo](https://open-meteo.com/) — weather data
- [Oswald](https://fonts.google.com/specimen/Oswald) and [Inter](https://rsms.me/inter/) fonts (SIL Open Font License)

## License

Released under the [MIT License](LICENSE).
