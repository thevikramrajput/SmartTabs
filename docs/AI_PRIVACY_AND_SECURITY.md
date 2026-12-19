# DevTab — AI Privacy & Security Architecture

## 1. Opt-In by Default
- AI is **disabled by default** (`state.settings.aiEnabled = false`).
- When disabled, `js/ai-assistant.js` is **never loaded**, the topbar AI button is hidden, and zero background requests or timers run.
- Ordinary search bar queries never hit an AI provider. AI invocation requires an explicit `/ai` command, `Ctrl/⌘+Shift+A`, or clicking the AI Assistant button.

## 2. Context Minimisation
All four context-sharing flags default to **`false`**:
- `aiCtxTasks` — incomplete task titles, priorities, and due dates only (max 25).
- `aiCtxProjects` — project names, status, stack tags, deadline, and optional progress (max 15).
- `aiCtxNotes` — brief excerpts of up to 5 recent notes.
- `aiCtxCalendar` — marked calendar dates only.

DevTab **never** sends:
- Full `chrome.storage.local` state.
- Secret ICS calendar URLs (`agenda` `data.url`).
- GitLab, Jira, Pinterest, or Gmail tokens/credentials.
- Wallpapers, custom favicons, or watch history.

## 3. Credential Storage (Honest Disclosure)
- Provider configuration (`provider`, `model`, `endpoint`, optional `apiKey`, usage counters) is stored locally under `chrome.storage.local` key **`ai:config`**.
- Conversation history (opt-in via `aiKeepHistory: false` default) is stored under **`ai:history`**.
- Both `ai:config` and `ai:history` are **strictly excluded** from `exportBackup()`'s allowlist (`state`, `notes`, `icon:*`).
- **Important limitation:** `chrome.storage.local` is **not** hardware-encrypted secret storage. For personal local BYOK (Bring Your Own Key) use, treat your API key with appropriate care (use a low-quota/restricted key and click **Disconnect provider** when done).
- For any **shared, public, or multi-user deployment**, do **not** ask users to paste provider master keys into the extension. Instead, point `Custom HTTPS / Local` at an authenticated backend proxy that:
  1. Keeps provider API keys strictly server-side (environment/secret manager).
  2. Authenticates each user (e.g., short-lived JWT/OAuth session).
  3. Enforces per-user rate limits, request-size limits, and monthly spending caps.
  4. Returns OpenAI Chat Completions–compatible JSON (`choices[0].message.content`, `usage.total_tokens`).

## 4. Output & Code Safety
- All AI responses and user prompts are rendered strictly with DOM `createElement()` and **`textContent`** (never `innerHTML`).
- Generated code blocks are **never executed**.
- Write actions (such as `TASK_DRAFT:` suggestions) always display an explicit **Approve & Save** / **Discard** confirmation card — AI never silently modifies or deletes tasks, notes, projects, or repositories.
- No telemetry or analytics are collected.
