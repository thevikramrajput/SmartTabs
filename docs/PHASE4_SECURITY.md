# SmartTabs — Phase 4 Security Architecture

**Status:** Baseline established in Phase 4.1 (`smarttabs-auth/lib/*` + `migrations/001_spotify_init.sql`). Hardened through Phase 4.4H.12 (`smarttabs-auth` `main` @ `df1c151`, migrations `001`–`014`): PoP v3, lifecycle recovery, 10 PoP v3-protected Spotify proxy routes, hosted extension client (`spotify:session`), atomic reconnect `token_version` bumping (`E-05`), unified multi-version AES-256-GCM keyring (`E-01`, `F1-02`, `G1-04`), extension `authEpoch` guard (`E-10`, `F1-04`, `EXT-AUD-01`), safe backup + recovery export allowlist (`EXT-AUD-02`), strict `APP_BASE_URL` validation (`E-04`, `F1-03`), CSP (`E-08`, residual documented `F1-05`), strict token-response validation (`E-09`), PostgreSQL-backed distributed rate limiting (`F-08`), bounded cleanup cron with explicit single-settlement timeouts (`F1-01`, `G1-01`–`G1-03`, `G21-01`, `G221-01`), removed unused `SESSION_SIGNING_SECRET` (`E-02`), hardened logger redaction (`E-03`, `A5-02`, `L7-01`–`L7-05`), disconnect metadata retention policy, and atomic 90-day dead-family `extension_sessions` cleanup with `BEFORE INSERT` advisory-lock coordination (`G1-02`, `M13-01`–`M13-03`) wired into `GET /api/internal/cleanup` in Phase 4.4H.3A. **Open HIGH blocker:** `SEC-ROT-01` (staging credential rotation) remains unresolved; live OAuth / authenticated Chrome E2E are not yet verified.

---

## 1. Core Security Boundaries

| Asset | Where It Lives | Never Exposed To |
|---|---|---|
| `SPOTIFY_CLIENT_SECRET` | Vercel server env only | Extension, browser JS, Git, logs, URLs |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel server env only | Extension, browser JS, Git, logs |
| `TOKEN_ENCRYPTION_KEY` | Vercel server env only | Database, extension, Git, logs |
| `CRON_SECRET` | Vercel server env only | Extension, browser JS, Git, logs |
| Spotify `access_token` / `refresh_token` | Supabase PostgreSQL (AES-256-GCM encrypted) | Extension storage, messages, backups, frontend responses, logs |
| Plaintext pairing secret | Extension memory during connect flow only | Database (SHA-256 hash only), URLs, logs |
| Plaintext SmartTabs session token | Extension local storage (backup-excluded) | Database (SHA-256 hash only), URLs, logs |

---

## 2. Token Encryption Format (`smarttabs-auth/lib/crypto.ts`)

Authenticated encryption using **AES-256-GCM** (`node:crypto`):
- **Key:** 32 bytes loaded from `TOKEN_ENCRYPTION_KEY` (hex-64 or base64). Never stored in PostgreSQL.
- **IV / Nonce:** Fresh cryptographically random 12-byte IV per encryption operation.
- **AAD (Additional Authenticated Data):** Key version tag (`v1`, etc.) + record purpose string to prevent ciphertext transplantation across fields or rows.
- **Stored envelope:** `version`, `iv` (base64url), `tag` (base64url, 16 bytes), `ciphertext` (base64url).
- **Rotation (`E-01`, `F1-02`, `G1-04`):** Store `enc_key_version` alongside encrypted columns; decryption resolves the matching key version from `TOKEN_ENCRYPTION_KEYS_JSON` + active `TOKEN_ENCRYPTION_KEY`/`TOKEN_ENCRYPTION_KEY_VERSION`. **All** token-encryption write paths (OAuth connect/reconnect in `lib/oauth-service.ts` AND hourly refresh in `lib/spotify-token-manager.ts`) validate and encrypt through `buildEncryptionKeyring()`. On every expired-token refresh (`commit_spotify_refresh` CAS), **both** `access_token_enc` and any legacy-version `refresh_token_enc` (even when Spotify omits a rotated refresh token) are re-encrypted atomically under the active key version — zero read-path write contention or lock overhead. Operators must keep old keys in `TOKEN_ENCRYPTION_KEYS_JSON` until all active connections have refreshed or reconnected (no rows remain encrypted under the retiring version). Idle/disconnected accounts retain their prior ciphertext version until reconnect.

---

## 3. Session, PoP v3 & Ownership Enforcement

