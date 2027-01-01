// app/main.js — boot, tabs, dataset management, market view, chart wiring, scanner UI
import {
  store, emit, on, fmtPrice, fmtNum, fmtTime, saveDatasetToCache, loadDatasetFromCache, clearCachedData,
} from './store.js';
import { validateCandles, parseCsv, parseJsonCandles, TIMEFRAMES, INTERVAL_MS, tfDisplay } from '../engine/data.js';
import { generateSynthetic } from '../engine/synthetic.js';
import { findSignals } from '../engine/signals.js';
import { fetchFullHistory, fetchPremiumIndex, ping, fetchVisionArchive } from './binance.js';
import { readZipCsvs } from './unzip.js';
import { getSignalRecords, invalidateRecords } from './records.js';
import { getFrame, invalidateFrame, startScanning, stopScanning, pollOnce, refreshPriceOnly } from './scanner.js';
import { CandleChart } from './chart.js';
import { renderSignalsTable, openSignalDrawer, closeSignalDrawer, exportCurrentSignalsView, currentFeeSlip } from './signals-ui.js';
import { runResearchFlow, renderVariation, renderBacktest, renderExports, renderResearchSummary, toast } from './research-ui.js';
import { initMtfTab } from './mtf-ui.js';
import { initDiscoveryTab } from './discovery-ui.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

let chart = null;
let priceTimer = null;

// Selected timeframe — persisted across sessions; every data path keys off this.
function loadTfPreference() {
  try {
    const tf = window.localStorage?.getItem('ema20.timeframe');
    return TIMEFRAMES.includes(tf) ? tf : '15m';
  } catch { return '15m'; }
}
let selectedTf = loadTfPreference();

// ════════════════════════ BOOT ════════════════════════
window.addEventListener('DOMContentLoaded', boot);

async function boot() {
  wireTabs();
  initMtfTab();
  initDiscoveryTab();
  wireClock();
  wireDatasetControls();
  wireChartToolbar();
  wireScannerControls();
  wireDrawer();
  wireResearch();
  wireBacktestExports();
  chart = new CandleChart($('#mainChart'));
  window.addEventListener('resize', () => chart?.resize());
  // Standalone price ticker even when scanner is off (light, single call)
  priceTimer = setInterval(() => { refreshPriceOnly(); }, 30000);
  on('price', renderPrice);
  on('datasetUpdated', () => { refreshAfterDatasetLoad(false); });
  on('scannerState', renderScannerState);
  on('scannerUpdate', renderScannerUpdate);
  on('scannerLog', renderScannerLog);
  on('analysisReady', () => { renderExports(); renderBacktest(); if (chart) chart.setShowSignals(true); });
  on('signalSelected', (rec) => { chart?.setSelected(rec); });
  // Attempt silent resume of the cached dataset
  try {
    const cached = await loadDatasetFromCache(selectedTf);
    if (cached?.candles?.length) {
      setDataset(cached.candles, { source: cached.meta.source, validation: cached.meta.validation, silent: true, interval: cached.meta?.interval ?? selectedTf });
      toast(`Resumed saved dataset — ${cached.candles.length.toLocaleString()} candles (${cached.meta.source}).`, 'ok');
    }
  } catch (e) { console.warn('cache resume failed', e); }
  applyTimeframeLabels(selectedTf);
  renderPrice();
  renderExports();
  refreshPriceOnly(); // one immediate live poll; timer keeps it fresh every 30s
  pingBinance();
}

// ════════════════════════ TABS ════════════════════════
function wireTabs() {
  $$('.nav-btn').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
}
export function switchTab(name) {
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === `tab-${name}`));
  if (name === 'chart') { chart?.resize(); }
  if (name === 'signals') renderSignalsTable();
  if (name === 'backtest') renderBacktest();
  if (name === 'exports') renderExports();
}

// ════════════════════════ CLOCK & STATUS ════════════════════════
function wireClock() {
  setInterval(() => {
    $('#utcClock').textContent = new Date().toISOString().slice(11, 19) + ' UTC';
  }, 1000);
}
async function pingBinance() {
  const el = $('#binanceStatus');
  const ok = await ping();
  el.textContent = ok ? '● BINANCE PUBLIC API' : '● BINANCE UNREACHABLE';
  el.className = `badge ${ok ? 'badge-ok' : 'badge-warn'}`;
  if (!ok) toast('Binance API unreachable from this browser/region. CSV import still works fully.', 'error');
}

