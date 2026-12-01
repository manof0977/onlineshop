# Data Source Access Documentation

Verified from this sandbox on 2026-12-01. Statuses below are what the connectors actually report.

## Sandbox network reality
The Arena sandbox allowlists outbound traffic to GitHub/npm/PyPI only. Direct probes:

```
www.daraz.com.np   -> UNREACHABLE (egress allowlist)
www.gyapu.com      -> UNREACHABLE
www.thulo.com      -> UNREACHABLE
www.alibaba.com    -> UNREACHABLE
www.1688.com       -> UNREACHABLE
trends.google.com  -> UNREACHABLE
```

Therefore live collection cannot succeed *here*. Connectors report `unavailable` (network) or
`restricted` (policy) with the real error — the pipeline continues and analyzes imported data.
On a normal host, statuses depend on robots.txt, terms, and anti-bot walls as described below.

## Nepal sources

### Daraz Nepal (`daraz_np`)
- **Method:** public search pages embed `window.pageData` JSON (`mods.listItems`); parser implemented.
- **Gates:** `ALLOW_PUBLIC_SCRAPING=true` **and** robots.txt must permit `/catalog/` for our UA.
  Daraz's robots.txt historically disallows many search paths — when disallowed the connector
  marks `restricted` and stops. No CAPTCHA/login bypass.
- **Fields:** title, URL, image, price, original price, discount, seller, brand, rating, review
  count, position, keyword. Stock status beyond "listed" is not exposed publicly.
- **Authorized alternative:** Daraz Open Platform / seller-center APIs require an approved
  developer account (app key/secret). Add credentials in Source Management (encrypted); an API
  connector can replace the HTML one via the registry.
- **Fallback:** CSV import / manual entry (always available).

### Gyapu (`gyapu`), Thulo (`thulo`), generic Nepal sites
- **Method:** schema.org `Product` JSON-LD extraction from public search pages; configurable
  `search_url_template` per source.
- **Gates:** same policy + robots gates. If a site renders results only via JS, use the Playwright
  worker (production image) where permitted, else CSV.
- **Authorization needed:** none for permitted public pages; written permission or API access
  preferred for volume collection.

## China sources

### Alibaba.com (`alibaba`)
- **Method:** public search HTML (JSON-LD where present). Frequently serves anti-bot walls to
  datacenter clients → connector detects and marks `restricted`.
- **Authorized path:** Alibaba Open Platform developer account (app key/secret, approved app).
  Store credentials encrypted; implement API connector against the same interface.
- **Fallback:** paste product URL + record verified quotation; supplier CSV files; sourcing-agent
  sheets.

### 1688 (`1688`)
- **Method:** public offer search; almost always login/CAPTCHA-gated → `restricted` by design.
- **Authorized path:** 1688/Alibaba open-platform partnership or a licensed sourcing agent feed.
- **Fallback (primary):** manual URL entry + verified quotations (WeChat/email reference),
  supplier-provided files. The UI supports this end-to-end.

## Google Trends (`google_trends`) — UNOFFICIAL
- No general official public API exists. The connector uses public widget endpoints
  (explore → multiline), labelled unofficial; it may break or be rate-limited (429 → `restricted`).
- **Supported path:** Trends UI → Explore → download CSV ("Interest over time") → import via
  Trends page. Direction/seasonality computed deterministically from imported points.
- Values are **relative interest (0–100)** — never absolute volumes or sales.
- Replaceable: any authorized third-party trends provider can implement the connector interface.

## Reference data (FX / customs / shipping)
- **No universal rates are hardcoded.** Admins add dated, sourced records:
  - FX: Nepal Rastra Bank daily rates (or your bank), with URL + date; stale > 7 days is flagged.
  - Customs: Nepal Customs tariff schedule per HS code (duty/VAT/excise/levies) + effective date.
    AI may suggest HS codes; every suggestion is flagged `must_verify`.
  - Shipping: forwarder quotations per mode/route (rate/kg, currency, min charge, basis).
- Missing reference data ⇒ landed-cost automation skips the product with an explicit reason.

## Rules enforced in code
1. Prefer official APIs / authorized feeds.
2. Public automation only where robots.txt + terms permit; policy flag off by default.
3. Never bypass CAPTCHA, logins, anti-bot, paywalls; no identity/proxy rotation.
4. Blocked ⇒ `restricted`/`unavailable` with the real error, visible in Source Management.
5. CSV import + manual entry always available; demo/synthetic data must be flagged and is tagged
   everywhere in the UI.
