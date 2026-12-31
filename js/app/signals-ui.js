// app/signals-ui.js — signals table + detail drawer (anatomy, features, outcome, scoring)
import { store, emit, fmtPrice, fmtTime, fmtNum, downloadCsv } from './store.js';
import { getSignalRecords } from './records.js';
import { exportSignalsCsv } from '../engine/exports.js';
import { scoreSignal } from '../engine/scoring.js';
import { FEATURE_LABELS } from '../engine/features.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function currentFeeSlip() {
  const fee = (+$('#inpFee')?.value || 0.045) / 100;
  const slip = (+$('#inpSlip')?.value || 0.02) / 100;
  return { feeRate: fee, slippage: slip };
}

function records() {
  const candles = store.dataset.candles;
  if (!candles.length) return [];
  const { feeRate, slippage } = currentFeeSlip();
  return getSignalRecords(candles, feeRate, slippage);
}

function filteredSignals() {
  const all = records().filter(r => r.variations.base);
  const mode = $('#signalFilter')?.value ?? 'all';
  switch (mode) {
    case 'winners': return all.filter(r => r.outcome.resolution[1] === 'win');
    case 'losers': return all.filter(r => r.outcome.resolution[0] === 'loss');
    case 'ambiguous': return all.filter(r => r.outcome.ambiguousCount > 0);
    case 'strongAnatomy': return all.filter(r => r.features.strongBullishCandle && r.features.closePosPct >= 70);
    default: return all;
  }
}

export function renderSignalsTable() {
  const tbody = $('#signalsTable tbody');
  if (!tbody) return;
  if (!store.dataset.candles.length) {
    tbody.innerHTML = `<tr><td colspan="16" class="muted" style="text-align:center;padding:30px">Load a dataset first (Market tab).</td></tr>`;
    $('#sigPageInfo').textContent = '—';
    return;
  }
  const rows = filteredSignals();
  const perPage = store.ui.signalsPerPage;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  store.ui.signalsPage = Math.min(store.ui.signalsPage, pages - 1);
  const page = store.ui.signalsPage;
  const slice = rows.slice(page * perPage, page * perPage + perPage);
  tbody.innerHTML = slice.map((r, i) => {
    const o = r.outcome, f = r.features;
    const chip = (k) => outcomeChip(o.resolution[k]);
    return `<tr class="clickable" data-idx="${r.index}">
      <td>${rows.length - (page * perPage + i)}</td>
      <td>${fmtTime(r.time)}</td>
      <td>${fmtPrice(r.close)}</td>
      <td>${fmtNum(f.bodyPct, 0)}%</td>
      <td>${fmtNum(f.closePosPct, 0)}%</td>
      <td>${fmtNum(f.lowerWickPct, 0)}%</td>
      <td>${fmtNum(f.volRatio20, 1)}×</td>
      <td>${fmtNum(f.emaSlope5, 2)}%</td>
      <td>${f.regime ?? '—'}</td>
      <td>${chip(0)}</td><td>${chip(1)}</td><td>${chip(2)}</td><td>${chip(3)}</td><td>${chip(4)}</td>
      <td>${fmtNum(o.mfeR, 2)}R</td><td>${fmtNum(o.maeR, 2)}R</td>
    </tr>`;
  }).join('') || `<tr><td colspan="16" class="muted" style="text-align:center;padding:26px">No signals match this filter.</td></tr>`;
  $('#sigPageInfo').textContent = rows.length ? `Showing ${page * perPage + 1}–${Math.min(rows.length, (page + 1) * perPage)} of ${rows.length} signals · page ${page + 1}/${pages}` : '0 signals';
  $('#sigPrev').disabled = page === 0;
  $('#sigNext').disabled = page >= pages - 1;
  $$('#signalsTable tbody tr.clickable').forEach(tr => tr.addEventListener('click', () => openSignalDrawer(+tr.dataset.idx)));
}

const outcomeChip = (r) => {
  if (r === 'win') return '<span class="outcome-chip o-win">W</span>';
  if (r === 'loss') return '<span class="outcome-chip o-loss">L</span>';
  if (r === 'ambiguous') return '<span class="outcome-chip o-ambiguous">A</span>';
  return '<span class="outcome-chip o-open">·</span>';
};

