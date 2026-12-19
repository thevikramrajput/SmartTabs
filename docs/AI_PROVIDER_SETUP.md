# DevTab — AI Provider Setup Guide

DevTab's AI Assistant is optional (**off by default**). You can also use **direct web launcher shortcuts** in the search bar without any API key:

| Shortcut | Destination | API Key Required? |
|---|---|---|
| `/gpt <query>` or `/chatgpt <query>` | ChatGPT | No |
| `/claude <query>` | Claude | No |
| `/gemini <query>` | Gemini (copies query to clipboard) | No |
| `/perplexity <query>` or `/px <query>` | Perplexity | No |
| `/github <query>` or `/gh <query>` | GitHub Search | No |
| `/youtube <query>` or `/yt <query>` | YouTube Search | No |
| `/google <query>` or `/g <query>` | Google Search | No |
| `/tasks` / `/overdue` | Local active / overdue tasks in drawer | No |
| `/projects` | Local project list in drawer | No |
| `/task <title>` | Local task draft card (requires approval) | No |
| `/ai <prompt>` | Opens AI Assistant drawer with prompt | Yes (for live reply) |

---

## Configuring a Live Provider (`Settings → AI`)

1. Open **Settings → AI**.
2. Turn on **Enable AI Assistant**.
3. Choose a provider:
   - **OpenAI-compatible** — Default endpoint `https://api.openai.com/v1/chat/completions`, default model `gpt-4o-mini`. Paste your API key from OpenAI.
   - **Google Gemini** — Default endpoint `https://generativelanguage.googleapis.com/v1beta`, default model `gemini-2.0-flash`. Paste your API key from Google AI Studio.
   - **Custom HTTPS / Local** — Any OpenAI Chat Completions–compatible `https://` backend proxy **or** loopback local server such as Ollama (`http://localhost:11434/v1/chat/completions`) or LM Studio (`http://localhost:1234/v1/chat/completions`). API key is optional for loopback local endpoints.
4. Click **Save provider**, then **Test connection**.
5. Optionally enable only the context sources you want shared (`Share active tasks`, `Share project summaries`, `Share recent note excerpts`, `Share marked calendar dates`). All default to **Off**.

## Cost & Rate-Limit Considerations
- Requests are only sent when you explicitly press **Send** (or run **Test connection** / `/ai`).
- DevTab sends at most the last 12 messages and caps context at 6,000 characters.
- Usage counters (`requests · tokens`) are displayed locally when the provider returns usage metadata.
- Set billing/quota limits in your provider's dashboard.
- Use **Disconnect provider** in `Settings → AI` to remove stored endpoint/key immediately.
