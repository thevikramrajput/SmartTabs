# DevTab — Phase 6 Implementation Plan: AI Intelligence & Integrations

> **Audit date:** 2026-12-19. No `.git` repository exists in `BetterTab/` or `BetterTab/BetterTab/`. Zero new Chrome permissions or npm dependencies are required.

---

## 1. Existing Architecture Audit
- **Search (`js/search.js`):** Already includes 15 engines including **Claude**, **ChatGPT**, **Gemini** (clipboard copy), and **Perplexity**. No slash-shortcut routing or AI drawer exists.
- **Settings (`js/app.js`, `js/settings-ui.js`):** Declarative `SETTINGS` array with category sidebar, search filter, Advanced toggle, and safe resets.
- **Productivity & Dev Data:** `todo` (`w.data.items`), `notes` (shared `chrome.storage.local` key `notes`), `projects` (`w.data.projects`), `agenda` (ICS URL kept local, stripped from backups), `github` (`ghcache:*`), `gitlab` (`gitlab:auth`), `jira` (`jira:auth`).
- **Backup privacy (`exportBackup()`):** Strict allowlist (`state`, `notes`, `icon:*`). Automatically excludes any `ai:*` key so API keys, endpoints, and conversation history **never** leak into exported backups.

---

## 2. Proposed AI Architecture

```mermaid
flowchart LR
  User["User (Search / AI Button / Shortcut)"] --> Router["js/ai-router.js\nExplicit slash-command router"]
  Router -->|"Ordinary search"| Search["Existing js/search.js (15 engines)"]
  Router -->|"/gpt /claude /gemini /perplexity /gh /yt /g"| Launcher["Direct external web launcher\n(no API key required)"]
  Router -->|"/ai /tasks /projects /task"| Assistant["Lazy-loaded js/ai-assistant.js\nCompact slide-over drawer"]
  Assistant --> Ctx["js/ai-context.js\nMinimal opt-in context builder"]
  Assistant --> Svc["js/ai-service.js\nProvider-independent adapter"]
  Svc --> OpenAI["OpenAI Chat Completions API"]
  Svc --> Gemini["Google Gemini API"]
  Svc --> Custom["Custom HTTPS / localhost endpoint"]
  Assistant --> Draft["Draft-before-save confirmation card"]
  Draft -->|"Explicit Approve"| LocalStore["DevTab state (To-do / Notes / Projects)"]
```

---

## 3. User-Facing Features
1. **Opt-in AI Assistant Drawer (disabled by default):** Accessible via a subtle topbar sparkle button (hidden when AI is off) or explicit search command `/ai <prompt>` / `Ctrl+Shift+A` (only when enabled). Lazy-loaded on demand (`import('./ai-assistant.js')`).
2. **Search Bar Slash Commands & AI Launcher:**
   - External launchers (work even without an API key or backend): `/gpt`, `/claude`, `/gemini`, `/perplexity`, `/github`/`/gh`, `/youtube`/`/yt`, `/google`/`/g`.
   - Local DevTab commands (explicit activation; ordinary searches never hit AI): `/ai <prompt>`, `/tasks`, `/overdue`, `/projects`, `/task <title>` (opens draft card requiring confirmation).
3. **Productivity & Developer Workflows:**
   - Quick workflow presets inside the drawer: **What to focus on**, **Draft task**, **Break down task**, **Project next steps**, **Explain code**, **Commit message**, **README draft**, **Debug checklist**.
   - **Draft-before-save:** AI-generated task/note suggestions render as draft cards with explicit **Save** / **Discard** buttons. AI never silently mutates or deletes data.
   - **Safe code rendering:** Code blocks (` ```lang ... ``` `) and inline code render strictly via DOM `createElement` + `textContent`. Generated code is **never** executed.
