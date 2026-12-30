// engine/indicators.js — deterministic indicator math (SMA-seeded EMA, Wilder RMA family)
// All functions return arrays aligned with input length; warmup slots are NaN.

export function sma(values, period) {
  const out = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period; // seed with SMA of first `period` values
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// Wilder's RMA (used for ATR / ADX smoothing)
export function rma(values, period) {
  const out = new Array(values.length).fill(NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 1 / period;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function stdev(values, period) {
  const out = new Array(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let m = 0;
    for (let j = i - period + 1; j <= i; j++) m += values[j];
    m /= period;
    let acc = 0;
    for (let j = i - period + 1; j <= i; j++) { const d = values[j] - m; acc += d * d; }
    out[i] = Math.sqrt(acc / period); // population stdev, standard for Bollinger
  }
  return out;
}

export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(NaN);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    avgGain = (avgGain * (period - 1) + g) / period; // Wilder smoothing
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(closes, fast = 12, slow = 26, signalP = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const macdLine = closes.map((_, i) => (Number.isFinite(ef[i]) && Number.isFinite(es[i])) ? ef[i] - es[i] : NaN);
  // Signal = EMA9 of macd line (seeded from first valid 9 macd values)
  const firstValid = macdLine.findIndex(Number.isFinite);
  const signal = new Array(closes.length).fill(NaN);
  if (firstValid >= 0) {
    const seedStart = firstValid;
    if (macdLine.length - seedStart >= signalP) {
      let sum = 0;
      for (let i = seedStart; i < seedStart + signalP; i++) sum += macdLine[i];
      let prev = sum / signalP;
      signal[seedStart + signalP - 1] = prev;
      const k = 2 / (signalP + 1);
      for (let i = seedStart + signalP; i < macdLine.length; i++) {
        prev = macdLine[i] * k + prev * (1 - k);
        signal[i] = prev;
      }
    }
  }
  const histogram = macdLine.map((m, i) => (Number.isFinite(m) && Number.isFinite(signal[i])) ? m - signal[i] : NaN);
  return { macdLine, signal, histogram };
}

export function atr(candles, period = 14) {
  const n = candles.length;
  const tr = new Array(n).fill(NaN);
  tr[0] = candles[0].h - candles[0].l;
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c)
    );
  }
  return rma(tr, period);
}

export function bollinger(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const sd = stdev(closes, period);
  const upper = closes.map((_, i) => Number.isFinite(mid[i]) ? mid[i] + mult * sd[i] : NaN);
  const lower = closes.map((_, i) => Number.isFinite(mid[i]) ? mid[i] - mult * sd[i] : NaN);
  const widthPct = closes.map((_, i) => (Number.isFinite(mid[i]) && mid[i] !== 0) ? ((upper[i] - lower[i]) / mid[i]) * 100 : NaN);
  return { mid, upper, lower, widthPct };
}

export function adx(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(NaN);
  if (n < period * 2 + 1) return out;
  const plusDM = new Array(n).fill(0), minusDM = new Array(n).fill(0), tr = new Array(n).fill(0);
  tr[0] = candles[0].h - candles[0].l;
  for (let i = 1; i < n; i++) {
    const upMove = candles[i].h - candles[i - 1].h;
    const downMove = candles[i - 1].l - candles[i].l;
    plusDM[i] = (upMove > downMove && upMove > 0) ? upMove : 0;
    minusDM[i] = (downMove > upMove && downMove > 0) ? downMove : 0;
    tr[i] = Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c));
  }
  const atrS = rma(tr, period);
  const plusS = rma(plusDM, period);
  const minusS = rma(minusDM, period);
  const dx = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(atrS[i]) || atrS[i] === 0) continue;
    const plusDI = 100 * plusS[i] / atrS[i];
    const minusDI = 100 * minusS[i] / atrS[i];
    const sum = plusDI + minusDI;
    dx[i] = sum === 0 ? 0 : 100 * Math.abs(plusDI - minusDI) / sum;
  }
  // ADX = Wilder-smoothed DX over first period valid DX values
  const firstValid = dx.findIndex(Number.isFinite);
  if (firstValid < 0 || n - firstValid < period) return out;
  let sum = 0;
  for (let i = firstValid; i < firstValid + period; i++) sum += dx[i];
  let prev = sum / period;
  out[firstValid + period - 1] = prev;
  for (let i = firstValid + period; i < n; i++) {
    prev = (prev * (period - 1) + dx[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function donchian(candles, period = 20) {
  const n = candles.length;
  const upper = new Array(n).fill(NaN), lower = new Array(n).fill(NaN);
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].h > hh) hh = candles[j].h;
      if (candles[j].l < ll) ll = candles[j].l;
    }
    upper[i] = hh; lower[i] = ll;
  }
  return { upper, lower };
}

export function rollingHigh(candles, period, endIdxInclusive) {
  let hh = -Infinity;
  for (let j = Math.max(0, endIdxInclusive - period + 1); j <= endIdxInclusive; j++) if (candles[j].h > hh) hh = candles[j].h;
  return hh;
}

export function rollingLow(candles, period, endIdxInclusive) {
  let ll = Infinity;
  for (let j = Math.max(0, endIdxInclusive - period + 1); j <= endIdxInclusive; j++) if (candles[j].l < ll) ll = candles[j].l;
  return ll;
}

export function rollingAvg(values, period, endIdxInclusiveExclusiveEnd) {
  const end = endIdxInclusiveExclusiveEnd; // average of values[end-period .. end-1]
  let sum = 0, cnt = 0;
  for (let j = Math.max(0, end - period); j < end; j++) { sum += values[j]; cnt++; }
  return cnt ? sum / cnt : NaN;
}

// Full indicator bundle, computed once over the whole series
export function computeIndicators(candles) {
  const closes = candles.map(c => c.c);
  const volumes = candles.map(c => c.v);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const { macdLine, signal: macdSignal, histogram: macdHist } = macd(closes, 12, 26, 9);
  const atr14 = atr(candles, 14);
  const bb = bollinger(closes, 20, 2);
  const adx14 = adx(candles, 14);
  const don = donchian(candles, 20);
  const volSma5 = sma(volumes, 5), volSma10 = sma(volumes, 10), volSma20 = sma(volumes, 20);
  return { closes, volumes, ema20, ema50, ema200, rsi14, macdLine, macdSignal, macdHist, atr14, bb, adx14, don, volSma5, volSma10, volSma20 };
}
