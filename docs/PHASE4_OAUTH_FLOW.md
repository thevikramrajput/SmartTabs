# SmartTabs — Phase 4 Hosted OAuth, PoP v3 & Session Lifecycle

**Status:** Implemented through Phase 4.4H.12 (`smarttabs-auth` migrations `001`–`014`, `main` @ `df1c151` local-only + `BetterTab/js/{install-identity,spotify-api,spotify-widget}.js`). Local mocked verification passing (`121` total: `115` pass, `0` fail, `6` skipped offline); disposable PG 18.3 concurrency verification (H.2.4/H.2.5) and staging Supabase PostgREST HTTP tests (`6/6`, H.3B) + unauthenticated negative probes (H.4/H.5) passed. **Not production-ready:** `SEC-ROT-01` (HIGH, staging credential rotation), live authenticated OAuth / Chrome E2E (`LIVE-CHROME`, `LIVE-SPOTIFY`), and Spotify Business Tier approval (`REL-01`) remain open.

---

## 1. Security Model

- **Server-side Authorization Code flow:** `SPOTIFY_CLIENT_SECRET` and Spotify tokens live exclusively server-side (AES-256-GCM encrypted in Supabase PostgreSQL via `buildEncryptionKeyring()`).
- **Non-extractable Installation Identity:** Extension generates an ECDSA P-256 keypair inside IndexedDB (`smarttabs-identity`). Private key never leaves Chrome and is never silently regenerated if missing/corrupted (`identity_key_lost`).
- **Mandatory PoP v3 (`smarttabs:pop:v3`):** Protected endpoints require **both** a valid opaque SmartTabs session (`st_sess_...`) **and** a raw IEEE P1363 ECDSA P-256 SHA-256 signature over a length-prefixed canonical payload bound to `(purpose, install_id, pubkey_thumbprint, http_method, canonical_path, canonical_query_string, body_sha256, challenge_id, nonce, canonical_utc_expires_at)`. No bearer-only fallback exists.
- **Extension ID is NOT authentication.**

---

## 2. Hosted OAuth, Pairing & Identity Sequence

```mermaid
sequenceDiagram
    participant Ext as SmartTabs Extension
    participant API as Vercel Backend (/api/v1)
    participant DB as Supabase PostgreSQL
    participant Portal as Hosted Portal (/connect)
    participant SP as Spotify Accounts & Web API

    opt Already registered active install
        Ext->>API: POST /install/connect-challenge { install_id }
        API->>DB: Insert single-use PoP v3 challenge (purpose='connect')
        API-->>Ext: { challenge_id, nonce, expires_at }
    end
    Ext->>API: POST /spotify/connect { install_id } (+ PoP v3 if registered)
    Note over API: validateAppBaseUrl() enforced before DB write
    API->>DB: Insert oauth_transactions (state_hash, pairing_secret_hash, 10m TTL)
    API-->>Ext: { transaction_id, pairing_secret (memory only), connect_url }
    Ext->>Portal: Open tab -> /connect?tx=<id> (NO secrets in URL)
    Portal->>SP: POST /spotify/authorize (strict Origin check, SameSite=Lax cookie) -> Spotify /authorize
    SP-->>API: GET /spotify/callback?code=...&state=...
    API->>DB: Atomic claim_oauth_callback (single-use)
    API->>SP: POST /api/token (server secret) + GET /v1/me
    API->>DB: upsert_spotify_connection_on_reconnect (keyring AES-256-GCM, bumps token_version, clears leases)
    loop Poll with headers (X-Transaction-Id, X-Pairing-Secret, X-Install-Id)
        Ext->>API: GET /spotify/connect/status
        API->>DB: Atomic claim_oauth_pairing (constant-time hash check)
        API-->>Ext: { status: 'completed', session_token, session_expires_at, profile }
    end
    Ext->>API: POST /install/register (or dual-proof POST /install/switch-account on 403)
```

---

## 3. Session Rotation, Disconnect & `authEpoch`

- **Rotation & replay:** 7-day opaque `st_sess_...` tokens stored as SHA-256 hashes. Concurrent refresh within 10s grace returns `409 SESSION_ROTATION_CONFLICT` without revoking the winning session. Post-grace replay with valid PoP v3 revokes the entire `family_id`.
- **Disconnect metadata policy:** `DELETE /api/v1/spotify/disconnect` revokes active sessions, deletes `spotify_api_cache` rows, wipes encrypted tokens to `'{}'::jsonb`, bumps `token_version`, and **retains** the `spotify_connections` row with `status = 'disconnected'`. Installation identity key is preserved for PoP-verified reconnect (`connect-challenge`).
- **90-day dead-family retention (`014`, supersedes immutable `013` fn):** `cleanup_dead_extension_sessions` enforces a strict 90-day minimum (`NULL` → `90`; `< 90` or `> 3650` raises SQLSTATE `22023`), uses a timezone/DST-safe `v_days * 24 hours` cutoff (`<=`), caps `p_batch_limit` by candidate **families** (whole-family atomic delete, no row-level `LIMIT`), and coordinates with a `BEFORE INSERT` trigger (`trg_extension_sessions_family_guard`, `23514`) via per-family advisory locks. Active sessions and families with any live member are never deleted. Wired into `GET /api/internal/cleanup` in Phase 4.4H.3A (`p_batch_limit = 100`, `p_retention_days = 90`, shared `7,000 ms` budget, `3,000 ms` per-RPC cap). Production Cron activation remains pending.
- **Extension `authEpoch` (`js/spotify-api.js`):** Incremented synchronously before `saveSpotifySession` on disconnect, reconnect, backend URL change, local expiry, failed refresh `reconnect_required`, guarded server-reported `reconnect_required`, and cross-tab `storage.onChanged` — preventing stale responses from resurrecting or clearing a newer session. Phase 4.4H.11 (`EXT-AUD-01`) also enforces `callerEpoch = authEpoch` across every async boundary inside `connectSpotify()` and `ensureBackendIdentityBound()`.
- **QA-01 single retry:** On HTTP `401` (`UNAUTHORIZED`, excluding `SPOTIFY_SESSION_EXPIRED`), checks storage for cross-tab rotation first, otherwise runs one single-flight refresh and retries once with a fresh PoP v3 challenge & signature.

---

## 4. Spotify Web API Proxy (10 PoP v3-Protected Routes)

`/api/v1/spotify/`: `player`, `play`, `pause`, `next`, `previous`, `volume`, `recently-played`, `playlists`, `library`, `search` (`limit=10` cap). Responses are normalized, cached per `connection_id`, filtered against strict HTTPS Spotify URL/image allowlists, and map errors honestly (`403` Premium required, `404` no active device, `429` rate limited).
