# SmartTabs — Phase 4 Backend Setup Guide (`smarttabs-auth`)

> [!NOTE]
> **Historical Notice (Superseded by BYOSA):** Sections describing a single global `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` are superseded by the **Bring Your Own Spotify App (BYOSA)** architecture (`migrations/015_spotify_byosa.sql` and `smarttabs-auth/docs/SPOTIFY_BYOSA_SETUP_GUIDE.md`). Retained here for migration and audit history.

The SmartTabs Spotify backend lives in its own **separate Git repository** (`smarttabs-auth`) next to the extension repo (`../smarttabs-auth` relative to `BetterTab/`). It deploys independently to **Vercel** as a Next.js `15.5.31` (App Router) + TypeScript project using **Supabase PostgreSQL**.

---

## 1. Repository & Architecture Overview

- **31 Next.js routes:** `28` API routes (PoP v3 installation identity, hosted OAuth & pairing, session lifecycle, 10 Spotify Web API proxy routes, `/api/health`, `/api/internal/cleanup`) + `3` portal/legal pages (`/connect`, `/privacy`, `/terms`).
- **7 RLS-protected PostgreSQL tables** (zero `anon`/`authenticated` policies; `service_role`-only RPCs):
  1. `spotify_connections` (metadata + AES-256-GCM encrypted tokens; disconnect keeps row with `status = 'disconnected'` and wiped `'{}'::jsonb` tokens)
  2. `oauth_transactions` (10m TTL, single-use, hashed state & pairing secret)
  3. `extension_sessions` (7d rotatable opaque session hashes, family replay detection, atomic 90-day dead-family cleanup via `014` wired into `GET /api/internal/cleanup`)
  4. `spotify_api_cache` (`connection_id`-scoped response cache; wiped on disconnect)
  5. `install_identities` (non-extractable client P-256 public keys & thumbprints)
  6. `install_challenges` (single-use PoP v3 challenges; indexed on `expires_at` by `011`)
  7. `rate_limit_buckets` (SHA-256 hashed distributed fixed-window counters)

---

## 2. Migrations Inventory (`001`–`014`, Forward-Only)

Never modify already-applied historical migrations. Apply sequentially in order:

| Migration | Purpose |
|---|---|
| `001_spotify_init.sql` | Initial 4 tables, RLS, `updated_at` trigger |
| `002_spotify_oauth_atomic.sql` | Atomic OAuth callback & pairing RPCs |
| `003_session_lifecycle.sql` | Session families, replay detection, rotation & disconnect RPCs |
| `004_concurrency_and_leases.sql` | `token_version` CAS, DB refresh leases, 10s rotation grace, canonical lock order |
| `005_install_identity.sql` | `install_identities`, `install_challenges`, key rotation & revocation RPCs |
| `006_pop_v2_and_binding.sql` | PoP v2 challenge binding columns & account binding |
| `007_pop_v3_remediation.sql` | PoP v3 `NOT NULL` bindings & fail-closed consumption RPC |
| `008_lifecycle_recovery_and_audit_fixes.sql` | `connect` reconnect recovery, post-lock `switch_installation_account`, dropped legacy v1 RPC |
| `009_security_hardening_and_rate_limits.sql` | Atomic `upsert_spotify_connection_on_reconnect`, `rate_limit_buckets`, `consume_rate_limit` |
| `010_operational_cleanup.sql` | Bounded `cleanup_expired_operational_records(integer)` (`FOR UPDATE SKIP LOCKED`) |
| `011_cleanup_indexes_and_retention.sql` | `idx_install_challenges_expires` (consumed + unconsumed); dropped legacy `cleanup_expired_rate_limits()` |
| `012_cleanup_statement_timeout.sql` | Function-scoped `statement_timeout = '3s'` & `lock_timeout = '1s'` on operational cleanup RPC |
| `013_session_family_retention.sql` | `idx_extension_sessions_family_all` & initial (superseded, immutable) `cleanup_dead_extension_sessions(integer, integer)` |
| `014_atomic_session_family_cleanup.sql` | Replaces cleanup RPC: strict `90..3650` exception (`22023`), DST-safe `24h * days` cutoff (`<=`), family-atomic `p_batch_limit` (no row-level `LIMIT`), `BEFORE INSERT` trigger `trg_extension_sessions_family_guard` (`23514`) + shared advisory lock |

---

## 3. Environment Variables (Staging & Production Separated)

Copy `smarttabs-auth/.env.example` to `smarttabs-auth/.env.local` for local dev. **Never commit secrets or reuse staging secrets in production.**

