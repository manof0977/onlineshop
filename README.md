> **Non-coder?** Read [OPEN_ME_FIRST.md](OPEN_ME_FIRST.md) — or just double-click `START_WINDOWS.bat` / `START_MAC.command`. In this Arena chat, click the **Dashboard** live preview and log in.

# Import Intelligence — AI-Powered China → Nepal Product Research Platform

A production-oriented web application that researches product demand in Nepal, discovers matching
products and suppliers in China, calculates deterministic landed costs, and ranks import opportunities
for a Nepal-based entrepreneur planning **NPR 100,000–200,000** test inventory.

> **Core principle: no fabricated data.** Every record carries provenance (source, URL, timestamp,
> verification status, confidence). Unavailable data is shown as *Unavailable* — never invented.
> Financial math is deterministic Python (Decimal), never AI free-text. Purchases always require
> manual approval; the system never orders or pays.

---

## What works today

| Area | Status |
|---|---|
| Auth (PBKDF2 + JWT), RBAC (admin/analyst/viewer), audit log | ✅ implemented & tested |
| 14-page Next.js dashboard (overview → settings) | ✅ implemented, builds clean |
| Manual scan pipeline: 10 stages, live progress, pause/resume/cancel, resumable tasks | ✅ implemented & tested |
| Connector framework (9-method interface) with isolated failures, retries, rate limits, robots.txt | ✅ implemented & tested |
| Daraz / Gyapu / Thulo / Alibaba / 1688 / Google Trends connectors | ✅ implemented — **honest restricted/unavailable statuses** where access is not permitted (see `docs/DATA_SOURCES.md`) |
| CSV import fallback (marketplace, suppliers, trends, FX, customs, shipping) + manual entry | ✅ implemented & tested |
| Product normalization & conservative dedup + append-only price/review history | ✅ implemented & tested |
| Nepal→China matching (text/spec/variant/image-hash evidence, confidence, manual review) | ✅ implemented & tested |
| Explainable supplier ranking (8 weighted factors, missing-evidence aware) | ✅ implemented & tested |
| Landed cost engine (Decimal, 3 scenarios, break-even, versioned, auditable) | ✅ implemented & hand-verified tests |
| Opportunity scoring (8 factors, weights sum 100, missing → zero + confidence penalty) | ✅ implemented & tested |
| Budget planner (test baskets, MOQ enforcement, concentration warnings) | ✅ implemented & tested |
| Reports (auto after scan) + CSV & Excel export | ✅ implemented & tested |
| Encrypted credentials, SSRF guard, secret redaction, API rate limiting | ✅ implemented & tested |
| OpenAI agents (keywords, match assist, HS suggestion, explanations) | ✅ implemented — optional; deterministic fallbacks when no API key |
| PostgreSQL + Redis + Celery + Playwright workers via Docker Compose | ✅ configured (production topology) |
| Alembic migrations (35 tables) | ✅ applied & verified |

**49 automated tests pass** (`backend/tests`). See `docs/TESTING.md` and `docs/PHASE_REPORT.md`.

## Architecture

```
frontend/   Next.js 14 + TypeScript + Tailwind (14-page SaaS dashboard)
backend/    FastAPI + Pydantic + SQLAlchemy 2 + Alembic
  app/api/          REST routers (auth, scans, products, suppliers, calculations, …)
  app/services/     orchestrator, ingest, normalize, matching, ranking, scoring, budget, reports
  app/connectors/   base framework + daraz/gyapu/thulo/alibaba/1688/trends
  app/finance/      deterministic landed-cost engine + sourced reference-data lookups
  app/ai/           OpenAI client (structured JSON) + logical agents with fallbacks
  app/workers/      Celery app/tasks + isolated Playwright browser worker
docker-compose.yml  db (Postgres) · redis · api · worker (Chromium) · beat · frontend · backup
```

- **Production:** PostgreSQL, Redis, Celery workers (Playwright/Chromium image), Celery Beat for
  maintenance only. Scans are manual-trigger by default.
- **Sandbox/dev fallback (documented alternative):** SQLite + in-process thread runner when
  Postgres/Redis binaries are unavailable. Same code paths, same migrations. `TASK_RUNNER=auto`
  picks Celery when Redis is reachable.

## Quickstart — dev (this sandbox)

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
cd backend && ../.venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
# separate shell
cd frontend && npm install && npm run build && npm start   # proxies /api → :8000
```

Open the dashboard, sign in with the bootstrap admin from `.env`
(default `admin@example.com` / `ChangeMe123!` — **change it immediately**), then:

1. **Settings → FX · Customs · Shipping** — add dated, sourced rates (nothing is hardcoded).
2. **Nepal Market Research → CSV import** — import real observations you're authorized to collect
   (or use `samples/` synthetic files with the *demo* checkbox to explore the UI).
3. **China Suppliers** — paste supplier URLs / record verified quotations.
4. **Scan Now** — run the pipeline; watch live stages in **Live Research Activity**.
5. **Product Opportunities → product detail** — matches, landed cost scenarios, score explanation.
6. **Budget Planner** — build a diversified test basket within NPR 1–2 lakh.
7. **Reports** — export CSV/Excel.

## Quickstart — production (Docker)

```bash
cp .env.example .env    # set SECRET_KEY, POSTGRES_PASSWORD, ADMIN_PASSWORD, …
docker compose up --build -d
docker compose logs -f api worker
```

HTTPS termination, backups, monitoring: see `docs/DEPLOYMENT.md`.

## Data access honesty

- Public scraping is **OFF by default** (`ALLOW_PUBLIC_SCRAPING=false`). Even when enabled,
  connectors check robots.txt per path, detect CAPTCHA/login walls, and mark sources
  `restricted` — they never bypass, rotate identities, or evade.
- In this sandbox, outbound network is allowlisted (GitHub/npm/PyPI only), so all marketplace
  hosts are unreachable; connectors report `unavailable` with the real error. This is verified
  and documented in `docs/DATA_SOURCES.md`.
- Google Trends connector is clearly labelled **unofficial**; the supported path is importing
  Google Trends CSV exports. Trends values are relative interest, not volumes.
- Review counts are popularity signals, **not units sold**. Verified sales appear only if an
  authorized source provides them (none currently does).
- Supplier listing prices are **indicative**; verified quotations are separate records with
  references and verification status.

## Tests

```bash
cd backend && ../.venv/bin/python -m pytest tests/ -q     # 48 tests
cd frontend && npm run build                              # type-check + production build
```

Fixture data in tests and `samples/` is synthetic and labelled; it is never presented as real
market research (records imported with the demo flag render a **DEMO DATA** tag everywhere).

## Documentation

- `docs/ARCHITECTURE.md` — services, pipeline stages, data flow
- `docs/DATA_SOURCES.md` — per-source access status, what authorization each needs
- `docs/DEPLOYMENT.md` — Docker, HTTPS, backups, monitoring, env reference
- `docs/SECURITY.md` — threat model & controls
- `docs/LIMITATIONS.md` — known limitations and next steps
- `docs/PHASE_REPORT.md` — phase-by-phase implementation/test report
- `docs/TESTING.md` — test inventory & acceptance-criteria mapping

## License

Private project scaffold; add your license before distribution.
