// app/scanner.js — live reclaim scanner state machine (any supported timeframe)
// Honesty rules: a signal is ONLY confirmed on a CLOSED candle. While the candle is forming
// we show "RECLAIM FORMING" with no entry. On close, the signal is built, scored against the
// user's research, and tracked as a SIMULATED trade at the next candle's open.

import { store, emit, saveLiveSignals } from './store.js';
import { INTERVAL_MS, htfMinutesFor, tfDisplay } from '../engine/data.js';
import { fetchRecentKlines, fetchPremiumIndex, fetch24hrTicker } from './binance.js';
import { computeIndicators } from '../engine/indicators.js';
import { computeDerived, computeHtf } from '../engine/features.js';
import { buildSignalRecord, simulateOutcome, detectVariations } from '../engine/signals.js';
import { scoreSignal } from '../engine/scoring.js';

let frameCache = { ref: null, ind: null, der: null, htf: null };
export function getFrame(candles) {
  if (frameCache.ref === candles && frameCache.ind) return frameCache;
  const ind = computeIndicators(candles);
  const der = computeDerived(candles);
  frameCache = { ref: candles, ind, der, htf: null };
  return frameCache;
}
export function invalidateFrame() { frameCache = { ref: null, ind: null, der: null, htf: null }; }

function log(msg) {
  const t = new Date().toISOString().slice(11, 19);
  store.scanner.log.unshift({ t, msg });
  if (store.scanner.log.length > 60) store.scanner.log.pop();
  emit('scannerLog');
}

export async function refreshPriceOnly() {
  try {
    const [prem, tick] = await Promise.all([fetchPremiumIndex(), fetch24hrTicker()]);
    const price = +prem.markPrice;
    store.scanner.lastPrice = price;
    store.scanner.priceChangePct = +tick.priceChangePercent;
    store.scanner.fundingRate = Number.isFinite(+prem.lastFundingRate) ? +prem.lastFundingRate : null;
    store.scanner.nextFundingTime = +prem.nextFundingTime || null;
    store.scanner.binanceOk = true;
    emit('price');
    return price;
  } catch (e) {
    store.scanner.binanceOk = false;
    emit('price');
    return null;
  }
}

// Append any newly-closed Binance candles we don't have yet, so the dataset stays current.
async function syncDatasetWithBinance() {
  const d = store.dataset;
  if (!d.candles.length) return false;
  const recent = await fetchRecentKlines(3, d.interval ?? '15m');
  const lastKnown = d.candles[d.candles.length - 1].t;
  const closed = recent.filter(k => k.isFinal && k.t > lastKnown);
  if (closed.length) {
    for (const k of closed) d.candles.push({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v });
    invalidateFrame();
    log(`Dataset extended by ${closed.length} newly-closed candle(s)`);
    emit('datasetUpdated');
    return true;
  }
  return false;
}

