// engine/mtf.js — Multi-Timeframe EMA20 Context Discovery (Phase 2, additive)
// ─────────────────────────────────────────────────────────────────────────────
// Locked baseline UNCHANGED: BASE reclaim (open ≤ EMA20 < close), entry = next
// open, stop = signal low, 1R–5R targets, fees/slippage, ambiguous accounting.
// This module only OBSERVES a signal on one timeframe and asks whether the EMA
// context of the OTHER timeframes (as it existed AT THE SIGNAL'S CLOSE) shifted
// outcomes. No lookahead: for a signal candle closing at T, a partner candle is
// usable only if it was COMPLETE at or before T (its open+interval ≤ T).
// Nothing here changes any existing research output, report, or cache.
//
// Outputs (see mtfOutputFiles): the nine mtf_ema20_* artifacts required by the
// Phase-2 spec, generated 100% from the user's loaded candles — no synthetic
// fallback, no fabricated statistics.
import { INTERVAL_MS, TF_DISPLAY, validateCandles, resampleToPeriod } from './data.js';
import { computeIndicators } from './indicators.js';
import { findSignals, buildSignalRecord, netExpectancy } from './signals.js';
import { computeDerived } from './features.js';
import { twoProportionZTest, benjaminiHochberg, median, mean } from './stats.js';

const TF_MIN = { '15m': 15, '30m': 30, '1h': 60, '4h': 240, '1d': 1440 };
const TF_ORDER = ['15m', '30m', '1h', '4h', '1d'];
const MIN_BUCKET_TRAIN = 30;
const MIN_BUCKET_VALID = 12;
const MIN_BUCKET_TEST = 12;
const MIN_PARTNER_BARS = 40;   // EMA20 warm-up + slopes; partner candles before this are unusable

// ── Frames ───────────────────────────────────────────────────────────────────
// framesByTfRaw: { '15m'?: candles, '30m'?: candles, ... } — any subset.
// Smallest provided timeframe is the base; higher frames derivable by aligned
// resampling (UTC buckets). A partner frame is 'derived' when resampled.
export function resolveFrames(framesByTfRaw) {
  const available = TF_ORDER.filter(tf => Array.isArray(framesByTfRaw[tf]) && framesByTfRaw[tf].length);
  if (!available.length) return { frames: {}, coverage: [], baseTf: null };
  const baseTf = available[0];
  const baseMin = TF_MIN[baseTf];
  // Base first for resampling
  const rawBase = framesByTfRaw[baseTf];
  const vBase = validateCandles(rawBase, baseTf);
  const frames = {};
  frames[baseTf] = makeFrame(baseTf, vBase.clean, false, 'native');
  const coverage = [covEntry(baseTf, frames[baseTf], 'native', vBase)];
  for (const tf of TF_ORDER) {
    if (tf === baseTf) continue;
    const min = TF_MIN[tf];
    const raw = framesByTfRaw[tf];
    if (raw?.length) {
      const v = validateCandles(raw, tf);
      frames[tf] = makeFrame(tf, v.clean, false, 'native');
      coverage.push(covEntry(tf, frames[tf], 'native', v));
    } else if (min > baseMin) {
      const resampled = resampleToPeriod(frames[baseTf].candles, min);
      frames[tf] = makeFrame(tf, resampled, true, `derived from ${TF_DISPLAY[baseTf]} (UTC-aligned resample)`);
      coverage.push(covEntry(tf, frames[tf], `derived from ${TF_DISPLAY[baseTf]}`, null));
    } else {
      coverage.push({ tf, display: TF_DISPLAY[tf], candles: 0, first: null, last: null, source: 'missing', derived: false, gapWarnings: 0, note: `cannot derive lower timeframe ${TF_DISPLAY[tf]} from ${TF_DISPLAY[baseTf]} — partner conditions skipped` });
    }
  }
  return { frames, coverage, baseTf };
}

function makeFrame(tf, candles, derived, source) {
  const ind = computeIndicators(candles);
  const cross = crossStats(candles, ind.ema20);
  return { tf, minutes: TF_MIN[tf], tfMs: INTERVAL_MS[tf], candles, ind, derived, source, cross };
}
function covEntry(tf, frame, source, validation) {
  const n = frame.candles.length;
  return {
    tf, display: TF_DISPLAY[tf], candles: n,
    first: n ? new Date(frame.candles[0].t).toISOString().slice(0, 10) : null,
    last: n ? new Date(frame.candles[n - 1].t).toISOString().slice(0, 10) : null,
    source, derived: frame.derived,
    gapWarnings: validation?.warnings?.length ?? 0,
  };
}

