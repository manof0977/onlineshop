// engine/data.js — candle model, validation, normalization
// Candle shape: { t: openTimeMs, o, h, l, c, v }  (t ascending, ms epoch)

export const INTERVAL_MS = {
  '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000,
  '30m': 1_800_000, '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '1d': 86_400_000,
};

// Timeframes offered in the terminal UI (USDⓈ-M perpetual, UTC-aligned)
export const TIMEFRAMES = ['15m', '30m', '1h', '4h', '1d'];
export const TF_DISPLAY = { '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1D' };
export const tfDisplay = (tf) => TF_DISPLAY[tf] ?? String(tf ?? '15m');

// Higher-timeframe context frames per base interval (minutes, UTC-aligned).
// HTF features are evaluated only on buckets CLOSED at the base signal close.
export const HTF_MINUTES = {
  '15m': [60, 240],   // 1H / 4H
  '30m': [60, 240],   // 1H / 4H
  '1h': [240, 1440],  // 4H / 1D
  '4h': [1440, 10080],// 1D / 1W (weekly bucket anchored to epoch)
  '1d': [10080],      // 1W
};
export function htfMinutesFor(interval) { return HTF_MINUTES[interval] ?? [60, 240]; }
export function htfLabel(mins) {
  if (mins % 10080 === 0) return `${mins / 10080}W`;
  if (mins % 1440 === 0) return `${mins / 1440}D`;
  if (mins % 60 === 0) return `${mins / 60}H`;
  return `${mins}m`;
}

export function validateCandles(candles, interval = '15m') {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(candles) || candles.length === 0) {
    return { ok: false, errors: ['No candles provided'], warnings, clean: [] };
  }
  // Sort ascending by time, drop exact duplicates
  const sorted = candles.slice().sort((a, b) => a.t - b.t);
  const clean = [];
  let dupes = 0;
  let lastT = -Infinity;
  for (const c of sorted) {
    if (c.t === lastT) { dupes++; continue; }
    lastT = c.t;
    clean.push(c);
  }
  if (dupes > 0) warnings.push(`Dropped ${dupes} duplicate timestamp(s)`);

  // Field-level validation
  let fixed = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    const o = +c.o, h = +c.h, l = +c.l, cl = +c.c, v = +c.v;
    if (![o, h, l, cl, v].every(Number.isFinite)) {
      errors.push(`Candle #${i} at ${new Date(c.t).toISOString()}: non-numeric OHLCV — excluded`);
      continue;
    }
    if (o <= 0 || cl <= 0) {
      errors.push(`Candle #${i} at ${new Date(c.t).toISOString()}: non-positive price — excluded`);
      continue;
    }
    const maxOc = Math.max(o, cl), minOc = Math.min(o, cl);
    let H = h, L = l;
    // Repair minor float inconsistencies: high must be >= max(o,c), low <= min(o,c)
    if (H < maxOc) { H = maxOc; fixed++; }
    if (L > minOc) { L = minOc; fixed++; }
    if (H < L) {
      errors.push(`Candle #${i} at ${new Date(c.t).toISOString()}: high < low — excluded`);
      continue;
    }
    out.push({ t: c.t, o, h: H, l: L, c: cl, v: Math.max(v, 0) });
  }
  if (fixed > 0) warnings.push(`Repaired ${fixed} minor high/low vs open/close inconsistency(ies)`);

  // Gap detection against expected interval
  const step = INTERVAL_MS[interval];
  if (step && out.length > 1) {
    let gaps = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i].t - out[i - 1].t !== step) gaps++;
    }
    if (gaps > 0) warnings.push(`${gaps} timestamp gap(s) detected vs ${interval} grid (Binance maintenance or missing history)`);
  }
  return { ok: errors.length === 0 || out.length > 50, errors, warnings, clean: out };
}

export function parseBinanceKlines(klines) {
  // Binance kline array format: [openTime, open, high, low, close, volume, closeTime, ...]
  return klines.map(k => ({
    t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5],
  }));
}

// Binance CSV export format (data.binance.vision):
// open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore
// open_time may be in ms or us — auto-detect. With or without header.
export function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return [];
  const rows = lines.map(l => l.split(','));
  const first = rows[0].map(s => s.trim().toLowerCase());
  const hasHeader = first.some(s => s === 'open_time' || s === 'open' || s === 'time' || s === 'date');
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const candles = [];
  for (const r of dataRows) {
    if (r.length < 6) continue;
    let t = +r[0];
    if (!Number.isFinite(t)) {
      const parsed = Date.parse(r[0]);
      if (!Number.isFinite(parsed)) continue;
      t = parsed;
    } else if (t > 1e15) {
      t = Math.floor(t / 1000); // microseconds → ms
    } else if (t < 1e12) {
      t = t * 1000; // seconds → ms
    }
    const o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5];
    if (![o, h, l, c, v].every(Number.isFinite)) continue;
    candles.push({ t, o, h, l, c, v });
  }
  return candles;
}

export function parseJsonCandles(json) {
  const arr = typeof json === 'string' ? JSON.parse(json) : json;
  const list = Array.isArray(arr) ? arr : (arr.candles || arr.data || arr.klines || []);
  // Accept array-of-objects {t/time/openTime, o/open, h/high, l/low, c/close, v/volume} or kline arrays
  return list.map(row => {
    if (Array.isArray(row)) return parseBinanceKlines([row])[0];
    const t = +(row.t ?? row.time ?? row.openTime ?? row.open_time ?? Date.parse(row.date || row.timestamp));
    const o = +(row.o ?? row.open), h = +(row.h ?? row.high), l = +(row.l ?? row.low), c = +(row.c ?? row.close), v = +(row.v ?? row.volume ?? 0);
    return { t, o, h, l, c, v };
  }).filter(c => [c.t, c.o, c.h, c.l, c.c].every(Number.isFinite));
}

// Resample base candles to a higher timeframe (aligned to UTC)
export function resampleToPeriod(candles, minutes) {
  const step = minutes * 60_000;
  const out = [];
  let cur = null;
  for (const c of candles) {
    const bucket = Math.floor(c.t / step) * step;
    if (!cur || cur.t !== bucket) {
      if (cur) out.push(cur);
      cur = { t: bucket, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v };
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
      cur.v += c.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function toCsvRow(values) {
  return values.map(v => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',');
}

export function toCsv(headers, rows) {
  return [toCsvRow(headers), ...rows.map(toCsvRow)].join('\n');
}