- **Public extension ID is NOT authentication.** Any caller can forge an `Origin` header or send a known Chrome extension ID.
- **Proof-of-Possession v3 (`smarttabs:pop:v3`):** Protected endpoints (`session`, `session/refresh`, `disconnect`, `me`, `install/verify`, `install/rotate`, `install/revoke`, `install/switch-account`) require **both** a valid SmartTabs session token **and** a valid ECDSA P-256 SHA-256 signature (`^[A-Za-z0-9_-]{85}[AQgw]$`, exact canonical 64-byte IEEE P1363 raw `r || s` with zero trailing padding bits) over a length-prefixed UTF-8 canonical payload bound to `(purpose, install_id, pubkey_thumbprint, http_method, canonical_path, canonical_query_string, body_sha256, challenge_id, nonce, canonical_utc_expires_at)`. Legacy `v1` helpers and `v2` payloads are retired/rejected. No bearer-only fallback exists.
- **Canonical query-string binding (`POP-02`):** Query strings are decoded (`+` → space), validated (rejecting malformed percent-encoding, empty keys, and duplicate parameter names), re-encoded per strict RFC 3986 (uppercase hex, encoding `! ' ( ) *`), and sorted lexicographically by encoded key on both extension (`BetterTab/js/install-identity.js`) and backend (`smarttabs-auth/lib/pop-protocol.ts`).
- **Canonical UTC timestamp (`POP-04`):** `expires_at` must match strict ISO-8601 (`Z` or `±HH:MM` offset) and is normalized via `new Date(Date.parse(iso)).toISOString()` (`YYYY-MM-DDTHH:mm:ss.sssZ`) on both sides before signing and verifying to eliminate PostgreSQL/PostgREST format drift.
- **Protected refresh challenge & rotation ordering (`POP-01`, `AUDIT-02`):** `POST /api/v1/install/challenge` uses `authenticateForChallenge()`, permitting previously `rotated` tokens **exclusively** for `purpose='session_refresh'` targeting `POST /api/v1/spotify/session/refresh` (empty query string). All other purposes strictly require `authenticateSession()`. `refresh/route.ts` uses `lookupSessionForRefresh()` → mandatory PoP v3 verification **first** → atomic `rotateSession()`, so invalid PoP never mutates family state, concurrent refresh within the 10s grace window returns `409 SESSION_ROTATION_CONFLICT`, and post-grace replay with valid PoP revokes the session family (`401`).
- **`connect` PoP gate & lifecycle recovery (`POP-03`, `AUDIT-01`):** Installation identity validity is separated from Spotify connection validity for reconnection:
  - Unregistered `install_id`: one-time bootstrap permitted on `POST /api/v1/spotify/connect` (`POST /api/v1/install/connect-challenge` returns `404`).
  - Registered active `install_id` (even after disconnect, session expiry, or token revocation): `POST /api/v1/install/connect-challenge` (rate-limited per IP and `install_id`, strictly scoped to `purpose='connect'`, `POST /api/v1/spotify/connect`, empty query string) issues a short-lived single-use challenge. `consume_install_challenge_v3` (`008`) accepts `active`, `disconnected`, and `reconnect_required` connections **for `purpose='connect'` only** — all other purposes strictly require `status='active'`. Fresh OAuth is still required; old revoked tokens/sessions are never revived.
  - Revoked installation (`status='revoked'`) or missing/corrupted private key: blocked cleanly without silent key regeneration or re-registration.
- **Dual-proof account switching (`POP-03`, `AUDIT-03`):** `POST /api/v1/install/switch-account` requires **both** a valid session for the **new** Spotify account and a valid PoP v3 signature (`purpose='switch_account'`) from the **current** registered private key. PostgreSQL RPC `switch_installation_account` (`008`) atomically locks `spotify_connections` (ordered by `id`) → `install_identities` → reasserts `v_ident.connection_id IS NOT DISTINCT FROM v_old_conn_id` (returning retryable `'conflict'` → `409` on concurrent switch race) → `extension_sessions` (`ORDER BY id`) → `install_challenges`, revokes the old account's sessions on that installation only, invalidates all pending challenges, and rebinds `install_identities.connection_id`.
- **Fail-closed atomic single-use challenges (`POP-05`, `POP-06`, `AUDIT-04`):** Legacy v1 `consume_install_challenge` is dropped (`008`). `install_challenges` enforces `NOT NULL` on `connection_id`, `http_method`, `request_path`, and `query_string`. `consume_install_challenge_v3` verifies all bindings under canonical lock order (`spotify_connections` → `install_identities` → `install_challenges`), rejects `NULL` inputs fail-closed, and marks `consumed_at` atomically. `rotate_install_public_key` enforces the same canonical lock order plus explicit `p_connection_id` ownership verification. All `SECURITY DEFINER` RPCs pin `SET search_path = pg_catalog, public, pg_temp` and grant `EXECUTE` exclusively to `service_role`.
- Every protected `/api/v1/spotify/*` request hashes the SmartTabs session token (SHA-256) and verifies `revoked_at IS NULL AND expires_at > now()` (except `session/refresh`, which permits `revoked_reason = 'rotated'` as described above).
- Server resolves `connection_id` strictly from the authenticated `extension_sessions` row — **never** from client-supplied `connection_id` or `spotify_user_id` parameters.
- Cache keys in `spotify_api_cache` are always scoped by `connection_id` to prevent cross-user leakage.
- Row Level Security (RLS) is enabled on all tables across `001`–`007` with **zero public policies** (`anon` / `authenticated` blocked). Application-level authorization is enforced independently on every route.