// ════════════════════════ DATASET MANAGEMENT ════════════════════════
function wireDatasetControls() {
  $('#tfSelect').value = selectedTf;
  $('#tfSelect').addEventListener('change', (e) => setTimeframe(e.target.value));
  $('#btnFetchBinance').addEventListener('click', fetchBinanceHistory);
  $('#btnFetchVision').addEventListener('click', fetchVisionHistory);
  $('#btnImportCsv').addEventListener('click', () => $('#fileCsv').click());
  $('#fileCsv').addEventListener('change', (e) => importFiles(e.target.files));
  $('#btnLoadSynthetic').addEventListener('click', loadSynthetic);
  $('#btnResumeCache').addEventListener('click', resumeCache);
  $('#btnClearCache').addEventListener('click', async () => { await clearCachedData(); toast('Saved dataset and cached analysis cleared.', 'ok'); });
}

// Switch the whole terminal to another timeframe. Stops the scanner, clears the
// in-memory dataset, and resumes this timeframe's cached dataset if one exists.
async function setTimeframe(tf) {
  if (!TIMEFRAMES.includes(tf)) return;
  if (tf === selectedTf) return;
  const display = tfDisplay(tf);
  if (store.scanner.running) stopScanning();
  selectedTf = tf;
  try { window.localStorage?.setItem('ema20.timeframe', tf); } catch { /* file:// or blocked */ }
  store.dataset = { candles: [], source: 'none', symbol: 'BTCUSDT', interval: tf, fetchedAt: null, validation: null };
  store.analysis = null;
  store.analysisSummary = null;
  store.selectedSignalIdx = null;
  invalidateFrame();
  invalidateRecords();
  applyTimeframeLabels(tf);
  let resumed = false;
  try {
    const cached = await loadDatasetFromCache(tf);
    if (cached?.candles?.length) {
      setDataset(cached.candles, { source: cached.meta.source, validation: cached.meta.validation, silent: true, interval: tf });
      toast(`Resumed saved ${display} dataset — ${cached.candles.length.toLocaleString()} candles (${cached.meta.source}).`, 'ok');
      resumed = true;
    }
  } catch (e) { console.warn('cache resume failed', e); }
  if (!resumed) {
    refreshAfterDatasetLoad(true);
    toast(`Switched to ${display} — no saved ${display} dataset yet. Fetch / download / import for this timeframe.`, 'ok');
  }
}

function applyTimeframeLabels(tf) {
  const disp = tfDisplay(tf);
  $$('[data-tf]').forEach(el => { el.textContent = disp; });
  document.title = `EMA20 Reclaim · BTCUSDT ${disp} Research Terminal`;
  const sel = $('#tfSelect');
  if (sel && sel.value !== tf) sel.value = tf;
  const hintLink = $('#dsHintVisionLink');
  if (hintLink) hintLink.href = `https://data.binance.vision/?prefix=data/futures/um/monthly/klines/BTCUSDT/${tf}/`;
}

async function fetchVisionHistory() {
  const btn = $('#btnFetchVision');
  const prog = $('#fetchProgress'), bar = $('#fetchProgressBar'), txt = $('#fetchProgressText');
  btn.disabled = true;
  prog.classList.remove('hidden');
  setBar(0.01, 'Contacting data.binance.vision — downloading monthly archives…');
  try {
    const { candles, errors, okMonths, skippedMonths, attemptedMonths } = await fetchVisionArchive({
      interval: selectedTf,
      onProgress: ({ done, total, month, phase }) => {
        const frac = total ? done / total : 0;
        setBar(Math.min(0.97, frac), phase === 'fetching'
          ? `Downloading month ${month} (${Math.min(done + 1, total)}/${total})…`
          : `Month ${month} done (${done}/${total})…`);
      },
    });
    if (errors.length) console.warn('[archive] failed months:', errors);
    setBar(0.98, `Validating and merging ${candles.length.toLocaleString()} candles from ${okMonths} month(s)…`);
    await finishLoad(candles, 'binance-csv');
    setBar(1, `Archive import complete — ${candles.length.toLocaleString()} candles from ${okMonths}/${attemptedMonths} months` +
      (skippedMonths ? ` (${skippedMonths} pre-listing skipped)` : '') +
      (errors.length ? ` · ${errors.length} month(s) failed (see console)` : ''));
    setTimeout(() => prog.classList.add('hidden'), 4000);
    if (errors.length) {
      toast(`Downloaded history, but ${errors.length} month(s) failed (HTTP/CORS). The rest is usable — re-run, or import just the missing months manually.`, 'error');
    } else {
      toast(`Full history downloaded from the Binance archive: ${candles.length.toLocaleString()} candles.`, 'ok');
    }
  } catch (e) {
    if (e?.name === 'AbortError') { prog.classList.add('hidden'); btn.disabled = false; return; }
    console.error(e);
    prog.classList.add('hidden');
    toast(e.message, 'error');
  } finally { btn.disabled = false; }
}