export async function pollOnce() {
  const d = store.dataset;
  const s = store.scanner;
  if (!d.candles.length) {
    setState('IDLE');
    showWarning('Load a dataset first (Market tab): fetch from Binance or import a CSV. EMA20 needs history.');
    return;
  }
  showWarning(null);
  try {
    await refreshPriceOnly();
    await syncDatasetWithBinance();
    const candles = d.candles;
    const { ind, der } = getFrame(candles);
    const n = candles.length;
    const closed = await fetchRecentKlines(2, d.interval ?? '15m');
    const forming = closed.find(k => !k.isFinal) ?? null;
    const lastClosed = [...closed].reverse().find(k => k.isFinal) ?? null;
    s.forming = forming;
    s.lastClosed = lastClosed;

    // ── Evaluate CURRENT (forming) candle state ─────────────────────
    let liveEval = null;
    if (forming && n >= 21) {
      const lastIdx = n - 1;
      const closes = ind.closes;
      const ema20Last = ind.ema20[lastIdx];
      const k20 = 2 / 21;
      const formingEma20 = Number.isFinite(ema20Last) ? forming.c * k20 + ema20Last * (1 - k20) : NaN;
      const prevEma20 = ind.ema20[lastIdx - 4] ?? ind.ema20[lastIdx - 1];
      const slope5 = Number.isFinite(prevEma20) ? ((formingEma20 - prevEma20) / prevEma20) * 100 : NaN;
      const ema50Last = ind.ema50[lastIdx], ema200Last = ind.ema200[lastIdx];
      liveEval = {
        ema20: formingEma20, emaSlope5: slope5,
        ema50: ema50Last, ema200: ema200Last,
        rsi14: ind.rsi14[lastIdx], atrPct: (ind.atr14[lastIdx] / candles[lastIdx].c) * 100,
        adx14: ind.adx14[lastIdx], macdHist: ind.macdHist[lastIdx],
        volRatio: forming.v / (candles.slice(-20).reduce((a, c) => a + c.v, 0) / 20) || NaN,
        bodyPct: forming.h > forming.l ? Math.abs(forming.c - forming.o) / (forming.h - forming.l) * 100 : 0,
        closePos: forming.h > forming.l ? (forming.c - forming.l) / (forming.h - forming.l) * 100 : 50,
        lowBelowEma: forming.l < formingEma20,
        closeAboveEma: forming.c > formingEma20,
        openAboveEma: forming.o >= formingEma20,
      };
      s.liveEval = liveEval;
    }

    // ── Detect a signal on the latest CLOSED candle ─────────────────
    let signalRecord = null;
    const i = n - 1;
    if (i >= 200 && lastClosed && lastClosed.t === candles[i].t) {
      const v = detectVariations(candles, ind, der, i);
      if (v && (v.base || v.v2 || v.v3 || v.v4)) {
        const already = s.liveSignals.find(x => x.time === candles[i].t);
        if (!already) {
          // Build full record. htf computed once and cached in frame
          if (!frameCache.htf) { const tf = d.interval ?? '15m'; frameCache.htf = computeHtf(candles, INTERVAL_MS[tf] ?? 900_000, htfMinutesFor(tf)); }
          signalRecord = buildSignalRecord(candles, ind, der, { index: i, time: candles[i].t, variations: v, hasEntry: false }, { feeRate: 0.00045, slippage: 0.0002 }, frameCache.htf);
          // Entry happens at the NEXT open — which is the forming candle's open (approximately, when detected promptly)
          signalRecord.entryEstimate = forming?.o ?? null;
          const scored = tryScore(signalRecord);
          const entry = {
            id: candles[i].t, time: candles[i].t, iso: new Date(candles[i].t).toISOString(),
            o: candles[i].o, h: candles[i].h, l: candles[i].l, c: candles[i].c,
            variations: v, record: slimRecord(signalRecord), score: scored, status: 'ACTIVE', netR: null,
          };
          s.liveSignals.unshift(entry);
          s.activeTrade = entry;
          try { await saveLiveSignals(s.liveSignals.map(slimForSave)); } catch (e) { console.warn('live-signal cache unavailable', e); }
          log(`<b>RECLAIM CONFIRMED</b> on ${entry.iso} — entry ≈ next open, stop = signal low ${candles[i].l}`);
        } else {
          signalRecord = { index: i, time: candles[i].t };
        }
      }
    }

    // ── Track active simulated trade(s) ─────────────────────────────
    for (const t of s.liveSignals) {
      if (t.status !== 'ACTIVE') continue;
      const sigIdx = candles.findIndex(c => c.t === t.time);
      if (sigIdx === -1 || sigIdx + 1 >= candles.length) continue;
      const sim = simulateOutcome(candles, sigIdx, { feeRate: 0.00045, slippage: 0.0002 });
      if (sim) {
        // Refresh the embedded outcome so UI chips/MFE/MAE reflect the latest available bars
        t.record = { ...t.record, outcome: sim };
        t.netR = sim.resolution.map((r, k) => r === 'win' ? sim.netRWin[k] : r === 'loss' ? sim.netRLoss : null);
        const stopHit = sim.stopTouchIndex !== null;
        const hit5R = sim.resolution[4] === 'win';
        if (stopHit) { t.status = 'STOPPED'; t.netRExit = sim.netRLoss; log(`<b>STOP REACHED</b> for simulated trade ${t.iso ?? ''} @ ${sim.stop.toFixed(1)}`); }
        else if (hit5R) { t.status = 'TARGET 5R'; t.netRExit = sim.netRWin[4]; log('<b>TARGET 5R REACHED</b>'); }
        else {
          const anyHit = sim.resolution.findIndex(r => r === 'win');
          t.status = anyHit >= 0 ? `RUNNING (+${anyHit + 1}R seen)` : 'ACTIVE';
        }
      }
    }

    // ── State machine ───────────────────────────────────────────────
    const latestTrade = s.liveSignals[0];
    const emLast = ind.ema20[i];
    const failedReclaim = Number.isFinite(emLast) && candles[i].l < emLast && candles[i].c <= emLast && !signalRecord;
    if (failedReclaim && s.lastRejectLogged !== candles[i].t) {
      s.lastRejectLogged = candles[i].t;
      log(`<b>Signal rejected</b> — ${new Date(candles[i].t).toISOString().slice(11, 16)} candle dipped below EMA20 but closed at/below it`);
    }
    if (signalRecord) setState('CONFIRMED');       // just detected this poll; next poll becomes ACTIVE
    else if (latestTrade?.status === 'ACTIVE' || /^RUNNING/.test(latestTrade?.status ?? '')) setState('ACTIVE');
    else if (latestTrade?.status === 'STOPPED') setState('STOPPED');
    else if (/^TARGET/.test(latestTrade?.status ?? '')) setState('TARGET');
    else if (failedReclaim) setState('REJECTED');
    else if (liveEval?.lowBelowEma) setState('FORMING');
    else setState('WATCH');

    emit('scannerUpdate', { liveEval, signalRecord });
  } catch (e) {
    if (e.name === 'AbortError') return;
    store.scanner.binanceOk = false;
    console.error('[scanner] poll failed', e);
    log(`Poll failed: ${e.message} — will retry. If Binance is unreachable from your region, use CSV import.`);
    emit('scannerUpdate', { error: e.message });
  }
}

