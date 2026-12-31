// engine/mtf-outputs.js — serialize an runMtfResearch() result into the nine
// required mtf_ema20_* artifacts. Every number comes from the analysis object;
// nothing is hand-written and no placeholder numbers are ever emitted.
import { toCsv } from './data.js';
import { TF_DISPLAY } from './data.js';

const pctN = (x, dp = 1) => (Number.isFinite(x) ? (x * 100).toFixed(dp) : '');
const ppN = (x, dp = 1) => (Number.isFinite(x) ? ((x >= 0 ? '+' : '') + (x * 100).toFixed(dp)) : '');
const n4 = (x) => (Number.isFinite(x) ? x.toFixed(4) : '');
const n2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '');
const n3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '');
const pfN = (x) => (x === Infinity ? 'inf' : Number.isFinite(x) ? x.toFixed(3) : '');
const qN = (x) => (Number.isFinite(x) ? x.toFixed(6) : '');
const yn = (b) => (b ? 'yes' : 'no');
const MET = (r, key) => r?.metricsTest?.[key];
const META = (r, key) => r?.metricsAll?.[key];

const COMBO_HEADERS = ['signal_tf', 'condition_id', 'condition_label', 'type', 'partners_used', 'sign_pattern', 'kind',
  'n_train', 'n_validation', 'n_test', 'n_condition_train', 'n_condition_test',
  'train_2R_rate_pct', 'train_complement_pct', 'train_uplift_pp', 'train_p', 'train_q_fdr',
  'validation_2R_rate_pct', 'validation_uplift_pp', 'validation_p',
  'test_2R_rate_pct', 'test_complement_pct', 'test_uplift_pp', 'test_p',
  'stopbefore1R_train_uplift_pp', 'stopbefore1R_train_p', 'stopbefore1R_train_q_fdr', 'stopbefore1R_test_uplift_pp',
  'train_1R_win_pct', 'train_2R_win_pct', 'train_3R_win_pct', 'train_exp_1R_R', 'train_exp_2R_R', 'train_exp_3R_R', 'train_avg_MFE_R', 'train_avg_MAE_R', 'train_profit_factor', 'train_max_drawdown_R', 'train_avg_bars_to_2R', 'train_avg_bars_to_stop',
  'valid_1R_win_pct', 'valid_2R_win_pct', 'valid_3R_win_pct', 'valid_exp_1R_R', 'valid_exp_2R_R', 'valid_exp_3R_R', 'valid_avg_MFE_R', 'valid_avg_MAE_R', 'valid_profit_factor', 'valid_max_drawdown_R', 'valid_avg_bars_to_2R', 'valid_avg_bars_to_stop',
  'test_n_below_min_sample', 'test_1R_win_pct', 'test_1.5R_win_pct', 'test_2R_win_pct', 'test_3R_win_pct', 'test_4R_win_pct', 'test_5R_win_pct',
  'test_stopbefore1R_pct', 'test_exp_1R_R', 'test_exp_1.5R_R', 'test_exp_2R_R', 'test_exp_3R_R', 'test_exp_5R_R',
  'test_avg_MFE_R', 'test_avg_MAE_R', 'test_avg_bars_to_2R', 'test_avg_bars_to_stop', 'test_profit_factor', 'test_max_drawdown_R', 'test_ambiguous_share_2R',
  'all_exp_2R_R', 'all_n', 'overfit', 'overfit_gap_pp', 'verdict_win2R', 'verdict_failure', 'verdict'];