4. **Provider-Independent Adapter (`js/ai-service.js`):**
   - `openai`: OpenAI Chat Completions compatible (`https://api.openai.com/v1/chat/completions`).
   - `gemini`: Google Gemini `generateContent` (`https://generativelanguage.googleapis.com/v1beta/...`).
   - `custom`: User-configured `https://` endpoint (or `http://localhost` / `http://127.0.0.1` for local Ollama/LM Studio).
   - Graceful unconfigured fallback (honest setup prompt; zero fake responses).
   - `AbortController` timeout (`25s`), manual **Cancel**, clear `401`/`403`/`429` error handling, and token usage tracking where returned.
5. **Privacy & Settings (`Settings → AI`):**
   - **Enable AI** toggle (`aiEnabled: false` default).
   - Provider, Model, Endpoint (custom), optional API key (`ai:config`, excluded from backups), **Test connection**, **Disconnect**.
   - Per-source context toggles (`aiCtxTasks`, `aiCtxNotes`, `aiCtxProjects`, `aiCtxCalendar` — **all `false` by default**).
   - Conversation history opt-in (`aiKeepHistory: false` default) + **Clear history** & **Delete config**.

---

## 4. Security & Credential Strategy
- **Zero hardcoded API keys** anywhere in source.
- **`ai:config` and `ai:history` are excluded from backups** via `exportBackup()`'s strict allowlist.
- **Honest credential disclosure:** `chrome.storage.local` is unencrypted local extension storage, not a hardware secret store. Production multi-user deployments should use a lightweight authenticated backend proxy (documented in `docs/AI_PRIVACY_AND_SECURITY.md` and `docs/AI_PROVIDER_SETUP.md`).
- **Endpoint validation:** Only `https://` (or loopback `http://localhost` / `http://127.0.0.1`) allowed; blocks `javascript:`, `file:`, and arbitrary insecure HTTP endpoints.
- **No `innerHTML` for model output or user prompts.**

---

## 5. Files to Create / Modify
- **Create:**
  - `docs/PHASE6_IMPLEMENTATION_PLAN.md`
  - `js/ai-service.js` (provider adapter, validation, fetch/timeout/cancel, rate-limit handling, config storage)
  - `js/ai-router.js` (slash commands, AI launchers, local command detection, draft parser)
  - `js/ai-context.js` (strict minimal opt-in context builder)
  - `js/ai-assistant.js` (lazy-loaded compact AI drawer UI, safe code block renderer, draft confirmation cards)
  - `docs/AI_PRIVACY_AND_SECURITY.md`
  - `docs/AI_PROVIDER_SETUP.md`
  - `docs/PHASE6_QA_REPORT.md`
- **Modify:**
  - `js/search.js` (explicit slash-command hook without changing ordinary search behavior)
  - `js/app.js` (AI defaults, `Settings → AI` section, topbar AI button when `aiEnabled`, lazy import of `ai-assistant.js`, task draft approval bridge)
  - `devtab.css` (AI drawer, safe code blocks, draft cards, Settings AI controls, Dark/Light/System themes)
  - `docs/CHANGELOG.md`, `docs/EXISTING_FEATURES_AUDIT.md`
- **Untouched:** `manifest.json` (zero new permissions), `LICENSE`, `js/wallstore.js`, `js/engine.js`, `js/updates.js`, `js/updater.js`.

---

## 6. Testing Plan
- Unit tests (explicitly labelled **mocked** for provider HTTP calls):
  - Provider config validation (OpenAI/Gemini/Custom HTTPS vs blocked HTTP/bad URLs).
  - Mocked API success, `401`, `429` rate limit, network error, timeout/abort, and unconfigured fallback.
  - Context minimisation (all flags `false` sends empty context; enabling tasks sends only tasks, never secrets/ICS URLs).
  - Slash-command router (ordinary queries stay search; `/gpt`, `/claude`, `/gemini`, `/perplexity`, `/gh`, `/yt`, `/g`; `/ai`, `/task`, `/tasks`, `/projects`).
  - Draft parser & draft-before-save contract.
  - Backup privacy (`ai:config`, `ai:history` excluded; `aiEnabled: false` default).
  - Phases 1–5 full regression tests + `node --check` on all JS files + CSS brace balance + manifest/icon check.
