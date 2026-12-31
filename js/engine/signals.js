// engine/signals.js — EMA20 reclaim detection + outcome simulation
// Definitions (locked unless explicitly re-tested as an alternative):
//   BASE signal : completed candle, open <= EMA20, close > EMA20 (bullish reclaim)
//   V1          : open  < EMA20, close > EMA20                       (subset of BASE)
//   V2          : open >= EMA20, low < EMA20, close > EMA20          (dip & reclaim)
//   V3          : low < EMA20, close > EMA20, bodyRatio >= 0.5, closePos >= 0.6  (decisive reclaim)
//   V4          : close > EMA20 after >= 3 consecutive closes below EMA20
//   Entry       : OPEN of the candle immediately AFTER the signal candle
//   Stop        : LOW of the signal candle
//   1R..5R      : Entry + k * (Entry - Stop)
// Touches are evaluated on candle HIGH/LOW, including the entry candle itself.
// If one candle touches both stop and a target -> that target is AMBIGUOUS (never auto-counted as a win).

import { signalFeatures } from './features.js';
import { computeDerived } from './features.js';

export const VARIATION_DEFS = [
  { id: 'base', label: 'BASE — opens at/below EMA20, closes above (official definition)' },
  { id: 'v1', label: 'V1 — opens below EMA20, closes above' },
  { id: 'v2', label: 'V2 — opens above EMA20, dips below, closes above' },
  { id: 'v3', label: 'V3 — trades below EMA20, closes decisively above (body ≥50%, close ≥60% of range)' },
  { id: 'v4', label: 'V4 — closes above EMA20 after ≥3 consecutive closes below it' },
];

export function detectVariations(candles, ind, der, i) {
  const em = ind.ema20[i];
  if (!Number.isFinite(em)) return null;
  const c = candles[i];
  const bodyRatio = der.bodyRatio[i], closePos = der.closePos[i];
  const base = c.o <= em && c.c > em;
  const v1 = c.o < em && c.c > em;
  const v2 = c.o >= em && c.l < em && c.c > em;
  const v3 = c.l < em && c.c > em && bodyRatio >= 0.5 && closePos >= 0.6;
  let below = 0;
  for (let j = i - 1; j >= 0 && Number.isFinite(ind.ema20[j]) && candles[j].c < ind.ema20[j]; j--) below++;
  const v4 = c.c > em && below >= 3;
  return { base, v1, v2, v3, v4, candlesBelowBefore: below };
}

export function findSignals(candles, ind, der, { minIndex = 200, includeV4Only = false } = {}) {
  const out = [];
  for (let i = minIndex; i < candles.length; i++) {
    const v = detectVariations(candles, ind, der, i);
    if (!v) continue;
    const hasEntry = i + 1 < candles.length;
    if (v.base || v.v2 || v.v3 || v.v4) {
      out.push({ index: i, time: candles[i].t, variations: v, hasEntry });
    }
  }
  return out;
}

export function netRFor(kind, k, entry, target, stop, risk, costPerSide) {
  if (kind === 'win') return k - ((entry + target) * costPerSide) / risk;
  if (kind === 'loss') return -1 - ((entry + stop) * costPerSide) / risk;
  return NaN; // ambiguous / open
}

export function simulateOutcome(candles, signalIndex, params = {}) {
  const feeRate = params.feeRate ?? 0.00045;   // Binance USDⓈ-M taker fee (default)
  const slippage = params.slippage ?? 0.0002;  // 2 bps per side
  const costPerSide = feeRate + slippage;
  const maxBars = params.maxBars ?? 500;
  const i = signalIndex;
  if (i + 1 >= candles.length) return null;

  const entry = candles[i + 1].o;
  const stop = candles[i].l;
  const risk = entry - stop;
  if (!(risk > 0)) return null; // stop >= entry: invalid per definition (e.g., signal opened equal to its low) -> excluded

  const targets = [1, 2, 3, 4, 5].map(k => entry + k * risk);
  const targetHalf = entry + 1.5 * risk; // additive Phase-2 field — never alters the 1R..5R arrays
  const end = Math.min(candles.length - 1, i + 1 + maxBars - 1);

  const targetTouch = [null, null, null, null, null];
  let targetHalfTouch = null;
  let stopTouch = null;
  let exitBar = null;
  let mfe = 0, mae = 0;

  for (let j = i + 1; j <= end; j++) {
    const bar = candles[j];
    // Excursions include the exit bar itself (the bar where the stop prints is part of the trade)
    if (stopTouch === null && targetTouch[4] === null) {
      mfe = Math.max(mfe, bar.h - entry);
      mae = Math.max(mae, entry - bar.l);
    }
    const hitStop = bar.l <= stop;
    for (let k = 0; k < 5; k++) {
      if (targetTouch[k] === null && bar.h >= targets[k]) {
        // If the stop is also hit in this same bar, we still record the touch, and resolution marks 'ambiguous'
        targetTouch[k] = j;
      }
    }
    if (targetHalfTouch === null && bar.h >= targetHalf) targetHalfTouch = j;
    if (hitStop && stopTouch === null) stopTouch = j;
    if (stopTouch !== null || targetTouch[4] !== null) { exitBar = j; break; }
  }
  if (exitBar === null) exitBar = end;

  // Resolve the 1.5R target independently (additive; does NOT enter the 1R..5R arrays)
  let resolutionHalf;
  {
    const tj = targetHalfTouch, sj = stopTouch;
    if (tj === null && sj === null) resolutionHalf = 'open';
    else if (tj !== null && sj === null) resolutionHalf = 'win';
    else if (tj === null && sj !== null) resolutionHalf = 'loss';
    else if (tj < sj) resolutionHalf = 'win';
    else if (tj > sj) resolutionHalf = 'loss';
    else resolutionHalf = 'ambiguous';
  }
  const barsToHalfTarget = targetHalfTouch === null ? null : targetHalfTouch - i;

  // Resolve each target independently
  const resolution = [];
  for (let k = 0; k < 5; k++) {
    const tj = targetTouch[k], sj = stopTouch;
    let status;
    if (tj === null && sj === null) status = 'open';
    else if (tj !== null && sj === null) status = 'win';
    else if (tj === null && sj !== null) status = 'loss';
    else if (tj < sj) status = 'win';
    else if (tj > sj) status = 'loss';
    else status = 'ambiguous';
    resolution.push(status);
  }

  const barsTo = (idx) => (idx === null ? null : idx - i);
  const costWin = (k) => ((entry + targets[k]) * costPerSide) / risk;
  const costLoss = ((entry + stop) * costPerSide) / risk;

  return {
    entry, stop, risk,
    riskPct: (risk / entry) * 100,
    targets,
    costPerSide,
    feeRate, slippage,
    stopTouchIndex: stopTouch,
    targetTouchIndex: targetTouch.slice(),
    resolution,             // per 1R..5R: win|loss|ambiguous|open
    ambiguousCount: resolution.filter(r => r === 'ambiguous').length,
    mfe, mae,
    mfeR: mfe / risk, maeR: mae / risk,
    resolutionHalf, targetHalfTouch, barsToHalfTarget,
    netRWinHalf: 1.5 - ((entry + targetHalf) * costPerSide) / risk,
    barsToStop: barsTo(stopTouch),
    barsToTarget: targetTouch.map(barsTo),
    netRWin: [1, 2, 3, 4, 5].map(k => k - costWin(k - 1)),
    netRLoss: -1 - costLoss,
    resolvedBars: exitBar - i,
    entryTime: candles[i + 1].t,
    entryIndex: i + 1,
  };
}