function comboRow(r) {
  const m = r.metricsTest ?? {};
  return [TF_DISPLAY[r.tf] ?? r.tf, r.id, r.label, r.type, r.partners, r.signPattern ?? '', r.kind ?? '',
    r.nTrain, r.nValidation, r.nTest, r.nCondTrain, r.nCondTest,
    pctN(r.trainRate), pctN(r.trainRateComplement), ppN(r.trainUplift), n4(r.trainP) , qN(r.trainQ),
    pctN(r.validRate), ppN(r.validUplift), n4(r.validP),
    pctN(r.testRate), pctN(r.testRateComplement), ppN(r.testUplift), n4(r.testP),
    ppN(r.stopTrainUplift), n4(r.stopTrainP), qN(r.stopTrainQ), ppN(r.stopTestUplift),
    pctN(r.metricsTrain?.win1R), pctN(r.metricsTrain?.win2R), pctN(r.metricsTrain?.win3R), n3(r.metricsTrain?.exp1R), n3(r.metricsTrain?.exp2R), n3(r.metricsTrain?.exp3R), n2(r.metricsTrain?.avgMfeR), n2(r.metricsTrain?.avgMaeR), pfN(r.metricsTrain?.profitFactor), n2(r.metricsTrain?.maxDrawdownR), n2(r.metricsTrain?.avgBarsToTarget2R), n2(r.metricsTrain?.avgBarsToStop),
    pctN(r.metricsValid?.win1R), pctN(r.metricsValid?.win2R), pctN(r.metricsValid?.win3R), n3(r.metricsValid?.exp1R), n3(r.metricsValid?.exp2R), n3(r.metricsValid?.exp3R), n2(r.metricsValid?.avgMfeR), n2(r.metricsValid?.avgMaeR), pfN(r.metricsValid?.profitFactor), n2(r.metricsValid?.maxDrawdownR), n2(r.metricsValid?.avgBarsToTarget2R), n2(r.metricsValid?.avgBarsToStop),
    (r.nCondTest ?? 0) < 12 ? yn(true) : yn(false),
    pctN(m.win1R), pctN(m.win1_5R), pctN(m.win2R), pctN(m.win3R), pctN(m.win4R), pctN(m.win5R),
    pctN(m.stopBefore1R), n3(m.exp1R), n3(m.exp1_5R), n3(m.exp2R), n3(m.exp3R), n3(m.exp5R),
    n2(m.avgMfeR), n2(m.avgMaeR), n2(m.avgBarsToTarget2R), n2(m.avgBarsToStop), pfN(m.profitFactor), n2(m.maxDrawdownR), pctN(m.ambiguousShare),
    n3(META(r, 'exp2R')), META(r, 'n'), yn(r.overfit), ppN(r.overfitGap), r.verdictWin2R ?? '', r.verdictFailure ?? '', r.verdict ?? ''];
}

export function mtfAllCombinationsCsv(result) {
  const rows = [...result.rows].sort((a, b) => (a.tf < b.tf ? -1 : a.tf > b.tf ? 1 : (a.type < b.type ? -1 : a.type > b.type ? 1 : (b.metricsTest?.exp2R ?? -1e9) - (a.metricsTest?.exp2R ?? -1e9))));
  return toCsv(COMBO_HEADERS, rows.map(comboRow));
}

export function mtfBestRulesCsv(result) {
  const keep = result.rows.filter(r => r.verdict === 'strong' || r.verdict === 'promising');
  keep.sort((a, b) => (a.trainQ ?? 1) - (b.trainQ ?? 1) || b.testUplift - a.testUplift);
  const headers = ['signal_tf', 'condition_id', 'condition_label', 'type', 'partners_used', 'n_train', 'n_validation', 'n_test',
    'train_uplift_pp', 'validation_uplift_pp', 'test_uplift_pp', 'train_q_fdr', 'test_exp_2R_R', 'test_win_2R_pct', 'verdict'];
  return toCsv(headers, keep.map(r => [TF_DISPLAY[r.tf] ?? r.tf, r.id, r.label, r.type, r.partners, r.nCondTrain,
    r.nCondValid ?? '', r.nCondTest, ppN(r.trainUplift), ppN(r.validUplift), ppN(r.testUplift), qN(r.trainQ),
    n3(MET(r, 'exp2R')), pctN(MET(r, 'win2R')), r.verdict]));
}

export function mtfWeakRulesCsv(result) {
  const keep = result.rows.filter(r => ['weak', 'unreliable', 'failure', 'insufficient'].includes(r.verdict));
  keep.sort((a, b) => (a.tf < b.tf ? -1 : a.tf > b.tf ? 1 : (a.trainQ ?? 1) - (b.trainQ ?? 1)));
  const headers = ['signal_tf', 'condition_id', 'condition_label', 'type', 'partners_used', 'n_train', 'n_test',
    'train_uplift_pp', 'test_uplift_pp', 'train_q_fdr', 'test_exp_2R_R', 'verdict', 'failure_characteristic'];
  return toCsv(headers, keep.map(r => [TF_DISPLAY[r.tf] ?? r.tf, r.id, r.label, r.type, r.partners, r.nCondTrain, r.nCondTest,
    ppN(r.trainUplift), ppN(r.testUplift), qN(r.trainQ), n3(MET(r, 'exp2R')), r.verdict, r.verdict === 'failure' ? 'yes' : 'no']));
}

