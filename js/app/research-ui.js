// app/research-ui.js — research run/render, backtest tab, exports tab
import { store, fmtNum, downloadCsv, downloadJson, saveAnalysisSummary, slimAnalysis, emit } from './store.js';
import { getSignalRecords, invalidateRecords } from './records.js';
import { researchVariation } from '../engine/research.js';
import { VARIATION_DEFS } from '../engine/signals.js';
import { exportSignalsCsv, exportFeatureComparisonCsv, exportValidatedRulesCsv, exportBacktestCsv, exportOutcomeDistributionCsv, exportCombosCsv } from '../engine/exports.js';
import { mean, median } from '../engine/stats.js';
import { printResearchReport } from './report.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

export async function runResearchFlow() {
  const candles = store.dataset.candles;
  if (!candles.length) { toast('Load a dataset first (Market tab).', 'error'); return; }
  const feeRate = (+$('#inpFee').value || 0.045) / 100;
  const slippage = (+$('#inpSlip').value || 0.02) / 100;
  const btn = $('#btnRunResearch');
  btn.disabled = true;
  const prog = $('#researchProgress'), bar = $('#researchProgressBar'), txt = $('#researchProgressText');
  prog.classList.remove('hidden');
  setProg(0.03, 'Building indicator frame and detecting signals…');
  // Let the UI paint before heavy synchronous work
  await new Promise(r => setTimeout(r, 60));

  const t0 = Date.now();
  const base = buildLive(candles, feeRate, slippage, (done, total) => {
    setProg(0.03 + 0.55 * (done / Math.max(1, total)), `Simulating outcomes… ${done}/${total}`);
  });
  setProg(0.6, 'Splitting train/validation/test and discovering features…');
  await new Promise(r => setTimeout(r, 20));

  const variations = {};
  const ids = ['base', 'v1', 'v2', 'v3', 'v4'];
  for (let k = 0; k < ids.length; k++) {
    variations[ids[k]] = researchVariation(base.records, ids[k], { feeRate, slippage });
    setProg(0.6 + 0.38 * ((k + 1) / ids.length), `Researching variation ${ids[k].toUpperCase()} (${k + 1}/${ids.length})…`);
    await new Promise(r => setTimeout(r, 0));
  }
  const res = {
    generatedAt: new Date().toISOString(),
    runtimeMs: Date.now() - t0,
    candleCount: candles.length,
    firstCandle: new Date(candles[0].t).toISOString(),
    lastCandle: new Date(candles[candles.length - 1].t).toISOString(),
    params: { feeRate, slippage },
    totalRecords: base.records.length,
    records: base.records,
    perVariation: variations,
  };
  store.analysis = res;
  store.analysisSummary = slimAnalysis(res);
  try { await saveAnalysisSummary(store.analysisSummary); } catch (e) { console.warn('cache save failed', e); }
  setProg(1, `Done in ${(res.runtimeMs / 1000).toFixed(1)}s — ${res.totalRecords} raw reclaim detections analyzed.`);
  setTimeout(() => prog.classList.add('hidden'), 1200);
  btn.disabled = false;
  renderResearchSummary(res);
  renderVariation(res, 'base');
  $('#researchResults').classList.remove('hidden');
  toast('Research complete — see results below.', 'ok');
  emit('analysisReady', res);
}

function buildLive(candles, feeRate, slippage, progress) {
  const records = getSignalRecords(candles, feeRate, slippage, progress);
  return { records };
}
function setProg(frac, text) {
  $('#researchProgressBar').style.width = `${Math.round(frac * 100)}%`;
  $('#researchProgressText').textContent = text;
}