export function exportCurrentSignalsView() {
  const rows = filteredSignals();
  downloadCsv(`${store.dataset.interval}_signals_view.csv`, toCsvInline(rows));
}
function toCsvInline(rows) {
  // reuse engine exporter scoped to the filtered rows
  return exportSignalsCsv(rows);
}

// ── Detail drawer ──────────────────────────────────────────────────
export function openSignalDrawer(signalIndex) {
  const candles = store.dataset.candles;
  const all = records();
  const rec = all.find(r => r.index === signalIndex);
  if (!rec) return;
  store.selectedSignalIdx = signalIndex;
  $('#drawerTitle').textContent = `Reclaim signal — ${fmtPrice(rec.close)} close`;
  $('#drawerTime').textContent = `${rec.iso} · signal candle #${rec.index} of loaded data`;
  $('#drawerBody').innerHTML = renderDrawerBody(rec);
  $('#signalDrawer').classList.add('open');
  $('#drawerScrim').classList.add('open');
  $('#signalDrawer').setAttribute('aria-hidden', 'false');
  emit('signalSelected', rec);
}

export function closeSignalDrawer() {
  $('#signalDrawer').classList.remove('open');
  $('#drawerScrim').classList.remove('open');
  $('#signalDrawer').setAttribute('aria-hidden', 'true');
}

function tryScored(rec) {
  const base = store.analysis?.perVariation?.base;
  if (!base) return null;
  try { return scoreSignal(rec, base, store.analysis.records, { knnK: 25 }); } catch { return null; }
}