function tryScore(record) {
  const base = store.analysis?.perVariation?.base ?? store.analysisSummary?.perVariation?.base;
  if (!base) return null;
  try {
    const all = store.analysis?.records ?? null;
    return scoreSignal(record, base, all, { knnK: 25 });
  } catch (e) { console.warn('scoring failed', e); return null; }
}

const slimRecord = (r) => ({
  index: r.index, time: r.time, iso: r.iso, open: r.open, high: r.high, low: r.low, close: r.close,
  ema20: r.ema20, variations: r.variations, features: r.features,
  outcome: r.outcome,
});
const slimForSave = (t) => ({ ...t, record: undefined });

function setState(next) {
  const s = store.scanner;
  if (s.state === next) { emit('scannerState', s.state); return; }
  s.state = next;
  emit('scannerState', next);
}
function showWarning(msg) {
  const el = document.getElementById('scannerWarning');
  if (!el) return;
  if (!msg) { el.classList.add('hidden'); el.textContent = ''; }
  else { el.classList.remove('hidden'); el.textContent = msg; }
}
export function startScanning() {
  const s = store.scanner;
  if (s.running) return;
  s.running = true;
  log(`Scanner started — polling Binance every 15s (${tfDisplay(store.dataset.interval)} candles)`);
  pollOnce();
  s.timer = setInterval(pollOnce, 15000);
  emit('scannerState', s.state);
}
export function stopScanning() {
  const s = store.scanner;
  s.running = false;
  if (s.timer) clearInterval(s.timer);
  s.timer = null;
  setState('IDLE');
  log('Scanner stopped by user');
  emit('scannerState', 'IDLE');
}
