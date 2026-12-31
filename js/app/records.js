// app/records.js — single memoized build of signal records for the loaded dataset
import { buildDataset } from '../engine/research.js';
import { store } from './store.js';

let cache = { key: '', records: null };

export function recordCacheKey(candles, feeRate, slippage) {
  if (!candles?.length) return 'empty';
  const tf = store.dataset?.interval ?? '15m';
  return `${tf}:${candles.length}:${candles[0].t}:${candles[candles.length - 1].t}:${feeRate}:${slippage}`;
}

export function getSignalRecords(candles, feeRate, slippage, progress) {
  const key = recordCacheKey(candles, feeRate, slippage);
  if (cache.key === key) { progress?.(1, 1); return cache.records; }
  const interval = store.dataset?.interval ?? '15m';
  const records = buildDataset(candles, { feeRate, slippage, interval }, { includeHtf: true, interval, progress });
  cache = { key, records };
  return records;
}

export function invalidateRecords() { cache = { key: '', records: null }; }