// ── Summary cards ───────────────────────────────────────────────────
export function renderResearchSummary(res) {
  const el = $('#researchSummary');
  const base = res.perVariation.base;
  el.classList.remove('hidden');
  el.innerHTML = [
    ['Candles analyzed', res.candleCount.toLocaleString()],
    ['Coverage', `${res.firstCandle.slice(0, 10)} → ${res.lastCandle.slice(0, 10)}`],
    ['BASE signals', base.total.toLocaleString()],
    ['Train / Valid / Test', `${base.splitSizes.train} / ${base.splitSizes.validation} / ${base.splitSizes.test}`],
    ['Adj. expectancy @2R (test)', netExpText(base.outcomes.exclude.netExpectancyTest?.[1])],
    ['Ambiguous bars excluded', base.outcomes.exclude.overall.ambiguousTotal],
    ['Runtime', `${(res.runtimeMs / 1000).toFixed(1)}s`],
  ].map(([k, v]) => `<div class="summary-cell"><b>${v}</b><span>${k}</span></div>`).join('');
}
const netExpText = (x) => Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(3)}R` : '—';

// ── Variation tabs ──────────────────────────────────────────────────
let currentVariation = 'base';
export function renderVariationTabs(res) {
  const wrap = $('#variationTabs');
  wrap.innerHTML = VARIATION_DEFS.map(v =>
    `<button data-var="${v.id}" class="${v.id === currentVariation ? 'active' : ''}" title="${v.label}">${v.id.toUpperCase()} · n=${res.perVariation[v.id].total}</button>`).join('');
  wrap.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    currentVariation = b.dataset.var;
    renderVariation(store.analysis, currentVariation);
    wrap.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.var === currentVariation));
  }));
}

// ── Outcomes table ──────────────────────────────────────────────────
export function renderVariation(res, variationId) {
  const rep = res.perVariation[variationId];
  renderVariationTabs(res);
  $('#resVarLabel').textContent = VARIATION_DEFS.find(v => v.id === variationId)?.label ?? variationId;
  $('#resVarN').textContent = `· n = ${rep.total} signals (${rep.firstSignal?.slice(0, 10) ?? '—'} → ${rep.lastSignal?.slice(0, 10) ?? '—'})`;
  const acc = $('#selAccounting')?.value ?? 'exclude';
  const o = rep.outcomes[acc];
  const t = $('#outcomeTable');
  const hdr = `<thead><tr><th>Sample</th><th>n</th><th>1R win%</th><th>2R win%</th><th>3R win%</th><th>4R win%</th><th>5R win%</th><th>Stop&lt;1R</th><th>Ambig.</th><th>Avg MFE</th><th>Avg MAE</th><th>Net exp @1R</th><th>Net exp @2R</th><th>Net exp @3R</th><th>Net exp @5R</th></tr></thead>`;
  const row = (label, a, e) => {
    const p = a.perTarget;
    const cell = (x) => Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—';
    return `<tr><td><b>${label}</b></td><td>${a.total}</td>
      <td>${cell(p[0].successRate)}</td><td>${cell(p[1].successRate)}</td><td>${cell(p[2].successRate)}</td><td>${cell(p[3].successRate)}</td><td>${cell(p[4].successRate)}</td>
      <td>${a.stoppedBefore1R}</td><td>${a.ambiguousTotal}</td>
      <td>${fmtNum(a.avgMfeR, 2)}R</td><td>${fmtNum(a.avgMaeR, 2)}R</td>
      <td>${netExpText(e[0])}</td><td>${netExpText(e[1])}</td><td>${netExpText(e[2])}</td><td>${netExpText(e[4])}</td></tr>`;
  };
  t.innerHTML = hdr + '<tbody>'
    + row('ALL (chronological)', o.overall, o.netExpectancy)
    + row('TRAIN (60%)', o.train, o.netExpectancy)
    + row('VALIDATION (20%)', o.validation, o.netExpectancy)
    + row('TEST (untouched 20%)', o.test, o.netExpectancy)
    + '</tbody>';
  renderPerYear(rep);
  renderPerRegime(rep);
  renderFindings(rep);
  renderCombos(rep);
  renderWalkForward(rep);
}

function renderPerYear(rep) {
  const t = $('#perYearTable');
  const hdr = `<thead><tr><th>Year</th><th>n</th><th>1R win%</th><th>2R win%</th><th>3R win%</th><th>Ambiguous</th><th>Net exp @2R</th></tr></thead>`;
  const cell = (x) => Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—';
  t.innerHTML = hdr + '<tbody>' + rep.perYear.map(y => `<tr><td>${y.year}</td><td>${y.total}</td><td>${cell(y.perTarget[0].successRate)}</td><td>${cell(y.perTarget[1].successRate)}</td><td>${cell(y.perTarget[2].successRate)}</td><td>${y.ambiguousTotal}</td><td>${netExpText(y.netExpectancy?.[1])}</td></tr>`).join('') + '</tbody>';
}
function renderPerRegime(rep) {
  const t = $('#perRegimeTable');
  const hdr = `<thead><tr><th>Regime</th><th>n</th><th>1R win%</th><th>2R win%</th><th>3R win%</th><th>Net exp @2R</th></tr></thead>`;
  const cell = (x) => Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—';
  t.innerHTML = hdr + '<tbody>' + rep.perRegime.map(r => `<tr><td><b>${String(r.regime).toUpperCase()}</b></td><td>${r.total}</td><td>${cell(r.perTarget[0].successRate)}</td><td>${cell(r.perTarget[1].successRate)}</td><td>${cell(r.perTarget[2].successRate)}</td><td>${netExpText(r.netExpectancy?.[1])}</td></tr>`).join('') + '</tbody>';
}

// ── Findings table with filters ─────────────────────────────────────
let familyFilter = 'win2R';
let verdictFilter = 'all';
export function renderFindings(rep) {
  const famWrap = $('#familyPills'), verWrap = $('#verdictPills');
  const families = [...new Set(rep.findings.map(f => f.outcomeFamily))];
  famWrap.innerHTML = families.map(f => `<button class="pill ${f === familyFilter ? 'active' : ''}" data-fam="${f}">${familyLabel(f)}</button>`).join('');
  const verdicts = ['all', 'strong', 'promising', 'weak', 'unreliable', 'failure'];
  verWrap.innerHTML = verdicts.map(v => `<button class="pill ${v === verdictFilter ? 'active' : ''}" data-verdict="${v}">${v.toUpperCase()}</button>`).join('');
  const paint = () => {
    $('#findingsFamilyLabel').textContent = familyLabel(familyFilter);
    let rows = rep.findings.filter(f => f.outcomeFamily === familyFilter && !f.insufficient);
    if (verdictFilter !== 'all') rows = rows.filter(f => f.verdict === verdictFilter);
    rows.sort((a, b) => (b.train.q ?? 1) - (a.train.q ?? 1) * -1 || Math.abs(b.train.uplift) - Math.abs(a.train.uplift));
    rows.sort((a, b) => (a.train.q ?? 1) - (b.train.q ?? 1));
    const pp = (x) => Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}` : '—';
    $('#findingsTable tbody').innerHTML = rows.slice(0, 120).map(f => `
      <tr${f.overfit ? ' title="Overfit: train advantage evaporated on test data"' : ''}>
        <td>${f.label}${f.overfit ? ' <span style="color:#ff9800">⚠</span>' : ''}</td>
        <td>${f.group}</td>
        <td>${(f.train.nPres ?? 0) + (f.train.nAbs ?? 0)}</td>
        <td>${pp(f.train.uplift)}</td>
        <td>${Number.isFinite(f.train.q) ? f.train.q.toFixed(4) : '—'}</td>
        <td>${pp(f.validation.uplift)}</td>
        <td>${pp(f.test.uplift)}</td>
        <td class="v-${f.verdict}">${String(f.verdict ?? '').toUpperCase()}</td>
      </tr>`).join('') || `<tr><td colspan="8" class="muted" style="text-align:center;padding:20px">No findings in this family with the current filters.</td></tr>`;
  };
  famWrap.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { familyFilter = b.dataset.fam; renderFindings(rep); }));
  verWrap.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { verdictFilter = b.dataset.verdict; renderFindings(rep); }));
  paint();
}
const familyLabel = (f) => f === 'stopBefore1R' ? 'Stopped before 1R' : `Reaches ${f.replace('win', '').replace('R', '')}R before stop`;

