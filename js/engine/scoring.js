// engine/scoring.js — transparent, evidence-based signal scoring
// Every point in the score traces back to a measured historical relationship.
// Score = 50 + Σ (validated uplift × reliability weight), clamped to [5, 95].

import { similarSetups } from './research.js';

const LABEL_WEIGHT = { strong: 1.0, promising: 0.6, weak: 0.25, unreliable: 0.0, failure: 1.0 };

function presentBin(record, f) {
  const v = record.features[f.key];
  if (f.threshold !== null && f.threshold !== undefined) {
    return Number.isFinite(v) && v >= f.threshold;
  }
  return !!v;
}

export function scoreSignal(record, baseVariation, allRecords, { knnK = 25 } = {}) {
  const positives = [], negatives = [], failureRisks = [];
  let score = 50;

  const findings = baseVariation?.findings ?? [];
  // Use findings from the 2R family primarily, plus stop-before-1R (failure family)
  const families = findings.filter(f => f.outcomeFamily === 'win2R' || f.outcomeFamily === 'stopBefore1R');

  for (const f of families) {
    if (!presentBin(record, f)) continue;
    if (f.insufficient) continue;
    const w = LABEL_WEIGHT[f.label] ?? 0;
    if (w === 0) continue;
    const validatedUplift = pooledUplift(f);
    if (validatedUplift === null) continue;
    const pts = clamp(validatedUplift * 100, -25, 25) * w;
    if (f.outcomeFamily === 'stopBefore1R') {
      if (f.label === 'failure') {
        score -= Math.abs(pts);
        failureRisks.push(describe(f, pts, 'raises early-stop probability'));
      }
      continue;
    }
    if (pts >= 0) {
      score += pts;
      if (pts > 0.5) positives.push(describe(f, pts, 'supports 2R outcome'));
    } else {
      score += pts; // negative contribution
      failureRisks.push(describe(f, pts, 'historically lowers success rate'));
    }
  }

  // Execution-risk penalties (documented; not fitted patterns)
  const f = record.features;
  if (f.signalTooLarge) {
    score -= 8;
    negatives.push({ label: 'Signal candle is very large (>1.5× ATR14) — stop is wide and slippage cost is higher', points: -8, stat: `rangeVsAvg10 = ${fmtNum(f.rangeVsAvg10)}` });
  }
  if (record.outcome && record.outcome.riskPct > 3) {
    score -= 6;
    negatives.push({ label: 'Risk per trade exceeds 3% of entry — position sizing must shrink, expectancy per unit risk is unaffected but cost drag rises', points: -6, stat: `risk ${fmtNum(record.outcome.riskPct)}% of entry` });
  }

  // Comparable historical setups (kNN)
  let comparable = null;
  if (allRecords && allRecords.length > knnK) {
    try {
      comparable = similarSetups(allRecords, record, knnK);
      score = clamp(score, 5, 95);
    } catch { /* comparable stats are optional */ }
  }
  score = Math.round(clamp(score, 5, 95));

  const grade = score >= 70 ? 'ABOVE AVERAGE' : score >= 55 ? 'SLIGHTLY ABOVE AVERAGE' : score >= 45 ? 'MIXED' : score >= 30 ? 'SLIGHTLY BELOW AVERAGE' : 'BELOW AVERAGE';

  return {
    score,
    grade,
    positives: positives.sort((a, b) => b.points - a.points),
    negatives: negatives.sort((a, b) => a.points - b.points),
    failureRisks: failureRisks.sort((a, b) => a.points - b.points),
    comparable: comparable ? {
      count: comparable.count,
      win1R: comparable.aggregate.perTarget[0].successRate,
      win2R: comparable.aggregate.perTarget[1].successRate,
      win3R: comparable.aggregate.perTarget[2].successRate,
      win5R: comparable.aggregate.perTarget[4].successRate,
      stoppedBefore1R: comparable.aggregate.perTarget[0].losses / Math.max(1, comparable.aggregate.perTarget[0].resolved),
      avgMfeR: comparable.aggregate.avgMfeR,
      avgMaeR: comparable.aggregate.avgMaeR,
      nearest: comparable.nearest.slice(0, 8).map(n => ({ time: new Date(n.record.time).toISOString(), iso: n.record.iso, outcome: n.record.outcome.resolution, distance: n.distance })),
    } : null,
    explanation: buildExplanation(record, baseVariation, score, positives, negatives, failureRisks, comparable),
  };
}

function pooledUplift(f) {
  const parts = [f.validation?.uplift, f.test?.uplift].filter(Number.isFinite);
  if (parts.length) return parts.reduce((s, x) => s + x, 0) / parts.length;
  if (Number.isFinite(f.train?.uplift)) return f.train.uplift * 0.5; // shrink unvalidated train-only effect
  return null;
}
function describe(f, pts, why) {
  const u = f.train?.uplift;
  return {
    label: f.label,
    points: Math.round(pts * 10) / 10,
    featureLabel: f.featureLabel ?? f.featureLabelText ?? f.labelText ?? f.key,
    key: f.key,
    group: f.group,
    why,
    trainUpliftPct: Number.isFinite(u) ? Math.round(u * 1000) / 10 : null,
    testUpliftPct: Number.isFinite(f.test?.uplift) ? Math.round(f.test.uplift * 1000) / 10 : null,
    trainN: (f.train?.nPres ?? 0) + (f.train?.nAbs ?? 0),
    q: f.train?.q ?? null,
    family: f.outcomeFamily,
  };
}
function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function fmtNum(x) { return Number.isFinite(x) ? (Math.round(x * 100) / 100) : '—'; }

export function buildExplanation(record, baseVariation, score, positives, negatives, failureRisks, comparable) {
  const f = record.features;
  const parts = [];
  parts.push(`BTC closed at ${fmtPrice(record.close)}, reclaiming EMA20${Number.isFinite(f.closeAboveEmaPct) ? ` by ${fmtNum(f.closeAboveEmaPct)}%` : ''}.`);
  if (f.strongBullishCandle) parts.push('The signal candle closed strong and bullish.');
  if (f.longLowerRejection) parts.push('It shows a long lower rejection wick with a strong close.');
  if (f.bullishEngulfing) parts.push('It bullish-engulfed the previous candle.');
  if (f.breaksPrev3High) parts.push('It broke the prior 3-candle high.');
  else if (f.breaksPrev5High) parts.push('It broke the prior 5-candle high.');
  parts.push(f.emaRising ? 'EMA20 is rising.' : f.emaFalling ? 'EMA20 is still falling, so this reclaim fights trend.' : 'EMA20 is flat.');
  if (comparable && Number.isFinite(comparable.win2R)) {
    parts.push(`Among ${comparable.count} most similar historical setups, ${(comparable.win2R * 100).toFixed(1)}% reached 2R and ${(comparable.win1R * 100).toFixed(1)}% reached 1R before the stop (historical frequency, not a guarantee).`);
  } else {
    parts.push('Not enough comparable history loaded to compute similar-setup frequencies.');
  }
  const total = baseVariation?.outcomes?.exclude?.overall;
  if (total?.perTarget?.[1]?.successRate != null) {
    parts.push(`Base rate for all reclaim signals: ${(total.perTarget[1].successRate * 100).toFixed(1)}% reached 2R (n=${total.perTarget[1].resolved} resolved, ambiguous excluded).`);
  }
  parts.push(`Composite score ${score}/100 = 50 + validated uplifts (see methodology). ${positives.length} supporting factor(s), ${failureRisks.length + negatives.length} risk factor(s).`);
  return parts.join(' ');
}

function fmtPrice(x) { return x >= 1000 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x}`; }
