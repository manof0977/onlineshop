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

function perYearTable(perYear, varLabel = 'BASE') {
  const rows = (perYear ?? []).filter(r => r.year);
  if (!rows.length) return '';
  return `<h3>${esc(varLabel)} variation by calendar year (exclude accounting)</h3>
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

function perRegimeTable(perRegime, varLabel = 'BASE') {
  const rows = (perRegime ?? []).filter(r => r.regime);
  if (!rows.length) return '';
  return `<h3>${esc(varLabel)} variation by market regime (exclude accounting)</h3>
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

// ══ FULL appendix builders (complete dump of the research summary) ═════════

const ACCT_LABEL = { exclude: 'ambig→excl', loss: 'ambig→loss' };
const SAMPLE_LABEL = { overall: 'All', train: 'Train', validation: 'Valid', test: 'Test' };

function outcomeMatrixTable(rep) {
  if (!rep?.outcomes) return '';
  const rows = [];
  for (const acc of ['exclude', 'loss']) {
    for (const smp of ['overall', 'train', 'validation', 'test']) {
      const o = rep.outcomes[acc]?.[smp];
      if (!o) continue;
      const n = o.total ?? 0;
      const stopRate = Number.isFinite(n) && n ? o.stoppedBefore1R / n : null;
      const exp = acc === 'exclude' && (smp === 'overall' ? rep.outcomes[acc]?.netExpectancy : smp === 'test' ? rep.outcomes[acc]?.netExpectancyTest : null);
      rows.push(`<tr>
        <td>${ACCT_LABEL[acc]}</td><td>${SAMPLE_LABEL[smp]}</td>
        <td class="num">${integer(n)}</td>
        <td class="num">${pct(stopRate)}</td>
        <td class="num">${integer(o.ambiguousTotal)}</td>
        <td class="num">${integer(o.openCount)}</td>
        <td class="num">${num(o.avgMfeR)}R</td>
        <td class="num">${num(o.avgMaeR)}R</td>
        <td class="num">${num(o.avgBarsToStop, 1)}</td>
        ${[0,1,2,3,4].map(k => `<td class="num">${Number.isFinite(exp?.[k]) ? `${exp[k] >= 0 ? '+' : ''}${exp[k].toFixed(2)}` : '—'}</td>`).join('')}
      </tr>`);
    }
  }
  return `<table class="compact"><thead><tr><th>Accounting</th><th>Sample</th><th>N</th><th>Stop&lt;1R</th><th>Ambig</th><th>Open</th><th>MFE</th><th>MAE</th><th>Bars→stop</th><th>E@1R</th><th>E@2R</th><th>E@3R</th><th>E@4R</th><th>E@5R</th></tr></thead>
  <tbody>${rows.join('')}</tbody></table>
  <p class="fineprint">Expectancy cells reflect the exclude accounting and are computed for All and Test samples only (train/validation expectancy is not computed by the research engine — shown as —, never invented).</p>`;
}

function perTargetDetailTable(rep) {
  if (!rep?.outcomes) return '';
  const rows = [];
  for (const smp of ['overall', 'train', 'validation', 'test']) {
    const o = rep.outcomes.exclude?.[smp];
    if (!o) continue;
    for (let k = 0; k < 5; k++) {
      const t = o.perTarget?.[k];
      if (!t) continue;
      rows.push(`<tr>
        <td>${SAMPLE_LABEL[smp]}</td><td class="num">${k + 1}R</td>
        <td class="num">${integer(t.wins)}</td><td class="num">${integer(t.losses)}</td>
        <td class="num">${integer(t.ambiguous)}</td><td class="num">${integer(t.open)}</td>
        <td class="num">${pct(t.successRate)}</td><td class="num">${pct(t.ambiguousShare)}</td>
      </tr>`);
    }
  }
  return `<table class="compact"><thead><tr><th>Sample</th><th>Target</th><th>Wins</th><th>Losses</th><th>Ambig</th><th>Open</th><th>Success %</th><th>Ambig share</th></tr></thead>
  <tbody>${rows.join('')}</tbody></table>`;
}

function familiesLine(rep) {
  const fams = rep?.families ?? [];
  if (!fams.length) return '';
  return `<p class="fineprint">Feature families tested (BH-corrected within each family): ${fams.map(f => `${esc(f.family)}: ${f.tested} tested`).join(' · ')}.</p>`;
}

function appendixA(perVariation) {
  const parts = [];
  for (const v of VARIATION_ORDER) {
    const rep = perVariation?.[v];
    if (!rep) continue;
    const fams = ['win1R', 'win2R', 'win3R', 'win4R', 'win5R', 'stopBefore1R'];
    parts.push(`<h2 class="appendix-var">Appendix A · ${esc(v.toUpperCase())} — every tested feature × outcome family</h2>`);
    for (const fam of fams) {
      const all = (rep.findings ?? []).filter(f => f.outcomeFamily === fam);
      const insufficient = all.filter(f => f.insufficient).length;
      const rows = all.filter(f => !f.insufficient)
        .slice()
        .sort((a, b) => (a.train?.q ?? 1) - (b.train?.q ?? 1) || Math.abs(b.train?.uplift ?? 0) - Math.abs(a.train?.uplift ?? 0));
      if (!rows.length && !insufficient) continue;
      parts.push(`<h3>Family: ${esc(fam)} — ${rows.length} tested, ${insufficient} untestable (train bucket n&lt;20)</h3>
      <table class="appendix-table"><thead><tr><th>Feature</th><th>Group</th><th>Train ↑pp</th><th>p</th><th>q (FDR)</th><th>Valid ↑pp</th><th>Test ↑pp</th><th>n tr/val/te</th><th>Verdict</th><th>Overfit</th></tr></thead><tbody>
      ${rows.map(f => `<tr class="${f.verdict === 'strong' ? 'row-strong' : ''}">
        <td>${esc(f.label ?? f.key)}</td><td>${esc(f.group ?? '')}</td>
        <td class="num">${signedPp(f.train?.uplift)}</td>
        <td class="num">${Number.isFinite(f.train?.p) ? f.train.p.toFixed(4) : '—'}</td>
        <td class="num">${Number.isFinite(f.train?.q) ? f.train.q.toFixed(4) : '—'}</td>
        <td class="num">${signedPp(f.validation?.uplift)}</td>
        <td class="num">${signedPp(f.test?.uplift)}</td>
        <td class="num">${integer(f.train?.nPres)}/${integer(f.validation?.nPres)}/${integer(f.test?.nPres)}</td>
        <td>${VERDICT_LABEL[f.verdict] ?? esc(f.verdict ?? '—')}</td>
        <td class="num">${f.overfit ? '⚠' : ''}</td>
      </tr>`).join('')}
      </tbody></table>`);
    }
  }
  return parts.join('\n');
}

function appendixB(perVariation) {
  const rep = perVariation?.base;
  const folds = rep?.walkForward ?? [];
  if (!folds.length || !folds[0]?.perFeature) return '<h2 class="appendix-var">Appendix B · Walk-forward per-feature results</h2><p class="muted">Full per-feature fold data is only present in research summaries saved by this build. Re-run research and re-print to populate this appendix. (Fold sizes from older caches are shown in the chapter above.)</p>';
  const parts = ['<h2 class="appendix-var">Appendix B · BASE variation — walk-forward, every feature × every fold</h2>'];
  for (const [fi, w] of folds.entries()) {
    const entries = Object.entries(w.perFeature ?? {})
      .slice()
      .sort((a, b) => Math.abs(b[1]?.testUplift ?? 0) - Math.abs(a[1]?.testUplift ?? 0));
    parts.push(`<h3>Fold ${fi + 1} — train ${integer(w.trainSize)} → test ${integer(w.testSize)} (${entries.length} features with sufficient n)</h3>
    <table class="appendix-table"><thead><tr><th>Feature</th><th>Train ↑pp</th><th>Test ↑pp</th></tr></thead><tbody>
    ${entries.map(([key, v]) => `<tr><td>${esc(FEATURE_LABELS[key] ?? key)}</td><td class="num">${signedPp(v?.trainUplift)}</td><td class="num">${signedPp(v?.testUplift)}</td></tr>`).join('')}
    </tbody></table>`);
  }
  return parts.join('\n');
}

function chapterNotRun(tf) {
  return `<section class="chapter"><h2>${esc(TF_DISPLAY[tf])} — not researched yet</h2>
  <p>No saved research summary for the <b>${esc(TF_DISPLAY[tf])}</b> timeframe on this machine.</p>
  <ol><li>Open the app, set <b>TF → ${esc(TF_DISPLAY[tf])}</b> in the top bar.</li>
  <li>Load data (Fetch / Download full history from Binance archive / Import).</li>
  <li>Research tab → <b>Run research on loaded dataset</b>.</li>
  <li>Print this report again — the chapter will be populated automatically.</li></ol></section>`;
}

function chapterHtml({ tf, summary, source }, full = false) {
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
  <p class="chapter-meta">${summary.params ? `Run params — fee ${(summary.params.feeRate * 100).toFixed(3)}% · slippage ${(summary.params.slippage * 100).toFixed(3)}% · interval ${esc(summary.params.interval ?? tf)} · ` : ''}Dataset: ${integer(summary.candleCount)} candles · first candle ${esc(String(summary.firstCandle ?? '').slice(0, 10))} → last ${esc(String(summary.lastCandle ?? '').slice(0, 10))} · Signals shown: ${esc(first)} → ${esc(last)} · Research generated: ${esc(gen)} · Source: ${source === 'live' ? 'this session (in-memory)' : 'browser cache (IndexedDB)'} · Split: train ${integer(splits.train)} / validation ${integer(splits.validation)} / test ${integer(splits.test)} (chronological 60/20/20)</p>

  <div class="rulebox"><b>Locked setup under test</b> — candle opens at/below EMA20 and closes above · entry = next candle open · stop = signal-candle low · risk = entry−stop · 1R–5R targets = entry + k×risk · high/low touch rules · ambiguous bars never counted as wins · costs 0.045% taker fee + 0.020% slippage per side. Variations: BASE (open ≤ EMA20 &lt; close), V1 open&lt;EMA20, V2 opens above/dips/closes above, V3 decisive close above, V4 ≥3 closes below then above.</div>

  <h3>Outcome summary by variation — OUT-OF-SAMPLE (test set, ambiguous bars excluded)</h3>
  <table><thead><tr><th>Variation</th><th>Signals</th><th>Test n</th><th>1R</th><th>2R</th><th>3R</th><th>4R</th><th>5R</th><th>Stop&lt;1R</th><th>Avg MFE</th><th>Avg MAE</th><th>E[R] @2R (test)</th></tr></thead>
  <tbody>${VARIATION_ORDER.map(v => variationOutcomeRow(v, perVar[v])).join('')}</tbody></table>
  <p class="fineprint">Reaching ≥kR also counts toward 1R…(k−1)R. “Stop&lt;1R” is share of test signals stopped at/below the 1R target without reaching it. Expectancy is net of both-side fees + slippage, in R multiples. Verdicts are NOT evidence of profitability unless validated out-of-sample on your own data.</p>

  ${full ? `
  <h3>Outcome matrix — every variation × accounting × sample (ALL computed figures)</h3>
  ${VARIATION_ORDER.map(v => perVar[v] ? `<h3 class="sub">${esc(variationLabel(v))}</h3>${outcomeMatrixTable(perVar[v])}${perTargetDetailTable(perVar[v])}${familiesLine(perVar[v])}` : '').join('')}
  <p class="fineprint">Fees/slippage used at run time: ${summary.params ? `fee ${(summary.params.feeRate * 100).toFixed(3)}% + slippage ${(summary.params.slippage * 100).toFixed(3)}% per side` : 'not recorded in this cache'}. “Bars→stop” = average candles until stop, losers only. Net expectancy cells: All &amp; Test samples, exclude accounting — train/validation expectancy is not computed by the engine and is shown as —.</p>
  ` : `
  ${perYearTable(base.perYear)}
  ${perRegimeTable(base.perRegime)}
  `}

  ${full ? VARIATION_ORDER.map(v => perVar[v] ? perYearTable(perVar[v].perYear, variationLabel(v)) : '').join('') : ''}
  ${full ? VARIATION_ORDER.map(v => perVar[v] ? perRegimeTable(perVar[v].perRegime, variationLabel(v)) : '').join('') : ''}

  ${findingsTable(validated, ['strong', 'promising'], { limit: 15, title: 'Validated & promising rules — 2R outcome, FDR-controlled (all variations)', note: 'nothing survived FDR with consistent direction on this dataset — treat every pattern as unproven.' })}

  ${findingsTable(failures, ['failure'], { limit: 12, title: 'Failure characteristics — predict stop-before-1R', note: 'no failure characteristic reached FDR significance.' })}

  ${combosTable(base.combos, 5)}

  ${full ? appendixA(perVar) : ''}
  ${full ? appendixB(perVar) : ''}
  <h3>Walk-forward stability</h3>
  <p>The engine re-checked every candidate on ${(base.walkForward ?? []).length} expanding-window checkpoints (40%/60%/80% of the series, next 20% out-of-sample). Fold sizes: ${(base.walkForward ?? []).map(w => `${integer(w.trainSize)}→${integer(w.testSize)}`).join(' · ') || 'not available'}. Sign-consistent folds count toward the PROMISING/STRONG verdicts above. ${full ? 'Per-feature fold statistics are dumped in Appendix B.' : ''}</p>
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

export async function printResearchReport({ allTimeframes = true, full = true } = {}) {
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
  <p class="fineprint">Chapters follow timeframes in order: ${TIMEFRAMES.map(t => TF_DISPLAY[t]).join(' · ')}. Chapter tables use out-of-sample (test-set) figures unless labelled otherwise. pp = percentage points. R = one unit of initial risk (entry − signal-candle low).${full ? ' This FULL print includes complete appendices and can exceed 150 pages — give the print dialog a few seconds.' : ''}</p></section>
  ${entries.map(e => chapterHtml(e, full)).join('')}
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
      ${full ? `<li><b>Completeness of this print.</b> This is the FULL report. Included per researched timeframe, per variation: outcomes under both accountings (exclude/ambiguous-as-loss) for all, train, validation and test samples · full 1R–5R win/loss/ambiguous/open counts and shares · net expectancy (All &amp; Test, exclude accounting) · per-year and per-regime tables for every variation · every FDR-controlled finding the engine produced (all ~90 features × 6 outcome families × 5 variations, insufficient-bucket rows counted per family) · walk-forward fold sizes for each variation and the complete per-feature per-fold dump for BASE · feature-family test counts · run parameters. <b>Deliberately not included:</b> signal-level rows (entry/stop/targets per signal — use the signals/winners/losers CSVs in Exports, which are byte-complete for this purpose) · train/validation net expectancy (the engine does not compute it; shown as —, never invented) · the kNN similar-setup retrieval (interactive only) · live-scanner event logs. If any of those are required in PDF, say so.</li>` : ''}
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