function renderCombos(rep) {
  const t = $('#combosTable');
  const hdr = `<thead><tr><th>Feature A</th><th>Feature B</th><th>Train n</th><th>Train win%</th><th>Train ↑pp</th><th>Valid ↑pp</th><th>Test ↑pp</th></tr></thead>`;
  const pp = (x) => Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}` : '—';
  const pc = (x) => Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—';
  const name = (k) => (rep.findings.find(f => f.key === k)?.label) ?? k;
  t.innerHTML = hdr + '<tbody>' + (rep.combos.length ? rep.combos.map(c => `<tr><td>${name(c.features[0])}</td><td>${name(c.features[1])}</td><td>${c.train.n}</td><td>${pc(c.train.rate)}</td><td>${pp(c.train.uplift)}</td><td>${pp(c.validation.uplift)}</td><td>${pp(c.test.uplift)}</td></tr>`).join('')
    : '<tr><td colspan="7" class="muted" style="text-align:center;padding:18px">No pair cleared the minimum support (≥15 per cell). That itself is a finding: structure matters individually, not in simple pairs.</td></tr>') + '</tbody>';
}
function renderWalkForward(rep) {
  const el = $('#walkForwardBox');
  if (!rep.walkForward?.length) { el.innerHTML = '<span class="muted">Not enough data for walk-forward checkpoints.</span>'; return; }
  const folds = rep.walkForward;
  // Count candidate features (discovered with q<0.1 on full train) whose fold test uplift stays positive
  const strong = rep.findings.filter(f => f.outcomeFamily === 'win2R' && (f.verdict === 'strong' || f.verdict === 'promising'));
  const lines = folds.map((f, i) => `<div>Fold ${i + 1}: train n=${f.trainSize} → forward n=${f.testSize}, <b>${Object.keys(f.perFeature).length}</b> features measurable</div>`);
  let stable = 0, total = 0;
  for (const s of strong) {
    let pos = 0, seen = 0;
    for (const f of folds) { const pf = f.perFeature[s.key]; if (pf) { seen++; if (Math.sign(pf.testUplift) === Math.sign(s.train.uplift)) pos++; } }
    if (seen) { total++; if (pos >= Math.ceil(seen * 0.66)) stable++; }
  }
  lines.push(`<div style="margin-top:6px"><b>${stable}/${total}</b> discovered positive features held their direction in ≥⅔ of walk-forward folds.</div>`);
  if (total === 0) lines.push('<div class="muted">No validated features yet — collect more history or treat discovery as exploratory only.</div>');
  el.innerHTML = lines.join('');
}

// ── Backtest tab ────────────────────────────────────────────────────
export function renderBacktest() {
  const res = store.analysis;
  const variation = $('#selBacktestVariation')?.value ?? 'base';
  const acc = $('#selBacktestAccounting')?.value ?? 'exclude';
  const exitK = +($('#selExitTarget')?.value ?? 1);
  const statEl = $('#btStatCards'), noteEl = $('#btNote');
  if (!res) {
    statEl.innerHTML = '<div class="micro muted">Run the Research tab first — backtest uses the same signal records.</div>';
    drawEquity([]);
    return;
  }
  const rep = res.perVariation[variation];
  const trades = res.records.filter(r => r.variations[variation] && r.outcome);
  // Chronological equity in R for chosen exit target
  let cum = 0, peak = 0, maxDD = 0, lossStreak = 0, maxLossStreak = 0;
  const curve = [];
  const feeRate = res.params.feeRate, slip = res.params.slippage;
  const costPerSide = feeRate + slip;
  for (const r of trades) {
    const o = r.outcome;
    const resK = o.resolution[exitK];
    let delta = null;
    if (acc === 'exclude' && resK === 'ambiguous') continue;
    if (resK === 'win') delta = (exitK + 1) - ((o.entry + o.targets[exitK]) * costPerSide) / o.risk;
    else if (resK === 'loss') delta = -1 - ((o.entry + o.stop) * costPerSide) / o.risk;
    else if (resK === 'ambiguous') delta = -1 - ((o.entry + o.stop) * costPerSide) / o.risk; // conservative
    if (delta === null) continue;
    cum += delta;
    curve.push(cum);
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
    if (delta < 0) { lossStreak++; maxLossStreak = Math.max(maxLossStreak, lossStreak); } else lossStreak = 0;
  }
  const deltaList = [];
  let c2 = 0;
  for (const r of trades) {
    const o = r.outcome; const resK = o.resolution[exitK];
    if (acc === 'exclude' && resK === 'ambiguous') continue;
    let d = null;
    if (resK === 'win') d = (exitK + 1) - ((o.entry + o.targets[exitK]) * costPerSide) / o.risk;
    else if (resK === 'loss' || resK === 'ambiguous') d = -1 - ((o.entry + o.stop) * costPerSide) / o.risk;
    if (d !== null) deltaList.push(d);
  }
  const n = deltaList.length;
  const nWins = deltaList.filter(d => d > 0).length;
  const avgR = n ? mean(deltaList) : NaN;
  const medR = n ? median(deltaList) : NaN;
  const stat = (label, value, cls = '') => `<div class="stat-card ${cls}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
  statEl.innerHTML = [
    stat('Trades (chronological)', n),
    stat('Win rate', n ? `${((nWins / n) * 100).toFixed(1)}%` : '—'),
    stat('Avg R / trade', Number.isFinite(avgR) ? `${avgR >= 0 ? '+' : ''}${avgR.toFixed(3)}R` : '—', avgR >= 0 ? 'accent-gold' : ''),
    stat('Median R / trade', Number.isFinite(medR) ? `${medR >= 0 ? '+' : ''}${medR.toFixed(3)}R` : '—'),
    stat('Cumulative R', `${cum >= 0 ? '+' : ''}${cum.toFixed(1)}R`, cum >= 0 ? 'accent-gold' : ''),
    stat('Max drawdown', `${maxDD.toFixed(1)}R`),
    stat('Worst loss streak', maxLossStreak),
    stat('Signals / year', `${(rep.total / Math.max(1, yearsCovered(rep))).toFixed(0)}`),
  ].join('');
  noteEl.textContent = `${VARIATION_DEFS.find(v => v.id === variation)?.label} · exit at ${exitK + 1}R · ${acc === 'exclude' ? 'ambiguous bars excluded' : 'ambiguous counted as losses'} · fees ${(feeRate * 100).toFixed(3)}% + slippage ${(slip * 100).toFixed(3)}% per side.`;
  drawEquity(curve);
}
function yearsCovered(rep) {
  if (!rep.firstSignal || !rep.lastSignal) return 1;
  return Math.max(1, (Date.parse(rep.lastSignal) - Date.parse(rep.firstSignal)) / (365.25 * 24 * 3600 * 1000));
}

