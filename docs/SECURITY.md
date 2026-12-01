# Security Model & Controls

## Authentication & sessions
- Passwords: PBKDF2-SHA256, 390k iterations, per-user random salt, constant-time compare.
- Sessions: short-lived JWT (HS256) Bearer tokens; expiry configurable (`ACCESS_TOKEN_EXPIRE_MINUTES`).
- No auth cookies ⇒ CSRF not applicable to the API (Authorization header is not auto-attached
  cross-site). If you later add cookie sessions, add CSRF tokens + SameSite=Strict.
- Bootstrap admin from env; change password on first login (UI: user menu → Change password).

## Authorization (RBAC)
- `admin`: everything incl. settings, sources, credentials, users, audit.
- `analyst`: scans, imports, manual entries, quotes, calculations, baskets.
- `viewer`: read-only.
- Enforced server-side per route (`require_role`), not just hidden in UI.

## Secrets
- Connector credentials encrypted at rest (Fernet; key derived from `SECRET_KEY` via SHA-256).
  API returns labels only — values are never serialized. Rotate `SECRET_KEY` ⇒ re-enter credentials.
- Structured logs pass a redaction filter (password/token/api_key/Bearer/DB-URL patterns).
- `.env` is gitignored; `.env.example` contains placeholders only. Frontend bundle contains no
  secrets (backend origin is a server-side env used by Next rewrites).

## Input & URL safety
- Pydantic validation on every request body; CSV uploads capped at 5 MB with row-level validation.
- SSRF guard on all user-supplied and connector URLs: scheme allowlist (http/https), no embedded
  credentials, block localhost/private/link-local/reserved IPs and internal hostnames, DNS
  resolution check (fail-closed on resolution errors).
- Website content is untrusted: AI prompts wrap it as data with an explicit system guard; the AI
  has no shell/tool execution — only approved, typed functions.

## Rate limiting & politeness
- Per-IP token buckets: 600 req/min global, 20 req/min on `/api/auth/*` (in-process; use a
  Redis-backed limiter for multi-replica deployments).
- Per-domain minimum interval between connector requests; exponential backoff on failures/429;
  request budgets and runtime caps per scan.

## Scraping ethics (enforced)
- `ALLOW_PUBLIC_SCRAPING=false` by default; robots.txt checked per path (RFC 9309 semantics:
  404 ⇒ allowed, 5xx/unreachable ⇒ conservative deny).
- CAPTCHA/login/anti-bot markers ⇒ `restricted`, never bypassed. No proxy/identity rotation.

## Browser sandboxing
- Playwright runs only in the dedicated worker container, non-root, `no-new-privileges`,
  isolated from the API process. Chromium `--no-sandbox` is confined to the container boundary.

## Auditability
- `audit_logs` records auth events, scans, imports, settings/source changes, quotes, calculations,
  AI token usage. Financial calculations store full inputs + engine version.
- Append-only history tables preserve prior observations.

## Known gaps / next steps
- Refresh tokens / token revocation list (currently expiry-only logout).
- Redis-backed distributed rate limiting; per-user quotas.
- At-rest DB encryption and off-host backup verification drills.
- Dependency pinning is exact; add `pip-audit`/`npm audit` to CI.
- CSP headers and HSTS at the reverse proxy (see DEPLOYMENT.md).