async function fetchBinanceHistory() {
  const btn = $('#btnFetchBinance');
  const prog = $('#fetchProgress'), bar = $('#fetchProgressBar'), txt = $('#fetchProgressText');
  btn.disabled = true;
  prog.classList.remove('hidden');
  setBar(0, 'Contacting Binance fapi.binance.com…');
  try {
    const candles = await fetchFullHistory({
      interval: selectedTf,
      onProgress: ({ fetched, totalEst, lastTime }) => {
        const frac = totalEst ? Math.min(0.98, fetched / totalEst) : 0.5;
        setBar(frac, `Fetched ${fetched.toLocaleString()} / ~${totalEst.toLocaleString()} candles · last ${new Date(lastTime).toISOString().slice(0, 16).replace('T', ' ')}`);
      },
    });
    await finishLoad(candles, 'binance');
    setBar(1, `Done — ${candles.length.toLocaleString()} candles loaded.`);
    setTimeout(() => prog.classList.add('hidden'), 1500);
  } catch (e) {
    console.error(e);
    setBar(0, 'Failed.');
    prog.classList.add('hidden');
    const geo = /451|geo|restricted|blocked|Forbidden/i.test(e.message ?? '');
    toast(geo
      ? `Binance API is geo-blocked for your region. Use the archive button above, or download BTCUSDT ${tfDisplay(selectedTf)} monthly ZIPs from data.binance.vision and Import them (multi-select).`
      : `Binance fetch failed: ${e.message}. If fapi.binance.com is geo-blocked for you, use the bulk ZIP import (Methodology §5).`, 'error');
  } finally { btn.disabled = false; }
}
function setBar(frac, text) {
  $('#fetchProgressBar').style.width = `${Math.round(frac * 100)}%`;
  $('#fetchProgressText').textContent = text;
}

// Multi-file import: accepts monthly .zip archives from data.binance.vision, raw .csv files,
// and .json exports — all can be selected at once; everything is merged, sorted, deduped.
async function importFiles(fileList) {
  const files = [...(fileList ?? [])];
  if (!files.length) return;
  const prog = $('#fetchProgress'), bar = $('#fetchProgressBar'), txt = $('#fetchProgressText');
  prog.classList.remove('hidden');
  const setBar = (f, t) => { bar.style.width = `${Math.round(f * 100)}%`; txt.textContent = t; };
  setBar(0.02, `Reading ${files.length} file(s)…`);
  try {
    let candles = [];
    let csvCount = 0, zipCount = 0;
    const rejected = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const name = file.name.toLowerCase();
      setBar(0.05 + 0.8 * (i / files.length), `Parsing ${file.name} (${i + 1}/${files.length})…`);
      try {
        if (name.endsWith('.zip')) {
          zipCount++;
          const csvs = await readZipCsvs(file);
          for (const c of csvs) { const parsed = parseCsv(c.text); csvCount++; candles.push(...parsed); }
          if (!csvs.length) rejected.push(`${file.name}: no CSV inside`);
        } else if (name.endsWith('.json')) {
          const parsed = parseJsonCandles(await file.text());
          csvCount++; candles.push(...parsed);
        } else {
          const parsed = parseCsv(await file.text());
          csvCount++; candles.push(...parsed);
        }
      } catch (e) {
        console.error('[import]', file.name, e);
        rejected.push(`${file.name}: ${e.message}`);
      }
    }
    if (candles.length < 500) {
      prog.classList.add('hidden');
      toast(`Only ${candles.length} valid candles across ${csvCount} file(s) — need ≥ 500. ${rejected[0] ?? ''}`, 'error');
      return;
    }
    setBar(0.9, `Validating and merging ${candles.length.toLocaleString()} candles…`);
    await finishLoad(candles, zipCount ? 'binance-csv' : 'csv');
    setBar(1, `Imported ${candles.length.toLocaleString()} candles from ${csvCount} CSV payload(s) in ${zipCount} ZIP(s).`);
    setTimeout(() => prog.classList.add('hidden'), 2500);
    const extra = rejected.length ? ` ${rejected.length} file(s) rejected (see console).` : '';
    toast(`Merged ${candles.length.toLocaleString()} candles from ${csvCount} file(s).${extra}`, rejected.length ? 'error' : 'ok');
  } catch (e) {
    console.error(e);
    prog.classList.add('hidden');
    toast(`Import failed: ${e.message}`, 'error');
  } finally { $('#fileCsv').value = ''; }
}

function loadSynthetic() {
  const synthCount = { '15m': 26000, '30m': 26000, '1h': 26000, '4h': 14000, '1d': 4500 }[selectedTf] ?? 26000;
  const candles = generateSynthetic({ count: synthCount, seed: 42, intervalMs: INTERVAL_MS[selectedTf] ?? 900_000 });
  setDataset(candles, { source: 'synthetic', validation: { ok: true, errors: [], warnings: ['SYNTHETIC seeded random-walk data — not real market prices. For research evaluation only.'] } });
  toast('Synthetic demo dataset loaded — clearly labeled, NOT real prices.', 'ok');
}

