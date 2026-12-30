// engine/exports.js — CSV exports for every report described in the spec
import { toCsv } from './data.js';
import { FEATURE_LABELS } from './features.js';
import { VARIATION_DEFS, aggregateOutcomes, netExpectancy } from './signals.js';

const VOL = (r) => r?.variations ? Object.entries(r.variations).filter(([k, v]) => k !== 'candlesBelowBefore' && v).map(([k]) => k).join('|') : '';

export function exportSignalsCsv(records, { winnersOnly = false, losersOnly = false } = {}) {
  const headers = ['time_iso', 'unix_ms', 'open', 'high', 'low', 'close', 'volume', 'ema20', 'variations',
    'entry_next_open', 'stop_signal_low', 'risk_price', 'risk_pct',
    'target_1R', 'target_2R', 'target_3R', 'target_4R', 'target_5R',
    'resolution_1R', 'resolution_2R', 'resolution_3R', 'resolution_4R', 'resolution_5R',
    'MFE_R', 'MAE_R', 'bars_to_stop', 'closePosPct', 'bodyPct', 'lowerWickPct', 'upperWickPct',
    'rsi14', 'volRatio20', 'emaSlope5', 'regime'];
  const rows = records
    .filter(r => r.outcome)
    .filter(r => !winnersOnly || r.outcome.resolution[1] === 'win')
    .filter(r => !losersOnly || r.outcome.resolution[0] === 'loss')
    .map(r => {
      const o = r.outcome;
      return [r.iso, r.time, r.open, r.high, r.low, r.close, r.volume, num(r.ema20), VOL(r),
        num(o.entry), num(o.stop), num(o.risk), num(o.riskPct),
        num(o.targets[0]), num(o.targets[1]), num(o.targets[2]), num(o.targets[3]), num(o.targets[4]),
        o.resolution[0], o.resolution[1], o.resolution[2], o.resolution[3], o.resolution[4],
        num(o.mfeR), num(o.maeR), o.barsToStop ?? '',
        num(r.features.closePosPct), num(r.features.bodyPct), num(r.features.lowerWickPct), num(r.features.upperWickPct),
        num(r.features.rsi14), num(r.features.volRatio20), num(r.features.emaSlope5), r.features.regime ?? ''];
    });
  return toCsv(headers, rows);
}

export function exportFeatureComparisonCsv(variationReport) {
  const headers = ['outcome_family', 'feature', 'feature_label', 'group', 'type', 'threshold_or_median',
    'train_n_present', 'train_n_absent', 'train_rate_present_pct', 'train_rate_absent_pct',
    'train_uplift_pp', 'train_p', 'train_q_fdr',
    'validation_uplift_pp', 'validation_p', 'test_uplift_pp', 'test_p', 'verdict'];
  const rows = [];
  for (const f of variationReport.findings) {
    if (f.insufficient) continue;
    rows.push([
      f.outcomeFamily, f.key, f.label, f.group, f.type, num(f.threshold),
      f.train.nPres, f.train.nAbs,
      pct(f.train.ratePres), pct(f.train.rateAbs),
      pp(f.train.uplift), num(f.train.p, 6), num(f.train.q, 6),
      pp(f.validation.uplift), num(f.validation.p, 6), pp(f.test.uplift), num(f.test.p, 6),
      f.label ?? '',
    ]);
  }
  return toCsv(headers, rows);
}

export function exportValidatedRulesCsv(variations) {
  const headers = ['variation', 'outcome_family', 'feature', 'feature_label', 'label',
    'train_uplift_pp', 'validation_uplift_pp', 'test_uplift_pp', 'train_q_fdr', 'n_train', 'n_test'];
  const rows = [];
  for (const [vid, rep] of Object.entries(variations)) {
    for (const f of rep.findings) {
      if (['strong', 'promising'].includes(f.verdict)) {
        rows.push([vid, f.outcomeFamily, f.key, f.label, f.verdict,
          pp(f.train?.uplift), pp(f.validation?.uplift), pp(f.test?.uplift),
          num(f.train?.q, 6), (f.train?.nPres ?? 0) + (f.train?.nAbs ?? 0), (f.test?.nPres ?? 0) + (f.test?.nAbs ?? 0)]);
      }
    }
  }
  return toCsv(headers, rows);
}

export function exportBacktestCsv(variations) {
  const headers = ['variation', 'accounting', 'sample', 'signals', 'resolved_1R', 'win_1R_pct', 'win_2R_pct', 'win_3R_pct', 'win_4R_pct', 'win_5R_pct',
    'stopped_before_1R', 'ambiguous_total', 'avg_MFE_R', 'avg_MAE_R', 'net_exp_1R_R', 'net_exp_2R_R', 'net_exp_3R_R', 'net_exp_5R_R'];
  const rows = [];
  for (const [vid, rep] of Object.entries(variations)) {
    for (const accounting of ['exclude', 'loss']) {
      const acc = rep.outcomes[accounting];
      for (const sample of ['overall', 'train', 'validation', 'test']) {
        const a = acc[sample];
        const e = sample === 'overall' ? acc.netExpectancy : acc.netExpectancy;
        rows.push([vid, accounting, sample, a.total,
          a.perTarget[0].resolved,
          pct(a.perTarget[0].successRate), pct(a.perTarget[1].successRate), pct(a.perTarget[2].successRate),
          pct(a.perTarget[3].successRate), pct(a.perTarget[4].successRate),
          a.stoppedBefore1R, a.ambiguousTotal,
          num(a.avgMfeR), num(a.avgMaeR),
          num(e[0]), num(e[1]), num(e[2]), num(e[4])]);
      }
    }
  }
  return toCsv(headers, rows);
}

export function exportOutcomeDistributionCsv(variations) {
  const headers = ['variation', 'target', 'wins', 'losses', 'ambiguous', 'open', 'success_rate_pct_excl_ambiguous'];
  const rows = [];
  for (const [vid, rep] of Object.entries(variations)) {
    const a = rep.outcomes.exclude.overall;
    a.perTarget.forEach((p, i) => rows.push([vid, `${i + 1}R`, p.wins, p.losses, p.ambiguous, p.open, pct(p.successRate)]));
  }
  return toCsv(headers, rows);
}

export function exportCombosCsv(variations) {
  const headers = ['variation', 'feature_a', 'feature_b', 'train_n', 'train_rate_pct', 'train_uplift_pp', 'validation_uplift_pp', 'test_uplift_pp'];
  const rows = [];
  for (const [vid, rep] of Object.entries(variations)) {
    for (const c of rep.combos) {
      rows.push([vid, c.features[0], c.features[1], c.train.n,
        pct(c.train.rate), pp(c.train.uplift), pp(c.validation.uplift), pp(c.test.uplift)]);
    }
  }
  return toCsv(headers, rows);
}

function num(x, dp = 4) { return Number.isFinite(x) ? (Math.round(x * 10 ** dp) / 10 ** dp) : ''; }
function pct(x) { return Number.isFinite(x) ? (Math.round(x * 10000) / 100) : ''; }
function pp(x) { return Number.isFinite(x) ? (Math.round(x * 1000) / 10) : ''; }
