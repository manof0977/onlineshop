# Deployment Guide

## 1. Production topology (Docker Compose)

Services: `db` (Postgres 16), `redis` (7), `api` (FastAPI), `worker` (Celery + Playwright/Chromium),
`beat` (maintenance schedules only), `frontend` (Next.js), `backup` (nightly `pg_dump`, 14-day retention).

```bash
cp .env.example .env
# REQUIRED edits:
#   SECRET_KEY=<long random string>          (JWT + credential encryption key material)
#   POSTGRES_PASSWORD=<strong password>
#   ADMIN_PASSWORD=<strong password>
#   CORS_ORIGINS=https://your-domain         (comma separated; not *)
# Optional: OPENAI_API_KEY, SENTRY_DSN, SMTP_*
docker compose up --build -d
```

- Migrations run automatically at API startup (Alembic `upgrade head`), and the worker image can
  also run them: `docker compose exec api python -c "from app.main import run_migrations; run_migrations()"`.
- Bootstrap admin + categories/keywords/sources are seeded idempotently. **No research data is seeded.**
- The API dispatches scans to Celery (`TASK_RUNNER=celery` in compose). Beat runs only maintenance
  (stale-source marking, notification cleanup) — research stays manual-trigger unless you change it.

## 2. HTTPS (required in production)

Terminate TLS at a reverse proxy in front of `frontend:3000` (and optionally `api:8000` for API-only
clients). Caddy example:

```
research.example.com {
    reverse_proxy frontend:3000
}
```

Nginx example:

```
server {
    listen 443 ssl;
    server_name research.example.com;
    ssl_certificate     /etc/letsencrypt/live/research.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/research.example.com/privkey.pem;
    location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; }
}
```

The browser only ever calls same-origin `/api/*`; Next.js proxies server-side to `BACKEND_ORIGIN`.
No backend URL or secret is embedded in the client bundle.

## 3. Backups

- Compose `backup` service writes `./backups/importai-YYYYMMDD-HHMM.dump` nightly (custom format),
  deletes > 14 days. Copy off-host (rclone/S3) for real durability.
- Restore: `pg_restore -h db -U importai -d importai --clean backups/<file>.dump`
- Dev SQLite: copy `backend/data/app.db*` (WAL mode — checkpoint first: `sqlite3 app.db 'PRAGMA wal_checkpoint(TRUNCATE);'`).

## 4. Monitoring & logs

- Structured JSON logs on stdout with secret redaction (passwords, tokens, DB URLs, Bearer headers).
  Ship with Docker logging driver / Vector / Loki.
- Optional Sentry: set `SENTRY_DSN` and `pip install sentry-sdk` in the API image (hook already wired).
- Health: `GET /api/health`. Meta: `GET /api/meta` (runner mode, DB engine, AI status — no secrets).
- Celery: `docker compose exec worker celery -A app.workers.celery_app inspect active`.

## 5. Resource & scaling notes

- Browser workers: scale `docker compose up -d --scale worker=3`; per-domain rate limits are
  per-process — for multi-replica politeness, lower `PER_DOMAIN_MIN_INTERVAL_SECONDS` accordingly
  or move the limiter to Redis (documented next step).
- API rate limiting is in-process (per-IP token bucket). Behind multiple replicas, replace with a
  Redis-backed limiter (see SECURITY.md).
- SQLite dev fallback is single-process only; do not use it for multi-replica production.

## 6. Environment reference

See `.env.example` for every variable. Key ones:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres DSN (prod) or sqlite path (dev) |
| `REDIS_URL` / `TASK_RUNNER` | Celery broker; `auto|celery|thread` |
| `SECRET_KEY` | JWT signing + Fernet key derivation for credentials |
| `ALLOW_PUBLIC_SCRAPING` | Global policy gate for public HTML collection (default false) |
| `RESPECT_ROBOTS` | robots.txt enforcement (default true; do not disable for third-party sites) |
| `SCAN_MAX_*`, `PER_DOMAIN_MIN_INTERVAL_SECONDS` | Resource caps (also editable in Settings UI) |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | Optional AI agents; deterministic fallbacks otherwise |
| `BACKEND_ORIGIN` | Server-side proxy target for the frontend |

## 7. Upgrades

1. `git pull && docker compose build`
2. `docker compose up -d` (migrations auto-apply; they are additive — history is never dropped)
3. Verify `/api/health`, run a small scan, check Source Management statuses.