async function resumeCache() {
  try {
    const cached = await loadDatasetFromCache(selectedTf);
    if (!cached?.candles?.length) { toast(`No saved ${tfDisplay(selectedTf)} dataset found.`, 'error'); return; }
    setDataset(cached.candles, { source: cached.meta.source, validation: cached.meta.validation, silent: true, interval: cached.meta?.interval ?? selectedTf });
    toast(`Resumed saved ${tfDisplay(selectedTf)} dataset — ${cached.candles.length.toLocaleString()} candles.`, 'ok');
  } catch (e) { toast(`Resume failed: ${e.message}`, 'error'); }
}

async function finishLoad(rawCandles, source) {
  const v = validateCandles(rawCandles, selectedTf);
  if (v.clean.length < 500) { toast(`Dataset rejected: ${v.errors[0] ?? 'too few valid candles'}`, 'error'); return; }
  setDataset(v.clean, { source, validation: v });
  try { await saveDatasetToCache(); } catch (e) { console.warn('cache save failed', e); }
}

function setDataset(candles, { source, validation, silent = false, interval = selectedTf }) {
  selectedTf = interval;
  store.dataset = { candles, source, symbol: 'BTCUSDT', interval, fetchedAt: Date.now(), validation };
  applyTimeframeLabels(interval);
  store.analysis = null;
  store.selectedSignalIdx = null;
  invalidateFrame();
  invalidateRecords();
  refreshAfterDatasetLoad(true);
  if (!silent) {
    const warnCount = validation?.warnings?.length ?? 0;
    toast(source === 'synthetic' ? 'Synthetic dataset ready.' : `Dataset ready — ${candles.length.toLocaleString()} candles${warnCount ? ` (${warnCount} warning(s), see Market tab)` : ''}.`, 'ok');
  }
}

function refreshAfterDatasetLoad(rebuildChart) {
  renderDatasetPanel();
  renderMarketCards();
  renderRecentCandles();
  renderSignalsTable();
  updateChartData();
}

function renderDatasetPanel() {
  const d = store.dataset;
  const n = d.candles.length;
  $('#dsCount').textContent = n.toLocaleString();
  $('#dsSourceBadge').textContent = d.source === 'none' ? '—' : d.source.toUpperCase();
  $('#datasetBadge').textContent = n ? `${d.source.toUpperCase()} · ${tfDisplay(d.interval).toUpperCase()} · ${n.toLocaleString()} CANDLES` : `NO DATASET · ${tfDisplay(d.interval).toUpperCase()}`;
  $('#datasetBadge').className = `badge ${n ? (d.source === 'synthetic' ? 'badge-warn' : 'badge-ok') : 'badge-muted'}`;
  if (n) {
    $('#dsCoverage').textContent = `${new Date(d.candles[0].t).toISOString().slice(0, 10)} → ${new Date(d.candles[n - 1].t).toISOString().slice(0, 10)}`;
    $('#dsLast').textContent = fmtTime(d.candles[n - 1].t);
    const warns = d.validation?.warnings?.length ?? 0, errs = d.validation?.errors?.length ?? 0;
    $('#dsValidation').textContent = errs ? `${errs} error(s)` : warns ? `OK · ${warns} warning(s)` : 'OK · no issues';
    $('#dsValidation').className = errs ? 'down-text' : 'ok-text';
  } else {
    $('#dsCoverage').textContent = '—'; $('#dsLast').textContent = '—'; $('#dsValidation').textContent = '—';
  }
}