function renderDrawerBody(rec) {
  const f = rec.features, o = rec.outcome;
  const scored = tryScored(rec);
  const variationTags = Object.entries(rec.variations)
    .filter(([k, v]) => k !== 'candlesBelowBefore' && v === true)
    .map(([k]) => k.toUpperCase()).join(' · ');

  const anatomyBar = (label, pctVal, cls = '') => `
    <div class="anatomy-bar"><span>${label}</span><div class="track"><div class="fill ${cls}" style="width:${clampPct(pctVal)}%"></div></div><b>${fmtNum(pctVal, 1)}%</b></div>`;

  const feat = (key, val, goodBad = 'neut') => `<div class="feat-row"><span>${FEATURE_LABELS[key] ?? key}</span><b class="${goodBad}">${val}</b></div>`;
  const boolFeat = (key) => feat(key, f[key] ? 'Yes' : 'No', f[key] ? 'good' : 'neut');
  const pctFeat = (key, dp = 2, invert = false) => {
    const v = f[key];
    const good = Number.isFinite(v) ? (invert ? v < 0 : v > 0) : false;
    return feat(key, Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(dp)}%` : '—', good ? 'good' : 'neut');
  };

  const outcomeHtml = o ? `
    <h3>Outcome (simulated from next open)</h3>
    <div class="kv-grid">
      <div class="kv"><span>Entry (next open)</span><b>${fmtPrice(o.entry)}</b></div>
      <div class="kv"><span>Stop (signal low)</span><b class="neg">${fmtPrice(o.stop)}</b></div>
      <div class="kv"><span>Risk</span><b>${fmtPrice(o.risk)} · ${fmtNum(o.riskPct, 2)}%</b></div>
      <div class="kv"><span>MFE / MAE</span><b>${fmtNum(o.mfeR, 2)}R / ${fmtNum(o.maeR, 2)}R</b></div>
      <div class="kv"><span>Bars to stop</span><b>${o.barsToStop ?? '—'}</b></div>
    </div>
    <div class="target-outcome-row">
      ${o.targets.map((t, k) => `<div class="t-outcome"><small>${k + 1}R · ${fmtPrice(t)}</small><b>${outcomeWord(o.resolution[k])}</b></div>`).join('')}
    </div>
    <div class="micro muted">Net of round-trip taker fee (0.045%) + slippage (0.020%) per side: 1R win ≈ +${netWin(o, 0)}R · stop ≈ ${fmtNum(o.netRLoss, 2)}R. Touches on high/low; ambiguous = same bar hit stop and target.</div>
  ` : '<div class="micro muted">No following candle loaded — outcome unavailable.</div>';

  const common = `
    <div class="micro muted" style="margin-bottom:8px">Variations: <b style="color:var(--gold)">${variationTags || '—'}</b>${o ? ` · risk ${fmtNum(o.riskPct, 2)}% of entry` : ''}</div>
    <h3>Candle anatomy</h3>
    ${anatomyBar('Body', f.bodyPct, f.bodyPct >= 60 ? 'green' : f.bodyPct <= 25 ? 'red' : '')}
    ${anatomyBar('Lower wick', f.lowerWickPct, f.lowerWickPct >= 40 ? 'green' : '')}
    ${anatomyBar('Upper wick', f.upperWickPct, f.upperWickPct > 40 ? 'red' : '')}
    ${anatomyBar('Close position', f.closePosPct, f.closePosPct >= 70 ? 'green' : '')}
    <div style="height:6px"></div>
    ${boolFeat('strongBullishCandle')}
    ${boolFeat('longLowerRejection')}
    ${boolFeat('bullishEngulfing')}
    ${boolFeat('outsideCandle')}
    ${boolFeat('engulfPrev2Bodies')}
    ${boolFeat('engulfPrev3Bodies')}
    ${boolFeat('almostNoUpperWick')}
    ${feat('isDoji', f.isDoji ? 'Yes' : 'No')}
    ${outcomeHtml}
    <h3>EMA20 reclaim mechanics</h3>
    <div class="kv-grid">
      <div class="kv"><span>EMA20 at signal</span><b>${fmtPrice(rec.ema20)}</b></div>
      <div class="kv"><span>Close above EMA20</span><b class="${f.closeAboveEmaPct >= 0 ? 'pos' : 'neg'}">${fmtNum(f.closeAboveEmaPct, 2)}%</b></div>
      <div class="kv"><span>Max depth below (6 bars)</span><b>${fmtNum(f.maxDepthBelowEmaPct, 2)}%</b></div>
      <div class="kv"><span>Candles below before reclaim</span><b>${f.candlesBelowEmaBeforeReclaim}</b></div>
      <div class="kv"><span>EMA20 crosses (20 bars)</span><b>${f.crossesInLast20}</b></div>
      <div class="kv"><span>ema trend</span><b>${f.emaRising ? 'RISING' : f.emaFalling ? 'FALLING' : 'FLAT'}</b></div>
    </div>
    ${pctFeat('emaSlope3')}${pctFeat('emaSlope5')}${pctFeat('emaSlope10')}
    ${feat('emaTurningUp', f.emaTurningUp ? 'Yes' : 'No', f.emaTurningUp ? 'good' : 'neut')}
    ${feat('aboveEma50', f.aboveEma50 ? 'Yes' : 'No', f.aboveEma50 ? 'good' : 'neut')}
    ${feat('aboveEma200', f.aboveEma200 ? 'Yes' : 'No', f.aboveEma200 ? 'good' : 'neut')}
    ${pctFeat('ema20ema50DistPct')}
    ${feat('ema50GtEma200', f.ema50GtEma200 ? 'Yes' : 'No', 'neut')}
    <h3>Preceding price action</h3>
    ${feat('consecBearish', f.consecBearish)}
    ${pctFeat('declinePct5')}${pctFeat('declinePct10')}
    ${boolFeat('rangesContracting')}${boolFeat('compression')}${boolFeat('momentumSlowing')}${boolFeat('bigBearishBefore')}
    ${boolFeat('breaksPrev3High')}${boolFeat('breaksPrev5High')}${boolFeat('breaksPrev10High')}
    ${boolFeat('sweepPrev3Low')}${boolFeat('sweepPrev5Low')}${boolFeat('sweepPrev10Low')}${boolFeat('brokeLocalLow')}
    ${feat('recoveryFromLowPct', `+${fmtNum(f.recoveryFromLowPct, 2)}%`)}
    <h3>Market context</h3>
    ${feat('regime', (f.regime ?? '—').toUpperCase())}
    ${feat('htfFastTrend', (f.htfFastTrend ?? '—').toUpperCase())}
    ${feat('htfSlowTrend', (f.htfSlowTrend ?? '—').toUpperCase())}
    ${feat('rsi14', fmtNum(f.rsi14, 1))}
    ${feat('atrPct', `${fmtNum(f.atrPct, 2)}%`)}
    ${feat('adx14', fmtNum(f.adx14, 1))}
    ${feat('volRatio5', `${fmtNum(f.volRatio5, 2)}×`)}${feat('volRatio10', `${fmtNum(f.volRatio10, 2)}×`)}${feat('volRatio20', `${fmtNum(f.volRatio20, 2)}×`)}
    ${feat('donchianPos20', fmtNum(f.donchianPos20, 2))}
    ${feat('bbWidthVsAvg', `${fmtNum(f.bbWidthVsAvg, 2)}×`)}
  `;

  const scoreHtml = scored ? renderScoreBlock(scored) : `
    <h3>Signal score</h3>
    <div class="micro muted">Run the <b>Research</b> tab first — the score is computed only from relationships that survive out-of-sample testing in your own dataset. No invented confidence.</div>`;

  return common + scoreHtml;
}

function renderScoreBlock(s) {
  const ring = Math.round(s.score);
  const pos = s.positives.map(p => `<li><span class="factor-pts pos">+${p.points.toFixed(1)}</span><span><b>${p.featureLabel}</b><div class="factor-note">${p.why} · train ${p.trainUpliftPct ?? '—'}pp · test ${p.testUpliftPct ?? '—'}pp · n≈${p.trainN}</div></span></li>`).join('');
  const neg = [...s.negatives, ...s.failureRisks].map(p => `<li><span class="factor-pts neg">${p.points.toFixed(1)}</span><span><b>${p.featureLabel}</b><div class="factor-note">${p.why}</div></span></li>`).join('');
  const comp = s.comparable ? `
    <div class="micro" style="margin-top:10px;color:#c3c6ce"><b>Comparable setups (n=${s.comparable.count}, kNN):</b> 1R ${pctOrDash(s.comparable.win1R)} · 2R ${pctOrDash(s.comparable.win2R)} · 3R ${pctOrDash(s.comparable.win3R)} · 5R ${pctOrDash(s.comparable.win5R)} · stopped-before-1R ${pctOrDash(s.comparable.stoppedBefore1R)} · avg MFE ${fmtNum(s.comparable.avgMfeR, 2)}R · avg MAE ${fmtNum(s.comparable.avgMaeR, 2)}R</div>` : '';
  return `
    <h3>Evidence-based score</h3>
    <div class="score-block" style="margin-top:0">
      <div class="score-head">
        <div class="score-ring" style="--p:${ring}"><b>${ring}</b></div>
        <div>
          <div style="font-size:13px;font-weight:800;letter-spacing:.6px">${s.grade}</div>
          <div class="micro muted">50 + Σ validated uplifts × reliability weights, clamped [5,95]. Every point traces to a measured train→validation→test relationship. Not a confidence %.</div>
        </div>
      </div>
      ${comp}
      <ul class="factor-list">${pos || '<li class="micro muted">No validated positive factors for this candle.</li>'}${neg}</ul>
      <div class="micro" style="margin-top:10px;color:#c3c6ce;line-height:1.55">${s.explanation}</div>
    </div>`;
}

const pctOrDash = (x) => Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—';
const clampPct = (x) => Math.min(100, Math.max(0, Number.isFinite(x) ? x : 0));
const outcomeWord = (r) => r === 'win' ? '<span class="o-win" style="background:none;border:none;padding:0;color:var(--up)">WIN</span>'
  : r === 'loss' ? '<span style="color:var(--down);font-weight:800">LOSS</span>'
  : r === 'ambiguous' ? '<span style="color:var(--gold);font-weight:800">AMB.</span>'
  : '<span class="muted">OPEN</span>';
const netWin = (o, k) => Number.isFinite(o?.netRWin?.[k]) ? o.netRWin[k].toFixed(2) : '—';
