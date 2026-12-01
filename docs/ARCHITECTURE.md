# Architecture

## Services (logical separation)

| Service | Implementation | Notes |
|---|---|---|
| A. Frontend dashboard | `frontend/` Next.js 14, TS, Tailwind | Browser calls only relative `/api`; Next server proxies to backend (`BACKEND_ORIGIN`, server-side env) |
| B. FastAPI backend | `backend/app/main.py` + `app/api/*` | OpenAPI docs at `/docs`; Bearer JWT; rate-limit middleware |
| C. Research orchestrator | `app/services/orchestrator.py` | 10-stage pipeline, checkpoints, resumable tasks |
| D. Nepal connectors | `app/connectors/nepal.py` | Daraz (embedded JSON), Gyapu/Thulo (JSON-LD), generic configurable |
| E. China connectors | `app/connectors/china.py` | Alibaba, 1688, generic; manual/CSV fallbacks |
| F. Trends connector | `app/connectors/trends.py` | Unofficial widget client + CSV export importer |
| G. Browser workers | `app/workers/browser.py`, `Dockerfile.worker` | Playwright/Chromium, isolated container, non-root |
| H. Matching engine | `app/services/matching.py` + `app/ai/agents.py` | Deterministic core; optional AI assist |
| I. Demand/competition | `app/services/demand.py`, `scoring.py` | Evidence-labelled signals |
| J. Landed cost | `app/finance/landed_cost.py` | Decimal, versioned, 3 scenarios |
| K. Opportunity scoring | `app/services/scoring.py` | Configurable weights, missing-data aware |
| L. PostgreSQL | `app/models.py`, Alembic | SQLite dev fallback documented |
| M. Redis queue | `app/workers/celery_app.py` | Thread runner fallback in dev |
| N. Notifications/reports | `app/services/reports.py`, notifications API | In-app; SMTP hooks in config |

## Scan pipeline (manual trigger)

1. **Create scan job** — UUID, config snapshot (categories, sources, depth, limits), 10 stage rows,
   per-(source × category × keyword) task rows. Duplicate active scans rejected unless allowed.
2. **Nepal discovery** — per-task: `check_access` (cached per source) → `fetch` pages (cursor-based,
   resumable) → `normalize` → `validate_data` → `save` (idempotent upsert + history). Requests counted
   against budget; per-domain minimum interval; exponential backoff; robots.txt respected.
3. **Trend discovery** — one keyword per category; unofficial client or honest failure; CSV imports
   land in the same history table.
4. **Normalization** — unlinked listings → canonical products. Auto-merge only on identical
   normalized title + compatible brand/model; near-duplicates flagged for manual review.
5. **Balanced depth** — preliminary scores for all touched products; select ≥ threshold (or all in
   `deep` mode) → create stage-6 tasks per selected product × China source.
6. **China discovery & matching** — connector tasks (honest restrictions), then deterministic
   matching of *all* supplier candidates (incl. manual/CSV) against deep products; supplier ranking.
7. **Landed cost** — best strong/possible match + verified quote if present + stored FX/customs/
   shipping rates → deterministic calculation; missing reference data ⇒ skipped with reason, never
   invented rates.
8. **Opportunity scoring** — final scores with financials; explanations + missing inputs persisted.
9. **Report generation** — ranked opportunities, matches, costs, failures, disclaimers → `reports`.
10. **Completion** — summary counts, duration, remaining work; notification; status
    `completed`/`partial`.

### Control & resource management
- Pause/resume/cancel via DB flags checked between every work unit (`_checkpoint`).
- Limits: `max_runtime_seconds`, `max_requests`, `max_pages_per_keyword`, per-domain interval,
  browser concurrency. "Unlimited" = continue until coverage or a cap — never infinite.
- Failures isolated per source/task (`scan_job_errors`), retries ≤ 3 with backoff, partial results
  committed continuously; previously collected data never erased.
- Resuming re-runs only `pending/running/failed` tasks from stored cursors.

## Data provenance model
Every research row carries: `source_name`, `source_url`, `collected_at`, `data_kind`
(observed/estimated/indicative/verified/unavailable), `verification_status`, `confidence`,
`is_demo`. History tables (`listing_price_history`, `listing_review_history`,
`search_trend_history`, `opportunity_scores`) are append-only.

## AI boundary
- AI (optional, OpenAI structured JSON) does: keyword generation, match assistance, HS suggestion
  (always flagged unverified), narrative explanations from DB facts.
- AI never: computes money, invents missing values, executes tools/shell, or treats website text
  as instructions (system guard + data-only payloads). Token usage audited.
