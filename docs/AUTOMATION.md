# Getting data automatically (honest guide)

The app already contains the full automation engine: source connectors, a
Playwright/Chromium browser worker, and the 10-stage scan pipeline. What stands
between you and "fully automatic Daraz data" is **access permission**, not code.
There are three legitimate routes. None of them bypass CAPTCHAs, logins, or
anti-bot systems — that is deliberate, to keep you legal and safe.

## Why it cannot run inside this Arena chat
This sandbox's outbound network is allowlisted (GitHub / npm / PyPI only).
Daraz, Gyapu, Thulo, 1688, Alibaba and Google Trends are all unreachable from
here (verified). The connectors therefore report `unavailable (network)` in the
preview. On your own computer this restriction does not exist.

## Route A — Let the app collect public pages on your own computer (free)
1. Run the app locally (see OPEN_ME_FIRST.md).
2. In `.env`, set `ALLOW_PUBLIC_SCRAPING=true` (default is `false`).
3. Keep `RESPECT_ROBOTS=true`.
4. Open **Sources** and click **Test connection** on Daraz / Gyapu / Thulo — this
   performs a real access probe and reports the true status.
5. Run a **Scan**. The connector reads public search pages where the site's
   robots.txt and terms allow, parses the embedded product JSON, and saves real
   observed listings with provenance.

Reality check: large marketplaces (Daraz is an Alibaba property) frequently block
automated reading with anti-bot challenges. When that happens the app marks the
source `restricted` and stops — it never forces its way in. Success varies by
site and over time; Gyapu/Thulo (smaller sites) are often more permissive than
Daraz. This route costs nothing but is not guaranteed.

## Route B — Official Daraz Open Platform API (seller-scoped)
Daraz runs an official Open Platform at **open.daraz.com**. Important: it is a
**Seller Center API** — it lets a merchant manage *their own store's* products,
orders and inventory via OAuth. It is **not** a marketplace-wide product search
feed, so it does not give you "all earbuds across all sellers" for research.
- Useful if: you also sell on Daraz and want to sync your own catalog/orders.
- Needs: an approved developer account, App Key + App Secret, and seller OAuth
  authorization. Nepal base URL: `https://api.daraz.com.np/rest`.
- The app already has an encrypted credential slot per source; a dedicated
  official-API client can be added once you have approval + keys.

## Route C — Licensed / commercial data provider (most hands-off)
Third-party services collect Daraz Nepal data on their own infrastructure and
hand you structured JSON/CSV. Example: Apify's "Daraz NP Product Scraper"
(from ~$3 per 1,000 results) returns title, price (NPR), rating, seller, URL,
image. Similar providers exist for Daraz across South Asia.
- Easiest today: export the provider's **CSV** and use the app's existing
  **Nepal Market Research → CSV import** (works now, no code). Label the source
  name as the provider, e.g. `Apify Daraz NP 2026-12-01`.
- Fully automatic: a small provider-API connector can be added so a scan pulls
  from the provider directly. Needs your provider account + API token.
- Caveat: these are third-party scraping services. Review their terms and your
  local law before relying on them; treat the data as "observed via provider".

## What the app will never do
- Invent prices, sales, ratings, stock, or supplier quotes.
- Bypass CAPTCHAs, logins, paywalls, or anti-bot protections.
- Rotate identities/proxies to evade blocks.
- Present a blocked source as successful.

## Recommended path for a non-coder
1. Start with **Route C via CSV** (a paid provider export) or manual entry — real
   data flowing today with zero setup.
2. If you want zero-touch refresh, add the provider's **API token** and we wire
   Route C's automatic connector.
3. Use **Route A** for Gyapu/Thulo where public reading is permitted.
4. Use **Route B** only if you operate your own Daraz store.