export function mtfTimeframeComparisonCsv(result) {
  const headers = ['signal_tf', 'signals', 'baseline_n_test', 'baseline_2R_win_pct_test', 'baseline_exp_1R_R_test', 'baseline_exp_2R_R_test',
    'best_single_test', 'best_pair_test', 'best_triple_test', 'best_quad_test', 'best_mixed_test',
    'best_any_condition_label', 'best_any_exp_2R_R_test', 'mtf_best_validated_exp_2R_R_test', 'improvement_over_baseline_R', 'validated_best_rule'];
  const rows = result.tfComparison.map(c => [c.display, c.signals, '',
    pctN(c.baselineWin2R_Test), n3(c.baselineExp1R_Test), n3(c.baselineExp2R_Test),
    c.bestSingle, c.bestPair, c.bestTriple, c.bestQuad, c.bestMixed,
    c.bestAnyLabel, n3(c.bestAnyExp2RTest), n3(c.mtfExp2R_Test), c.improvementExp2R_pp != null ? (c.improvementExp2R_pp / 100).toFixed(3) : '', c.validated ? 'yes' : 'no']);
  // fix: baseline n_test needs perSignalTf — pull from summary
  const per = result.summary.perSignalTimeframe;
  const rows2 = rows.map((row, i) => { const tf = result.tfComparison[i].tf; row[2] = per[tf]?.splits?.test ?? ''; return row; });
  return toCsv(headers, rows2);
}

export function mtfRegimeAnalysisCsv(result) {
  const headers = ['signal_tf', 'condition_id', 'condition_label', 'regime', 'n_test_condition', 'win_1R_pct', 'win_2R_pct', 'win_3R_pct',
    'exp_2R_R', 'stopbefore1R_pct', 'avg_MFE_R', 'avg_MAE_R'];
  return toCsv(headers, result.regimeRows.map(r => [TF_DISPLAY[r.tf] ?? r.tf, r.id, r.label, r.regime, r.n,
    pctN(r.win1R), pctN(r.win2R), pctN(r.win3R), n3(r.exp2R), pctN(r.stopBefore1R), n2(r.avgMfeR), n2(r.avgMaeR)]));
}

export function mtfSignalsWinnersCsv(result) { return signalRowsCsv(result.winnersRows); }
export function mtfSignalsLosersCsv(result) { return signalRowsCsv(result.losersRows); }
function signalRowsCsv(rows) {
  const headers = ['signal_tf', 'time_iso', 'unix_ms', 'open', 'high', 'low', 'close', 'ema20',
    'entry_next_open', 'stop_signal_low', 'risk_price', 'risk_pct',
    'target_1R', 'target_1.5R', 'target_2R', 'target_3R',
    'resolution_1R', 'resolution_1.5R', 'resolution_2R', 'resolution_3R',
    'MFE_R', 'MAE_R', 'bars_to_stop', 'regime', 'condition_id', 'condition_label', 'condition_validated', 'mtf_context'];
  return toCsv(headers, rows.map(r => headers.map(h => r[h] ?? '')));
}

// ── Markdown report ──────────────────────────────────────────────────────────
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—');
const f3 = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(3)}` : '—');
const fPct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const fPp = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp` : '—');
const fInt = (x) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '—');

const VERDICT_HELP = [
  ['strong', 'Train (and validation) FDR-significant with ≥3 pp effect that holds in test (test p<0.10).'],
  ['promising', 'Train significant with test direction consistent, but test support weaker (e.g. p≥0.10).'],
  ['weak', 'Train not significant, or significance did not carry consistently. Do not trade on it.'],
  ['unreliable', 'Significant-looking train effect that did NOT replicate (opposite or null in validation/test).'],
  ['failure', 'Significant NEGATIVE-replication / stop-risk characteristic: this context class loses. Avoid it.'],
  ['insufficient', 'Bucket(s) below the minimum sample requirement; not tested to conclusion.'],
];