function renderMarketCards() {
  const candles = store.dataset.candles;
  if (!candles.length) return;
  const { ind } = getFrame(candles);
  const i = candles.length - 1;
  const c = candles[i];
  const prev = candles[i - 1];
  const price = store.scanner.lastPrice ?? c.c;
  const chg = prev ? ((price - prev.c) / prev.c) * 100 : 0;
  setText('#mPrice', fmtPrice(price));
  setText('#mPriceChg', `${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(2)}% vs prior close`);
  $('#mPriceChg').className = `stat-sub ${chg >= 0 ? 'up' : 'down'}`;
  setText('#mEma20', fmtPrice(ind.ema20[i]));
  const slope = i >= 5 && Number.isFinite(ind.ema20[i - 5]) ? ((ind.ema20[i] - ind.ema20[i - 5]) / ind.ema20[i - 5]) * 100 : NaN;
  setText('#mEmaSlope', Number.isFinite(slope) ? `slope ${slope >= 0 ? '▲' : '▼'} ${Math.abs(slope).toFixed(3)}% / 5 bars (${slope > 0.015 ? 'rising' : slope < -0.015 ? 'falling' : 'flat'})` : 'slope —');
  $('#mEmaSlope').className = `stat-sub ${slope >= 0 ? 'up' : 'down'}`;
  setText('#mEma50', fmtPrice(ind.ema50[i]));
  setText('#mEma50Dist', Number.isFinite(ind.ema50[i]) ? `${(((c.c - ind.ema50[i]) / ind.ema50[i]) * 100).toFixed(2)}% from EMA50` : '—');
  setText('#mEma200', fmtPrice(ind.ema200[i]));
  setText('#mEma200Dist', Number.isFinite(ind.ema200[i]) ? `${(((c.c - ind.ema200[i]) / ind.ema200[i]) * 100).toFixed(2)}% from EMA200` : '—');
  const regime = regimeOf(c.c, ind.ema50[i], ind.ema50, i);
  setText('#mRegime', regime.toUpperCase());
  setText('#mAdx', `ADX ${fmtNum(ind.adx14[i], 1)}`);
  setText('#mRsi', fmtNum(ind.rsi14[i], 1));
  setText('#mAtr', `ATR ${fmtNum((ind.atr14[i] / c.c) * 100, 2)}% of price`);
  const volAvg20 = avg(candles.slice(-21, -1).map(x => x.v));
  setText('#mVol', `${(c.v / volAvg20).toFixed(2)}×`);
  setText('#mMacd', `MACD hist ${fmtNum(ind.macdHist[i], 3)}`);
  const fr = store.scanner.fundingRate;
  if (Number.isFinite(fr)) {
    setText('#mFunding', `${fr >= 0 ? '+' : ''}${(fr * 100).toFixed(4)}%`);
    setText('#mFundingSub', `8h · ≈${fr >= 0 ? '+' : ''}${(fr * 3 * 365 * 100).toFixed(1)}% annualized · pays ${fr >= 0 ? 'longs→shorts' : 'shorts→longs'}`);
    $('#mFunding').style.color = fr >= 0 ? 'var(--down)' : 'var(--up)';
  } else {
    setText('#mFunding', '—');
    setText('#mFundingSub', 'refresh with live poll');
  }
  setText('#mLastCandle', `${fmtPrice(c.o)} → ${fmtPrice(c.c)}`);
  setText('#mLastCandleTime', `${fmtTime(c.t)} · ${c.c >= c.o ? 'bullish' : 'bearish'} ${(((c.c - c.o) / c.o) * 100).toFixed(2)}%`);
  // EMA rail marker: clamp(price vs EMA50, ±10%) → 0..100%
  const rail = $('#emaRailTrack');
  if (rail && Number.isFinite(ind.ema50[i])) {
    const rel = ((c.c - ind.ema50[i]) / ind.ema50[i]) * 100;
    const pos = Math.min(96, Math.max(4, 50 + (rel / 10) * 50));
    rail.style.setProperty('--marker', `${pos}%`);
  }
}
const regimeOf = (close, ema50v, ema50arr, i) => {
  const slope5 = (i >= 5 && Number.isFinite(ema50arr[i - 5])) ? ((ema50v - ema50arr[i - 5]) / ema50arr[i - 5]) * 100 : 0;
  if (close > ema50v && slope5 > 0) return 'bull';
  if (close < ema50v && slope5 < 0) return 'bear';
  return 'sideways';
};
const avg = (xs) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
const setText = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };

function renderRecentCandles() {
  const tbody = $('#recentCandlesTable tbody');
  const candles = store.dataset.candles;
  if (!tbody || !candles.length) return;
  const { ind } = getFrame(candles);
  const rows = candles.slice(-8).reverse().map((c, k) => {
    const i = candles.length - 1 - k;
    const chg = ((c.c - c.o) / c.o) * 100;
    const em = ind.ema20[i];
    return `<tr><td>${fmtTime(c.t)}</td><td>${fmtNum(c.o, 1)}</td><td>${fmtNum(c.h, 1)}</td><td>${fmtNum(c.l, 1)}</td><td>${fmtNum(c.c, 1)}</td>
      <td class="${chg >= 0 ? 'up' : 'down'}" style="color:${chg >= 0 ? 'var(--up)' : 'var(--down)'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</td>
      <td>${fmtNum(em, 1)}</td>
      <td>${Number.isFinite(em) ? (((c.c - em) / em) * 100).toFixed(2) + '%' : '—'}</td>
      <td>${fmtNum(c.v, 1)}</td></tr>`;
  });
  tbody.innerHTML = rows.join('');
}