// O(n) cross / duration statistics for the EMA20 series
export function crossStats(candles, ema20) {
  const n = candles.length;
  const crosses10 = new Float64Array(n), crosses20 = new Float64Array(n);
  const lastCrossDir = new Int8Array(n);   // +1 crossed above, -1 crossed below, 0 neither yet
  const barsSinceCross = new Float64Array(n);
  const durAbove = new Float64Array(n), durBelow = new Float64Array(n);
  const crossPrefix = new Float64Array(n + 1);
  let prevSign = 0, runAbove = 0, runBelow = 0, lastDir = 0, since = Infinity;
  for (let i = 0; i < n; i++) {
    const e = ema20[i];
    const sign = !Number.isFinite(e) ? 0 : (candles[i].c > e ? 1 : candles[i].c < e ? -1 : 0);
    let crossed = 0;
    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) { crossed = 1; lastDir = sign > 0 ? 1 : -1; since = 0; }
    crossPrefix[i + 1] = crossPrefix[i] + crossed;
    crosses10[i] = crossPrefix[i + 1] - crossPrefix[Math.max(0, i + 1 - 10)];
    crosses20[i] = crossPrefix[i + 1] - crossPrefix[Math.max(0, i + 1 - 20)];
    lastCrossDir[i] = lastDir;
    if (Number.isFinite(e)) {
      if (sign > 0) { runAbove += 1; runBelow = 0; } else if (sign < 0) { runBelow += 1; runAbove = 0; }
      durAbove[i] = runAbove; durBelow[i] = runBelow;
    }
    barsSinceCross[i] = since;
    if (crossed) since = 0; else if (since !== Infinity) since += 1;
    prevSign = sign;
  }
  return { crosses10, crosses20, lastCrossDir, barsSinceCross, durAbove, durBelow };
}

// Context snapshot at partner index k — ONLY data ≤ candle k is used
export function contextAt(frame, k) {
  const { candles, ind, cross } = frame;
  const e20 = ind.ema20[k], e50 = ind.ema50[k], e200 = ind.ema200[k];
  if (!Number.isFinite(e20)) return null;
  const cEma = candles[k].c;
  const atr = ind.atr14[k];
  const slope = (n) => {
    const prev = ind.ema20[k - n];
    return Number.isFinite(prev) && prev !== 0 ? ((e20 - prev) / prev) * 100 : NaN;
  };
  const slope3 = slope(3), slope5 = slope(5), slope10 = slope(10);
  const rising = Number.isFinite(slope5) && slope5 > 0.03;   // >0.03% over 5 candles (≈ engine's rising definition)
  const falling = Number.isFinite(slope5) && slope5 < -0.03;
  const flat = Number.isFinite(slope5) && Math.abs(slope5) <= 0.03;
  return {
    ok: true,
    close: cEma, ema20: e20,
    closeAbove: cEma > e20, closeBelow: cEma < e20,
    distPct: ((cEma - e20) / e20) * 100,
    distAtr: Number.isFinite(atr) && atr > 0 ? (cEma - e20) / atr : NaN,
    slope3, slope5, slope10,
    rising, falling, flat,
    ema20Gt50: Number.isFinite(e50) ? e20 > e50 : null,
    ema50Gt200: Number.isFinite(e200) && Number.isFinite(e50) ? e50 > e200 : null,
    priceGt50: Number.isFinite(e50) ? cEma > e50 : null,
    priceGt200: Number.isFinite(e200) ? cEma > e200 : null,
    crosses10: cross.crosses10[k], crosses20: cross.crosses20[k],
    recRecovered: cross.lastCrossDir[k] === 1 && cross.barsSinceCross[k] <= 5,
    recLost: cross.lastCrossDir[k] === -1 && cross.barsSinceCross[k] <= 5,
    durAbove: cross.durAbove[k], durBelow: cross.durBelow[k],
  };
}

// Largest partner index whose candle is COMPLETE at or before signalCloseTimeMs.
export function partnerIndexAt(frame, signalCloseTimeMs) {
  const bars = frame.candles;
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t + frame.tfMs <= signalCloseTimeMs) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// Build signal records for one signal timeframe with partner contexts attached.
export function buildSignalRecordsForTf(sigTf, frames, params = {}) {
  const frame = frames[sigTf];
  const { candles, ind } = frame;
  const der = computeDerived(candles);
  const detections = findSignals(candles, ind, der, { minIndex: 200 });
  const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
  const records = [];
  for (const det of detections) {
    if (!det.hasEntry) continue;
    const rec = buildSignalRecord(candles, ind, der, det, params, null);
    if (!rec) continue;
    rec.tf = sigTf;
    rec.signalCloseTime = candles[det.index].t + frame.tfMs;
    const ctx = {};
    for (const p of partners) {
      const pf = frames[p];
      const idx = partnerIndexAt(pf, rec.signalCloseTime);
      ctx[p] = idx >= MIN_PARTNER_BARS ? contextAt(pf, idx) : null;
    }
    rec.mtfCtx = ctx;
    records.push(rec);
  }
  return records;
}

// ── Subset metrics ───────────────────────────────────────────────────────────
function winRate(records, k) {
  let w = 0, l = 0, amb = 0, open = 0;
  for (const r of records) {
    const res = r.outcome?.resolution?.[k];
    if (!res) continue;
    if (res === 'win') w++; else if (res === 'loss') l++; else if (res === 'ambiguous') amb++; else open++;
  }
  const resolved = w + l;
  return { wins: w, losses: l, ambiguous: amb, open, resolved, rate: resolved ? w / resolved : null };
}
function winHalfRate(records) {
  let w = 0, l = 0, amb = 0, open = 0;
  for (const r of records) {
    const res = r.outcome?.resolutionHalf;
    if (!res) continue;
    if (res === 'win') w++; else if (res === 'loss') l++; else if (res === 'ambiguous') amb++; else open++;
  }
  const resolved = w + l;
  return { resolved, rate: resolved ? w / resolved : null };
}

