# Phase-by-Phase Implementation Report (2026-12-01)

## PHASE 1 — Foundation ✅
**Implemented:** monorepo structure; FastAPI + SQLAlchemy 2 + Alembic (35 tables, migration applied);
PBKDF2/JWT auth + RBAC + audit; Next.js 14 dashboard shell (14 nav pages); source management with
encrypted credentials; scan job system (jobs/stages/tasks/errors); background worker (Celery +
documented thread fallback); Docker Compose (db/redis/api/worker/beat/frontend/backup); `.env.example`.
**Tested:** auth, RBAC, migrations, settings validation, credential encryption, secret hygiene.
**Works:** login, dashboard, source CRUD/test, scan creation/dispatch.
**Incomplete:** refresh-token revocation; Redis-backed distributed rate limiting.
**Credentials needed:** none for foundation; change bootstrap admin password.
**Next:** phase 2 connectors.

## PHASE 2 — Nepal research ✅
**Implemented:** connector framework (validate_configuration/check_access/fetch/normalize/
validate_data/save/get_status/get_last_success/report_error); Daraz embedded-JSON parser;
Gyapu/Thulo JSON-LD connectors; generic configurable connector; robots.txt + policy gates;
CSV fallback with preview/commit; manual entry; normalization + conservative dedup; append-only
price/review history; live scan progress UI (stages, per-source tasks, errors).
**Tested:** dedup, history retention, CSV re-import idempotency, honest restricted statuses,
full pipeline E2E, pause/resume/cancel with resumable cursors.
**Works:** everything above; live scan completed 10 stages with isolated source failures.
**Incomplete/limited:** live collection impossible from sandbox (egress allowlist — verified);
Daraz robots.txt likely disallows search paths on real hosts ⇒ CSV/API path recommended.
**Credentials needed:** Daraz Open Platform app key/secret for API access (optional).
**Next:** trends + China sourcing.

## PHASE 3 — Trends & China sourcing ✅
**Implemented:** Google Trends unofficial widget client (labelled, honest failures) + CSV export
importer with deterministic direction/seasonality; Alibaba + 1688 connectors with anti-bot
detection ⇒ restricted (never bypass); manual supplier URL entry; verified/negotiated/unverified
quotation system; supplier + supplier_listing models with indicative-vs-verified separation.
**Tested:** trends CSV import → scoring factor; supplier/quote API; SSRF rejection; scan stage 3/6
honest failure reporting.
**Works:** CSV trends path end-to-end; manual quotation path end-to-end.
**Incomplete:** official Alibaba/1688 API clients (need approved developer accounts).
**Credentials needed:** Alibaba Open Platform app; 1688 partner access or sourcing-agent feed.
**Next:** AI intelligence.

## PHASE 4 — AI intelligence ✅ (optional-by-design)
**Implemented:** OpenAI structured-JSON client (timeouts, retries, token-usage audit, untrusted-
content guard); agents: keyword generation (en/zh), match assist, HS suggestion (always
must_verify), opportunity narrative from DB facts only; deterministic matching engine (text,
category, spec quantities with unit normalization, variants, pHash image comparison when bytes
exist); explainable 8-factor supplier ranking; demand signals (observed_popularity /
estimated_demand / unavailable — never fake sales); opportunity analysis with explanations.
**Tested:** matching confidence + missing-evidence penalties, ranking explanations, no-merge-on-
name-similarity, AI-disabled honesty (deterministic fallbacks).
**Works:** full deterministic intelligence without any API key.
**Incomplete:** image bytes collection (sandbox network); embeddings-based matching (pluggable).
**Credentials needed:** `OPENAI_API_KEY` to enable AI assists (optional).
**Next:** financial engine.

## PHASE 5 — Financial engine ✅
**Implemented:** sourced FX/customs/shipping reference tables (no hardcoded rates, effective
dates, verified flags, staleness); HS code management with manual verification; deterministic
Decimal landed-cost engine v1.0.0 (CIF→duty→excise→VAT chain, freight by weight/min-charge,
insurance, clearance, local transport, packaging, commissions, payment fees, marketing, delivery,
returns, break-even price/quantity, 3 editable scenarios, warnings, audit storage); auto-calc in
scan stage 7 (skips with reasons when data missing); budget planner (MOQ enforcement, conservative/
normal capital, concentration + single-product warnings); calculator UI with prefill from stored rates.
**Tested:** hand-computed exact math, scenario ordering, validation, missing-data warnings,
basket evaluation, defaults endpoint honesty.
**Works:** everything above.
**Incomplete:** official tariff bulk importer beyond CSV; volumetric-weight basis option.
**Credentials needed:** none — admin must enter sourced rates (NRB, Customs tariff, forwarder quotes).
**Next:** production readiness.

## PHASE 6 — Production readiness ✅ (core) / ongoing
**Implemented:** Docker Compose production topology; Playwright worker image (Chromium, non-root,
no-new-privileges); HTTPS reverse-proxy guide; nightly pg_dump backups + retention; structured
redacted JSON logs; optional Sentry hook; security review doc; retry/recovery (backoff, resumable
tasks, partial commits); performance-conscious pagination limits; complete docs (README,
ARCHITECTURE, DATA_SOURCES, DEPLOYMENT, SECURITY, LIMITATIONS, TESTING).
**Tested:** 48 backend tests green; frontend production build clean; live E2E through the proxy.
**Works:** dev preview + documented production path.
**Incomplete:** CI pipeline, pip-audit/npm-audit automation, Redis rate limiter, SMTP send path,
off-host backup drills, load testing on real host.
**Credentials needed:** deployment host, domain/TLS, optional Sentry DSN + SMTP.
**Next:** see LIMITATIONS.md priority list.