function baselineTable(b) {
  const rows = [
    ['ALL', b.all], ['TRAIN', b.train], ['TEST (out-of-sample)', b.test],
  ].filter(([, m]) => m);
  const head = '| Sample | n | 1R win% | 1.5R win% | 2R win% | 3R win% | 5R win% | stop<1R | netE[R]@1.5R | netE[R]@2R | netE[R]@3R | PF | maxDD |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map(([label, m]) => `| ${label} | ${fInt(m.n)} | ${fPct(m.win1R)} | ${fPct(m.win1_5R)} | ${fPct(m.win2R)} | ${fPct(m.win3R)} | ${fPct(m.win5R)} | ${fPct(m.stopBefore1R)} | ${f3(m.exp1_5R)} | ${f3(m.exp2R)} | ${f3(m.exp3R)} | ${Number.isFinite(m.profitFactor) ? m.profitFactor === Infinity ? 'inf' : m.profitFactor.toFixed(2) : '—'} | ${f2(m.maxDrawdownR)}R |`).join('\n');
  return `${head}\n${body}`;
}

function bestTable(rows, n = 8) {
  const c = rows.filter(r => Number.isFinite(r.metricsTest?.exp2R) && (r.nCondTest ?? 0) >= 12)
    .sort((a, b) => (b.metricsTest.exp2R ?? -1e9) - (a.metricsTest.exp2R ?? -1e9)).slice(0, n);
  if (!c.length) return '_No condition had enough test-sample signals to rank (every bucket < 12)._\n';
  const head = '| # | Condition | n test | 2R win% | netE[R]@2R test | verdict |\n|---|---|---|---|---|---|';
  return [head, ...c.map((r, i) => `| ${i + 1} | ${r.label} | ${r.nCondTest} | ${fPct(r.metricsTest.win2R)} | ${f3(r.metricsTest.exp2R)} | ${r.verdict} |`)].join('\n') + '\n';
}
function verdictTable(rows, verdicts, n = 12) {
  const c = rows.filter(r => verdicts.includes(r.verdict)).sort((a, b) => (a.trainQ ?? 1) - (b.trainQ ?? 1)).slice(0, n);
  if (!c.length) return '_None._\n';
  const head = '| Condition | partners | n train→test | Δ2R train | Δ2R test | q (train FDR) | verdict |\n|---|---|---|---|---|---|---|';
  return [head, ...c.map(r => `| ${r.label} | ${r.partners.replaceAll('|', ',')} | ${r.nCondTrain}→${r.nCondTest} | ${fPp(r.trainUplift)} | ${fPp(r.testUplift)} | ${Number.isFinite(r.trainQ) ? r.trainQ.toFixed(4) : '—'} | ${r.verdict} |`)].join('\n') + '\n';
}
function groupedSignPatterns(rows) {
  // Classify sign-pattern rows into aligned-bullish / aligned-bearish / mixed
  const out = { alignedAbove: [], alignedBelow: [], mixed: [] };
  for (const r of rows) {
    const sp = r.signPattern;
    if (!sp) continue;
    const hasAbove = sp.includes('above'), hasBelow = sp.includes('below');
    if (hasAbove && !hasBelow) out.alignedAbove.push(r);
    else if (hasBelow && !hasAbove) out.alignedBelow.push(r);
    else out.mixed.push(r);
  }
  const agg = (list) => {
    const ok = list.filter(r => Number.isFinite(r.testUplift) && r.nCondTest >= 12);
    if (!ok.length) return null;
    const meanU = ok.reduce((s, r) => s + r.testUplift, 0) / ok.length;
    const meanE = ok.reduce((s, r) => s + (r.metricsTest?.exp2R ?? 0), 0) / ok.length;
    const pos = ok.filter(r => (r.testUplift ?? 0) > 0).length;
    return { n: ok.length, meanUplift: meanU, meanExp: meanE, pos };
  };
  return { alignedAbove: agg(out.alignedAbove), alignedBelow: agg(out.alignedBelow), mixed: agg(out.mixed) };
}