function renderPrice() {
  const s = store.scanner;
  const candles = store.dataset.candles;
  const fallback = candles.length ? candles[candles.length - 1].c : null;
  const price = s.lastPrice ?? fallback;
  setText('#tickerPrice', price ? fmtPrice(price) : '—');
  const chgEl = $('#tickerChange');
  if (Number.isFinite(s.priceChangePct)) {
    chgEl.textContent = `${s.priceChangePct >= 0 ? '▲' : '▼'} ${Math.abs(s.priceChangePct).toFixed(2)}% 24h`;
    chgEl.className = `ticker-change ${s.priceChangePct >= 0 ? 'up' : 'down'}`;
  } else if (fallback) {
    chgEl.textContent = 'last close from dataset';
    chgEl.className = 'ticker-change';
  }
  $('#liveDot').classList.toggle('on', s.running);
  if (price) renderMarketCards();
}

// ════════════════════════ CHART ════════════════════════
function wireChartToolbar() {
  $('#rangeSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-range]');
    if (!btn) return;
    $$('#rangeSeg button').forEach(b => b.classList.toggle('active', b === btn));
    store.ui.chartRange = +btn.dataset.range;
    if (chart && store.dataset.candles.length) {
      chart.view.count = Math.min(store.ui.chartRange, store.dataset.candles.length);
      chart.view.start = Math.max(0, store.dataset.candles.length - chart.view.count);
      chart.clampView();
      chart.render();
    }
  });
  $('#chkShowEma').addEventListener('change', (e) => chart?.setShowEMAs(e.target.checked));
  $('#chkShowSignals').addEventListener('change', (e) => chart?.setShowSignals(e.target.checked));
  $('#btnJumpToSignal').addEventListener('click', jumpToLastSignal);
}

function updateChartData() {
  if (!chart) return;
  const candles = store.dataset.candles;
  if (!candles.length) { chart.setData([], null); return; }
  const { ind } = getFrame(candles);
  chart.setData(candles, ind);
  // Signal markers (defer heavy record build to first chart use)
  requestAnimationFrame(() => {
    try {
      const { feeRate, slippage } = currentFeeSlip();
      const records = getSignalRecords(candles, feeRate, slippage);
      chart.setSignals(records.filter(r => r.variations.base).map(r => r.index));
      $('#chartFooter').textContent = `${candles.length.toLocaleString()} candles · ${records.filter(r => r.variations.base).length} BASE reclaim signals detected · drag to pan, scroll to zoom, double-click reset.`;
    } catch (e) { console.warn('signal markers failed', e); }
  });
}

function jumpToLastSignal() {
  const candles = store.dataset.candles;
  if (!candles.length) { toast('Load a dataset first.', 'error'); return; }
  const { feeRate, slippage } = currentFeeSlip();
  const records = getSignalRecords(candles, feeRate, slippage).filter(r => r.variations.base);
  if (!records.length) { toast('No BASE signals detected in the loaded dataset.', 'error'); return; }
  const last = records[records.length - 1];
  chart.scrollTo(last.index, 160);
  chart.setSelected(last);
  toast(`Jumped to last signal — ${fmtTime(last.time)}`, 'ok');
}

// ════════════════════════ SCANNER UI ════════════════════════
function wireScannerControls() {
  $('#btnScannerStart').addEventListener('click', () => { startScanning(); });
  $('#btnScannerStop').addEventListener('click', () => { stopScanning(); });
  $('#btnPollPrice').addEventListener('click', () => pollOnce());
}

const STATE_LABEL = {
  IDLE: ['IDLE — NOT SCANNING', 'state-idle'],
  WATCH: ['WAITING FOR SETUP', 'state-watch'],
  FORMING: ['RECLAIM FORMING — NOT CONFIRMED', 'state-forming'],
  CONFIRMED: ['RECLAIM CONFIRMED — ENTRY CALCULATED', 'state-confirmed'],
  ACTIVE: ['SIMULATED TRADE ACTIVE', 'state-active'],
  STOPPED: ['STOP REACHED (simulated)', 'state-stop'],
  TARGET: ['TARGET REACHED (simulated)', 'state-win'],
  REJECTED: ['SIGNAL REJECTED — NO RECLAIM ON CLOSE', 'state-reject'],
};
const STEP_ORDER = ['watch', 'forming', 'confirmed', 'entry', 'active', 'resolved'];

function renderScannerState(state) {
  const pill = $('#scannerStatePill');
  const [label, cls] = STATE_LABEL[state] ?? STATE_LABEL.IDLE;
  pill.textContent = label;
  pill.className = `state-pill ${cls}`;
  $('#btnScannerStart').classList.toggle('hidden', store.scanner.running);
  $('#btnScannerStop').classList.toggle('hidden', !store.scanner.running);
  // Steps: cumulative highlighting
  const reach = { IDLE: 0, WATCH: 1, FORMING: 2, REJECTED: 2, CONFIRMED: 4, ACTIVE: 5, STOPPED: 6, TARGET: 6 }[state] ?? 0;
  $$('#scannerSteps li').forEach(li => {
    const idx = STEP_ORDER.indexOf(li.dataset.step) + 1;
    li.classList.toggle('done', idx <= Math.min(reach, 6) && reach > 0);
    li.classList.toggle('current', idx === reach);
  });
}