---

## 4. API Response Contract & Error Catalogue

All backend responses follow a strict envelope with zero stack traces, SQL errors, server paths, or token values:

**Success:**
```json
{ "success": true, "data": {}, "error": null }
```

**Error:**
```json
{
  "success": false,
  "data": null,
  "error": {
    "code": "SPOTIFY_SESSION_EXPIRED",
    "message": "Your Spotify connection has expired. Please reconnect."
  }
}
```

| Code | HTTP | Meaning |
|---|---|---|
| `INVALID_REQUEST` | 400 | Request validation failed |
| `UNAUTHORIZED` | 401 | Missing/invalid/expired/revoked SmartTabs session |
| `SPOTIFY_SESSION_EXPIRED` | 401 | Spotify refresh failed or authorization was revoked |
| `OAUTH_INVALID_STATE` | 400 | OAuth state missing, unknown, expired, or already used |
| `OAUTH_PAIRING_FAILED` | 403 | Pairing secret mismatch or wrong installation |
| `SPOTIFY_FORBIDDEN` | 403 | Missing scope, tier restriction, or ineligible account |
| `SPOTIFY_PREMIUM_REQUIRED` | 403 | Playback command requires Spotify Premium |
| `SPOTIFY_NO_ACTIVE_DEVICE` | 404 | No active Spotify Connect device available |
| `RATE_LIMITED` | 429 | Backend or Spotify rate limit exceeded (`Retry-After` respected) |
| `UPSTREAM_UNAVAILABLE` | 502 | Spotify API unavailable or returned invalid response |
| `INTERNAL_ERROR` | 500 | Safe generic server error (details logged redacted server-side) |

---

## 5. Logging & Redaction (`smarttabs-auth/lib/logger.ts`)

Structured JSON logger automatically redacts keys matching `token`, `secret`, `authorization`, `cookie`, `password`, `pairing`, `service_role`, `encryption_key`, `client_secret`, `(^|_)code$`, `nonce`, `signature`, `(^|_)state$`, and `jwk` (case-insensitive, recursive across nested objects and arrays) before writing output (`E-03`). Ordinary diagnostic fields such as `errorCode` and `status` remain readable.

---

## 6. Chrome Extension Backup Safety

Both `exportBackup()` and crash-recovery `showRecovery()` in `BetterTab/js/app.js` share `buildSafeExportData()`, enforcing a strict positive allowlist (`state`, `notes`, validated `data:image/` `/^icon:[\w-]{1,60}$/`, plus `broken:state` only in recovery exports) and stripping `agenda` ICS URLs (`EXT-AUD-02`). Neither Spotify tokens, opaque SmartTabs session credentials, AI config/keys, nor installation identity material are ever exported in backups or recovery downloads.

---

## 7. Threat Summary

| Threat | Mitigation |
|---|---|
| OAuth CSRF / replay | Single-use CSPRNG `state` stored as SHA-256 hash; atomic DB update |
| Transaction substitution / hijacking | Separate `pairing_secret` hash verified with `timingSafeEqual` + `install_id` check |
| Database dump exposes refresh tokens | AES-256-GCM encryption; key stored only in Vercel env, never DB |
| Cross-user data leakage | Ownership resolved strictly from session row; `connection_id`-scoped cache keys |
| Token leak via logs/errors | Automatic logger redaction + strict normalized error envelope |
## 8. Phase 4.4G Operational Hardening (`F1-01`–`F1-06`)

