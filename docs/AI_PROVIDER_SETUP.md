# SmartTabs — AI Provider Setup Guide

SmartTabs AI is **opt-in and disabled by default** — zero background LLM calls run until you configure a provider and click **Send**.

You can also use **direct web launcher shortcuts** in the search bar without any API key:

| Shortcut | Destination | API Key Required? |
|---|---|---|
| `/gpt <query>` or `/chatgpt <query>` | ChatGPT | No |
| `/claude <query>` | Claude | No |
| `/gemini <query>` | Gemini (copies query to clipboard) | No |
| `/perplexity <query>` or `/px <query>` | Perplexity | No |
| `/github <query>` or `/gh <query>` | GitHub Search | No |
| `/youtube <query>` or `/yt <query>` | YouTube Search | No |
| `/google <query>` or `/g <query>` | Google Search | No |
| `/tasks` / `/overdue` | Local active / overdue tasks | No |
| `/projects` | Local project list | No |
| `/task <title>` | Local task draft card (requires approval) | No |
| `/ai <prompt>` | Opens AI Assistant with prompt | Yes (for live reply) |

---

## Quick Setup (`Settings → AI` & Native Side Panel)

1. Open the SmartTabs Side Panel via the toolbar icon, or navigate to **`newtab.html#settings-ai`** (or click **Open Settings → AI** on the Side Panel empty state).
2. Turn on **Enable AI Assistant** to reveal the provider configuration form.
3. Choose one of the supported providers below:

| Provider | Default Endpoint | Example Model | Key Required? |
|---|---|---|---|
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.0-flash` | Yes (sent strictly via `x-goog-api-key` header, never URL) |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` | Yes (adds `X-Title: SmartTabs AI`) |
| **OpenAI-compatible** | `https://api.openai.com/v1` | `gpt-4o-mini` | Yes |
| **Ollama (local)** | `http://127.0.0.1:11434` | `llama3.2` (or pulled model) | No (ensure `OLLAMA_ORIGINS=chrome-extension://*` if blocked by CORS) |
| **LM Studio (local)** | `http://127.0.0.1:1234/v1` | Loaded local model | No (enable CORS in LM Studio Local Server) |
| **Custom OpenAI-compatible** | Any `https://` endpoint (or loopback / opted-in RFC1918 LAN IP) | Provider model ID | Optional for local endpoints |

> **FreeLLMAPI (Local) quick-fill:** Select **Custom OpenAI-compatible** in `Settings → AI` and click **Quick-fill FreeLLMAPI (Local: localhost:3001/v1)** to connect a locally running `tashfeenahmed/freellmapi` server without adding `localhost` to default `host_permissions`. Full automatic local-server discovery is planned as a **v2 roadmap** item.

4. Click **Load models** (optional) to populate available models, then click **Save provider** and **Test connection**.
5. Open the **Side Panel**, select your provider, and optionally enable:
   - **Attach tabs** — requests optional `tabs` permission once, then **one single origin** per selected tab (max `5` tabs, `0` by default).
   - **Tools** — enables the `29` allowlisted tools (`21` widget + `8` browser actions). Every write/delete/browser action pauses for one-time approval.
   - **Agent** — opts into bounded multi-step **Plan → Execute → Verify → Recover** mode (`MAX_PLAN_STEPS = 6`, `MAX_AGENT_TOOL_CALLS = 10`).

## Local Key Encryption & Backups
- API keys are encrypted at rest inside `chrome.storage.local` using a non-extractable **AES-GCM-256** key stored in IndexedDB (`smarttabs-ai-vault`), bound to each provider ID via AAD (`smarttabs:ai-key:v1:${providerId}`).
- Plaintext keys are deleted from persisted storage on save/migration.
- All `ai:*` keys (including `ai:providers`, `ai:config`, `ai:history`, and `ai:threads`) are strictly excluded from SmartTabs JSON backups.

## Cost, Rate-Limit & Troubleshooting Notes
- **Local daemon unreachable (`Ollama` / `LM Studio`):** Confirm the server is running on loopback (`127.0.0.1`), CORS allows extension requests, and you clicked **Allow** if Chrome prompts for that local origin.
- **Invalid URL / HTTP blocked:** Remote endpoints must use `https://`. Plain `http://` is permitted only on loopback (`localhost` / `127.0.0.1`) or RFC1918 LAN IPs when **Allow local-network HTTP** is explicitly checked.
- **Stop / cancel:** Click **Stop** during streaming or Agent Task Mode to abort immediately via `AbortController`.
- Set spending/quota caps in your external provider dashboard and use **Delete** in `Settings → AI` to remove any provider profile and its encrypted key immediately.
