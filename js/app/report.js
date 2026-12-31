// app/report.js — print-ready A4 research report (one file, every timeframe)
// Zero-dependency: renders into #printReport and uses window.print().
// The user picks "Save as PDF" in the browser's print dialog. Every number comes
// from the per-timeframe research summaries saved by the research engine
// (IndexedDB `analysis:<tf>` or the in-memory summary for the current session).

import { store, loadAnalysisSummary, fmtTime } from './store.js';
import { TIMEFRAMES, TF_DISPLAY } from '../engine/data.js';
import { FEATURE_LABELS } from '../engine/features.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, dp = 1) => Number.isFinite(x) ? `${(x * 100).toFixed(dp)}%` : '—';
const signedPp = (x) => Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp` : '—';
const num = (x, dp = 2) => Number.isFinite(x) ? x.toFixed(dp) : '—';
const integer = (x) => Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '—';
const VARIATION_ORDER = ['base', 'v1', 'v2', 'v3', 'v4'];
// Short labels for table cells (full variation definitions are documented in the rulebox above the table)
const variationLabel = (id) => (id === 'base' ? 'BASE' : String(id).toUpperCase());
const VERDICT_LABEL = { strong: 'STRONG & VALIDATED', promising: 'PROMISING', weak: 'WEAK', unreliable: 'UNRELIABLE', failure: 'FAILURE CHARACTERISTIC' };

// ── Gather per-timeframe entries (current in-memory summary wins for its TF) ──
export async function gatherReportEntries(timeframes = TIMEFRAMES) {
  const entries = [];
  for (const tf of timeframes) {
    let summary = null;
    let source = 'cache';
    if (store.dataset?.interval === tf && store.analysisSummary) { summary = store.analysisSummary; source = 'live'; }
    else {
      try { summary = await loadAnalysisSummary(tf); } catch (e) { console.warn('[report] cache read failed for', tf, e); }
    }
    entries.push({ tf, summary, source });
  }
  return entries;
}

// ── HTML builders ──────────────────────────────────────────────────────────
function variationOutcomeRow(id, rep) {
  const t = rep?.outcomes?.exclude?.test ?? {};
  const o = rep?.outcomes?.exclude?.overall ?? {};
  const total = rep?.total ?? 0;
  const testN = rep?.splitSizes?.test ?? t?.overall?.total ?? '—';
  const cells = [1, 2, 3, 4, 5].map(k => pct(t.perTarget?.[k - 1]?.successRate)).join('</td><td class="num">');
  const stopRate = Number.isFinite(t.total) && t.total ? (t.stoppedBefore1R / t.total) : null;
  const exp = rep?.outcomes?.exclude?.netExpectancyTest?.[1];
  return `<tr>
    <td><b>${esc(variationLabel(id))}</b></td>
    <td class="num">${integer(total)}</td>
    <td class="num">${integer(testN)}</td>
    <td class="num">${cells}</td>
    <td class="num">${pct(stopRate)}</td>
    <td class="num">${num(t.avgMfeR)}R</td>
    <td class="num">${num(t.avgMaeR)}R</td>
    <td class="num">${Number.isFinite(exp) ? `${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R` : '—'}</td>
  </tr>`;
}

function findingsTable(findings, wanted, { limit = 12, title, note } = {}) {
  const rows = (findings ?? [])
    .filter(f => wanted.includes(f.verdict) && !f.insufficient && Number.isFinite(f.test?.uplift ?? f.train?.uplift))
    .sort((a, b) => Math.abs((b.test?.uplift ?? 0)) - Math.abs((a.test?.uplift ?? 0)))
    .slice(0, limit);
  if (!rows.length) return `<h3>${esc(title)}</h3><p class="muted">None — ${esc(note ?? 'no qualifying findings on this dataset.')}</p>`;
  return `<h3>${esc(title)}</h3>
  <table><thead><tr><th>Feature</th><th>Family</th><th>Train ↑</th><th>Test ↑</th><th>q (FDR)</th><th>Verdict</th><th>Overfit</th></tr></thead><tbody>
  ${rows.map(f => `<tr>
    <td>${esc(f.label ?? FEATURE_LABELS[f.key] ?? f.key)}</td>
    <td>${esc(f.outcomeFamily ?? '')}</td>
    <td class="num">${signedPp(f.train?.uplift)}</td>
    <td class="num">${signedPp(f.test?.uplift)}</td>
    <td class="num">${Number.isFinite(f.train?.q) ? f.train.q.toFixed(4) : '—'}</td>
    <td><span class="verdict v-${esc(f.verdict)}">${VERDICT_LABEL[f.verdict] ?? esc(f.verdict)}</span></td>
    <td class="num">${f.overfit ? '⚠ OVERFIT' : '—'}</td>
  </tr>`).join('')}
  </tbody></table>`;
}

function combosTable(combos, limit = 5) {
  if (!combos?.length) return '';
  const rows = combos.slice(0, limit);
  return `<h3>Best two-feature pairs (2R outcome, base variation)</h3>
  <table><thead><tr><th>Pair</th><th>Train ↑</th><th>Test ↑</th><th>Test rate</th></tr></thead><tbody>
  ${rows.map(c => `<tr>
    <td>${esc((c.features ?? []).map(k => FEATURE_LABELS[k] ?? k).join(' + '))}</td>
    <td class="num">${signedPp(c.train?.uplift)}</td>
    <td class="num">${signedPp(c.test?.uplift)}</td>
    <td class="num">${pct(c.test?.rate)} (n=${integer(c.test?.n)})</td>
  </tr>`).join('')}
  </tbody></table>`;
}

function perYearTable(perYear) {
  const rows = (perYear ?? []).filter(r => r.year);
  if (!rows.length) return '';
  return `<h3>BASE variation by calendar year</h3>
  <table><thead><tr><th>Year</th><th>Signals</th><th>1R</th><th>2R</th><th>3R</th><th>4R</th><th>5R</th><th>Stop&lt;1R</th><th>Net E (2R)</th></tr></thead><tbody>
  ${rows.map(r => `<tr>
    <td>${esc(r.year)}</td>
    <td class="num">${integer(r.total)}</td>
    <td class="num">${pct(r.perTarget?.[0]?.successRate)}</td>
    <td class="num">${pct(r.perTarget?.[1]?.successRate)}</td>
    <td class="num">${pct(r.perTarget?.[2]?.successRate)}</td>
    <td class="num">${pct(r.perTarget?.[3]?.successRate)}</td>
    <td class="num">${pct(r.perTarget?.[4]?.successRate)}</td>
    <td class="num">${pct(Number.isFinite(r.total) && r.total ? r.stoppedBefore1R / r.total : null)}</td>
    <td class="num">${Number.isFinite(r.netExpectancy?.[1]) ? `${r.netExpectancy[1] >= 0 ? '+' : ''}${r.netExpectancy[1].toFixed(2)}R` : '—'}</td>
  </tr>`).join('')}
  </tbody></table>`;
}

function perRegimeTable(perRegime) {
  const rows = (perRegime ?? []).filter(r => r.regime);
  if (!rows.length) return '';
  return `<h3>BASE variation by market regime</h3>
  <table><thead><tr><th>Regime</th><th>Signals</th><th>2R</th><th>Stop&lt;1R</th><th>Avg MFE</th><th>Avg MAE</th><th>Net E (2R)</th></tr></thead><tbody>
  ${rows.map(r => `<tr>
    <td>${esc(String(r.regime).toUpperCase())}</td>
    <td class="num">${integer(r.total)}</td>
    <td class="num">${pct(r.perTarget?.[1]?.successRate)}</td>
    <td class="num">${pct(Number.isFinite(r.total) && r.total ? r.stoppedBefore1R / r.total : null)}</td>
    <td class="num">${num(r.avgMfeR)}R</td>
    <td class="num">${num(r.avgMaeR)}R</td>
    <td class="num">${Number.isFinite(r.netExpectancy?.[1]) ? `${r.netExpectancy[1] >= 0 ? '+' : ''}${r.netExpectancy[1].toFixed(2)}R` : '—'}</td>
  </tr>`).join('')}
  </tbody></table>
  <p class="fineprint">Bull: close&gt;EMA50 &amp; EMA50 rising · Bear: close&lt;EMA50 &amp; EMA50 falling · Sideways: otherwise.</p>`;
}

function chapterNotRun(tf) {
  return `<section class="chapter"><h2>${esc(TF_DISPLAY[tf])} — not researched yet</h2>
  <p>No saved research summary for the <b>${esc(TF_DISPLAY[tf])}</b> timeframe on this machine.</p>
  <ol><li>Open the app, set <b>TF → ${esc(TF_DISPLAY[tf])}</b> in the top bar.</li>
  <li>Load data (Fetch / Download full history from Binance archive / Import).</li>
  <li>Research tab → <b>Run research on loaded dataset</b>.</li>
  <li>Print this report again — the chapter will be populated automatically.</li></ol></section>`;
}

function chapterHtml({ tf, summary, source }) {
  if (!summary) return chapterNotRun(tf);
  const gen = summary.generatedAt ? new Date(summary.generatedAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—';
  const perVar = summary.perVariation ?? {};
  const base = perVar.base ?? {};
  const first = base.firstSignal ?? '—', last = base.lastSignal ?? '—';
  const splits = base.splitSizes ?? {};
  const allFindings = VARIATION_ORDER.flatMap(v => (perVar[v]?.findings ?? []).map(f => ({ ...f, variationId: v })));
  const family2R = allFindings.filter(f => f.outcomeFamily === 'win2R');
  const validated = family2R.filter(f => f.verdict === 'strong' || f.verdict === 'promising');
  const failures = allFindings.filter(f => f.verdict === 'failure');

  return `<section class="chapter">
  <h2>${esc(TF_DISPLAY[tf])} — EMA20 Reclaim, full research results</h2>
  <p class="chapter-meta">Dataset: ${integer(summary.candleCount)} candles · first candle ${esc(String(summary.firstCandle ?? '').slice(0, 10))} → last ${esc(String(summary.lastCandle ?? '').slice(0, 10))} · Signals shown: ${esc(first)} → ${esc(last)} · Research generated: ${esc(gen)} · Source: ${source === 'live' ? 'this session (in-memory)' : 'browser cache (IndexedDB)'} · Split: train ${integer(splits.train)} / validation ${integer(splits.validation)} / test ${integer(splits.test)} (chronological 60/20/20)</p>

  <div class="rulebox"><b>Locked setup under test</b> — candle opens at/below EMA20 and closes above · entry = next candle open · stop = signal-candle low · risk = entry−stop · 1R–5R targets = entry + k×risk · high/low touch rules · ambiguous bars never counted as wins · costs 0.045% taker fee + 0.020% slippage per side. Variations: BASE (open ≤ EMA20 &lt; close), V1 open&lt;EMA20, V2 opens above/dips/closes above, V3 decisive close above, V4 ≥3 closes below then above.</div>

  <h3>Outcome summary by variation — OUT-OF-SAMPLE (test set, ambiguous bars excluded)</h3>
  <table><thead><tr><th>Variation</th><th>Signals</th><th>Test n</th><th>1R</th><th>2R</th><th>3R</th><th>4R</th><th>5R</th><th>Stop&lt;1R</th><th>Avg MFE</th><th>Avg MAE</th><th>E[R] @2R (test)</th></tr></thead>
  <tbody>${VARIATION_ORDER.map(v => variationOutcomeRow(v, perVar[v])).join('')}</tbody></table>
  <p class="fineprint">Reaching ≥kR also counts toward 1R…(k−1)R. “Stop&lt;1R” is share of test signals stopped at/below the 1R target without reaching it. Expectancy is net of both-side fees + slippage, in R multiples. Verdicts are NOT evidence of profitability unless validated out-of-sample on your own data.</p>

  ${perYearTable(base.perYear)}
  ${perRegimeTable(base.perRegime)}

  ${findingsTable(validated, ['strong', 'promising'], { limit: 15, title: 'Validated & promising rules — 2R outcome, FDR-controlled (all variations)', note: 'nothing survived FDR with consistent direction on this dataset — treat every pattern as unproven.' })}

  ${findingsTable(failures, ['failure'], { limit: 12, title: 'Failure characteristics — predict stop-before-1R', note: 'no failure characteristic reached FDR significance.' })}

  ${combosTable(base.combos, 5)}

  <h3>Walk-forward stability</h3>
  <p>The engine re-checked every candidate on ${(base.walkForward ?? []).length} expanding-window checkpoints (40%/60%/80% of the series, next 20% out-of-sample). Fold sizes: ${(base.walkForward ?? []).map(w => `${integer(w.trainSize)}→${integer(w.testSize)}`).join(' · ') || 'not available'}. Sign-consistent folds count toward the PROMISING/STRONG verdicts above.</p>