function renderScannerLog() {
  const el = $('#scannerLog');
  const log = store.scanner.log;
  el.innerHTML = log.length
    ? log.map(l => `<div class="log-line"><span class="log-time">${l.t}</span>${l.msg}</div>`).join('')
    : `<div class="log-empty">No events yet. Start the scanner to watch the ${tfDisplay(selectedTf)} close.</div>`;
}

function renderScannerUpdate(payload = {}) {
  const s = store.scanner;
  renderLiveSignalsTable();
  const live = payload.liveEval;
  const latestConfirmed = s.liveSignals[0];
  const empty = $('#liveSignalEmpty'), body = $('#liveSignalBody');
  if (!live && !latestConfirmed) { empty.classList.remove('hidden'); body.classList.add('hidden'); return; }
  empty.classList.add('hidden'); body.classList.remove('hidden');
  // Forming/live mechanics strip
  if (live) {
    $('#lsOhlcStrip').innerHTML = `
      <span>EMA20 <b>${fmtPrice(live.ema20)}</b></span>
      <span>Slope5 <b class="${live.emaSlope5 >= 0 ? 'good' : ''}" style="color:${live.emaSlope5 >= 0 ? 'var(--up)' : 'var(--down)'}">${Number.isFinite(live.emaSlope5) ? live.emaSlope5.toFixed(3) + '%' : '—'}</b></span>
      <span>Body <b>${fmtNum(live.bodyPct, 0)}%</b></span>
      <span>ClosePos <b>${fmtNum(live.closePos, 0)}%</b></span>
      <span>Low&lt;EMA20 <b>${live.lowBelowEma ? 'YES' : 'no'}</b></span>
      <span>Close&gt;EMA20 <b>${live.closeAboveEma ? 'YES' : 'no'}</b></span>
      <span>Vol ratio <b>${fmtNum(live.volRatio, 2)}×</b></span>`;
    $('#lsMechanics').innerHTML = `
      <div class="kv"><span>EMA50</span><b>${fmtPrice(live.ema50)}</b></div>
      <div class="kv"><span>EMA200</span><b>${fmtPrice(live.ema200)}</b></div>
      <div class="kv"><span>RSI(14)</span><b>${fmtNum(live.rsi14, 1)}</b></div>
      <div class="kv"><span>ATR % price</span><b>${fmtNum(live.atrPct, 2)}%</b></div>
      <div class="kv"><span>ADX</span><b>${fmtNum(live.adx14, 1)}</b></div>
      <div class="kv"><span>MACD hist</span><b>${fmtNum(live.macdHist, 3)}</b></div>`;
  }
  // Latest confirmed signal panel
  const rec = latestConfirmed?.record;
  $('#sigQualityTag').textContent = latestConfirmed ? `${latestConfirmed.status} — ${new Date(latestConfirmed.time).toISOString().slice(11, 16)} UTC` : 'FORMING';
  $('#sigQualityTag').className = `badge ${latestConfirmed ? 'badge-live' : 'badge-warn'}`;
  if (rec) {
    const o = rec.outcome;
    if (o) {
      $('#lsEntry').textContent = fmtPrice(o.entry);
      $('#lsStop').textContent = fmtPrice(o.stop);
      $('#lsRisk').textContent = `${fmtPrice(o.risk)} · ${fmtNum(o.riskPct, 2)}% of entry`;
      $('#lsTargets').innerHTML = o.targets.map((t, k) => `<div class="target-chip"><span>${k + 1}R</span><b>${fmtPrice(t)}</b></div>`).join('');
    }
    renderLiveProbability(latestConfirmed);
    renderLiveScore(latestConfirmed);
  } else {
    $('#lsEntry').textContent = '—'; $('#lsStop').textContent = '—'; $('#lsRisk').textContent = '—';
    $('#lsTargets').innerHTML = '';
    $('#lsProbability').innerHTML = '<div class="prob-na">No confirmed reclaim yet in this session.</div>';
    $('#lsScore').classList.add('hidden');
  }
}

