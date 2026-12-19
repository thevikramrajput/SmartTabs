# Installing DevTab (Google Chrome)

## Option 1: From the Release ZIP (Recommended)
1. Download and unzip `DevTab-1.0.1-rc1.zip` into a permanent folder (e.g., `C:\Extensions\DevTab`). Make sure `manifest.json` sits directly inside that folder.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
5. Open a new tab — Chrome will ask once if you want to keep changes to your New Tab page; click **Keep it**.

## Option 2: From Source
Follow the same steps above, selecting `BetterTab/BetterTab/` (the directory that contains `manifest.json`).

## First-Run Tips (All External Accounts Optional)
DevTab works immediately **without any account, API key, or backend**:
- **Switch modes:** Top-left pill switches between **Chill** and **Work** (up to 5 modes in Settings → Modes).
- **Add widgets:** Click `+` on the dock → **Widgets**. Hold and drag any widget (or use its top drag handle / Arrow keys) to rearrange.
- **Themes & Favicon:** Open **Settings → Appearance** for Dark/Light/System theme, accent colour, **New Tab Favicon**, and **Look Presets**.
- **Search shortcuts:** Type `/gpt`, `/claude`, `/gemini`, `/perplexity`, `/gh`, `/yt`, or `/g` followed by a query to launch directly.
- **Optional Integrations:** Connect GitHub (public username only), GitLab, Jira, Calendar (ICS URL), or **Settings → AI** (disabled by default) whenever you want.
- **Backup & Restore:** Open **Settings → Backup** (turn on **Advanced**) to export or restore your local JSON backup.
