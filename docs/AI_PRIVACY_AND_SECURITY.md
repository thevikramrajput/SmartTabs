# SmartTabs — AI Privacy & Security Architecture

## 1. Opt-In by Default & Zero Background Calls
- SmartTabs AI is **disabled by default** (`state.settings.aiEnabled = false`).
- Ordinary search bar queries never hit an AI provider. Requests run **only** when the user explicitly clicks **Send**, **Test connection**, **Load models**, or invokes `/ai`.
- **Agent Task Mode** is unchecked by default and strictly bounded (`MAX_PLAN_STEPS = 6`, `MAX_AGENT_TOOL_CALLS = 10`).

## 2. Encrypted BYO-AI Key Vault (At-Rest Protection)
- Provider API keys are encrypted before writing to `chrome.storage.local` (`ai:providers`, `ai:config`) using a **non-extractable AES-GCM-256 `CryptoKey`** stored in the dedicated IndexedDB database **`smarttabs-ai-vault`** (`js/ai/key-vault.js`).
- Every encryption uses a fresh 12-byte random IV and provider-scoped AAD (`smarttabs:ai-key:v1:${providerId}`). Wrong AAD or tampered ciphertext fails closed with `DECRYPT_FAILED`.
- Legacy plaintext `apiKey` fields are automatically migrated and **deleted** from persisted storage (`'apiKey' in rawStored === false`).
- `toPublicProviderSummary()` strips both `apiKey` and `encryptedApiKey`, exposing only `hasApiKey` and `keyEncrypted`.
- **Honest threat-model limit:** IndexedDB key wrapping prevents casual plaintext inspection of `chrome.storage.local` and accidental export leakage, but cannot defend against a compromised local OS user account or malicious code running inside the extension origin.
- Gemini API keys are transmitted **strictly** in the `x-goog-api-key` header — never in URL query strings.

## 3. Backup & Export Exclusions
`buildSafeExportData()` uses a strict **positive allowlist** (`state` with secret ICS URLs stripped, `notes`, and validated `icon:*` data URLs). All of the following are strictly **excluded** from exports and crash-recovery dumps:
- `ai:providers`, `ai:config`, `ai:activeProviderId`, `ai:history`, `ai:threads`
- IndexedDB `smarttabs-ai-vault` and `bettertab` installation identity keys
- Spotify session credentials (`spotify:session`)
- Transient caches (`ghcache:*`, `wx:coords`, `wx:cache`, `watch:*`, `gitlab:*`, `jira:*`, `pinterest:*`, `gacc:*`)

## 4. Permission Hardening & Tab Context Isolation
- **`<all_urls>` is REMOVED.** `manifest.json` declares strictly `17` narrow `host_permissions` origins plus `optional_host_permissions: ["https://*/*", "http://*/*"]` (loopback excluded from defaults).
- Optional **`tabs`** permission is requested **only** when clicking **Attach tabs** (`0` tabs attached by default, max `5`).
- Each attached tab requests **one single origin** (`${protocol}//${hostname}/*`). Revoking permission immediately halts access (`PERMISSION_DENIED`).
- `isEligibleTabUrl()` blocks internal browser schemes (`chrome://`, `file://`, `edge://`), raw authority wildcards/percent-encoding, userinfo (`user@host`), and Spotify hosts (`spotify.com`, including trailing-dot FQDNs like `spotify.com.`).
- All page-derived text is stripped of zero-width/bidi control characters and fenced inside `<untrusted_page_content trust="untrusted-data-only">` with fake closing-tag neutralization. Sensitive query parameters and `#fragments` are redacted.
- **Unattached tab isolation:** Only explicitly attached tabs are read or compared (`tabs_compare_attached`).

## 5. 29 Allowlisted Tools, Approvals & Fail-Closed Guards
- **21 widget tools (`js/ai/widget-tools.js`):** To-do (`6`), Projects (`3`, read-only), Notes (`4`), Calendar (`3`, read-only, ICS URLs excluded), Pomodoro (`2`, control approval-gated), Apps/Folders (`2`, `folder_add_link` approval-gated + `safeHttpUrl()`), and `dev_activity_summary` (`1`, local `ghcache:<user>` + non-secret config flags only — never reads `gitlab:auth` or `jira:auth`).
- **8 safe browser action tools (`js/ai/browser-actions.js`):** `page_inspect`, `page_extract_structured`, `tabs_compare_attached`, `page_scroll`, `page_click`, `page_type_text`, `page_fill_form` (atomic preflight, never submits), `page_select_option` (native `<select>` only).
- **DOM-first isolated-world refs:** Ephemeral references live in the extension isolated world (`__smarttabsIsoRefs45d`, `120s` TTL) with live structural fingerprint + `formEl` revalidation before every action.
- **One-time contextual approval tokens (`60s` TTL):** Bound to `{ action, tabId, origin, ref, fingerprint, payloadHash }`. Safe default focus is always **Deny**; `Escape` cancels cleanly.
- **Orchestrator fail-closed codes:** Immediate stop with zero retries on `PERMISSION_DENIED`, `PROHIBITED_ACTION`, `USER_DENIED`, `TAB_NOT_ATTACHED`, `TAB_DETACHED`, `INELIGIBLE_TAB`, `CROSS_TAB_REFERENCE`, and `CROSS_ORIGIN_REFERENCE`. At most `1` automatic `page_inspect` recovery on `STALE_REFERENCE` (fresh approval always required to retry).
- **Permanent Spotify isolation:** Zero AI modules, tools, or tab-context handlers access Spotify data or `spotify.com`.

## 6. Safe Output Rendering
- All AI messages, Markdown (`js/ai/safe-markdown.js`), tool cards, and inspection summaries use strictly `document.createElement()` + `textContent` (**zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, or `console.*`**).
- Markdown links allow strictly `https://` URLs without userinfo and set `rel="noopener noreferrer"` and `target="_blank"`.
- Raw HTML tags (e.g. `<script>`) render strictly as inert literal text.