function drawEquity(curve) {
  const canvas = $('#equityCurve');
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const parent = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(200, parent.width), H = Math.max(160, parent.height);
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#1a1f2b'; ctx.fillRect(0, 0, W, H);
  ctx.font = '10px Inter, system-ui, sans-serif';
  if (curve.length < 2) {
    ctx.fillStyle = '#787b86'; ctx.textAlign = 'center';
    ctx.fillText('Not enough resolved trades to draw a curve.', W / 2, H / 2);
    return;
  }
  let lo = Math.min(0, ...curve), hi = Math.max(0, ...curve);
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const xOf = (i) => (i / (curve.length - 1)) * (W - 54) + 8;
  const yOf = (v) => H - 26 - ((v - lo) / (hi - lo)) * (H - 40);
  // zero line
  ctx.strokeStyle = 'rgba(140,152,174,0.35)'; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, yOf(0)); ctx.lineTo(W, yOf(0)); ctx.stroke(); ctx.setLineDash([]);
  // area fill
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(240,185,11,0.28)'); grad.addColorStop(1, 'rgba(240,185,11,0)');
  ctx.beginPath(); ctx.moveTo(xOf(0), yOf(curve[0]));
  curve.forEach((v, i) => ctx.lineTo(xOf(i), yOf(v)));
  ctx.lineTo(xOf(curve.length - 1), yOf(lo)); ctx.lineTo(xOf(0), yOf(lo)); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  // line
  ctx.beginPath(); ctx.moveTo(xOf(0), yOf(curve[0]));
  curve.forEach((v, i) => ctx.lineTo(xOf(i), yOf(v)));
  ctx.strokeStyle = '#f0b90b'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = '#9aa0ad'; ctx.textAlign = 'left';
  ctx.fillText(`peak ${Math.max(...curve, 0).toFixed(1)}R`, 10, 12);
  ctx.textAlign = 'right';
  ctx.fillText(`end ${curve[curve.length - 1].toFixed(1)}R`, W - 10, 12);
}