export function evaluateRecords(records) {
  const withOutcome = records.filter(r => r.outcome);
  const n = withOutcome.length;
  const w1 = winRate(withOutcome, 0), w2 = winRate(withOutcome, 1), w3 = winRate(withOutcome, 2);
  const w4 = winRate(withOutcome, 3), w5 = winRate(withOutcome, 4);
  const wh = winHalfRate(withOutcome);
  const stop1 = w1.losses; // resolution[0] === 'loss' ⇔ stopped before/at 1R without reaching it
  const stopRate = n ? stop1 / n : null;
  const exp = netExpectancy(withOutcome, 'exclude');
  // 1.5R net expectancy (additive)
  let expHalfN = 0, expHalfSum = 0;
  for (const r of withOutcome) {
    const res = r.outcome.resolutionHalf;
    if (res === 'ambiguous' || res === 'open' || !res) continue;
    expHalfSum += res === 'win' ? r.outcome.netRWinHalf : r.outcome.netRLoss;
    expHalfN++;
  }
  const mfes = withOutcome.map(r => r.outcome.mfeR).filter(Number.isFinite);
  const maes = withOutcome.map(r => r.outcome.maeR).filter(Number.isFinite);
  const bT = withOutcome.filter(r => r.outcome.resolution[1] === 'win').map(r => r.outcome.barsToTarget[1]).filter(Number.isFinite);
  const bS = withOutcome.filter(r => r.outcome.resolution[0] === 'loss').map(r => r.outcome.barsToStop).filter(Number.isFinite);
  // Profit factor + max drawdown on the 2R leg (in record/time order, ambiguous excluded)
  let grossWin = 0, grossLoss = 0, equity = 0, peak = 0, maxDD = 0;
  for (const r of withOutcome) {
    const res = r.outcome.resolution[1];
    if (res === 'ambiguous' || res === 'open') continue;
    const d = res === 'win' ? r.outcome.netRWin[1] : r.outcome.netRLoss;
    if (d >= 0) grossWin += d; else grossLoss += -d;
    equity += d;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDD) maxDD = dd;
  }
  const ambShare = (() => {
    let amb = 0, tot = 0;
    for (const r of withOutcome) { const res = r.outcome.resolution[1]; if (res !== 'open') { tot++; if (res === 'ambiguous') amb++; } }
    return tot ? amb / tot : 0;
  })();
  return {
    n,
    win1R: w1.rate, win1_5R: wh.rate, win2R: w2.rate, win3R: w3.rate, win4R: w4.rate, win5R: w5.rate,
    stopBefore1R: stopRate,
    exp1R: exp[0], exp1_5R: expHalfN ? expHalfSum / expHalfN : null, exp2R: exp[1], exp3R: exp[2], exp5R: exp[4],
    avgMfeR: mfes.length ? mean(mfes) : null,
    avgMaeR: maes.length ? mean(maes) : null,
    avgBarsToTarget2R: bT.length ? mean(bT) : null,
    avgBarsToStop: bS.length ? mean(bS) : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null),
    maxDrawdownR: maxDD,
    pct2RbeforeStop: w2.rate,
    ambiguousShare: ambShare,
    ambiguousTotal: withOutcome.reduce((s, r) => s + (r.outcome.ambiguousCount ?? 0), 0),
  };
}

const rateFor = (records, pred, outcomeOf) => {
  let n = 0, hit = 0;
  for (const r of records) {
    if (!pred(r)) continue;
    const o = outcomeOf(r);
    if (o === null) continue;
    n++;
    hit += o;
  }
  return { n, hit, rate: n ? hit / n : null };
};
const winFamilyFn = (k) => (r) => {
  const res = r.outcome?.resolution?.[k];
  if (!res || res === 'ambiguous') return null;
  return res === 'win' ? 1 : 0;
};
const stopBefore1RFn = () => (r) => {
  const res = r.outcome?.resolution?.[0];
  if (!res || res === 'ambiguous') return null;
  return res === 'loss' ? 1 : 0;
};

