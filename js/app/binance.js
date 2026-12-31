// app/binance.js — Binance USDⓈ-M Perpetual public market data (no API key required)
// fapi.binance.com exposes CORS-enabled endpoints; everything is fetched client-side from the user's browser.
// No data leaves the machine except requests to Binance.

const FAPI = 'https://fapi.binance.com';
const VISION_BASE = 'https://data.binance.vision';
const VISION_NOTE = 'https://data.binance.vision';
import { parseCsv, INTERVAL_MS, tfDisplay } from '../engine/data.js';
import { readZipArrayBuffer } from './unzip.js';

export const SYMBOL = 'BTCUSDT';
const FULL_HISTORY_START = Date.UTC(2019, 8, 8); // BTCUSDT USDⓈ-M perpetual launch era (Sep 2019)

async function fetchJson(url, { retries = 4, timeoutMs = 15000 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429 || res.status === 418) { // rate limited / banned
        const wait = Math.min(8000, 800 * 2 ** attempt);
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastErr ?? new Error('fetch failed');
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Page through klines from startTime to now (or endTime). ~1500 candles per call.
export async function fetchFullHistory({ interval = '15m', onProgress, signal, maxCandles = null, startTime = null } = {}) {
  const step = INTERVAL_MS[interval] ?? INTERVAL_MS['15m'];
  const start = startTime ?? FULL_HISTORY_START;
  let cursor = start;
  const out = [];
  const now = Date.now();
  const totalEst = Math.floor((now - start) / step);
  while (cursor < now) {
    if (signal?.aborted) throw new DOMException('Aborted by user', 'AbortError');
    const url = `${FAPI}/fapi/v1/klines?symbol=${SYMBOL}&interval=${interval}&startTime=${cursor}&limit=1500`;
    const batch = await fetchJson(url);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const k of batch) {
      out.push({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] });
    }
    const lastOpenTime = +batch[batch.length - 1][0];
    onProgress?.({ fetched: out.length, totalEst, cursor, lastTime: lastOpenTime });
    if (maxCandles && out.length >= maxCandles) break;
    if (batch.length < 1500) break; // reached the present
    cursor = lastOpenTime + INTERVAL_MS;
    await sleep(120); // gentle on rate limits
  }
  return out;
}

// Single lightweight call used by the live scanner (last N klines)
export async function fetchRecentKlines(limit = 3, interval = '15m') {
  const url = `${FAPI}/fapi/v1/klines?symbol=${SYMBOL}&interval=${interval}&limit=${limit}`;
  const batch = await fetchJson(url, { retries: 3 });
  return batch.map(k => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], closeTime: +k[6], isFinal: +k[6] < Date.now() }));
}

export async function fetchPremiumIndex() {
  return fetchJson(`${FAPI}/fapi/v1/premiumIndex?symbol=${SYMBOL}`, { retries: 3 });
}
export async function fetch24hrTicker() {
  return fetchJson(`${FAPI}/fapi/v1/ticker/24hr?symbol=${SYMBOL}`, { retries: 3 });
}
export async function ping() {
  try {
    const r = await fetch(`${FAPI}/fapi/v1/ping`, { method: 'GET' });
    return r.ok;
  } catch { return false; }
}

// ── In-app bulk download from Binance's public archive ─────────────────────
// Downloads monthly BTCUSDT kline ZIPs straight into the app (no API key), for one interval.
// Uses a different Binance-operated host than the fapi REST API, which is the
// correct path when the API is geo-blocked. Falls back to clear instructions
// if the archive host is also unreachable from the user's network.

export function monthlyKlineUrl(symbol, interval, year, month) {
  const mm = String(month).padStart(2, '0');
  return `${VISION_BASE}/data/futures/um/monthly/klines/${symbol}/${interval}/${symbol}-${interval}-${year}-${mm}.zip`;
}

export function listArchiveMonths(sinceUtc = { y: 2019, m: 9 }) {
  const months = [];
  const now = new Date();
  let y = sinceUtc.y, m = sinceUtc.m;
  while (y < now.getUTCFullYear() || (y === now.getUTCFullYear() && m <= now.getUTCMonth() + 1)) {
    months.push([y, m]);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return months;
}

export async function fetchVisionArchive({ symbol = 'BTCUSDT', interval = '15m', onProgress, signal, delayMs = 60 } = {}) {
  const months = listArchiveMonths();
  const candles = [];
  const errors = [];
  let ok = 0, skipped = 0;
  for (let i = 0; i < months.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted by user', 'AbortError');
    const [y, m] = months[i];
    const tag = `${y}-${String(m).padStart(2, '0')}`;
    onProgress?.({ done: i, total: months.length, month: tag, phase: 'fetching' });
    try {
      const res = await fetch(monthlyKlineUrl(symbol, interval, y, m));
      if (res.status === 404) { skipped++; continue; } // month not published (pre-listing / current)
      if (!res.ok) { errors.push({ month: tag, error: `HTTP ${res.status}` }); continue; }
      const buf = await res.arrayBuffer();
      const csvs = await readZipArrayBuffer(buf);
      for (const c of csvs) candles.push(...parseCsv(c.text));
      ok++;
    } catch (e) {
      errors.push({ month: tag, error: e?.message || String(e) });
    }
    onProgress?.({ done: i + 1, total: months.length, month: tag, phase: 'done' });
    await sleep(delayMs);
  }
  if (candles.length === 0) {
    const first = errors[0]?.error ?? 'network error';
    throw new Error(`Binance archive returned no data (${errors.length} month(s) failed, e.g. "${first}"). Your network may block data.binance.vision too — download the ZIPs manually in a browser and use Import instead.`);
  }
  return { candles, errors, okMonths: ok, skippedMonths: skipped, attemptedMonths: months.length };
}

export function binanceVisionHelp(interval = '15m') {
  const tf = tfDisplay(interval);
  return [
    'Bulk ZIP route (recommended when Binance API is geo-blocked):',
    `1. Open https://data.binance.vision/?prefix=data/futures/um/monthly/klines/BTCUSDT/${interval}/ in any browser`,
    `2. Download every monthly archive (BTCUSDT-${interval}-YYYY-MM.zip) — you do NOT need to extract them`,
    '3. Back in the app: Import → select all the .zip files at once — they are unzipped, merged, sorted and deduped in-browser',
    'Individual .csv files and JSON exports work the same way (multi-select supported).',
    `If fapi.binance.com shows HTTP 451 / geo-block, the ZIP route via ${VISION_NOTE} (${tf}) still works.`,
  ];
}
