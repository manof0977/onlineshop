// engine/discovery-outputs.js — serialize a runDiscovery() result into the
// discovery_* artifacts. Discovery NEVER ranks by train performance; the
// report refuses to print "best train" anywhere and labels everything.
import { toCsv, TF_DISPLAY } from './data.js';

const pctN = (x, dp = 1) => (Number.isFinite(x) ? (x * 100).toFixed(dp) : '');
const ppN = (x) => (Number.isFinite(x) ? ((x >= 0 ? '+' : '') + (x * 100).toFixed(1)) : '');
const n2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '');
const n3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '');
const n4 = (x) => (Number.isFinite(x) ? x.toFixed(6) : '');
const qN = (x) => (Number.isFinite(x) ? x.toFixed(6) : '');
const pfN = (x) => (x === Infinity ? 'inf' : Number.isFinite(x) ? x.toFixed(3) : '');

// ── all_conditions.csv ───────────────────────────────────────────────────────
const COMBO_HEADERS = ['signal_tf', 'direction', 'condition_id', 'condition_label', 'type', 'partners_used', 'sign_pattern',
  'n_train', 'n_validation', 'n_test', 'n_cond_train', 'n_cond_valid', 'n_cond_test',
  'train_2R_rate_pct', 'train_uplift_pp', 'train_p', 'train_q_fdr',
  'valid_2R_rate_pct', 'valid_uplift_pp',
  'test_2R_rate_pct', 'test_uplift_pp',
  'test_1R_win_pct', 'test_2R_win_pct', 'test_3R_win_pct', 'test_exp_1R_R', 'test_exp_2R_R', 'test_exp_3R_R',
  'test_avg_MFE_R', 'test_avg_MAE_R', 'test_profit_factor', 'test_max_drawdown_R', 'test_avg_bars_to_stop', 'test_ambiguous_share_2R',
  'test_n_below_min', 'verdict_win2R', 'verdict_failure'];