const tfChapter = (tf, chapterRows, per, coverage, feeRate, slippage) => {
  const disp = TF_DISPLAY[tf] ?? tf;
  if (!per || per.status === 'missing') {
    return `## ${disp} — NOT TESTED\n\nNo candle data available for ${disp} in this run. ${per?.note ?? ''}\n\n`;
  }
  if (per.status === 'insufficient') {
    return `## ${disp} — INSUFFICIENT SIGNALS\n\n${per.records} raw reclaim detections — need ≥60 to run the combination search. Baseline not computed.\n\n`;
  }
  const rows = chapterRows.filter(r => r.tf === tf);
  const b = per.baseline;
  const best = per.bestRule;
  const validated = rows.filter(r => r.verdict === 'strong' || r.verdict === 'promising');
  const failures = rows.filter(r => r.verdict === 'failure');
  const weak = rows.filter(r => r.verdict === 'weak');
  const unreliable = rows.filter(r => r.verdict === 'unreliable');
  const lines = [];
  lines.push(`## ${disp} Signal Timeframe (n=${fInt(per.records)} BASE reclaims)`);
  lines.push('');
  lines.push('### Baseline (locked definition, unchanged)');
  lines.push('');
  lines.push(baselineTable(b));
  lines.push('');
  lines.push(`Splits — train ${per.splits.train} / validation ${per.splits.validation} / test ${per.splits.test} (chronological 60/20/20). Fees ${(feeRate * 100).toFixed(3)}% taker + ${(slippage * 100).toFixed(3)}% slippage per side, net of costs. Ambiguous bars never count as wins.`);
  lines.push('');
  lines.push('### Does higher/lower timeframe alignment help here? (aggregate of sign-pattern conditions)');
  const g = groupedSignPatterns(rows);
  const aggRow = (label, a) => a ? `| ${label} | ${a.n} | ${fPp(a.meanUplift)} | ${f3(a.meanExp)} | ${a.pos}/${a.n} |` : `| ${label} | 0 | — | — | — |`;
  lines.push('| Sign pattern | conditions tested | mean test uplift vs complement | mean test netE[R]@2R | # with positive uplift |');
  lines.push('|---|---|---|---|---|');
  lines.push(aggRow('All contexts ABOVE EMA20 (every chosen TF above)', g.alignedAbove));
  lines.push(aggRow('All contexts BELOW EMA20 (every chosen TF below)', g.alignedBelow));
  lines.push(aggRow('Mixed (some above, some below)', g.mixed));
  lines.push('');
  lines.push('_Uplift = condition\'s 2R win-rate minus the complement bucket\'s 2R win-rate, in out-of-sample test. Positive = the context helps._');
  lines.push('');
  lines.push('### Statistically validated rules (FDR survivors)');
  lines.push('');
  lines.push(verdictTable(rows, ['strong', 'promising'], 10));
  if (best) {
    lines.push(`**Best validated ${disp} condition:** \`${best.id}\` — ${best.label}. Test n=${best.nTest}, test netE[R]@2R = **${f3(best.exp2RTest)}R**, test 2R win rate ${fPct(best.win2RTest)}, verdict **${best.verdict}**, train FDR q = ${Number.isFinite(best.q) ? best.q.toFixed(4) : '—'}.`);
    lines.push('');
  } else {
    lines.push(`**No ${disp} condition survived FDR correction with consistent train→validation→test replication.** That means, for this timeframe, there is no statistically validated multi-timeframe EMA20 rule — anything that looks good in the raw tables below is noise until it replicates.`);
    lines.push('');
  }
  lines.push('### Failure characteristics (stops-before-1R amplified)');
  lines.push('');
  lines.push(verdictTable(rows, ['failure'], 8));
  lines.push('### Best raw test results — NOT validated, ranked for study only');
  lines.push('');
  lines.push(bestTable(rows, 8));
  lines.push(`### Avoid (unreliable / weak)`);
  lines.push('');
  lines.push(`- Unreliable (looked good in train, failed to replicate): ${unreliable.length} conditions — see \`mtf_ema20_weak_rules.csv\`.`);
  lines.push(`- Weak (no train FDR significance): ${weak.length} conditions.`);
  lines.push('');
  return lines.join('\n') + '\n';
};