// Aggregate outcome stats for a set of simulated trades.
// accounting: 'exclude' (ambiguous removed, default) | 'loss' (ambiguous = loss) | 'win'
export function aggregateOutcomes(trades, accounting = 'exclude') {
  const result = {
    total: trades.length,
    perTarget: [],
    ambiguousTotal: 0,
    stoppedBefore1R: 0,
    openCount: 0,
    avgMfeR: null, avgMaeR: null,
    avgBarsToStop: null,
  };
  for (let k = 0; k < 5; k++) {
    let wins = 0, losses = 0, ambiguous = 0, open = 0;
    for (const t of trades) {
      const r = t.outcome.resolution[k];
      if (r === 'win') wins++;
      else if (r === 'loss') losses++;
      else if (r === 'ambiguous') ambiguous++;
      else open++;
    }
    let w = wins, l = losses;
    if (accounting === 'loss') l += ambiguous;
    else if (accounting === 'win') w += ambiguous;
    const resolved = w + l;
    result.perTarget[k] = {
      target: k + 1,
      wins, losses, ambiguous, open,
      resolved,
      successRate: resolved ? w / resolved : null,
      ambiguousShare: (wins + losses + ambiguous) ? ambiguous / (wins + losses + ambiguous) : 0,
    };
  }
  result.stoppedBefore1R = result.perTarget[0].losses + (accounting === 'loss' ? 0 : 0); // resolution[0] === 'loss'
  result.ambiguousTotal = trades.reduce((s, t) => s + t.outcome.ambiguousCount, 0);
  result.openCount = result.perTarget[4].open;
  const mf = trades.map(t => t.outcome.mfeR).filter(Number.isFinite);
  const ma = trades.map(t => t.outcome.maeR).filter(Number.isFinite);
  result.avgMfeR = mf.length ? mf.reduce((s, x) => s + x, 0) / mf.length : null;
  result.avgMaeR = ma.length ? ma.reduce((s, x) => s + x, 0) / ma.length : null;
  const bs = trades.map(t => t.outcome.barsToStop).filter(x => Number.isFinite(x));
  result.avgBarsToStop = bs.length ? bs.reduce((s, x) => s + x, 0) / bs.length : null;
  return result;
}

// Net-of-cost expectancy per target across resolved trades
export function netExpectancy(trades, accounting = 'exclude') {
  return [0, 1, 2, 3, 4].map(k => {
    let total = 0, n = 0;
    for (const t of trades) {
      const o = t.outcome;
      const r = o.resolution[k];
      if (accounting === 'exclude' && r === 'ambiguous') continue;
      const eff = r === 'ambiguous' ? (accounting === 'win' ? 'win' : 'loss') : r;
      if (eff === 'win') { total += o.netRWin[k]; n++; }
      else if (eff === 'loss') { total += o.netRLoss; n++; }
    }
    return n ? total / n : null;
  });
}

// Attach outcome to a detection record & compute features — the full pipeline for one signal.
export function buildSignalRecord(candles, ind, der, detection, params, htf = null) {
  const i = detection.index;
  const features = signalFeatures(candles, ind, der, i, htf);
  const outcome = simulateOutcome(candles, i, params);
  const c = candles[i];
  return {
    index: i,
    time: c.t,
    iso: new Date(c.t).toISOString(),
    open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v,
    ema20: ind.ema20[i],
    variations: detection.variations,
    hasEntry: detection.hasEntry,
    features,
    outcome,
  };
}
