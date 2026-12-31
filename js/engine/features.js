// engine/features.js — per-candle derived series + signal-candle & preceding-candle features
// All features use ONLY information available at the signal candle's close.
import { ema, rollingAvg } from './indicators.js';
import { resampleToPeriod } from './data.js';

export function computeDerived(candles) {
  const n = candles.length;
  const range = new Float64Array(n), absBody = new Float64Array(n), body = new Float64Array(n);
  const bodyRatio = new Float64Array(n);
  const upperWick = new Float64Array(n), lowerWick = new Float64Array(n);
  const upperWickRatio = new Float64Array(n), lowerWickRatio = new Float64Array(n);
  const closePos = new Float64Array(n), openPos = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    range[i] = c.h - c.l;
    body[i] = c.c - c.o;
    absBody[i] = Math.abs(body[i]);
    bodyRatio[i] = range[i] > 0 ? absBody[i] / range[i] : 0;
    upperWick[i] = c.h - Math.max(c.o, c.c);
    lowerWick[i] = Math.min(c.o, c.c) - c.l;
    upperWickRatio[i] = range[i] > 0 ? upperWick[i] / range[i] : 0;
    lowerWickRatio[i] = range[i] > 0 ? lowerWick[i] / range[i] : 0;
    closePos[i] = range[i] > 0 ? (c.c - c.l) / range[i] : 0.5;
    openPos[i] = range[i] > 0 ? (c.o - c.l) / range[i] : 0.5;
  }
  return { range, body, absBody, bodyRatio, upperWick, lowerWick, upperWickRatio, lowerWickRatio, closePos, openPos };
}

// Precompute higher-timeframe context aligned to base-interval indices.
// Uses only HTF candles complete at the base signal close — no lookahead.
// Keys are `${minutes}m`; frame selection lives in HTF_MINUTES (engine/data.js).
export function computeHtf(candles, intervalMs = 900_000, htfMinutes = [60, 240]) {
  const out = {};
  for (const mins of htfMinutes) {
    const step = mins * 60_000;
    const htf = resampleToPeriod(candles, mins);
    const closes = htf.map(c => c.c);
    const ema20 = ema(closes, 20);
    const ema50 = ema(closes, 50);
    // Map each base index → index of the HTF candle to use at its close
    const map = new Array(candles.length).fill(-1);
    let j = 0;
    for (let i = 0; i < candles.length; i++) {
      const bStart = Math.floor(candles[i].t / step) * step;
      // Find htf index for bucket bStart
      while (j < htf.length - 1 && htf[j].t < bStart) j++;
      const idx = htf[j] && htf[j].t === bStart ? j : -1;
      if (idx === -1) { map[i] = -1; continue; }
      // If base candle is NOT the last in its bucket, that bucket is incomplete → use previous completed bucket
      const isLastInBucket = (candles[i].t + intervalMs === bStart + step);
      map[i] = isLastInBucket ? idx : idx - 1;
    }
    out[`${mins}m`] = { candles: htf, ema20, ema50, map };
  }
  return out;
}

function htfTrendAt(htfObj, baseIdx) {
  if (!htfObj) return 'unknown';
  const j = htfObj.map[baseIdx];
  if (j < 2) return 'unknown';
  const e = htfObj.ema20, c = htfObj.candles;
  if (!Number.isFinite(e[j]) || !Number.isFinite(e[j - 3])) return 'unknown';
  const slope = (e[j] - e[j - 3]) / e[j - 3] * 100; // % over 3 htf candles
  const above = c[j].c >= e[j];
  if (slope > 0.05 && above) return 'up';
  if (slope < -0.05 && !above) return 'down';
  return 'flat';
}

const pct = (a, b) => (b !== 0 ? (a / b) * 100 : NaN);