</section>`;
}

function coverHtml(entries, generatedAt) {
  const rows = entries.map(({ tf, summary }) => {
    const base = summary?.perVariation?.base;
    const test2r = base?.outcomes?.exclude?.test?.perTarget?.[1]?.successRate;
    const exp2r = summary?.perVariation?.base?.outcomes?.exclude?.netExpectancyTest?.[1];
    const findings = VARIATION_ORDER.flatMap(v => summary?.perVariation?.[v]?.findings ?? []);
    const strong = findings.filter(f => f.verdict === 'strong').length;
    const promising = findings.filter(f => f.verdict === 'promising').length;
    return `<tr>
      <td><b>${esc(TF_DISPLAY[tf])}</b></td>
      <td>${summary ? '✓ researched' : '— not run'}</td>
      <td class="num">${integer(summary?.candleCount)}</td>
      <td class="num">${integer(base?.total)}</td>
      <td class="num">${integer(base?.splitSizes?.test)}</td>
      <td class="num">${pct(test2r)}</td>
      <td class="num">${Number.isFinite(exp2r) ? `${exp2r >= 0 ? '+' : ''}${exp2r.toFixed(2)}R` : '—'}</td>
      <td class="num">${strong} / ${promising}</td>
    </tr>`;
  }).join('');

  return `<section class="cover">
  <div class="cover-mark">E20</div>
  <h1>EMA20 Reclaim<br/>Research Report</h1>
  <p class="cover-sub">BTCUSDT USDⓈ-M perpetual · 15m / 30m / 1H / 4H / 1D</p>
  <p class="cover-date">Generated ${esc(generatedAt)}</p>
  <h2 style="margin-top:28px">Master summary — BASE variation, out-of-sample</h2>
  <table><thead><tr><th>TF</th><th>Status</th><th>Candles</th><th>Signals</th><th>Test n</th><th>2R (test)</th><th>E[R] @2R</th><th>Strong / Promising</th></tr></thead>
  <tbody>${rows}</tbody></table>
  <p class="fineprint">“Strong / Promising” = count of FDR-controlled findings (all variations, all outcome families) labelled STRONG &amp; VALIDATED / PROMISING on that timeframe. A zero here means no rule survived out-of-sample testing — that is the honest result, not a bug.</p>
  <div class="cover-footer">EMA20 Reclaim Research Terminal · deterministic engine · no future data used · not financial advice · not an order-routing system · past performance is not indicative of future results.</div>