// ── Exports tab ─────────────────────────────────────────────────────
export function renderExports() {
  const grid = $('#exportGrid');
  const hasAnalysis = !!store.analysis;
  const hasCandles = store.dataset.candles.length > 0;
  const cards = [
    { title: 'Research report — ALL timeframes, EVERYTHING → PDF', desc: 'One print-ready A4 document with every computed result per timeframe: cover + master table, per TF chapter (out-of-sample tables for all variations, all outcome accountings × samples, by-year/by-regime for every variation, FDR findings summary) PLUS complete appendices — every tested feature × outcome family × variation (insufficient buckets counted), full walk-forward per-feature dump for BASE, family test counts, run params. Typically 150+ pages — give the print dialog a few seconds. Signal-level rows stay as the CSV exports.', btn: 'Print FULL report (Save as PDF)', fn: () => printResearchReport({ allTimeframes: true, full: true }), enabled: true },
    { title: 'Research report — current timeframe, EVERYTHING → PDF', desc: 'The complete report for just the selected TF chapter (all appendices). Useful right after a research run in this session.', btn: 'Print FULL report (Save as PDF)', fn: () => printResearchReport({ allTimeframes: false, full: true }), enabled: true },
    { title: 'Research report — ALL timeframes (compact) → PDF', desc: 'Headline report only: cover + master table, per TF chapter with out-of-sample variation table, by-year/by-regime (BASE), validated & failure rules, combos, walk-forward fold sizes, disclaimers. No appendix dumps — good for reading, ~10–15 pages.', btn: 'Print compact report', fn: () => printResearchReport({ allTimeframes: true, full: false }), enabled: true },
    { title: 'All signals — CSV', desc: 'Every detected BASE signal with OHLC, EMA20, entry, stop, all 1R–5R targets, per-target resolution, MFE/MAE, key features.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_signals_all.csv`, exportSignalsCsv(recordsForExport())), enabled: hasCandles },
    { title: 'Winning signals — CSV', desc: 'Signals that reached 2R before the stop (accounting: stop-first and ambiguity → not winners).', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_signals_winners.csv`, exportSignalsCsv(recordsForExport(), { winnersOnly: true })), enabled: hasCandles },
    { title: 'Losing signals — CSV', desc: 'Signals stopped at/below 1R before reaching it. Study these — failure anatomy is the edge.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_signals_losers.csv`, exportSignalsCsv(recordsForExport(), { losersOnly: true })), enabled: hasCandles },
    { title: 'Feature comparison — CSV', desc: 'Every tested feature × outcome family: train/validation/test uplifts, p-values, FDR q-values, verdicts.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_feature_comparison.csv`, exportFeatureComparisonCsv(store.analysis.perVariation.base)), enabled: hasAnalysis },
    { title: 'Validated rules — CSV', desc: 'Only STRONG and PROMISING findings across all variations, with train/valid/test uplifts and q-values.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_validated_rules.csv`, exportValidatedRulesCsv(store.analysis.perVariation)), enabled: hasAnalysis },
    { title: 'Backtest results — CSV', desc: 'Per variation, per accounting mode, per sample (all/train/validation/test): win rates, expectancy net of costs.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_backtest_results.csv`, exportBacktestCsv(store.analysis.perVariation)), enabled: hasAnalysis },
    { title: 'Outcome distribution — CSV', desc: 'Win/loss/ambiguous/open counts per target level (1R–5R) per variation.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_outcome_distribution.csv`, exportOutcomeDistributionCsv(store.analysis.perVariation)), enabled: hasAnalysis },
    { title: 'Feature combos — CSV', desc: 'Best two-feature combinations on the 2R outcome with train/valid/test uplift.', btn: 'Download', fn: () => downloadCsv(`${store.dataset.interval}_feature_combos.csv`, exportCombosCsv(store.analysis.perVariation)), enabled: hasAnalysis },
    { title: 'Full analysis — JSON', desc: 'Complete machine-readable research summary (findings, regimes, years, walk-forward). Excludes raw candle series.', btn: 'Download', fn: () => downloadJson(`${store.dataset.interval}_analysis_summary.json`, slimForExport(store.analysis)), enabled: hasAnalysis },
  ];
  grid.innerHTML = cards.map((c, i) => `
    <div class="export-card"><h3>${c.title}</h3><p>${c.desc}</p>
      <button class="btn ${c.enabled ? 'btn-primary' : ''}" data-export="${i}" ${c.enabled ? '' : 'disabled'}>${c.enabled ? c.btn : 'Requires loaded data / research run'}</button>
    </div>`).join('');
  grid.querySelectorAll('[data-export]').forEach(btn => {
    btn.addEventListener('click', () => {
      Promise.resolve()
        .then(() => cards[+btn.dataset.export].fn())
        .catch(e => { console.error(e); toast(`Export failed: ${e.message}`, 'error'); });
    });
  });
}
function recordsForExport() {
  if (store.analysis?.records) return store.analysis.records;
  const { feeRate, slippage } = readFeeSlip();
  return getSignalRecords(store.dataset.candles, feeRate, slippage);
}
function readFeeSlip() {
  return { feeRate: (+($('#inpFee')?.value || 0.045)) / 100, slippage: (+($('#inpSlip')?.value || 0.02)) / 100 };
}
function slimForExport(res) {
  return {
    generatedAt: res.generatedAt, candleCount: res.candleCount, totalRecords: res.totalRecords,
    firstCandle: res.firstCandle, lastCandle: res.lastCandle, params: res.params,
    perVariation: Object.fromEntries(Object.entries(res.perVariation).map(([k, rep]) => [k, {
      total: rep.total, splitSizes: rep.splitSizes, firstSignal: rep.firstSignal, lastSignal: rep.lastSignal,
      outcomes: rep.outcomes, perYear: rep.perYear, perRegime: rep.perRegime,
      combos: rep.combos, walkForward: rep.walkForward.map(w => ({ trainSize: w.trainSize, testSize: w.testSize, featureCount: Object.keys(w.perFeature).length })),
      findings: rep.findings,
    }])),
  };
}
function toast(msg, kind = '') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg; t.className = `toast show ${kind}`;
  setTimeout(() => { t.className = 'toast'; }, 3400);
}
export { toast };