// Complete feature vector for the signal at index i.
export function signalFeatures(candles, ind, der, i, htf = null) {
  const f = {};
  const c = candles[i];
  if (i < 21) return f; // not enough history — caller should guard

  const range = der.range[i], absBody = der.absBody[i];
  const prev = (k) => candles[i - k];

  // ── A. Candle anatomy ─────────────────────────────────────────────
  f.bodyPct = pct(absBody, range);
  f.upperWickPct = pct(der.upperWick[i], range);
  f.lowerWickPct = pct(der.lowerWick[i], range);
  f.closePosPct = der.closePos[i] * 100;
  f.openPosPct = der.openPos[i] * 100;
  f.bullBodyPct = pct(der.body[i], c.o);      // signed % move of the candle
  f.isBullishCandle = der.body[i] > 0;
  f.closeInTop10 = der.closePos[i] >= 0.9;
  f.closeInTop20 = der.closePos[i] >= 0.8;
  f.closeInTop30 = der.closePos[i] >= 0.7;
  f.closeInTop40 = der.closePos[i] >= 0.6;
  f.closesNearHigh = der.closePos[i] >= 0.8;
  f.almostNoUpperWick = der.upperWickRatio[i] <= 0.05;
  f.longLowerWick = der.lowerWickRatio[i] >= 0.5;
  f.longLowerRejection = f.longLowerWick && c.c > c.o && der.closePos[i] >= 0.6;
  f.strongBullishCandle = der.body[i] > 0 && der.bodyRatio[i] >= 0.6 && der.closePos[i] >= 0.7;
  f.isDoji = der.bodyRatio[i] <= 0.15;
  f.isSpinningTop = der.bodyRatio[i] <= 0.35 && der.upperWickRatio[i] >= 0.2 && der.lowerWickRatio[i] >= 0.2;

  // ── B. Candle strength ───────────────────────────────────────────
  f.bodyVsPrev = Number.isFinite(der.absBody[i - 1]) && der.absBody[i - 1] > 0 ? absBody / der.absBody[i - 1] : NaN;
  f.rangeVsPrev = der.range[i - 1] > 0 ? range / der.range[i - 1] : NaN;
  f.bodyLargerThanPrev = absBody > der.absBody[i - 1];
  f.rangeLargerThanPrev = range > der.range[i - 1];
  f.rangeVsAvg3 = range / rollingAvg(der.range, 3, i);
  f.rangeVsAvg5 = range / rollingAvg(der.range, 5, i);
  f.rangeVsAvg10 = range / rollingAvg(der.range, 10, i);
  f.bodyVsAvg10 = absBody / rollingAvg(der.absBody, 10, i);
  f.signalTooLarge = range > 1.5 * (ind.atr14[i] || NaN);

  // ── C. Rejection / recovery / engulfing ──────────────────────────
  f.bullishEngulfing = c.c > c.o && prev(1).c < prev(1).o &&
    Math.min(c.o, c.c) <= Math.min(prev(1).o, prev(1).c) &&
    Math.max(c.o, c.c) >= Math.max(prev(1).o, prev(1).c);
  f.outsideCandle = c.h >= prev(1).h && c.l <= prev(1).l;
  const bodyMax = (j0, j1) => { let m = -Infinity; for (let j = j0; j <= j1; j++) m = Math.max(m, Math.max(candles[j].o, candles[j].c)); return m; };
  const bodyMin = (j0, j1) => { let m = Infinity; for (let j = j0; j <= j1; j++) m = Math.min(m, Math.min(candles[j].o, candles[j].c)); return m; };
  f.engulfPrev2Bodies = Math.max(c.o, c.c) >= bodyMax(i - 2, i - 1) && Math.min(c.o, c.c) <= bodyMin(i - 2, i - 1);
  f.engulfPrev3Bodies = Math.max(c.o, c.c) >= bodyMax(i - 3, i - 1) && Math.min(c.o, c.c) <= bodyMin(i - 3, i - 1);
  f.breaksPrev3High = c.c > Math.max(prev(1).h, prev(2).h, prev(3).h);
  f.breaksPrev5High = c.c > Math.max(prev(1).h, prev(2).h, prev(3).h, prev(4).h, prev(5).h);
  let hh10 = -Infinity;
  for (let j = i - 10; j < i; j++) hh10 = Math.max(hh10, candles[j].h);
  f.breaksPrev10High = c.c > hh10;
  f.sweepPrevLow = c.l < prev(1).l && c.c > prev(1).l;
  const ll3 = Math.min(prev(1).l, prev(2).l, prev(3).l);
  f.sweepPrev3Low = c.l < ll3 && c.c > ll3;
  let ll5 = Infinity, ll10 = Infinity, ll20 = Infinity;
  for (let j = i - 5; j < i; j++) ll5 = Math.min(ll5, candles[j].l);
  for (let j = i - 10; j < i; j++) ll10 = Math.min(ll10, candles[j].l);
  for (let j = i - 20; j < i; j++) ll20 = Math.min(ll20, candles[j].l);
  f.sweepPrev5Low = c.l < ll5 && c.c > ll5;
  f.sweepPrev10Low = c.l < ll10 && c.c > ll10;
  f.brokeLocalLow = c.l < ll20 && c.c > ll20;

  // ── D/E. Preceding sequence ──────────────────────────────────────
  let consecBearish = 0;
  for (let j = i - 1; j >= 0 && candles[j].c < candles[j].o; j--) consecBearish++;
  f.consecBearish = consecBearish;
  f.declinePct3 = declPct(candles, i, 1, 4);
  f.declinePct5 = declPct(candles, i, 1, 6);
  f.declinePct10 = declPct(candles, i, 1, 11);
  const avgRange = (a, b) => { let s = 0, n = 0; for (let j = i - a; j >= i - b; j--) { if (j >= 0) { s += der.range[j]; n++; } } return n ? s / n : NaN; };
  f.avgRangeLast3 = avgRange(1, 3);
  f.avgRangePrev10 = avgRange(4, 13);
  f.rangesContracting = f.avgRangeLast3 < 0.7 * f.avgRangePrev10;
  f.compressionRatio = f.avgRangeLast3 / (avgRange(4, 23) || NaN);
  f.compression = f.compressionRatio < 0.7;
  // Bearish momentum slowing: range of the most recent bearish candle below 75% of avg of prior 5
  f.momentumSlowing = der.range[i - 1] < 0.75 * avgRange(2, 6) && candles[i - 1].c <= candles[i - 1].o;
  // Largest bearish body in prior 3 vs ATR
  let maxBear = 0;
  for (let j = i - 3; j < i; j++) if (candles[j].c < candles[j].o) maxBear = Math.max(maxBear, der.absBody[j]);
  f.bigBearishBefore = Number.isFinite(ind.atr14[i]) && maxBear > 1.5 * ind.atr14[i];
  f.recoveryFromLowPct = pct(c.c - ll10, ll10);
  f.higherLow = c.l > prev(1).l;
  f.prevLowerLows = prev(1).l < prev(2).l && prev(2).l < prev(3).l;
  f.prevCandleBearish = prev(1).c < prev(1).o;

  // ── F. EMA20 reclaim mechanics ───────────────────────────────────
  let minDistBelow = Infinity;
  for (let j = i - 5; j <= i; j++) {
    if (j < 0 || !Number.isFinite(ind.ema20[j])) continue;
    minDistBelow = Math.min(minDistBelow, (candles[j].l - ind.ema20[j]) / ind.ema20[j] * 100);
  }
  f.maxDepthBelowEmaPct = Number.isFinite(minDistBelow) ? Math.max(0, -minDistBelow) : NaN;
  f.closeAboveEmaPct = Number.isFinite(ind.ema20[i]) ? (c.c - ind.ema20[i]) / ind.ema20[i] * 100 : NaN;
  f.openVsEmaPct = Number.isFinite(ind.ema20[i]) ? (c.o - ind.ema20[i]) / ind.ema20[i] * 100 : NaN;
  let below = 0;
  for (let j = i - 1; j >= 0 && Number.isFinite(ind.ema20[j]) && candles[j].c < ind.ema20[j]; j--) below++;
  f.candlesBelowEmaBeforeReclaim = below;
  let crosses = 0;
  for (let j = Math.max(1, i - 20); j <= i; j++) {
    if (!Number.isFinite(ind.ema20[j]) || !Number.isFinite(ind.ema20[j - 1])) continue;
    const s0 = candles[j - 1].c - ind.ema20[j - 1], s1 = candles[j].c - ind.ema20[j];
    if ((s0 >= 0) !== (s1 >= 0)) crosses++;
  }
  f.crossesInLast20 = crosses;
  const slope = (arr, n2) => Number.isFinite(arr[i]) && Number.isFinite(arr[i - n2]) ? pct(arr[i] - arr[i - n2], arr[i - n2]) : NaN;
  f.emaSlope3 = slope(ind.ema20, 3);
  f.emaSlope5 = slope(ind.ema20, 5);
  f.emaSlope10 = slope(ind.ema20, 10);
  f.ema50Slope5 = slope(ind.ema50, 5);
  f.emaSlopePerCandle5 = Number.isFinite(f.emaSlope5) ? f.emaSlope5 / 5 : NaN;
  const perCandle = Number.isFinite(f.emaSlopePerCandle5) ? f.emaSlopePerCandle5 : 0;
  f.emaRising = perCandle > 0.03;
  f.emaFalling = perCandle < -0.03;
  f.emaFlat = Math.abs(perCandle) <= 0.03;
  f.emaTurningUp = Number.isFinite(f.emaSlope3) && Number.isFinite(f.emaSlope10) && f.emaSlope3 > 0 && f.emaSlope10 < 0;
  f.ema20ema50DistPct = Number.isFinite(ind.ema50[i]) ? (ind.ema20[i] - ind.ema50[i]) / ind.ema50[i] * 100 : NaN;
  f.ema20ema200DistPct = Number.isFinite(ind.ema200[i]) ? (ind.ema20[i] - ind.ema200[i]) / ind.ema200[i] * 100 : NaN;
  f.aboveEma50 = Number.isFinite(ind.ema50[i]) && c.c > ind.ema50[i];
  f.aboveEma200 = Number.isFinite(ind.ema200[i]) && c.c > ind.ema200[i];
  f.distFromEma50Pct = f.aboveEma50 ? pct(c.c - ind.ema50[i], ind.ema50[i]) : pct(c.c - ind.ema50[i], ind.ema50[i]);
  f.distFromEma200Pct = pct(c.c - ind.ema200[i], ind.ema200[i]);
  f.ema50GtEma200 = Number.isFinite(ind.ema200[i]) && Number.isFinite(ind.ema50[i]) && ind.ema50[i] > ind.ema200[i];

  // ── G. Market context ────────────────────────────────────────────
  f.rsi14 = ind.rsi14[i];
  f.macdHist = ind.macdHist[i];
  f.macdHistRising = i > 0 && Number.isFinite(ind.macdHist[i]) && Number.isFinite(ind.macdHist[i - 1]) && ind.macdHist[i] > ind.macdHist[i - 1];
  f.atrPct = Number.isFinite(ind.atr14[i]) ? (ind.atr14[i] / c.c) * 100 : NaN;
  f.volRatio5 = ratioToAvg(candles, 'v', 5, i);
  f.volRatio10 = ratioToAvg(candles, 'v', 10, i);
  f.volRatio20 = ratioToAvg(candles, 'v', 20, i);
  f.bbWidthPct = ind.bb.widthPct[i];
  let bbWidthAvg = 0, bbN = 0;
  for (let j = Math.max(0, i - 20); j < i; j++) { if (Number.isFinite(ind.bb.widthPct[j])) { bbWidthAvg += ind.bb.widthPct[j]; bbN++; } }
  f.bbWidthVsAvg = bbN ? ind.bb.widthPct[i] / (bbWidthAvg / bbN) : NaN;
  f.adx14 = ind.adx14[i];
  const donR = ind.don.upper[i] - ind.don.lower[i];
  f.donchianPos20 = donR > 0 ? (c.c - ind.don.lower[i]) / donR : NaN;
  let swingHigh = -Infinity, swingLow = Infinity;
  for (let j = Math.max(0, i - 20); j < i; j++) { swingHigh = Math.max(swingHigh, candles[j].h); swingLow = Math.min(swingLow, candles[j].l); }
  f.distFromSwingHighPct = pct(swingHigh - c.c, swingHigh);
  f.distFromSwingLowPct = pct(c.c - swingLow, swingLow);
  // Regime: bull if above EMA50 & EMA50 rising; bear if below & falling; else sideways
  const ema50Rising = Number.isFinite(f.ema50Slope5) && f.ema50Slope5 > 0;
  const ema50Falling = Number.isFinite(f.ema50Slope5) && f.ema50Slope5 < 0;
  f.regime = (f.aboveEma50 && ema50Rising) ? 'bull' : (!f.aboveEma50 && ema50Falling) ? 'bear' : 'sideways';
  const htfKeys = htf ? Object.keys(htf).map(k => [parseInt(k, 10), k]).sort((a, b) => a[0] - b[0]).map(([, k]) => k) : [];
  f.htfFastTrend = htfTrendAt(htf && htf[htfKeys[0]], i);
  f.htfSlowTrend = htfTrendAt(htf && htf[htfKeys[1]], i); // 'unknown' when only one frame exists

  return f;
}

