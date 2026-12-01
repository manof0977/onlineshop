# Testing & Acceptance Criteria

Run:

```bash
cd backend && ../.venv/bin/python -m pytest tests/ -q
cd frontend && npm run build   # type-check + production build
```

**Result at delivery: 49 passed** (unit + integration + end-to-end API flow), frontend build clean.
All fixture data is synthetic and labelled (`is_demo`, `synthetic_fixture` source names).

## Test inventory

| File | Covers |
|---|---|
| `test_landed_cost.py` | Hand-computed exact values (purchase 18,000; CIF 21,210; duty 2,121; excise 1,166.55; VAT 3,184.68; landed 30,482.23; contribution 135.18; margin 22.53%; BE price 440.97; BE qty 37), scenario ordering, freight min-charge, missing-freight warning, unverified-price warnings, validation rejects, negative margins surfaced, version recorded |
| `test_scoring.py` | Missing data ⇒ zero score + zero confidence + missing list; demand heuristic; competition scaling; band boundaries (80/65/50); custom weights respected |
| `test_matching_and_normalize.py` | Text similarity, capacity/material spec comparison, classification thresholds, pHash determinism, image similarity requires real hashes, tracking-param canonicalization, **no merge on similar names only**, merge on identical identity, match confidence + missing-evidence reporting |
| `test_ingest_history.py` | Idempotent upsert by canonical URL, price history preserved on change, review history appended, discount derivation |
| `test_security.py` | PBKDF2 roundtrip + salt, JWT tamper rejection, SSRF blocks (localhost/private/link-local/metadata/schemes/creds), log redaction, Fernet encryption + masking |
| `test_api_flow.py` | Login/me/RBAC, settings validation (weights sum 100), 15 seeded categories, honest source statuses, credentials never returned, CSV preview/commit/re-import dedup, manual listing/supplier/quote, SSRF via API, landed-cost API + defaults, **full scan pipeline end-to-end** (10 stages, isolated source failures logged, matching + ranking explanations, auto landed cost with sourced rates, scoring, report + XLSX/CSV exports, dashboard counts, notification), duplicate-scan prevention, **pause→resume→cancel lifecycle** with resumable tasks, budget basket evaluation + concentration warnings, viewer RBAC denials, manual match review, AI-disabled honesty, meta contains no secrets |

## Acceptance criteria mapping (prompt §20)

1. Login ✅ `test_login_and_me`
2. Start scan from dashboard ✅ Scan Now page → `POST /api/scans` (tested)
3. Real backend job ✅ `scan_jobs` + stages + tasks rows (tested)
4. Progress visible ✅ live polling UI + `progress` JSON (tested percent=100)
5. Source failures isolated ✅ restricted sources logged, scan completes (tested)
6. Listings saved ✅ via ingest + API (tested; PostgreSQL in prod, SQLite dev)
7. Duplicates handled ✅ canonical keys + upsert (tested)
8. Price history retained ✅ append-only (tested)
9. Matching confidence ✅ (tested)
10. Supplier ranking explainable ✅ `rank_explanation` factors/notes (tested)
11. Landed cost math ✅ hand-verified (tested)
12. Scoring missing data ✅ (tested)
13. CSV import ✅ preview/commit/errors (tested)
14. Report export ✅ CSV + XLSX (tested, PK zip magic verified)
15. Pause/resume/cancel ✅ deterministic lifecycle test
16. Secrets not exposed ✅ API + logs redaction tests; frontend has no secrets by design
17. Never fabricates ✅ empty DB stays empty; unavailable labelled; demo flag enforced
18. No auto-purchase ✅ no order/payment code paths exist; purchasing_decision=manual_approval

## Live verification in this sandbox (2026-12-01)

- `alembic upgrade head` created 35 tables + version table.
- API + dashboard started; login through the browser-path proxy succeeded.
- Source test: Daraz ⇒ `restricted` (policy), Trends ⇒ `unavailable` (network) — honest.
- Live scan `a8f4e867` completed all 10 stages in 0.32s with 60 tasks, 4 isolated source errors,
  0 fabricated records.
