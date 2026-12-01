# Known Limitations & Next Steps

## Honest limitations (current build)

1. **Live marketplace collection is not possible from this sandbox.** Egress is allowlisted to
   GitHub/npm/PyPI; all six source hosts are unreachable (verified, see DATA_SOURCES.md). On a
   normal host, Daraz/Alibaba/1688 will still frequently be `restricted` by robots.txt or anti-bot
   walls — by design we never bypass. The reliable data paths today are CSV import, manual entry,
   and verified quotations.
2. **No official APIs are assumed.** Daraz Open Platform, Alibaba Open Platform, and any trends
   provider need approved accounts; connector slots + encrypted credential storage are ready, but
   the API-specific clients are not implemented until access exists.
3. **Google Trends client is unofficial** and may break/rate-limit; CSV export import is the
   supported path. No absolute search volumes are claimed anywhere.
4. **Image similarity requires actual image bytes.** Perceptual hashing is implemented and tested,
   but images are not downloaded in the sandbox; matches report image evidence as *Unavailable*
   rather than guessing. Next step: permitted image fetch + pHash pipeline in the browser worker.
5. **AI agents are optional.** Without `OPENAI_API_KEY` the platform runs fully deterministically;
   keyword generation falls back to title tokens (no Chinese translation), HS suggestions report
   unavailable, narratives fall back to stored factor explanations.
6. **Dev fallback runtime.** SQLite + thread runner is single-process; production must use the
   compose stack (Postgres + Redis + Celery). The thread runner is clearly labelled in `/api/meta`
   and the Overview page.
7. **In-process rate limiting** (API + per-domain politeness) needs a Redis-backed version before
   horizontal scaling.
8. **Email notifications**: SMTP config exists; in-app notifications are implemented and tested.
   SMTP send path is a small follow-up (wire `smtplib` into the notification service).
9. **Customs/FX/shipping data is user-supplied.** No universal rates are hardcoded; until an admin
   adds sourced rates, automated landed costs skip products with explicit reasons. An official
   Nepal Customs tariff importer (CSV structure provided) is the fastest win.
10. **Playwright browsers are not installed in the sandbox** (download host not allowlisted); the
    worker image installs Chromium for production. `fetch_rendered_html` raises a clear
    `BrowserUnavailableError` here.

## Next steps (priority order)

1. Obtain authorized data access: Daraz Open Platform app, Alibaba Open Platform app, or a licensed
   sourcing-agent feed; implement API connectors against the existing interface.
2. Import the current Nepal Customs tariff (HS, duty, VAT, excise) + NRB FX history via the CSV
   endpoints; mark verified. This unlocks automated landed costs for the whole catalog.
3. Deploy the compose stack on a host with normal egress; enable `ALLOW_PUBLIC_SCRAPING` only for
   sources whose robots.txt/terms permit it; verify statuses in Source Management.
4. Add permitted image collection + pHash comparison in the browser worker to strengthen matching.
5. Redis-backed rate limiting + token revocation; CI with pytest + npm build + pip-audit.
6. SMTP notifications; scheduled optional scans via Beat (config already supports mode switch).
7. Multi-user workspaces, supplier CRM (quote expiry reminders), and order-approval workflow
   (explicit manual approval only — never automatic purchasing).
