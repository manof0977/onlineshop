// app/store.js — application state + IndexedDB persistence (save & resume across sessions)

import { TIMEFRAMES } from '../engine/data.js';

export const store = {
  dataset: { candles: [], source: 'none', symbol: 'BTCUSDT', interval: '15m', fetchedAt: null, validation: null },
  analysis: null,          // full runResearch() result (in-memory)
  analysisSummary: null,   // lightweight serializable summary for quick reload display
  analysisRecordsSlim: null,
  selectedSignalIdx: null,
  scanner: {
    running: false, timer: null, liveCandles: [], forming: null, lastPrice: null,
    state: 'IDLE', log: [], liveSignals: [], activeTrade: null, backoffMs: 15000,
  },
  ui: { chartRange: 220, chartOffset: 0, showSignals: true, showEMAs: true, activeTab: 'market', signalsPage: 0, signalsPerPage: 25, researchAccounting: 'exclude', backtestVariation: 'base' },
  listeners: new Map(),
};

export function on(evt, cb) {
  if (!store.listeners.has(evt)) store.listeners.set(evt, new Set());
  store.listeners.get(evt).add(cb);
}
export function emit(evt, payload) {
  const set = store.listeners.get(evt);
  if (set) for (const cb of set) { try { cb(payload); } catch (e) { console.error(`[store] listener error (${evt})`, e); } }
}

// ── IndexedDB ────────────────────────────────────────────────────────
const DB_NAME = 'ema20-reclaim-scanner';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('dataset')) db.createObjectStore('dataset');
      if (!db.objectStoreNames.contains('analysis')) db.createObjectStore('analysis');
      if (!db.objectStoreNames.contains('liveSignals')) db.createObjectStore('liveSignals');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbSet(storeName, key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
async function idbGet(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbDelete(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Cache keys are namespaced per timeframe so different intervals never mix.
// Legacy (pre-timeframe) keys are read as a fallback for 15m only.
const tfKey = (base, tf) => `${base}:${tf ?? store.dataset?.interval ?? '15m'}`;
const LEGACY_TF = '15m';

export async function saveDatasetToCache() {
  const d = store.dataset;
  if (!d.candles.length) return false;
  // Store a compact typed representation to keep IDB small
  const packed = d.candles.map(c => [c.t, c.o, c.h, c.l, c.c, c.v]);
  await idbSet('dataset', tfKey('candles', d.interval), { packed, meta: { source: d.source, symbol: d.symbol, interval: d.interval, fetchedAt: d.fetchedAt, savedAt: Date.now(), count: d.candles.length, validation: d.validation } });
  return true;
}
export async function loadDatasetFromCache(interval = '15m') {
  let raw = await idbGet('dataset', tfKey('candles', interval));
  if (!raw && interval === LEGACY_TF) raw = await idbGet('dataset', 'candles'); // legacy fallback
  if (!raw) return null;
  const candles = raw.packed.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
  return { candles, meta: raw.meta };
}
export async function clearCachedData() {
  await idbDelete('dataset', 'candles');
  await idbDelete('analysis', 'summary');
  await idbDelete('liveSignals', 'signals');
  for (const tf of TIMEFRAMES) {
    await idbDelete('dataset', tfKey('candles', tf));
    await idbDelete('analysis', tfKey('summary', tf));
    await idbDelete('liveSignals', tfKey('signals', tf));
  }
}
export async function saveAnalysisSummary(summary) { await idbSet('analysis', tfKey('summary'), summary); }
export async function loadAnalysisSummary(interval = null) {
  const tf = interval ?? store.dataset?.interval ?? '15m';
  const namespaced = await idbGet('analysis', tfKey('summary', tf));
  if (namespaced) return namespaced;
  return tf === LEGACY_TF ? ((await idbGet('analysis', 'summary')) ?? null) : null;
}
export async function saveLiveSignals(signals) { await idbSet('liveSignals', tfKey('signals'), signals); }
export async function loadLiveSignals() {
  const tf = store.dataset?.interval ?? '15m';
  const namespaced = await idbGet('liveSignals', tfKey('signals', tf));
  if (namespaced) return namespaced;
  return tf === LEGACY_TF ? ((await idbGet('liveSignals', 'signals')) ?? []) : [];
}

// Serializable research summary for cached display + the complete PDF report.
// Keeps the ENTIRE research output (all variations, all findings, all outcome
// accountings/samples, full walk-forward folds) — only the signal-level
// `records` array and kNN structures are excluded, because those are covered
// by the CSV exports and would make the document unreadable.
export function slimAnalysis(res) {
  const slimVar = (rep) => ({
    variationId: rep.variationId,
    total: rep.total,
    splitSizes: rep.splitSizes,
    firstSignal: rep.firstSignal,
    lastSignal: rep.lastSignal,
    outcomes: rep.outcomes,
    perYear: rep.perYear,
    perRegime: rep.perRegime,
    combos: rep.combos,
    findings: rep.findings.map(f => ({
      key: f.key, label: f.label, group: f.group, type: f.type, threshold: f.threshold,
      outcomeFamily: f.outcomeFamily, insufficient: !!f.insufficient,
      train: f.train, validation: f.validation, test: f.test,
      verdict: f.verdict, overfit: f.overfit, overfitGap: f.overfitGap,
    })),
    walkForward: rep.walkForward, // full per-feature fold data — needed for the complete PDF appendix
    families: rep.families ?? [],
  });
  return {
    generatedAt: res.generatedAt,
    runtimeMs: res.runtimeMs,
    params: res.params ?? null,
    candleCount: res.candleCount,
    firstCandle: res.firstCandle,
    lastCandle: res.lastCandle,
    totalRecords: res.totalRecords,
    perVariation: Object.fromEntries(Object.entries(res.perVariation).map(([k, v]) => [k, slimVar(v)])),
  };
}

export function fmtPrice(x) {
  if (!Number.isFinite(x)) return '—';
  return x >= 1000 ? `$${x.toLocaleString('en-US', { maximumFractionDigits: 1 })}` : `$${x.toFixed(2)}`;
}
export function fmtPct(x, dp = 2) { return Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(dp)}%` : '—'; }
export function fmtNum(x, dp = 2) { return Number.isFinite(x) ? x.toFixed(dp) : '—'; }
export function fmtTime(ms) { return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }
export function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}
export function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}