</section>`;
}

const REPORT_CSS = `
  .report { font-family: Georgia, 'Times New Roman', serif; color: #141414; font-size: 11pt; }
  .report h1 { font-size: 30pt; line-height: 1.15; margin: 18px 0 6px; }
  .report h2 { font-size: 17pt; margin: 0 0 10px; border-bottom: 2.5px solid #b8860b; padding-bottom: 6px; }
  .report h3 { font-size: 11.5pt; margin: 18px 0 6px; color: #3a2f00; font-family: Helvetica, Arial, sans-serif; letter-spacing: .02em; text-transform: uppercase; font-size: 9.5pt; }
  .report p { margin: 6px 0 10px; }
  .cover { page-break-after: always; }
  .cover-mark { font-family: Helvetica, Arial, sans-serif; font-weight: 800; letter-spacing: .18em; font-size: 15pt; color: #b8860b; border: 3px solid #b8860b; display: inline-block; padding: 6px 14px; border-radius: 6px; margin-top: 8px; }
  .cover-sub { font-size: 12pt; color: #444; margin: 4px 0 0; }
  .cover-date { color: #666; }
  .cover-footer { margin-top: 36px; font-size: 8pt; color: #555; border-top: 1px solid #ccc; padding-top: 8px; }
  .chapter { page-break-before: always; }
  .chapter-meta { color: #444; font-size: 8.5pt; font-family: Helvetica, Arial, sans-serif; }
  .rulebox { background: #fdf6dd; border: 1px solid #e2cf8a; border-left: 4px solid #b8860b; padding: 8px 10px; font-size: 8.5pt; margin: 10px 0 14px; font-family: Helvetica, Arial, sans-serif; }
  .report table { width: 100%; border-collapse: collapse; font-family: Helvetica, Arial, sans-serif; font-size: 8pt; margin: 6px 0 12px; page-break-inside: auto; }
  .report th, .report td { border-bottom: 1px solid #d8d8d8; padding: 4px 6px; text-align: left; }
  .report thead th { background: #f3ead0; border-bottom: 1.5px solid #b8860b; font-size: 7pt; text-transform: uppercase; letter-spacing: .04em; }
  .report tr { page-break-inside: avoid; }
  .report .num { text-align: right; font-variant-numeric: tabular-nums; }
  .fineprint { font-size: 7.5pt; color: #555; }
  .muted { color: #555; font-family: Helvetica, Arial, sans-serif; font-size: 8.5pt; }
  .verdict { font-weight: 700; font-size: 7pt; padding: 1px 5px; border-radius: 3px; }
  .v-strong { background: #d8f3dc; color: #146c2e; }
  .v-promising { background: #fff3cd; color: #7a5b00; }
  .v-weak { background: #eee; color: #444; }
  .v-unreliable { background: #fbe4e4; color: #8a1f1f; }
  .v-failure { background: #f8d7da; color: #842029; }
  .toc { font-family: Helvetica, Arial, sans-serif; font-size: 9pt; }
  .toc li { margin: 4px 0; }
  .disclaim { page-break-before: always; }
  .disclaim li { margin: 6px 0; font-size: 9pt; }
`;

export async function printResearchReport({ allTimeframes = true } = {}) {
  const current = store.dataset?.interval ?? '15m';
  const tfs = allTimeframes ? TIMEFRAMES : [current];
  const entries = await gatherReportEntries(tfs);
  const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const researched = entries.filter(e => e.summary).length;

  const html = `<style>${REPORT_CSS}</style><div class="report">
  ${coverHtml(entries, generatedAt)}
  <section class="toc"><h2>Contents</h2><ol>
    ${entries.map(e => `<li>${esc(TF_DISPLAY[e.tf])} — ${e.summary ? 'researched' : 'not run yet'}</li>`).join('')}
    <li>Disclaimers &amp; how to read this report</li>
  </ol>
  <p class="fineprint">Chapters follow timeframes in order: ${TIMEFRAMES.map(t => TF_DISPLAY[t]).join(' · ')}. Tables use out-of-sample (test-set) figures unless labelled otherwise. pp = percentage points. R = one unit of initial risk (entry − signal-candle low).</p></section>
  ${entries.map(chapterHtml).join('')}
  <section class="disclaim"><h2>Disclaimers &amp; how to read this report</h2>
    <ul>
      <li><b>Not financial advice and not a profitability claim.</b> Every figure describes historical BTCUSDT behaviour at the stated timeframe on the data loaded on this machine at print time. Markets are non-stationary; a validated past edge can decay or vanish.</li>
      <li><b>Out-of-sample only.</b> “Test” columns are the final, untouched 20% chronological slice. Train/validation numbers are shown for transparency but are where overfitting lives.</li>
      <li><b>FDR control.</b> Every candidate feature × outcome family was Benjamini–Hochberg corrected. Even so, some labelled effects will be false. Demand independent economic sense before trusting any rule, and re-run research after major regime changes.</li>
      <li><b>Costs are estimates.</b> 0.045% taker fee + 0.020% slippage per side, both sides charged. Real fills on volatile bars can be worse, especially at higher timeframes with wider risk distances.</li>
      <li><b>Ambiguous bars</b> (stop and target in the same candle) were never counted as wins. Headline rates exclude them (or count them as losses, if that accounting was selected in the app at run time).</li>
      <li><b>Regime/year splits</b> are descriptive, not guarantees. “Bull/bear/sideways” follows the app's EMA50 definition shown in each chapter.</li>
      <li><b>Synthetic data warning.</b> If the loaded dataset was the seeded synthetic demo, every number in this report is an engineering check of the pipeline, not evidence about markets.</li>
      <li><b>Reproducibility.</b> Same candles + same parameters ⇒ byte-identical records (the engine is deterministic and tested). To reproduce a chapter: select that TF, load the same dataset, re-run research, print again.</li>
    </ul>
    <p class="fineprint">EMA20 Reclaim Research Terminal · BTCUSDT USDⓈ-M perpetual · independent software, not affiliated with Binance. BTCUSDT is a trademark of its exchange operator. Risk of loss is real.</p>
  </section>
  </div>`;

  const host = document.getElementById('printReport');
  if (!host) throw new Error('print container missing');
  host.innerHTML = html;
  if (researched === 0 && allTimeframes) {
    console.warn('[report] no research summaries found for any timeframe — every chapter will show "not researched yet".');
  }
  if (typeof window.print === 'function') {
    window.print();
  } else {
    console.warn('[report] window.print unavailable in this environment');
  }
  return { timeframes: tfs, researched };
}
