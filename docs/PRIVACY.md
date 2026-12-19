# DevTab — Privacy & Permissions

DevTab is designed as a **local-first** Chrome extension. There is no DevTab cloud server, no account requirement, and no telemetry or analytics.

## Data Stored Locally
- **Dashboard state (`state`):** Modes, apps, widget layouts, tasks, projects, calendar marks, Look Presets, and preferences.
- **Notes (`notes`):** Shared built-in Notes overlay content.
- **App icons (`icon:*`):** Cached icon images for dock/folder tiles.
- **Wallpapers (IndexedDB `bettertab`) & 3D model (Cache `bettertab-engine-v2`):** Stored solely on your device (the ~27 MB depth model is downloaded from Hugging Face **only** if you click Download).
- **Device-local items excluded from JSON backups:**
  - `custom:favicon` (uploaded favicon)
  - `wx:coords` / `wx:cache` (weather location/cache)
  - `watch:*` (Keep watching history from Prime Video / Netflix / JioHotstar)
  - `ghcache:*` (cached GitHub contributions/repos)
  - `gitlab:auth`, `jira:auth`, `pinterest:auth`, `gacc:*` (third-party tokens/caches)
  - `ai:config`, `ai:history` (AI provider key/endpoint and opt-in chat history)
  - Secret ICS calendar `url` inside Agenda widgets

## Optional AI Privacy
- **Disabled by default** (`aiEnabled: false`). Zero requests are sent when off.
- All context-sharing toggles (`Tasks`, `Projects`, `Notes`, `Calendar`) default to **Off**.
- When you paste an API key for direct BYOK use, it is stored in `chrome.storage.local` (not hardware-encrypted). For multi-user/public deployments, use an authenticated backend proxy (see `docs/AI_PRIVACY_AND_SECURITY.md`).

## Permissions Explained
| Permission | Why DevTab Uses It |
|---|---|
| `storage` | Save your settings, apps, tasks, notes, projects, and cached data locally |
| `unlimitedStorage` | Store uploaded high-res wallpapers and the optional 3D depth model |
| `favicon` | Local browser favicon cache fallback for dock shortcuts |
| `geolocation` | Used **only** if you click "Use my location" for Weather |
| `identity` | Used **only** for optional Pinterest OAuth sign-in |
| `declarativeNetRequestWithHostAccess` | Strips HTTP Basic auth popup headers for silent multi-account Gmail slot checks |
| `host_permissions: <all_urls>` | Automatic site icon lookup, user-supplied ICS calendars, and self-hosted GitLab/Jira |