// ── Condition catalog ─────────────────────────────────────────────────────────
// Per partner frame: 10 boolean conditions + 9 numeric median-split conditions,
// plus all cross-timeframe above/below sign combinations (pairs/triples/quad)
// and cross-timeframe position×slope mixed pairs. No condition is pre-judged.
export function buildConditionCatalog(sigTf, partners) {
  const cat = [];
  const P = partners;
  for (const p of P) {
    const pd = TF_DISPLAY[p];
    const bools = [
      ['above', `${pd} close ABOVE EMA20`, (c) => c[p]?.closeAbove === true],
      ['below', `${pd} close BELOW EMA20`, (c) => c[p]?.closeBelow === true],
      ['rising', `${pd} EMA20 RISING (slope5>0.03%)`, (c) => c[p]?.rising === true],
      ['falling', `${pd} EMA20 FALLING (slope5<-0.03%)`, (c) => c[p]?.falling === true],
      ['flat', `${pd} EMA20 FLAT (|slope5|≤0.03%)`, (c) => c[p]?.flat === true],
      ['ema20gt50', `${pd} EMA20 above EMA50`, (c) => c[p]?.ema20Gt50 === true],
      ['ema50gt200', `${pd} EMA50 above EMA200`, (c) => c[p]?.ema50Gt200 === true],
      ['priceGt50', `${pd} price above EMA50`, (c) => c[p]?.priceGt50 === true],
      ['priceGt200', `${pd} price above EMA200`, (c) => c[p]?.priceGt200 === true],
      ['recRecovered', `${pd} recovered above EMA20 (≤5 bars)`, (c) => c[p]?.recRecovered === true],
      ['recLost', `${pd} lost EMA20 (≤5 bars)`, (c) => c[p]?.recLost === true],
    ];
    for (const [key, label, fn] of bools) {
      cat.push({ id: `${p}.${key}`, label, type: 'single', partners: [p], kind: 'bool', fn });
    }
    const numerics = [
      ['distPct', `${pd} distance from EMA20 (%) above train median`],
      ['distAtr', `${pd} distance from EMA20 (ATR) above train median`],
      ['slope3', `${pd} EMA20 slope 3 above train median`],
      ['slope5', `${pd} EMA20 slope 5 above train median`],
      ['slope10', `${pd} EMA20 slope 10 above train median`],
      ['crosses10', `${pd} ≥2 EMA20 crosses in prior 10 candles`],
      ['crosses20', `${pd} ≥2 EMA20 crosses in prior 20 candles`],
      ['durAbove', `${pd} duration above EMA20 above train median`],
      ['durBelow', `${pd} duration below EMA20 above train median`],
    ];
    for (const [key, label] of numerics) {
      if (key === 'crosses10') cat.push({ id: `${p}.${key}`, label, type: 'single', partners: [p], kind: 'bool', fn: (c) => (c[p]?.crosses10 ?? 0) >= 2 });
      else if (key === 'crosses20') cat.push({ id: `${p}.${key}`, label, type: 'single', partners: [p], kind: 'bool', fn: (c) => (c[p]?.crosses20 ?? 0) >= 2 });
      else cat.push({ id: `${p}.${key}`, label, type: 'single', partners: [p], kind: 'numeric', numKey: key, partner: p });
    }
  }
  // Cross-timeframe sign combinations over above/below (pairs/triples/quads)
  const subsets = [];
  for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) subsets.push([P[a], P[b]]);
  for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) for (let c = b + 1; c < P.length; c++) subsets.push([P[a], P[b], P[c]]);
  if (P.length >= 4) subsets.push([P[0], P[1], P[2], P[3]]);
  for (const subset of subsets) {
    const k = subset.length;
    for (let mask = 0; mask < (1 << k); mask++) {
      const signs = subset.map((_, j) => ((mask >> j) & 1) === 0); // true=above, false=below
      const parts = subset.map((p, j) => `${TF_DISPLAY[p]} ${signs[j] ? 'above' : 'below'}`);
      cat.push({
        id: `combo.${subset.join('+')}.${mask.toString(2).padStart(k, '0')}`,
        label: `Reclaim + ${parts.join(' & ')} EMA20`,
        type: k === 2 ? 'pair' : k === 3 ? 'triple' : 'quad',
        partners: [...subset],
        kind: 'bool',
        fn: (c) => subset.every((p, j) => (signs[j] ? c[p]?.closeAbove : c[p]?.closeBelow) === true),
        signPattern: parts.join(','),
      });
    }
  }
  // Cross-timeframe position × slope mixed pairs: X above/below & Y rising/falling, X≠Y
  for (const px of P) for (const py of P) {
    if (px === py) continue;
    for (const dir of ['rising', 'falling']) {
      for (const pos of [true, false]) {
        cat.push({
          id: `mixed.${px}.${pos ? 'above' : 'below'}.${py}.${dir}`,
          label: `Reclaim + ${TF_DISPLAY[px]} ${pos ? 'above' : 'below'} EMA20 & ${TF_DISPLAY[py]} EMA20 ${dir}`,
          type: 'mixed',
          partners: [px, py],
          kind: 'bool',
          fn: (c) => ((pos ? c[px]?.closeAbove : c[px]?.closeBelow) === true) && (c[py]?.[dir] === true),
        });
      }
    }
  }
  return cat;
}

// ── Verdicts (mirror of the base engine's classifier, family-parameterised) ──
import { chronologicalSplit } from './research.js';