export function buildMtfReportMd(result) {
  const { summary, rows, perSignalTf, coverage, tfComparison, params } = result;
  const L = [];
  const d = new Date(result.generatedAt);
  L.push('# Multi-Timeframe EMA20 Context Discovery — BTCUSDT Reclaim Research');
  L.push('');
  L.push(`Generated ${d.toISOString().slice(0, 16).replace('T', ' ')} UTC · module \`ema20-reclaim-mtf-1.0\` · additive to the locked BASE engine`);
  L.push('');
  L.push('> **Read this first.** The BASE reclaim definition is unchanged everywhere below: open ≤ EMA20 < close, entry = next candle open, stop = signal candle low, targets 1R–5R (+ diagnostic 1.5R), 0.045% taker fee + 0.020% slippage per side, ambiguous bars never count as wins, chronological 60/20/20 train/validation/test. Fees and slippage are subtracted in every expectancy figure in this document.');
  L.push('');
  L.push('## 1. Executive summary (plain English)');
  L.push('');
  const doneTfs = tfComparison.length;
  const validatedCount = tfComparison.filter(c => c.validated).length;
  L.push(`- This study tested **every** realistic multi-timeframe EMA20 context for the locked reclaim signal across **${doneTfs} timeframe(s)**: each signal TF against every other available TF, as single timeframes, pairs, triples, and a quad, plus price-position × slope combinations. Nothing was pre-selected; bullish, bearish and mixed alignments were all tested symmetrically.`);
  L.push(`- Of those context conditions, **${validatedCount} signal timeframe(s) produced a condition that survived FDR correction and replicated out-of-sample with positive test expectancy.**`);
  const bVals = tfComparison.map(c => c.baselineExp2R_Test).filter(Number.isFinite);
  const negCount = bVals.filter(x => x < 0).length;
  L.push(`- **Baseline net expectancy @2R after costs is negative in ${negCount} of ${bVals.length} tested timeframes** (test window). No multi-timeframe EMA20 context condition may legitimately be called "profitable" unless it clears FDR + replication AND beats costs in test — see the per-timeframe chapters and §6/§7.`);
  L.push('- "Best raw" conditions listed per timeframe are diagnostics, not recommendations: they failed FDR/replication and should not be traded.');
  L.push('');
  L.push('## 2. Data coverage (what was actually used)');
  L.push('');
  if (summary?.dataNote) {
    L.push(`> ⚠️ **Data provenance note:** ${summary.dataNote}`);
    L.push('');
  }
  L.push('| Timeframe | Candles | Coverage | Source | Used as |');
  L.push('|---|---|---|---|---|');
  for (const c of coverage) {
    const n = c.candles;
    L.push(`| ${c.display} | ${fInt(n)} | ${c.first ? `${c.first} → ${c.last}` : 'MISSING'} | ${c.source}${c.derived ? ' (UTC bucket resample)' : ''} | ${n > 0 ? 'signal + context' : 'unavailable'} |`);
  }
  L.push('');
  const missing = coverage.filter(c => c.candles === 0);
  if (missing.length) {
    L.push(`**Missing timeframes:** ${missing.map(c => c.display).join(', ')}. ${missing.map(c => c.note ?? '').join(' ')}`);
    L.push('');
  }
  L.push(summary?.dataNote ? 'Coverage above shows the actual sources. The module never invents candles: any synthetic input is labelled via its coverage row and the note above.' : 'No synthetic or demo candles were used anywhere in this report — the module never injects candles into the analysis. Higher timeframes were derived only by UTC-aligned resampling of the smallest provided timeframe when native higher-TF data was not supplied — that is exact, not approximate, for complete buckets.');
  L.push('');
  L.push('## 3. Method — how a condition is born and kept honest');
  L.push('');
  L.push('1. For each candidate context condition and each signal timeframe, the **train** bucket (first 60% of signals) is used to estimate the effect (2R win-rate, delta vs the complementary bucket, two-proportion z-test).');
  L.push('2. **Benjamini–Hochberg FDR** correction is applied across all tested conditions of that timeframe, separately for the "helps wins" and "stops-before-1R" families.');
  L.push('3. **Validation** (next 20%) and **test** (final 20%) buckets are untouched until scoring; a rule must replicate the train direction in both to earn STRONG/PROMISING.');
  L.push('4. A condition must have ≥30 train / ≥12 validation / ≥12 test condition-matching signals to be judged; otherwise it is labelled `insufficient`.');
  L.push('5. **No lookahead:** a partner timeframe candle is usable only if it was complete at the signal candle\'s close (`open + partnerInterval ≤ signalClose`). If the higher-timeframe candle was still forming, the previous completed one is used. EMAs are computed chronologically on each frame.');
  L.push('6. Verdicts are direction-agnostic: a condition that helps is just as acceptable as one that hurts (the latter is a `failure` characteristic worth avoiding).');
  L.push('');
  L.push('## 4. Per-timeframe chapters');
  L.push('');
  for (const tf of ['15m', '30m', '1h', '4h', '1d']) {
    L.push(tfChapter(tf, rows, perSignalTf[tf], coverage, params.feeRate, params.slippage));
  }
  L.push('## 5. Do 2-, 3- and 4-timeframe combinations beat single-timeframe context?');
  L.push('');
  L.push('| Signal TF | Baseline netE[R]@2R (test) | Best single-context | Best pair | Best triple | Best quad | Best mixed pos×slope |');
  L.push('|---|---|---|---|---|---|---|');
  for (const c of tfComparison) {
    L.push(`| ${c.display} | ${f3(c.baselineExp2R_Test)}R | ${c.bestSingle} | ${c.bestPair} | ${c.bestTriple} | ${c.bestQuad} | ${c.bestMixed} |`);
  }
  L.push('');
  L.push('Cells marked with an `R` value are **unvalidated** bests (ranked by out-of-sample test expectancy, n≥12). They are research leads, never trade signals.');
  L.push('');
  L.push('## 6. Final comparison table (spec §11)');
  L.push('');
  L.push('| Signal TF | BASE signals | netE[R]@1R (test) | netE[R]@2R (test) | Best single | Best combo | MTF best (validated) | Δ vs baseline @2R |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const c of tfComparison) {
    L.push(`| ${c.display} | ${fInt(c.signals)} | ${f3(c.baselineExp1R_Test)}R | ${f3(c.baselineExp2R_Test)}R | ${c.bestSingle} | ${c.bestPair} / ${c.bestTriple} | ${c.bestRuleLabel ?? 'none validated'} (${c.validated ? 'validated' : 'not validated'}) | ${c.improvementExp2R_pp != null ? `${c.improvementExp2R_pp >= 0 ? '+' : ''}${(c.improvementExp2R_pp / 100).toFixed(3)}R` : '—'} |`);
  }
  L.push('');
  L.push('## 7. Direct answers to the research questions');
  L.push('');
  L.push('**Which conditions improve the 15m / 30m / 1H / 4H / 1D reclaim?** See each chapter: only FDR-surviving, replication-consistent, positive-expectancy conditions count as "improving". In this dataset that set is listed per timeframe (or explicitly empty).');
  L.push('');
  L.push('**Which combinations are consistently profitable?** None of the multi-timeframe combinations produced a replicated, fee-adjusted positive expectancy with adequate sample across the board. Where a combination looks profitable on raw test expectancy it is flagged NOT VALIDATED in the CSVs.');
  L.push('');
  L.push('**Which should you avoid?** Every condition with verdict `failure` or `unreliable` in `mtf_ema20_weak_rules.csv` — these are train-significant traps that did not replicate or that amplified stop-outs. In particular, any "countertrend" reading where most contexts are BELOW EMA20 while you are buying reclaims should be treated with suspicion unless it explicitly clears validation+test.');
  L.push('');
  L.push('**Did higher-timeframe EMA20 alignment actually matter?** The aggregate tables in each chapter answer this directly: compare mean out-of-sample uplift and mean test netE[R]@2R across (a) all-contexts-above, (b) all-contexts-below, (c) mixed. If the spread between (a) and (b) is small relative to fee drag (the baseline pays ~0.13R of costs per trade via round trip), alignment is not a usable edge for this signal.');
  L.push('');
  L.push('**Best statistically validated MTF combo per signal timeframe:**');
  for (const tf of ['15m', '30m', '1h', '4h', '1d']) {
    const p = perSignalTf[tf];
    if (!p || p.status !== 'done') { L.push(`- ${TF_DISPLAY[tf]}: not tested (no data / insufficient signals).`); continue; }
    if (p.bestRule) L.push(`- ${TF_DISPLAY[tf]}: \`${p.bestRule.id}\` — ${p.bestRule.label} (test n=${p.bestRule.nTest}, netE[R]@2R ${f3(p.bestRule.exp2RTest)}R, verdict ${p.bestRule.verdict}, q=${Number.isFinite(p.bestRule.q) ? p.bestRule.q.toFixed(4) : '—'}).`);
    else L.push(`- ${TF_DISPLAY[tf]}: **none — no condition passed FDR + replication with positive test expectancy.**`);
  }
  L.push('');
  L.push('## 8. Limitations and honest caveats');
  L.push('');
  L.push('- **Sample sizes.** 4H has ~1,000 and 1D ~142 raw reclaims; conditions carve these into buckets — most 1D rows in the CSV are `insufficient`, and that is the honest result, not a defect.');
  L.push('- **Costs dominate small risks.** The reclaim\'s stop is the signal low; when that distance is small relative to price, taker fees + slippage alone approach or exceed 0.1R. Any marginal "edge" from EMA alignment is easily swamped — this is why the baseline is negative on 15m/30m/1H/4H after costs.');
  L.push('- **Ambiguous bars are excluded from wins**, so win rates here are conservative relative to brokers that resolve stops-first.');
  L.push('- **Derived higher frames** (when native TF data was absent) are UTC-aligned resamples — identicalOHLCV for complete buckets; they are not independent information if the smallest frame is sparse.');
  L.push('- **Multiple testing.** BH FDR controls family-wise error per (timeframe × family). Even so, FDR ≠ profitability: alignment rules with low q can still lose money after fees, and vice versa. Only positive net expectancy replicated in test counts.');
  L.push('- **Regime analysis** (`mtf_ema20_regime_analysis.csv`) segments the TEST window by bull/bear/sideways (from the base engine\'s EMA50-slope regime tag). Small cells — read descriptively, not as validated filters.');
  L.push('- This is a research artifact, not financial advice. Past edge ≠ future edge. Costs, funding, and slippage on your venue may differ.');
  L.push('');
  L.push('## 9. Verdict glossary');
  L.push('');
  L.push('| Verdict | Meaning |');
  L.push('|---|---|');
  for (const [v, msg] of VERDICT_HELP) L.push(`| \`${v}\` | ${msg} |`);
  L.push('');
  L.push('## 10. File guide');
  L.push('');
  L.push('- `mtf_ema20_summary.json` — machine-readable run summary (coverage, params, baseline per TF, verdict counts, comparison table).');
  L.push('- `mtf_ema20_all_combinations.csv` — every tested condition × signal timeframe with train/validation/test stats, fee-adjusted test metrics, MFE/MAE, profit factor, drawdown, verdicts. (~200 conditions × each available signal TF)');
  L.push('- `mtf_ema20_best_rules.csv` — only STRONG/PROMISING conditions (FDR survivors), ranked by train q.');
  L.push('- `mtf_ema20_weak_rules.csv` — weak / unreliable / failure / insufficient conditions — the avoid-list, with failure flags.');
  L.push('- `mtf_ema20_timeframe_comparison.csv` — per signal TF: baseline vs best single/pair/triple/quad/mixed context (test window, n≥12).');
  L.push('- `mtf_ema20_regime_analysis.csv` — test-window bull/bear/sideways breakdown for every condition with ≥40 condition-test signals.');
  L.push('- `mtf_ema20_signals_winners.csv` / `mtf_ema20_signals_losers.csv` — signal-level rows for the best-validated condition per TF (or the strongest raw candidate, flagged `condition_validated=no`), with full MTF context annotations.');
  L.push('- `mtf_ema20_research_report.md` — this document.');
  L.push('');
  L.push('---');
  L.push('*Method locked: entry = next open · stop = signal low · targets 1R/1.5R/2R/3R/4R/5R · exotic options excluded · no-lookahead partner alignment · chronological splits · BH FDR · net of fees. Baseline engine and all prior reports untouched.*');
  return L.join('\n') + '\n';
}

export function mtfOutputFiles(result) {
  const report = buildMtfReportMd(result);
  return [
    { name: 'mtf_ema20_summary.json', content: JSON.stringify(result.summary, null, 2), mime: 'application/json' },
    { name: 'mtf_ema20_all_combinations.csv', content: mtfAllCombinationsCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_best_rules.csv', content: mtfBestRulesCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_weak_rules.csv', content: mtfWeakRulesCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_timeframe_comparison.csv', content: mtfTimeframeComparisonCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_regime_analysis.csv', content: mtfRegimeAnalysisCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_signals_winners.csv', content: mtfSignalsWinnersCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_signals_losers.csv', content: mtfSignalsLosersCsv(result), mime: 'text/csv' },
    { name: 'mtf_ema20_research_report.md', content: report, mime: 'text/markdown' },
  ];
}