function renderLiveProbability(sig) {
  const el = $('#lsProbability');
  const base = store.analysis?.perVariation?.base;
  if (!base) { el.innerHTML = '<div class="prob-na">Run the Research tab — then confirmed signals show real comparable-setup frequencies (n stated). Nothing is invented.</div>'; return; }
  const overall = base.outcomes.exclude.overall;
  const cell = (p, label) => `<div class="prob-cell"><b>${Number.isFinite(p) ? (p * 100).toFixed(0) + '%' : '—'}</b><span>${label}</span></div>`;
  el.innerHTML =
    cell(overall.perTarget[0].successRate, '1R (all n=' + overall.total + ')') +
    cell(overall.perTarget[1].successRate, '2R') +
    cell(overall.perTarget[2].successRate, '3R') +
    cell(overall.perTarget[3].successRate, '4R') +
    cell(overall.perTarget[4].successRate, '5R') +
    cell(overall.perTarget[0].losses / Math.max(1, overall.perTarget[0].resolved), 'Stop<1R');
}

function renderLiveScore(sig) {
  const el = $('#lsScore');
  const scored = sig.score;
  if (!scored) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="score-head">
      <div class="score-ring" style="--p:${scored.score}"><b>${scored.score}</b></div>
      <div><div style="font-weight:800;letter-spacing:.5px">${scored.grade}</div>
      <div class="micro muted">Evidence-weighted, from your own data. See Signals tab → click the signal for the full breakdown.</div></div>
    </div>
    <div class="micro" style="margin-top:8px;color:#c3c6ce;line-height:1.55">${scored.explanation}</div>`;
}

function renderLiveSignalsTable() {
  const tbody = $('#liveSignalsTable tbody');
  if (!tbody) return;
  const rows = store.scanner.liveSignals.slice(0, 30);
  tbody.innerHTML = rows.length ? rows.map(t => {
    const rec = t.record, o = rec?.outcome;
    const tcell = (k) => o ? chipTxt(o.resolution[k]) : '—';
    const statusColor = /STOPPED/.test(t.status) ? 'var(--down)' : /TARGET/.test(t.status) ? 'var(--up)' : 'var(--gold)';
    return `<tr><td>${new Date(t.time).toISOString().slice(0, 16).replace('T', ' ')}</td>
      <td>${o ? fmtPrice(o.entry) : '—'}</td><td>${o ? fmtPrice(o.stop) : '—'}</td><td>${o ? fmtNum(o.riskPct, 2) + '%' : '—'}</td>
      <td>${tcell(0)}</td><td>${tcell(1)}</td><td>${tcell(2)}</td><td>${tcell(4)}</td>
      <td style="color:${statusColor};font-weight:700">${t.status}</td>
      <td>${Number.isFinite(t.netRExit) ? (t.netRExit >= 0 ? '+' : '') + t.netRExit.toFixed(2) + 'R' : '—'}</td></tr>`;
  }).join('') : `<tr><td colspan="10" class="muted" style="text-align:center;padding:18px">No live signals yet this session.</td></tr>`;
}
const chipTxt = (r) => r === 'win' ? 'W' : r === 'loss' ? 'L' : r === 'ambiguous' ? 'A' : '·';

// ════════════════════════ DRAWER & WIRING ════════════════════════
function wireDrawer() {
  $('#drawerClose').addEventListener('click', closeSignalDrawer);
  $('#drawerCloseBottom').addEventListener('click', closeSignalDrawer);
  $('#drawerScrim').addEventListener('click', closeSignalDrawer);
  $('#drawerShowOnChart').addEventListener('click', () => {
    const idx = store.selectedSignalIdx;
    closeSignalDrawer();
    switchTab('chart');
    if (idx != null && chart) {
      const { feeRate, slippage } = currentFeeSlip();
      const rec = getSignalRecords(store.dataset.candles, feeRate, slippage).find(r => r.index === idx);
      if (rec) chart.setSelected(rec);
    }
  });
  // Signals table pagination/filter
  $('#sigPrev').addEventListener('click', () => { store.ui.signalsPage--; renderSignalsTable(); });
  $('#sigNext').addEventListener('click', () => { store.ui.signalsPage++; renderSignalsTable(); });
  $('#signalFilter').addEventListener('change', () => { store.ui.signalsPage = 0; renderSignalsTable(); });
  $('#btnExportSignalsView').addEventListener('click', exportCurrentSignalsView);
}

// ════════════════════════ RESEARCH / BACKTEST / EXPORTS ════════════════════════
function wireResearch() {
  $('#btnRunResearch').addEventListener('click', runResearchFlow);
  $('#selAccounting').addEventListener('change', () => {
    if (store.analysis) renderVariation(store.analysis, currentVariationSafe());
  });
}
const currentVariationSafe = () => $('#variationTabs button.active')?.dataset.var ?? 'base';

function wireBacktestExports() {
  $('#selBacktestVariation').addEventListener('change', renderBacktest);
  $('#selBacktestAccounting').addEventListener('change', renderBacktest);
  $('#selExitTarget').addEventListener('change', renderBacktest);
}