function classifyMtfFinding(r, isFailureOutcome) {
  const trQ = r.train.q ?? 1, trU = r.train.uplift ?? 0;
  const vaSign = Math.sign(r.validation.uplift ?? 0), teSign = Math.sign(r.test.uplift ?? 0);
  const trainSign = Math.sign(trU);
  const vaOk = r.validation.uplift == null ? null : vaSign === 0 ? null : vaSign === trainSign;
  const teOk = r.test.uplift == null ? null : teSign === 0 ? null : teSign === trainSign;
  const teP = r.test.p ?? 1;
  const MIN_EFFECT = 0.03;
  if (isFailureOutcome) {
    if (trQ < 0.05 && Math.abs(trU) >= MIN_EFFECT && vaOk !== false && teOk !== false) return 'failure';
    return 'unreliable';
  }
  if (trU < 0) {
    if (trQ < 0.05 && Math.abs(trU) >= MIN_EFFECT && vaOk === true && teOk === true) return 'failure';
    if (trQ < 0.05 && vaOk === false && teOk === false) return 'unreliable';
    return 'weak';
  }
  if (trQ < 0.05) {
    if (vaOk === true && teOk === true) return teP < 0.1 ? 'strong' : 'promising';
    if (vaOk === true && teOk !== false) return 'promising';
    if (vaOk === false && teOk === false) return 'unreliable';
    if (vaOk === false || teOk === false) return 'weak';
    return 'promising';
  }
  if (trQ < 0.1 && vaOk === true) return 'weak';
  return 'unreliable';
}

function overfitFlag(trainUplift, testUplift) {
  if (!Number.isFinite(trainUplift) || !Number.isFinite(testUplift)) return { overfit: false, overfitGap: null };
  const gap = trainUplift - testUplift;
  const overfit = Math.abs(trainUplift) > 0.05 && gap > 0.15 && Math.sign(testUplift) !== Math.sign(trainUplift);
  return { overfit, overfitGap: gap };
}

const ctxVal = (r, partner, key) => r.mtfCtx?.[partner]?.[key];

function buildPreds(cond, train) {
  if (cond.kind === 'bool') return (r) => cond.fn(r.mtfCtx ?? {});
  // numeric: train median split (same convention as the base feature discovery)
  const vals = train.map(r => ctxVal(r, cond.partner, cond.numKey)).filter(Number.isFinite);
  if (vals.length < (30 * 2)) return null;
  const med = median(vals);
  return (r) => { const v = ctxVal(r, cond.partner, cond.numKey); return Number.isFinite(v) && v >= med; };
}

function familyStats(records, pred, fn) {
  const P = rateFor(records, pred, fn), A = rateFor(records, (r) => !pred(r), fn);
  if (P.n < MIN_BUCKET_TRAIN || A.n < MIN_BUCKET_TRAIN) return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: null, p: null, q: null, insufficient: true };
  const t = twoProportionZTest(P.hit, P.n, A.hit, A.n);
  return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: t.diff, z: t.z, p: t.p, q: null, insufficient: false };
}