function declPct(candles, i, fromBack, lookback) {
  const a = candles[i - fromBack], b = i - lookback >= 0 ? candles[i - lookback] : null;
  if (!a || !b || b.c === 0) return NaN;
  return ((a.c - b.c) / b.c) * 100; // negative = decline
}
function ratioToAvg(candles, key, period, i) {
  let s = 0, n = 0;
  for (let j = Math.max(0, i - period); j < i; j++) { s += candles[j][key]; n++; }
  return n && s > 0 ? candles[i][key] / (s / n) : NaN;
}

// Registry of features surfaced to the research engine.
// type: 'bool' | 'num' ; group: descriptive category for reporting
export const FEATURE_REGISTRY = [
  // Anatomy
  ['bodyPct', 'Body size (% of range)', 'anatomy', 'num'],
  ['upperWickPct', 'Upper wick (% of range)', 'anatomy', 'num'],
  ['lowerWickPct', 'Lower wick (% of range)', 'anatomy', 'num'],
  ['closePosPct', 'Close position in range (0-100)', 'anatomy', 'num'],
  ['openPosPct', 'Open position in range (0-100)', 'anatomy', 'num'],
  ['bullBodyPct', 'Signed candle move (% of open)', 'anatomy', 'num'],
  ['closeInTop10', 'Closes in top 10% of range', 'anatomy', 'bool'],
  ['closeInTop20', 'Closes in top 20% of range', 'anatomy', 'bool'],
  ['closeInTop30', 'Closes in top 30% of range', 'anatomy', 'bool'],
  ['closeInTop40', 'Closes in top 40% of range', 'anatomy', 'bool'],
  ['closesNearHigh', 'Closes near the high (≥80%)', 'anatomy', 'bool'],
  ['almostNoUpperWick', 'Almost no upper wick (≤5%)', 'anatomy', 'bool'],
  ['longLowerWick', 'Long lower wick (≥50%)', 'anatomy', 'bool'],
  ['longLowerRejection', 'Long lower rejection + strong close', 'anatomy', 'bool'],
  ['strongBullishCandle', 'Strong bullish candle (body≥60%, close≥70%)', 'anatomy', 'bool'],
  ['isDoji', 'Doji (body ≤15% of range)', 'anatomy', 'bool'],
  ['isSpinningTop', 'Spinning top (small body, two wicks)', 'anatomy', 'bool'],
  ['bodyLargerThanPrev', 'Body larger than previous candle', 'strength', 'bool'],
  ['rangeLargerThanPrev', 'Range larger than previous candle', 'strength', 'bool'],
  ['rangeVsAvg3', 'Range ÷ avg range of prior 3', 'strength', 'num'],
  ['rangeVsAvg5', 'Range ÷ avg range of prior 5', 'strength', 'num'],
  ['rangeVsAvg10', 'Range ÷ avg range of prior 10', 'strength', 'num'],
  ['bodyVsAvg10', 'Body ÷ avg body of prior 10', 'strength', 'num'],
  ['signalTooLarge', 'Signal range > 1.5× ATR14 (too wide)', 'strength', 'bool'],
  // Rejection / recovery / engulfing
  ['bullishEngulfing', 'Bullish engulfing of prior candle', 'rejection', 'bool'],
  ['outsideCandle', 'Outside candle (engulfs prior range)', 'rejection', 'bool'],
  ['engulfPrev2Bodies', 'Body engulfs prior 2 bodies', 'rejection', 'bool'],
  ['engulfPrev3Bodies', 'Body engulfs prior 3 bodies', 'rejection', 'bool'],
  ['breaksPrev3High', 'Closes above prior 3-candle high', 'rejection', 'bool'],
  ['breaksPrev5High', 'Closes above prior 5-candle high', 'rejection', 'bool'],
  ['breaksPrev10High', 'Closes above prior 10-candle high', 'rejection', 'bool'],
  ['sweepPrevLow', 'Sweeps prior candle low, closes back above', 'rejection', 'bool'],
  ['sweepPrev3Low', 'Sweeps prior 3-candle low, recovers', 'rejection', 'bool'],
  ['sweepPrev5Low', 'Sweeps prior 5-candle low, recovers', 'rejection', 'bool'],
  ['sweepPrev10Low', 'Sweeps prior 10-candle low, recovers', 'rejection', 'bool'],
  ['brokeLocalLow', 'Breaks 20-candle local low, closes back above', 'rejection', 'bool'],
  // Preceding sequence
  ['consecBearish', 'Consecutive bearish candles before signal', 'sequence', 'num'],
  ['declinePct3', 'Decline over prior 3 candles (%)', 'sequence', 'num'],
  ['declinePct5', 'Decline over prior 5 candles (%)', 'sequence', 'num'],
  ['declinePct10', 'Decline over prior 10 candles (%)', 'sequence', 'num'],
  ['rangesContracting', 'Ranges contracting (last3 < 70% of prior 10)', 'sequence', 'bool'],
  ['compression', 'Compression before signal', 'sequence', 'bool'],
  ['compressionRatio', 'Range compression ratio (last3 vs prior 20)', 'sequence', 'num'],
  ['momentumSlowing', 'Bearish momentum slowing', 'sequence', 'bool'],
  ['bigBearishBefore', 'Large bearish candle right before reclaim', 'sequence', 'bool'],
  ['recoveryFromLowPct', 'Recovery from 10-candle low at signal close (%)', 'sequence', 'num'],
  ['higherLow', 'Higher low vs previous candle', 'sequence', 'bool'],
  ['prevLowerLows', 'Was making lower lows before signal', 'sequence', 'bool'],
  ['prevCandleBearish', 'Immediately prior candle bearish', 'sequence', 'bool'],
  // EMA mechanics
  ['maxDepthBelowEmaPct', 'Max depth below EMA20 in prior 6 bars (%)', 'ema', 'num'],
  ['closeAboveEmaPct', 'Close above EMA20 (%)', 'ema', 'num'],
  ['openVsEmaPct', 'Open vs EMA20 (%)', 'ema', 'num'],
  ['candlesBelowEmaBeforeReclaim', 'Candles spent below EMA20 before reclaim', 'ema', 'num'],
  ['crossesInLast20', 'EMA20 crosses in last 20 candles', 'ema', 'num'],
  ['emaSlope3', 'EMA20 slope 3 candles (%)', 'ema', 'num'],
  ['emaSlope5', 'EMA20 slope 5 candles (%)', 'ema', 'num'],
  ['emaSlope10', 'EMA20 slope 10 candles (%)', 'ema', 'num'],
  ['ema50Slope5', 'EMA50 slope 5 candles (%)', 'ema', 'num'],
  ['emaRising', 'EMA20 rising (>0.03%/candle over 5)', 'ema', 'bool'],
  ['emaFalling', 'EMA20 falling (<−0.03%/candle over 5)', 'ema', 'bool'],
  ['emaFlat', 'EMA20 flat', 'ema', 'bool'],
  ['emaTurningUp', 'EMA20 turning up (3-slope > 0 > 10-slope)', 'ema', 'bool'],
  ['ema20ema50DistPct', 'EMA20 vs EMA50 distance (%)', 'ema', 'num'],
  ['aboveEma50', 'Price above EMA50', 'ema', 'bool'],
  ['aboveEma200', 'Price above EMA200', 'ema', 'bool'],
  ['distFromEma50Pct', 'Distance from EMA50 (%)', 'ema', 'num'],
  ['distFromEma200Pct', 'Distance from EMA200 (%)', 'ema', 'num'],
  ['ema50GtEma200', 'EMA50 above EMA200', 'ema', 'bool'],
  // Context
  ['rsi14', 'RSI(14)', 'context', 'num'],
  ['macdHist', 'MACD histogram', 'context', 'num'],
  ['macdHistRising', 'MACD histogram rising', 'context', 'bool'],
  ['atrPct', 'ATR14 as % of price', 'context', 'num'],
  ['volRatio5', 'Volume ÷ prior 5-candle avg volume', 'context', 'num'],
  ['volRatio10', 'Volume ÷ prior 10-candle avg volume', 'context', 'num'],
  ['volRatio20', 'Volume ÷ prior 20-candle avg volume', 'context', 'num'],
  ['bbWidthPct', 'Bollinger Band width (%)', 'context', 'num'],
  ['bbWidthVsAvg', 'BB width ÷ prior 20-candle avg width', 'context', 'num'],
  ['adx14', 'ADX(14)', 'context', 'num'],
  ['donchianPos20', 'Donchian(20) position (0-1)', 'context', 'num'],
  ['distFromSwingHighPct', 'Distance below 20-candle swing high (%)', 'context', 'num'],
  ['distFromSwingLowPct', 'Distance above 20-candle swing low (%)', 'context', 'num'],
];

export const FEATURE_LABELS = Object.fromEntries(FEATURE_REGISTRY.map(([k, label]) => [k, label]));
// Drawer-only context labels (intentionally not part of the research registry)
FEATURE_LABELS.htfFastTrend = 'HTF fast-frame trend';
FEATURE_LABELS.htfSlowTrend = 'HTF slow-frame trend';