export function discoveryAllConditionsCsv(result) {
  const rows = [...result.conditions].sort((a, b) =>
    (a.tf < b.tf ? -1 : a.tf > b.tf ? 1 : a.direction < b.direction ? -1 : a.direction > b.direction ? 1 : (b.metricsTest?.exp2R ?? -1e9) - (a.metricsTest?.exp2R ?? -1e9)));
  return toCsv(COMBO_HEADERS, rows.map(r => {
    if (r.status === 'insufficient') return [TF_DISPLAY[r.tf] ?? r.tf, r.direction, r.id, r.label, r.type, r.partners, r.signPattern ?? '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'yes', 'insufficient', ''];
    const m = r.metricsTest ?? {};
    return [TF_DISPLAY[r.tf] ?? r.tf, r.direction, r.id, r.label, r.type, r.partners, r.signPattern ?? '',
      r.nTrain, r.nValid, r.nTest, r.nCondTrain, r.nCondValid, r.nCondTest,
      pctN(r.trainRate), ppN(r.trainUplift), n4(r.trainP), qN(r.trainQ),
      pctN(r.validRate), ppN(r.validUplift),
      pctN(r.testRate), ppN(r.testUplift),
      pctN(m.win1R), pctN(m.win2R), pctN(m.win3R), n3(m.exp1R), n3(m.exp2R), n3(m.exp3R),
      n2(m.avgMfeR), n2(m.avgMaeR), pfN(m.profitFactor), n2(m.maxDrawdownR), n2(m.avgBarsToStop), pctN(m.ambiguousShare),
      (r.nCondTest ?? 0) < 30 ? 'yes' : 'no', r.verdictWin ?? '', r.verdictFail ?? ''];
  }));
}

export function discoveryRegimePocketsCsv(result) {
  const headers = ['signal_tf', 'direction', 'condition_id', 'condition_label', 'regime', 'cell_n_test', 'cell_hits', 'complement_n',
    'uplift_pp', 'p', 'cell_q_fdr', 'test_exp_2R_R', 'parent_condition_train_q'];
  const rows = [...result.regimeCells].sort((a, b) => (a.cellQ ?? 1) - (b.cellQ ?? 1));
  return toCsv(headers, rows.map(c => [TF_DISPLAY[c.tf] ?? c.tf, c.direction, c.condId, c.label, c.regime, c.n, c.hit, c.complementN,
    ppN(c.uplift), n4(c.p), qN(c.cellQ), n3(c.testExp2R), qN(c.parentQ)]));
}

export function discoveryCandidatesCsv(result) {
  const headers = ['signal_tf', 'direction', 'rule_id', 'rule_label', 'type', 'partners',
    'train_uplift_pp', 'validation_uplift_pp', 'test_uplift_pp', 'train_q_fdr',
    'discovery_test_n', 'discovery_test_2R_win_pct', 'discovery_test_exp_2R_R', 'discovery_test_exp_1R_R', 'discovery_test_profit_factor',
    'sealed_holdout_required'];
  return toCsv(headers, result.candidates.map(c => [TF_DISPLAY[c.tf] ?? c.tf, c.direction, c.id, c.label, c.type, c.partners,
    ppN(c.trainUplift), ppN(c.validUplift), ppN(c.testUplift), qN(c.trainQ),
    c.nTest, pctN(c.testRate), n3(c.testExp2R), n3(c.testExp1R), pfN(c.testProfitFactor), 'yes']));
}

export function discoveryAvoidCsv(result) {
  const keep = result.conditions.filter(r => r.status !== 'insufficient' && ['unreliable', 'failure', 'weak'].includes(r.verdictWin));
  keep.sort((a, b) => (a.tf < b.tf ? -1 : a.tf > b.tf ? 1 : a.direction < b.direction ? -1 : 1));
  const headers = ['signal_tf', 'direction', 'condition_id', 'condition_label', 'type', 'partners',
    'n_cond_train', 'n_cond_test', 'train_uplift_pp', 'test_uplift_pp', 'train_q_fdr', 'test_exp_2R_R', 'verdict'];
  return toCsv(headers, keep.map(r => [TF_DISPLAY[r.tf] ?? r.tf, r.direction, r.id, r.label, r.type, r.partners,
    r.nCondTrain, r.nCondTest, ppN(r.trainUplift), ppN(r.testUplift), qN(r.trainQ), n3(r.metricsTest?.exp2R), r.verdictWin]));
}

export function discoverySealedCsvRows(sealedResult) {
  const headers = ['signal_tf', 'direction', 'rule_id', 'rule_label', 'type', 'regime',
    'sealed_n', 'sealed_2R_win_pct', 'sealed_exp_2R_R', 'sealed_exp_1R_R', 'sealed_profit_factor', 'sealed_max_drawdown_R', 'sealed_stopbefore1R_pct', 'verdict'];
  return toCsv(headers, sealedResult.results.map(r => [TF_DISPLAY[r.tf] ?? r.tf, r.direction, r.id, r.label, r.type, r.regime ?? '',
    r.sealedN, pctN(r.sealedWin2R), n3(r.sealedExp2R), n3(r.sealedExp1R), pfN(r.sealedProfitFactor), n2(r.sealedMaxDrawdownR), pctN(r.sealedStopBefore1R), r.verdict]));
}

// ── Report ───────────────────────────────────────────────────────────────────
const f3 = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(3)}` : '—');
const fPct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const fInt = (x) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '—');
const fQ = (x) => (Number.isFinite(x) ? x.toFixed(4) : '—');

export function buildDiscoveryReportMd(result, sealedResult = null) {
  const s = result.summary;
  const L = [];
  const d = new Date(result.generatedAt);
  L.push('# Reclaim Discovery Protocol — BTCUSDT (long & short)');
  L.push('');
  L.push(`Generated ${d.toISOString().slice(0, 16).replace('T', ' ')} UTC · module \`ema20-reclaim-discovery-1.0\` · additive to the locked BASE engine (which is unchanged)`);
  L.push('');
  L.push('> **Discovery is not validation.** This document searches a pre-registered condition space for pockets where the EMA20 reclaim concept (long *or* short) behaves after realistic costs. Every number below comes from the **discovery window only** — the most recent candles of each timeframe are sealed away from all estimation. Nothing here is a tradeable rule until it passes the single-shot sealed-holdout unlock described in §8.');
  L.push('');
  L.push('## 0. What was tested, and what was deliberately NOT done');
  L.push('');
  L.push('- Both directions were tested symmetrically: **LONG** = locked BASE reclaim (open ≤ EMA20 < close); **SHORT** = pre-registered mirror (open ≥ EMA20 > close), entry = next open, stop = signal high, targets = entry − k·risk. Same fees (0.045% taker), slippage (0.020%/side), ambiguous-bar rule, and 60/20/20 chronological split **inside the discovery window**.');
  L.push('- The full search space was enumerated up front (~200 conditions per timeframe per direction: price/structure/slope/crosses/durations per partner timeframe; all 2/3/4-TF above/below sign combinations incl. all-bearish; position×slope mixed pairs) — and **all of it is published** in `discovery_all_conditions.csv`, including the failures.');
  L.push('- **No condition was pre-selected as "obviously good"; bullish alignment was not assumed; no train-performance ranking exists anywhere in this report.** Train numbers are shown for audit only. Selection is gated by FDR + validation/test replication + net-of-cost expectancy.');
  L.push('');
  L.push('## 1. Sealed holdout');
  L.push('');
  L.push(`Sealed fraction: **${s.protocol.sealedFraction * 100}%** of candles per timeframe (most recent). Per timeframe:`);
  L.push('');
  L.push('| TF | Sealed candles | Sealed from | Sealed to |');
  L.push('|---|---|---|---|');
  for (const tf of ['15m', '30m', '1h', '4h', '1d']) {
    const sp = s.protocol.sealedSpec?.[tf];
    if (!sp) { L.push(`| ${TF_DISPLAY[tf]} | — | not available | — |`); continue; }
    L.push(`| ${TF_DISPLAY[tf]} | ${fInt(sp.sealedCandles)} | ${sp.sealedStart?.slice(0, 10) ?? '—'} | ${sp.sealedEnd?.slice(0, 10) ?? '—'} |`);
  }
  L.push('');
  L.push(`Holdout unlocks so far: **${s.holdoutOpens ?? 0}** (visible in the app). Every unlock is stamped; more than one makes the holdout useless.`);
  L.push('');
  L.push('## 2. Data coverage');
  L.push('');
  L.push('| Timeframe | Candles | Coverage | Source |');
  L.push('|---|---|---|---|');
  for (const c of s.coverage) {
    L.push(`| ${c.display} | ${fInt(c.candles)} | ${c.first ? `${c.first} → ${c.last}` : 'MISSING'} | ${c.source} |`);
  }
  L.push('');
  if (s.dataNote) { L.push(`> ⚠️ ${s.dataNote}`); L.push(''); }
  L.push('## 3. Headline results by timeframe and side (discovery window)');
  L.push('');
  L.push('| TF | Side | Detected | In discovery | Sealed held back | Discovery-test E[R]@2R | Discovery-test 2R win | Conditions tested | Candidates |');
  L.push('|---|---|---|---|---|---|---|---|---|');
  for (const tf of ['15m', '30m', '1h', '4h', '1d']) {
    const pd = s.perDirection?.[tf];
    if (!pd) { L.push(`| ${TF_DISPLAY[tf]} | long | n/a | — | — | — | — | — | — |`); L.push(`| ${TF_DISPLAY[tf]} | short | n/a | — | — | — | — | — | — |`); continue; }
    for (const dir of ['long', 'short']) {
      const d = pd[dir];
      if (!d) { L.push(`| ${TF_DISPLAY[tf]} | ${dir} | n/a | — | — | — | — | — | — |`); continue; }
      if (d.status !== 'done') { L.push(`| ${TF_DISPLAY[tf]} | ${dir} | ${fInt(d.totalDetected)} | ${fInt(d.discoverySignals)} | ${fInt(d.sealedSignals)} | insufficient (<60) | — | — | — |`); continue; }
      L.push(`| ${TF_DISPLAY[tf]} | ${dir} | ${fInt(d.totalDetected)} | ${fInt(d.discoverySignals)} | ${fInt(d.sealedSignals)} | ${f3(d.baselineTestExp2R)}R | ${fPct(d.baselineTestWin2R)} | ${d.conditionsTested} | ${d.candidates} |`);
    }
  }
  L.push('');
  L.push('_Baseline E[R]@2R is net of costs, out-of-sample **within the discovery window** — it is not comparable to the full-timeframe numbers in the main research report._');
  L.push('');
  L.push('## 4. The symmetry question: does the side matter at all?');
  L.push('');
  L.push('| TF | Δ E[R]@2R discovery-test (long − short) | Reading |');
  L.push('|---|---|---|');
  for (const tf of ['15m', '30m', '1h', '4h', '1d']) {
    const pd = s.perDirection?.[tf];
    const lg = pd?.long?.baselineTestExp2R, sh = pd?.short?.baselineTestExp2R;
    if (!Number.isFinite(lg) || !Number.isFinite(sh)) { L.push(`| ${TF_DISPLAY[tf]} | — | one side insufficient — cannot compare |`); continue; }
    const diff = lg - sh;
    const note = Math.abs(diff) < 0.15 ? 'symmetric — no directional edge' : diff > 0 ? 'long side relatively better' : 'short side relatively better';
    L.push(`| ${TF_DISPLAY[tf]} | ${diff >= 0 ? '+' : ''}${diff.toFixed(3)}R | ${note} |`);
  }
  L.push('');
  L.push('## 5. Candidates passing ALL discovery gates');
  L.push('');
  if (!s.candidates.length) {
    L.push('**None.** No condition and no (condition × regime) pocket survived FDR correction + validation replication + net-of-cost positive expectancy on the discovery window. That is a legitimate — and here, decisive — discovery: on this data, the EMA20 reclaim concept, in this mirrored two-sided form, does not present a tradeable edge beyond costs. Do not proceed to live trading on this signal family; investigate different primitives (different signal logic, different market, different cost regime) instead.');
  } else {
    L.push('The following passed every gate (they are STILL not validated — they are the only legitimate inputs to a single-shot sealed-holdout unlock):');
    L.push('');
    L.push('| TF | Side | Rule | n (disc. test) | test E[R]@2R | train q |');
    L.push('|---|---|---|---|---|---|');
    for (const c of s.candidates) {
      L.push(`| ${TF_DISPLAY[c.tf]} | ${c.direction} | ${c.label} | ${c.nTest} | ${f3(c.testExp2R)}R | ${fQ(c.trainQ)} |`);
    }
  }
  L.push('');
  L.push('## 6. Regime pockets (condition × regime), family-FDR corrected');
  L.push('');
  if (!result.regimeCells.length) {
    L.push('No (condition × regime) cell reached both the minimum cell size and train-FDR parent significance. Nothing to correct — no pockets to report.');
  } else {
    L.push('| TF | Side | Condition | Regime | n | Δ test vs complement | cell q |');
    L.push('|---|---|---|---|---|---|---|');
    for (const c of [...result.regimeCells].sort((a, b) => (a.cellQ ?? 1) - (b.cellQ ?? 1))) {
      L.push(`| ${TF_DISPLAY[c.tf]} | ${c.direction} | ${c.label} | ${c.regime} | ${c.n} | ${f3(c.uplift)} | ${fQ(c.cellQ)} |`);
    }
    const passing = result.regimeCells.filter(c => (c.cellQ ?? 1) < 0.05);
    L.push('');
    L.push(`Cells with cell-level FDR q < 0.05: **${passing.length}** of ${result.regimeCells.length}. Only cells also passing the §5 gates (positive test expectancy + replication) may appear in §5 as candidates; the rest are diagnostic.`);
  }
  L.push('');
  L.push('## 7. The overfitting gallery — what LOOKED good and wasn\'t');
  L.push('');
  const unreliable = result.conditions.filter(r => r.verdictWin === 'unreliable').length;
  const weak = result.conditions.filter(r => r.verdictWin === 'weak').length;
  L.push(`- Unreliable (train-significant trap, failed validation/test replication): **${unreliable}**`);
  L.push(`- Weak (no train FDR significance): **${weak}**`);
  L.push('- Full list with numbers: `discovery_avoid_list.csv`. These exist precisely so nobody "discovers" them by staring at train curves.');
  L.push('');
  L.push('## 8. Before anything touches a chart: the sealed-holdout ritual');
  L.push('');
  L.push('1. If — and only if — §5 lists candidates, unlock the sealed holdout exactly **once** (app button, or CLI `--sealed`). The unlock is stamped with time and candidate set.');
  L.push('2. A candidate is confirmed only if, on the sealed tail: n ≥ 30, net E[R]@2R > 0, and the same direction of effect. Everything else is REJECTED and shelved — not re-tweaked on the sealed data (that burns it permanently).');
  L.push('3. Even then: position sizing, live slippage, funding, and regime drift apply. Paper-trade before real risk.');
  L.push('');
  L.push('## 9. Honest limitations');
  L.push('');
  L.push('- The discovery window is smaller than the full sample (latest 15% withheld). Conclusions about rare buckets are correspondingly weaker.');
  L.push('- The SHORT side is a *pre-registered mirror*, not a validated setup — it is being tested, not asserted.');
  L.push('- Regime tags (bull/bear/sideways) come from the base engine\'s EMA50-slope heuristic — an approximation, not macro truth.');
  L.push('- Costs are taker+slippage at Binance USDⓈ-M defaults; your venue may differ. Futures funding is NOT modeled.');
  L.push('- FDR controls false discovery within each family; it does not prove profitability — only the sealed holdout can falsify the candidates.');
  L.push('- This is research software. Not financial advice.');
  L.push('');
  L.push('## 10. Files in this release');
  L.push('');
  L.push('- `discovery_summary.json` — manifest: protocol, gates, sealed spec, per TF×side coverage and splits.');
  L.push('- `discovery_all_conditions.csv` — every condition × TF × direction with full train/valid/test stats (published in full on purpose).');
  L.push('- `discovery_regime_pockets.csv` — (condition × regime) cells with family-FDR q-values.');
  L.push('- `discovery_candidates.csv` — the few rules clearing every gate (may be empty — honestly).');
  L.push('- `discovery_avoid_list.csv` — train-significant traps that failed OOS replication.');
  L.push('- `discovery_research_report.md` — this document.');
  L.push('- `discovery_sealed_holdout_consumed_<timestamp>.json` — only created if §8 is executed; the audit stamp of the single-shot unlock.');
  if (sealedResult) {
    L.push('');
    L.push('## Appendix — sealed holdout was CONSUMED for this candidate set');
    L.push(`Consumed at ${sealedResult.consumedAt}. Results:`);
    L.push('| TF | Side | Rule | sealed n | sealed E[R]@2R | verdict |');
    L.push('|---|---|---|---|---|---|');
    for (const r of sealedResult.results) {
      if (String(r.id).startsWith('__baseline')) continue;
      L.push(`| ${TF_DISPLAY[r.tf]} | ${r.direction} | ${r.label} | ${r.sealedN} | ${f3(r.sealedExp2R)}R | ${r.verdict} |`);
    }
  }
  return L.join('\n') + '\n';
}

export function discoveryOutputFiles(result) {
  return [
    { name: 'discovery_summary.json', content: JSON.stringify(result.summary, null, 2), mime: 'application/json' },
    { name: 'discovery_all_conditions.csv', content: discoveryAllConditionsCsv(result), mime: 'text/csv' },
    { name: 'discovery_regime_pockets.csv', content: discoveryRegimePocketsCsv(result), mime: 'text/csv' },
    { name: 'discovery_candidates.csv', content: discoveryCandidatesCsv(result), mime: 'text/csv' },
    { name: 'discovery_avoid_list.csv', content: discoveryAvoidCsv(result), mime: 'text/csv' },
    { name: 'discovery_research_report.md', content: buildDiscoveryReportMd(result), mime: 'text/markdown' },
  ];
}

export function discoverySealedFiles(sealedResult) {
  const stamp = sealedResult.consumedAt.replace(/[:.]/g, '-');
  return [
    { name: `discovery_sealed_holdout_consumed_${stamp}.json`, content: JSON.stringify(sealedResult, null, 2), mime: 'application/json' },
    { name: `discovery_sealed_holdout_consumed_${stamp}.csv`, content: discoverySealedCsvRows(sealedResult), mime: 'text/csv' },
  ];
}