const fmtPf = (x) => (x === Infinity ? '∞' : Number.isFinite(x) ? x.toFixed(2) : '');
const pctF = (x, dp = 1) => (Number.isFinite(x) ? (x * 100).toFixed(dp) : '');
const numF = (x, dp = 2) => (Number.isFinite(x) ? x.toFixed(dp) : '');
const intF = (x) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '0');
const ppF = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}` : '');

const VERDICT_ORDER = { failure: 0, unreliable: 1, weak: 2, promising: 3, strong: 4 };

// ── Main entry ───────────────────────────────────────────────────────────────
export async function runMtfResearch(framesByTfRaw, params = {}, onProgress = null) {
  const t0 = Date.now();
  const feeRate = params.feeRate ?? 0.00045, slippage = params.slippage ?? 0.0002;
  const dataNote = params.dataNote ?? null;
  const minTrain = params.minBucketTrain ?? MIN_BUCKET_TRAIN;
  const minTest = params.minBucketTest ?? MIN_BUCKET_TEST;
  const minValid = params.minBucketValid ?? MIN_BUCKET_VALID;
  const yieldTick = () => new Promise(r => setTimeout(r, 0));

  const { frames, coverage, baseTf } = resolveFrames(framesByTfRaw);
  const perSignalTf = {};
  const allRows = [];
  const regimeRows = [];
  const winnersRows = [], losersRows = [];

  for (const sigTf of TF_ORDER) {
    if (!frames[sigTf]) { perSignalTf[sigTf] = { status: 'missing', note: `no ${TF_DISPLAY[sigTf]} coverage — cannot test` }; continue; }
    onProgress?.({ phase: 'signals', tf: sigTf, label: TF_DISPLAY[sigTf] });
    const records = buildSignalRecordsForTf(sigTf, frames, { feeRate, slippage });
    onProgress?.({ phase: 'signals-done', tf: sigTf, records: records.length });
    if (records.length < 60) {
      perSignalTf[sigTf] = { status: 'insufficient', records: records.length, note: `only ${records.length} BASE signals on ${TF_DISPLAY[sigTf]} — need ≥60 to test combinations`, coverage };
      await yieldTick();
      continue;
    }
    const { train, validation, test } = chronologicalSplit(records);
    const baselineAll = evaluateRecords(records);
    const baselineTest = evaluateRecords(test);
    const baselineTrain = evaluateRecords(train);

    const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
    const catalog = buildConditionCatalog(sigTf, partners);
    onProgress?.({ phase: 'evaluate', tf: sigTf, conditions: catalog.length, records: records.length });

    const fnWin2R = winFamilyFn(1), fnFailure = stopBefore1RFn();
    const rows = [];
    for (let ci = 0; ci < catalog.length; ci++) {
      const cond = catalog[ci];
      const pred = buildPreds(cond, train);
      const base = { tf: sigTf, id: cond.id, label: cond.label, type: cond.type, partners: cond.partners.join('|'), signPattern: cond.signPattern ?? '' };
      if (!pred) { rows.push({ ...base, verdict: 'insufficient', note: 'numeric split impossible on train' }); continue; }
      const trW = familyStats(train, pred, fnWin2R);
      const vaW = familyStatsValidation(validation, pred, fnWin2R, minValid);
      const teW = familyStatsValidation(test, pred, fnWin2R, minTest);
      const trF = familyStats(train, pred, fnFailure);
      const vaF = familyStatsValidation(validation, pred, fnFailure, minValid);
      const teF = familyStatsValidation(test, pred, fnFailure, minTest);
      const trSub = train.filter(pred), vaSub = validation.filter(pred), teSub = test.filter(pred), allSub = records.filter(pred);
      const teMetrics = evaluateRecords(teSub);
      const allMetrics = evaluateRecords(allSub);
      const trMet = evaluateRecords(trSub);
      const vaMet = evaluateRecords(vaSub);
      rows.push({
        ...base,
        kind: cond.kind,
        nTrain: trW.nPres + trW.nAbs, nValidation: (vaW.nPres ?? 0) + (vaW.nAbs ?? 0), nTest: (teW.nPres ?? 0) + (teW.nAbs ?? 0),
        nCondTrain: trW.nPres, nCondValid: vaW.nPres, nCondTest: teW.nPres,
        trainRate: trW.ratePres, trainRateComplement: trW.rateAbs, trainUplift: trW.uplift, trainP: trW.p,
        validRate: vaW.ratePres, validUplift: vaW.uplift, validP: vaW.p,
        testRate: teW.ratePres, testRateComplement: teW.rateAbs, testUplift: teW.uplift, testP: teW.p,
        stopTrainUplift: trF.uplift, stopTrainP: trF.p, stopValidUplift: vaF.uplift, stopTestUplift: teF.uplift, stopTestP: teF.p,
        metricsAll: allMetrics, metricsTest: teMetrics, metricsTrain: trMet, metricsValid: vaMet,
        _trainObj: trW, _validObj: vaW, _testObj: teW, _trF: trF, _vaF: vaF, _teF: teF,
        pred,
      });
      if (ci % 60 === 59) await yieldTick();
    }
    // BH FDR per family (win2R pool, failure pool), per signal timeframe
    const winPool = rows.filter(r => Number.isFinite(r.trainP));
    const qWin = benjaminiHochberg(winPool.map(r => r.trainP));
    winPool.forEach((r, i) => { r.trainQ = qWin[i]; });
    const failPool = rows.filter(r => Number.isFinite(r.stopTrainP));
    const qFail = benjaminiHochberg(failPool.map(r => r.stopTrainP));
    failPool.forEach((r, i) => { r.stopTrainQ = qFail[i]; });
    for (const r of rows) {
      if (!r._trainObj || r._trainObj.insufficient) { r.verdict = 'insufficient'; continue; }
      const mk = (tr2, va2, te2, sw) => ({ train: { uplift: tr2.uplift, q: r.trainQ }, validation: { uplift: va2.uplift }, test: { uplift: te2.uplift, p: te2.p } });
      const rWin = mk(r._trainObj, r._validObj, r._testObj);
      const rFail = { train: { uplift: r._trF.uplift, q: r.stopTrainQ ?? 1 }, validation: { uplift: r._vaF.uplift }, test: { uplift: r._teF.uplift, p: r._teF.p } };
      const vWin = classifyMtfFinding(rWin, false);
      const vFail = classifyMtfFinding(rFail, true);
      const { overfit, overfitGap } = overfitFlag(r.trainUplift, r.testUplift);
      r.overfit = overfit; r.overfitGap = overfitGap;
      r.verdictWin2R = vWin; r.verdictFailure = vFail;
      r.verdict = vFail === 'failure' ? 'failure' : vWin;
      delete r._trainObj; delete r._validObj; delete r._testObj; delete r._trF; delete r._vaF; delete r._teF;
    }
    // Regime analysis for every condition with non-trivial test n
    for (const r of rows) {
      if (!Number.isFinite(r.nCondTest) || r.nCondTest < 40 || !r.pred) continue;
      for (const reg of ['bull', 'bear', 'sideways']) {
        const sub = test.filter(t => (t.features?.regime ?? 'unknown') === reg && r.pred(t));
        const m = evaluateRecords(sub);
        regimeRows.push({ tf: sigTf, id: r.id, label: r.label, regime: reg, n: m.n, win1R: m.win1R, win2R: m.win2R, win3R: m.win3R, exp2R: m.exp2R, stopBefore1R: m.stopBefore1R, avgMfeR: m.avgMfeR, avgMaeR: m.avgMaeR });
      }
    }
    // Best rule per signal TF: validated & positive test expectancy, else none
    const qualifiers = rows.filter(r => (r.verdict === 'strong' || r.verdict === 'promising') && Number.isFinite(r.metricsTest?.exp2R) && r.metricsTest.exp2R > 0 && r.nCondTest >= minTest);
    qualifiers.sort((a, b) => (b.metricsTest.exp2R ?? -Infinity) - (a.metricsTest.exp2R ?? -Infinity));
    const best = qualifiers[0] ?? null;
    // Fallback for the winners/losers files: best test expectancy with enough n (flagged unvalidated)
    const byExpectancy = rows.filter(r => Number.isFinite(r.metricsTest?.exp2R) && r.nCondTest >= Math.max(minTest, 25)).sort((a, b) => b.metricsTest.exp2R - a.metricsTest.exp2R);
    const chosen = best ?? byExpectancy[0] ?? null;
    perSignalTf[sigTf] = {
      status: 'done',
      chosenConditionId: chosen?.id ?? null, chosenLabel: chosen?.label ?? null, chosenValidated: !!best,
    };

    Object.assign(perSignalTf[sigTf], {
      records: records.length,
      splits: { train: train.length, validation: validation.length, test: test.length },
      baseline: { all: baselineAll, train: baselineTrain, test: baselineTest },
      conditionsTested: catalog.length,
      validConditions: rows.filter(r => r.verdict === 'strong' || r.verdict === 'promising').length,
      failureCharacteristics: rows.filter(r => r.verdict === 'failure').length,
      bestRule: best ? { id: best.id, label: best.label, type: best.type, partners: best.partners, nTest: best.nCondTest, exp2RTest: best.metricsTest.exp2R, win2RTest: best.metricsTest.win2R, verdict: best.verdict, q: best.trainQ } : null,
      chosenForSignals: chosen ? { id: chosen.id, label: chosen.label, validated: !!best, exp2RTest: chosen.metricsTest.exp2R } : null,
    });
    if (chosen?.pred) {
      for (const r of records) {
        if (!chosen.pred(r)) continue;
        const baseRow = signalMtfRow(r, sigTf, chosen, !!best, feeRate, slippage);
        if (r.outcome?.resolution?.[1] === 'win') winnersRows.push(baseRow);
        else if (r.outcome?.resolution?.[0] === 'loss') losersRows.push(baseRow);
      }
    }
    // strip functions before the rows are exported
    for (const r of rows) delete r.pred;
    allRows.push(...rows);
    onProgress?.({ phase: 'tf-done', tf: sigTf, rows: rows.length });
    await yieldTick();
  }

  const runtimeMs = Date.now() - t0;
  // Final comparison (spec §11)
  const tfComparison = TF_ORDER.filter(tf => perSignalTf[tf]?.status === 'done').map(tf => {
    const reps = allRows.filter(r => r.tf === tf);
    const byType = (type) => reps.filter(r => r.type === type && Number.isFinite(r.metricsTest?.exp2R) && r.nCondTest >= 12).sort((a, b) => b.metricsTest.exp2R - a.metricsTest.exp2R)[0] ?? null;
    const bestAny = reps.filter(r => Number.isFinite(r.metricsTest?.exp2R) && r.nCondTest >= 12).sort((a, b) => b.metricsTest.exp2R - a.metricsTest.exp2R)[0] ?? null;
    const base = perSignalTf[tf].baseline.test;
    const bestSingle = byType('single'), bestPair = byType('pair'), bestTriple = byType('triple'), bestQuad = byType('quad'), bestMixed = byType('mixed');
    const bestRule = perSignalTf[tf].bestRule;
    const bestForTable = bestRule ? reps.find(r => r.id === bestRule.id) : null;
    return {
      tf, display: TF_DISPLAY[tf], signals: perSignalTf[tf].records,
      baselineExp1R_Test: base.exp1R, baselineExp2R_Test: base.exp2R, baselineWin2R_Test: base.win2R,
      bestSingle: bestSingle ? `${bestSingle.label} ⇒ ${numF(bestSingle.metricsTest.exp2R)}R test` : '—',
      bestPair: bestPair ? `${bestPair.label} ⇒ ${numF(bestPair.metricsTest.exp2R)}R test` : '—',
      bestTriple: bestTriple ? `${bestTriple.label} ⇒ ${numF(bestTriple.metricsTest.exp2R)}R test` : '—',
      bestQuad: bestQuad ? `${bestQuad.label} ⇒ ${numF(bestQuad.metricsTest.exp2R)}R test` : '—',
      bestMixed: bestMixed ? `${bestMixed.label} ⇒ ${numF(bestMixed.metricsTest.exp2R)}R test` : '—',
      bestAnyLabel: bestAny?.label ?? '—', bestAnyExp2RTest: bestAny?.metricsTest?.exp2R ?? null,
      mtfExp2R_Test: bestRule?.exp2RTest ?? bestAny?.metricsTest?.exp2R ?? null,
      improvementExp2R_pp: Number.isFinite(bestRule?.exp2RTest) && Number.isFinite(base.exp2R) ? (bestRule.exp2RTest - base.exp2R) * 100 : (Number.isFinite(bestAny?.metricsTest?.exp2R) && Number.isFinite(base.exp2R) ? (bestAny.metricsTest.exp2R - base.exp2R) * 100 : null),
      bestRuleLabel: bestRule?.label ?? (perSignalTf[tf].bestRule ? perSignalTf[tf].bestRule.label : null),
      validated: !!bestRule,
    };
  });

  return {
    summary: buildSummaryJson({ t0, runtimeMs, coverage, baseTf, feeRate, slippage, perSignalTf, tfComparison, allRows, dataNote }),
    rows: allRows,
    regimeRows,
    winnersRows, losersRows,
    tfComparison,
    perSignalTf,
    coverage,
    baseTf,
    params: { feeRate, slippage },
    generatedAt: new Date().toISOString(),
  };
}

function familyStatsValidation(records, pred, fn, minSample = MIN_BUCKET_VALID) {
  const P = rateFor(records, pred, fn), A = rateFor(records, (r) => !pred(r), fn);
  if (P.n < minSample || A.n < minSample) return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: null, p: null, insufficient: true };
  const t = twoProportionZTest(P.hit, P.n, A.hit, A.n);
  return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: t.diff, z: t.z, p: t.p, insufficient: false };
}

function signalMtfRow(r, tf, cond, validated, feeRate, slippage) {
  const o = r.outcome;
  const tfDisp = TF_DISPLAY[tf];
  return {
    signal_tf: tfDisp,
    time_iso: r.iso, unix_ms: r.time,
    open: r.open, high: r.high, low: r.low, close: r.close,
    ema20: numF(r.ema20, 2),
    entry_next_open: numF(o.entry, 2), stop_signal_low: numF(o.stop, 2),
    risk_price: numF(o.risk, 2), risk_pct: numF(o.riskPct, 4),
    target_1R: numF(o.targets[0], 2), 'target_1.5R': numF(o.entry + 1.5 * o.risk, 2), target_2R: numF(o.targets[1], 2), target_3R: numF(o.targets[2], 2),
    resolution_1R: o.resolution[0], 'resolution_1.5R': o.resolutionHalf ?? '', resolution_2R: o.resolution[1], resolution_3R: o.resolution[2],
    MFE_R: numF(o.mfeR, 3), MAE_R: numF(o.maeR, 3),
    bars_to_stop: o.barsToStop ?? '', regime: r.features?.regime ?? '',
    condition_id: cond.id, condition_label: cond.label, condition_validated: validated ? 'yes' : 'no — best available, NOT validated',
    mtf_context: Object.entries(r.mtfCtx ?? {}).map(([p, c]) => c ? `${TF_DISPLAY[p]}:${c.closeAbove ? 'above' : 'below'}` : `${TF_DISPLAY[p]}:n/a`).join(' '),
  };
}

function buildSummaryJson({ t0, runtimeMs, coverage, baseTf, feeRate, slippage, perSignalTf, tfComparison, allRows, dataNote }) {
  const verdictCounts = {};
  for (const r of allRows) verdictCounts[r.verdict ?? 'insufficient'] = (verdictCounts[r.verdict ?? 'insufficient'] ?? 0) + 1;
  return {
    engine: 'ema20-reclaim-mtf-1.0 (additive)',
    generatedAt: new Date().toISOString(),
    runtimeMs,
    dataNote,
    params: { feeRate, slippage, accounting: 'exclude', split: [0.6, 0.2, 0.2], minBucketTrain: MIN_BUCKET_TRAIN, minBucketValid: MIN_BUCKET_VALID, minBucketTest: MIN_BUCKET_TEST },
    noLookahead: 'partner candles used only if COMPLETE at signal close (open+interval ≤ signal close); EMAs chronological; 60/20/20 chronological split',
    dataCoverage: coverage,
    baseTimeframe: TF_DISPLAY[baseTf] ?? baseTf,
    verdictTotals: verdictCounts,
    perSignalTimeframe: Object.fromEntries(Object.entries(perSignalTf).map(([tf, x]) => [tf, {
      status: x.status, records: x.records ?? null, splits: x.splits ?? null,
      baseline: x.baseline ? {
        test: x.baseline.test, all: x.baseline.all,
      } : null,
      conditionsTested: x.conditionsTested ?? null,
      validatedConditions: x.validConditions ?? null,
      failureCharacteristics: x.failureCharacteristics ?? null,
      bestRule: x.bestRule ?? null,
    }])),
    timeframeComparison: tfComparison,
    notes: [
      'Baseline BASE reclaim definition locked — entry = next open, stop = signal low, targets 1R..5R, taker fee + slippage both sides, ambiguous bars never wins.',
      'All expectancy figures are net of fees. Negative values mean the trading rule loses money after costs.',
      'FDR: Benjamini–Hochberg within (signal timeframe × outcome family). Verdicts compare against complementary bucket, never assumed-good.',
      '1D sample is small (few signals); most 1D conditions will read insufficient — that is honest, not a bug.',
      'Derived higher frames are UTC-aligned resamples of the smallest provided frame (identical to native Binance klines for aligned buckets).',
    ],
  };
}
