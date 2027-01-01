# EMA20 Reclaim · BTCUSDT Research Terminal (15m / 30m / 1H / 4H / 1D)

A standalone, professional-grade browser application that finds **bullish EMA20 reclaim setups** on BTCUSDT perpetual candles at any supported timeframe (**15m, 30m, 1H, 4H, 1D**) — and, more importantly, **researches which price-action characteristics historically made those setups work or fail** — without inventing a single number.

Not a crossover indicator. Not a paid service. No API keys. No cloud backend. Runs on an ordinary Windows 10/11 machine with 8 GB RAM.

![stack](https://img.shields.io/badge/stack-vanilla%20JS%20%2B%20Canvas-f0b90b) ![deps](https://img.shields.io/badge/runtime%20deps-zero-26a69a) ![tests](https://img.shields.io/badge/tests-32%20unit%20%2B%2021%20DOM%20smoke-26a69a)

---

## What it does

| Stage | Feature | Where |
|-------|---------|-------|
| 1 | Data import + Binance public REST retrieval + validation + EMA20/50/200 | Market tab, `js/engine/data.js`, `js/engine/indicators.js` |
| 2 | Exact reclaim detection, next-candle entry, signal-low stop, 1R–5R outcomes on high/low, ambiguous-bar handling | `js/engine/signals.js` |
| 3 | Candle anatomy + preceding-sequence + EMA-mechanics + context features (~90) | `js/engine/features.js` |
| 4 | Feature discovery with 60/20/20 chronological split, Benjamini–Hochberg FDR, walk-forward folds, regime segmentation, in/out-of-sample reporting | `js/engine/research.js` |
| 5 | Live per-timeframe scanner with a strict state machine (never confirms before candle close) + simulated trade tracking | Scanner tab, `js/app/scanner.js` |
| 6 | Evidence-based scoring with per-factor explanations + full CSV export suite | Signals tab / Research / Exports / Backtest |

### Exact setup definitions (locked, see Methodology tab)

- **BASE (official)**: completed candle (selected timeframe) with `open ≤ EMA20 < close`.
- **V1** opens below, closes above · **V2** opens above, dips below, closes above · **V3** decisive close above (body ≥ 50%, close ≥ 60% of range) · **V4** close above after ≥ 3 consecutive closes below EMA20 — each variation is reported **separately**.
- **Entry** = next candle open · **Stop** = signal candle low · **Risk** = entry − stop (never the full range) · **Targets** = entry + k·risk for k=1..5, touched on high/low.
- If one bar brackets both stop and a target → **AMBIGUOUS**, never auto-counted as a win (excluded from headline rates; separately reported as losses).
- Costs modeled: 0.045% taker fee + 0.020% slippage per side, both sides charged.

### The research protocol

1. Chronological split: first 60% of signals → train (feature selection), next 20% → validation, last 20% → test (untouched).
2. Every family of tests (variation × outcome) is corrected with Benjamini–Hochberg FDR at q < 0.05.
3. Minimum bucket sizes enforced; walk-forward stability reported; features whose train advantage evaporates out-of-sample are flagged **overfit** and cannot graduate to STRONG.
4. Findings are labelled: **STRONG & VALIDATED / PROMISING — NOT VALIDATED / WEAK / UNRELIABLE / FAILURE CHARACTERISTIC**. No rule is claimed profitable unless it survives out-of-sample testing *and* realistic costs.
5. Everything is segmented by year and by market regime (bull/bear/sideways). Reaching 5R counts toward 1R–4R — reported explicitly.
6. Identical input ⇒ byte-identical output (verified by `npm test`).

---

## Download & run on Windows (start.bat)

**Option A — ZIP from GitHub (no Git needed):**
1. https://github.com/manof0977/onlineshop/archive/refs/heads/arena/e23653a9-onlineshop.zip
2. Extract the ZIP anywhere (e.g. `C:\BTC-EMA20\`).
3. Double-click **`start.bat`**.

**Option B — Git:**
```bat
git clone https://github.com/manof0977/onlineshop.git
cd onlineshop
git checkout arena/e23653a9-onlineshop
start.bat
```

**What start.bat does, in order:**
1. If **Python** (`py` or `python`) exists → serves the app at `http://127.0.0.1:8080` and opens your browser. This is the best mode: datasets and research persist in browser storage (IndexedDB) between sessions. Close the console window to stop.
2. Else if **Node's npx** exists → same thing via `npx serve`.
3. Else if **PHP** exists → same thing via `php -S`.
4. Else → opens **`dist\EMA20-Reclaim-Terminal.html`** (a single self-contained 156 KB file built from the source). Everything works — live Binance data, research, exports — with zero installed software. Close the tab to exit.

**Notes for Windows:**
- Windows SmartScreen may warn about an unsigned `.bat` — click *More info → Run anyway* (or open `start.bat` in Notepad and run it line by line). The file is 40 lines and does nothing except what is shown above.
- The app itself is static files — you can also host `dist\EMA20-Reclaim-Terminal.html` anywhere static (GitHub Pages, any web server) and it will still work.
- Live Binance data is fetched by **your browser** directly from `fapi.binance.com` (public, keyless). If that host is unreachable from your region, every feature except the 30-second price poll still works via the ZIP import path from [data.binance.vision](https://data.binance.vision/?prefix=data/futures/um/monthly/klines/BTCUSDT/).

## Run it (developer mode, any OS)

No build step, no runtime dependencies. ES modules + IndexedDB need an HTTP origin (they don't work from `file://`), so serve the folder statically:

**Option A — Python:**
```bat
python -m http.server 8080
```
**Option B — Node:**
```bat
npx serve . -l 8080
```
Then open **http://localhost:8080**. To rebuild the standalone single-file build after source edits: `npm install && npm run build` (dev dependencies only: esbuild + jsdom).

### Getting data

0. **Pick your timeframe**: the **TF** selector in the top bar (15m / 30m / 1H / 4H / 1D) applies to Fetch, the archive download, Import validation, the scanner, the chart and the research engine. Each timeframe keeps its own saved dataset and analysis cache.
1. **One click (API)**: *Fetch full history from Binance API* — pages `fapi.binance.com/fapi/v1/klines` (public, keyless, CORS-enabled). Full history since Sep 2019 (≈250k candles at 15m, fewer at higher timeframes), a few minutes, with a progress bar.
   **Geo-blocked? Use the archive button instead**: *Download full history from Binance archive* (same tab) fetches the monthly ZIPs from `data.binance.vision` — Binance's public archive host, a different service than the API — and imports them automatically. This is the recommended route when the API returns HTTP 451.
2. **Bulk ZIPs (works when the API is geo-blocked)**: grab the monthly `BTCUSDT-<interval>-YYYY-MM.zip` archives from [data.binance.vision → BTCUSDT](https://data.binance.vision/?prefix=data/futures/um/monthly/klines/BTCUSDT/) (pick the folder matching the selected TF) — then *Import → select all the .zip files at once*. The app unzips them in your browser (no account, no key, no manual extraction), concatenates, sorts and dedupes automatically. Individual `.csv`/`.json` files also work, multi-select included.
3. **Synthetic demo**: seeded random-walk dataset with regime switching, clearly labeled synthetic everywhere — for evaluating the UI/research workflow without downloading history. Never real prices.

Datasets and analysis summaries cache in your browser (IndexedDB) and can be resumed or cleared anytime. Nothing is uploaded anywhere except requests to Binance's public API (initiated by your machine).

### Multi-Timeframe EMA20 Context Discovery (Phase 2)

New **MTF Study** tab (and `tools/mtf_export.js` for headless use) answers: does a BASE reclaim on one timeframe behave differently depending on the EMA20 position/direction/structure of the *other* timeframes? Per signal timeframe (15m/30m/1H/4H/1D) it tests every realistic context — single timeframes, all pairs/triples/quads, price-position × EMA20-slope mixes — under the **locked baseline** (same entry/stop/targets/fees/slippage), with no lookahead (a partner candle is used only if complete at the signal close), chronological 60/20/20 splits, and Benjamini–Hochberg FDR per timeframe. Outputs nine separate artifacts (`mtf_ema20_summary.json`, `all_combinations.csv`, `best_rules.csv`, `weak_rules.csv`, `timeframe_comparison.csv`, `regime_analysis.csv`, `signals_winners.csv`, `signals_losers.csv`, `research_report.md`). The module is additive — it never modifies the baseline engine or its reports. If a validated, fee-beating MTF rule cannot be found, the report says so explicitly; synthetic or missing data is always labelled, never silently substituted.

Headless: `node tools/mtf_export.js --data <dir-of-Binance-monthly-CSVs> --out mtf_out` writes the nine files without a browser.

### Reclaim Discovery Protocol (Phase 3)

New **Discovery** tab (and `tools/discovery_export.js` for headless use) answers the actual research question — *under what conditions does the reclaim concept behave, long or short, after costs?* — instead of rescuing the long setup. Both sides are tested symmetrically with identical locked accounting: LONG = locked BASE reclaim (open ≤ EMA20 < close); SHORT = pre-registered mirror (open ≥ EMA20 > close, stop = signal high). The most recent 15% of candles per timeframe (configurable) is **sealed away from all estimation**; discovery runs on the earlier window only, and the sealed tail is consumed solely by an explicit single-shot **Danger-Zone unlock** (stamped, counted, irrevocable).

Selection is gated, never ranked by train performance: train FDR q<0.05 → validation same-sign replication → net-of-cost positive expectancy in discovery-test → (for regime-pocket rules) cell-level FDR q<0.05 within the condition×regime family. Outputs six `discovery_*` artifacts (`summary.json`, `all_conditions.csv` — the full search published, `regime_pockets.csv`, `candidates.csv`, `avoid_list.csv`, `research_report.md`). If nothing passes, the report says so — that is the finding.

Headless: `node tools/discovery_export.js --data <dir-of-Binance-monthly-CSVs> --out discovery_out` — add `--sealed --i-understand-this-burns-the-holdout` for the single-shot unlock (refuses to run sealed validation without that explicit flag).

### Export everything

- **Exports tab → Research report (ALL timeframes, EVERYTHING → PDF)**: one print-ready A4 document — master cross-timeframe table, then per TF: outcome matrices for every variation × accounting × sample, 1R–5R win/loss/ambiguous/open counts, expectancy tables, per-year/per-regime for all variations, FDR findings summary, plus complete appendices (every tested feature × outcome family × variation; BASE walk-forward per-feature per fold). Print dialog → *Save as PDF*. Note: signal-level rows are the CSVs (`signals_all.csv` etc.), and train/validation expectancy is not computed by the engine (shown as —).
- **Compact** variant (~10–15 pages) for reading; **current-timeframe FULL** for single-TF review.
- Every CSV download carries your selected timeframe as a filename prefix.

### Verify the math

```bat
npm test     # engine unit tests (indicators, signals, outcomes, research, exports, MTF, Discovery protocol)
npm run smoke # DOM-level checks (jsdom): boot → dataset → research → MTF tab → Discovery tab → exports
npm run serve # same as python -m http.server 8080
node tools/mtf_export.js --help       # headless MTF research → the nine mtf_ema20_* files
node tools/discovery_export.js --help # headless Discovery → six discovery_* files (+ sealed unlock)
```

---

## Repository layout

```
index.html              # app shell (8 tabs) — open via a static server
css/styles.css          # trading-terminal theme
js/engine/              # pure logic — runs in browser AND Node (no DOM access)
  data.js               #   candle model, validation, CSV/JSON import, resampling
  indicators.js         #   SMA/EMA(seed=SMA)/Wilder RSI/ATR/ADX, MACD, Bollinger, Donchian
  features.js           #   ~90 signal-candle / preceding-sequence / EMA / context features
  signals.js            #   reclaim detection (BASE + V1–V4), outcome simulator (high/low touches)
  research.js           #   chronological split, FDR discovery, walk-forward, kNN similar setups
  scoring.js            #   transparent evidence-based score (50 + Σ validated uplifts × weights)
  exports.js            #   CSV exporters
  mtf.js                #   Phase-2 MTF EMA20 context engine (locked baseline reused untouched)
  mtf-outputs.js        #   the nine mtf_ema20_* artifacts (JSON/CSV/Markdown)
  discovery.js          #   Phase-3 Discovery protocol (sealed holdout, long+short, gated FDR pockets)
  discovery-outputs.js  #   the six discovery_* artifacts + sealed-unlock audit stamp
  synthetic.js          #   seeded synthetic demo data (labeled synthetic)
js/app/                 # browser layer: Binance fetch, IndexedDB cache, chart, tabs, scanner, MTF + Discovery UI
tools/                  # Node test runner + jsdom smoke test + headless exports (mtf_export.js, discovery_export.js)
```

## Honest limitations (read, don't skip)

- Live scanner "trades" are **hypothetical** paper entries at the next open. This is not financial advice, not an order router, not a performance promise.
- Synthetic demo data produces *plausible-looking* but meaningless statistics — it exists to exercise the pipeline.
- Feature discovery tests ~90 variables; even with FDR control, some survivors will be false positives. Demand economic sense + test-set survival before trusting any rule.
- Crypto regimes are non-stationary — re-run research after major structural changes.
- Funding/open-interest are live on the Market tab (funding is free from `premiumIndex`); *historical* funding/OI analysis is a marked extension point, not silently included.
- Ambiguous same-bar stop/target hits are conservative by construction — switch accounting to "Ambiguous = losses" for the harshest honest estimate.

Independent open-source research software. Not affiliated with Binance. BTCUSDT is a trademark of Binance. Past performance does not guarantee future results; risk of loss is real.