| Item | Control |
|---|---|
| `F1-01` / `G1-01`–`G1-03` / `G21-01` / `G221-01` | `GET /api/internal/cleanup` (`maxDuration = 60`) requires `Authorization: Bearer <CRON_SECRET>` (min 32 chars, SHA-256 `timingSafeEqual`, fails closed `503` unconfigured / `401` unauthorized, `Cache-Control: no-store`). Scheduled daily (`0 3 * * *`) in `vercel.json` (Hobby-compatible; Pro may tighten). Executes bounded, multi-batch `public.cleanup_expired_operational_records(p_batch_limit)` (`migrations/010` + `012` function-scoped `statement_timeout = '3s'`, `lock_timeout = '1s'`, `FOR UPDATE SKIP LOCKED`, `service_role` only; up to `10` batches / `7s` internal budget / `3s` per-RPC deadline with `AbortSignal` and explicit single-settlement `invokeWithDeadline()`, stopping before another batch when remaining budget `< max(1.5s, maxBatchMs)` and reporting `truncated`). Backed by `idx_install_challenges_expires` (`011`). Legacy unbounded `cleanup_expired_rate_limits()` is dropped (`011`). |
| `G1-02` / `M13-01`–`M13-03` (`014`, replaces `013` fn; **wired in H.3A**) | Historical `013` remains immutable. `migrations/014_atomic_session_family_cleanup.sql` replaces `public.cleanup_dead_extension_sessions(p_batch_limit, p_retention_days)`: (1) **`M13-01`:** `NULL` defaults to `90`; values `< 90` or `> 3650` raise SQLSTATE `22023` (no silent clamping); fixed elapsed-hour cutoff `make_interval(hours => v_days * 24)` (`<= v_cutoff`, DST/timezone-invariant). (2) **`M13-02`:** `p_batch_limit` caps candidate **families** (`1..10,000`, oldest-dead first); locks every row via `ORDER BY es.id FOR UPDATE OF es SKIP LOCKED`; skips entire family if any row is locked/live/newer; deletes all locked rows of an approved family in one statement (no row-level `LIMIT`, protecting `replaced_by_session_id` links). (3) **`M13-03`:** `BEFORE INSERT` trigger `trg_extension_sessions_family_guard` takes transaction-scoped `pg_advisory_xact_lock(hashtextextended('smarttabs:session_family:' \|\| family_id::text, 0))` and rejects attaching a live session row to an existing completely dead family (`23514`); cleanup uses non-blocking `pg_try_advisory_xact_lock` on the same key. Residual limit: direct superuser/`service_role` SQL bypassing triggers (`session_replication_role = replica`) or manually resetting `revoked_at`/`expires_at` via `UPDATE` is outside trigger scope (`M14-01`/`M14-02`, accepted LOW). Disconnect retains `spotify_connections` with `status = 'disconnected'` and wiped `'{}'::jsonb` tokens. Verified on disposable PG 18.3 (H.2.4/H.2.5) and staging Supabase HTTP (`6/6`, H.3B); wired into `GET /api/internal/cleanup` (`100` families, `90` days) in H.3A. Production Cron activation remains pending. |
| `F1-02` | Avoids unguarded read-path write contention; re-encrypts legacy-version `refresh_token_enc` atomically during the existing `commit_spotify_refresh` CAS commit whenever Spotify omits a new `refresh_token` (`needsReencryption()`). |
| `F1-03` | `validateAppBaseUrl()` enforced in both `POST /api/v1/spotify/connect` and `createConnectTransaction()` **before** PoP lookup or DB transaction creation (HTTPS required in production; zero localhost fallback). |
| `F1-04` / `EXT-AUD-01` | `authEpoch` in `BetterTab/js/spotify-api.js` increments (and clears cache) on **every** session invalidation transition: local expiry, failed refresh saving `reconnect_required`, server-reported `reconnect_required` (guarded by `reqEpoch === authEpoch`), disconnect, reconnect, URL change, and cross-tab `storage.onChanged`. Phase 4.4H.11 also guards every async boundary inside `connectSpotify()` and `ensureBackendIdentityBound()` with `callerEpoch = authEpoch`. |
| `F1-05` (CSP Residual — Accepted Deferred Risk) | `next.config.ts` enforces `default-src 'self'`, `script-src 'self' 'unsafe-inline'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' https://*.scdn.co https://*.spotifycdn.com data:`, `connect-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self' https://accounts.spotify.com`, `frame-ancestors 'none'`, and `upgrade-insecure-requests` (prod). **`'unsafe-inline'` residual risk:** inline script/style execution would be permitted if an XSS injection ever occurred. Mitigated today by React auto-escaping, zero `dangerouslySetInnerHTML`, strict URL/image allowlists, and `frame-ancestors 'none'`. **Why deferred:** Next.js `15.5.31` App Router emits inline SSR/RSC bootstrap tags; per-request nonce `middleware.ts` forces static `/privacy` and `/terms` dynamic and requires live hydration testing. **Reopening conditions:** execute during/after H4 live Chrome QA if CSP errors, new user-generated HTML rendering, or compliance requirements mandate nonce-based CSP. |
| `F1-06` | `tests/hardening-44g.test.mjs` asserts actual state transitions for disconnect-during-refresh, reconnect-during-refresh (stale success AND stale failure), local-expiry epoch invalidation, 3 concurrent `401` callers sharing 1 refresh with unique PoP v3 challenges/signatures, `409` cross-tab session adoption, and clean termination on second `401`. |