| Variable | Class | Notes |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | **Required** | Central Spotify app 32-char hex Client ID (server-only) |
| `SPOTIFY_CLIENT_SECRET` | **Required** | Server-only; **never** expose to extension/browser |
| `SPOTIFY_REDIRECT_URI` | **Required** | Exact registered callback URL (`https://<domain>/api/v1/spotify/callback`) |
| `SUPABASE_URL` | **Required** | Dedicated project per environment (`smarttabs-auth-dev` vs `smarttabs-auth-prod`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Required** | Server-only; bypasses RLS |
| `TOKEN_ENCRYPTION_KEY` | **Required** | 32-byte AES-256-GCM active key (64 hex or base64) |
| `TOKEN_ENCRYPTION_KEY_VERSION` | **Optional** (default `v1`) | Active key version label (1–16 chars) |
| `TOKEN_ENCRYPTION_KEYS_JSON` | **Optional** | Previous decryption keys JSON map during rotation (`{"v1":"..."}`) |
| `CRON_SECRET` | **Required in Staging/Prod** | ≥ 32 random chars (`openssl rand -hex 32`); cleanup endpoint fails closed `503` if absent/short |
| `APP_BASE_URL` | **Required** | Bare HTTPS origin in production (no path/query/userinfo) |
| `API_BASE_URL` | **Required** | Bare HTTPS origin in production |
| `EXTENSION_ID` | **Required** | 32-char Chrome extension ID (metadata only — **NOT** user auth) |
| `ALLOWED_EXTENSION_ORIGINS` | **Required** | Comma-separated `chrome-extension://` allowlist |
| `ALLOW_INSECURE_LOCALHOST_REDIRECT` | **Dev-only** | Never set `true` in production |

*(Removed in Phase 4.4H.2: unused `SESSION_SIGNING_SECRET` [`E-02`]. Live PG tests additionally accept `TEST_SUPABASE_URL` and `TEST_SUPABASE_SERVICE_ROLE_KEY` on disposable dev DBs only.)*

---

## 4. Vercel Cron & Operational Cleanup

- `vercel.json` schedules daily `GET /api/internal/cleanup` (`"0 3 * * *"`, compatible with Hobby & Pro; Pro may tighten).
- Route exports `maxDuration = 60`; internal application budget is `7,000 ms` shared across operational and session-family cleanup, with `3,000 ms` per-RPC timeout + `AbortSignal` (single-settlement `invokeWithDeadline()`), `1,500 ms` min batch headroom, `< 50 ms` fail-closed cutoff before session cleanup, and DB-side `statement_timeout = '3s'` / `lock_timeout = '1s'` on both `cleanup_expired_operational_records` (`012`) and `cleanup_dead_extension_sessions` (`014`).
- **Vercel setup:** Set `CRON_SECRET` (≥ 32 chars) in Vercel Project Settings → Environment Variables → **Production**. Vercel sends `Authorization: Bearer <CRON_SECRET>` on Production scheduled invocations only (not Previews).
- **Monitoring (`A3A1-06`):** Alert on HTTP `503`, HTTP `401`, `cleanup.session_families_failed`, `cleanup.session_families_timeout`, `truncated: true` (operational backlog), and `sessionFamilies.mayHaveMore: true` (conservative dead session-family row-limit hint; `unit: "rows"`). Do **not** rely solely on `cleanup.completed`, which emits before session-family cleanup runs.
- **90-day session retention (`014`, supersedes `013` fn):** `lib/cleanup-service.ts` wires `GET /api/internal/cleanup` to execute `public.cleanup_dead_extension_sessions(100, 90)` (`p_batch_limit = 100` families, max `500`; `p_retention_days = 90`, valid range `90..3650`, SQLSTATE `22023` server-side) **after** operational-record cleanup under the shared `7,000 ms` deadline, failing closed (`503`) if either RPC fails or times out. Returns `sessionFamilies: { deleted, unit: "rows", batchLimit: 100, retentionDays: 90, mayHaveMore }` (`mayHaveMore` is `deleted >= batchLimit`). Protected by `trg_extension_sessions_family_guard`, per-family advisory locks, `statement_timeout = '3s'`, and `lock_timeout = '1s'`. Live PostgreSQL 18.3 concurrency tests passed in Phase 4.4H.2.4 (audited in H.2.5) and `6/6` live staging Supabase PostgREST HTTP tests passed in Phase 4.4H.3B. Production Cron activation, `SEC-ROT-01` staging credential rotation, live Chrome E2E, and Spotify Business Tier approval (`REL-01`) remain pending.

---

## 5. Key Rotation & Recovery

1. Add old key (`v1`) to `TOKEN_ENCRYPTION_KEYS_JSON` **before** updating `TOKEN_ENCRYPTION_KEY`/`TOKEN_ENCRYPTION_KEY_VERSION` to `v2`.
2. Deploy; all active connections migrate **both** `access_token_enc` and `refresh_token_enc` atomically on next hourly refresh (`commit_spotify_refresh`) or reconnect (`upsert_spotify_connection_on_reconnect`).
3. Verify zero `status = 'active'` rows remain on `v1` via SQL before retiring `v1`.

---

## 6. Local Verification & Deployment

```bash
cd ../smarttabs-auth
npm install
npm run typecheck
npm test
npm run build
```

`smarttabs-auth` is initialized locally in Git (`main` @ `df1c151`, `2` commits, **not pushed**). Push `smarttabs-auth` to its own private GitHub repository before production deployment. Under Spotify Personal Tier, only the app owner + up to 5 allowlisted emails can authenticate; public rollout requires **Spotify Business Tier approval (`REL-01`)**.
