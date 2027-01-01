// engine/discovery.js — Reclaim DISCOVERY protocol (Phase 3, additive)
// ─────────────────────────────────────────────────────────────────────────────
// Purpose: DISCOVER conditions under which the EMA20 reclaim concept works —
// long AND short — under identical locked accounting, instead of forcing the
// long setup to look profitable. Nothing here changes the locked BASE engine,
// the MTF module, or any existing output.
//
// Protocol (pre-registered, enforced by code):
//   1. SEALED HOLDOUT — the most recent `sealedFraction` of candles (per frame,
//      default 15%) is excluded from ALL estimation. Discovery runs on the
//      remaining history only. The holdout is consumed only by an explicit,
//      single-shot validation pass (UI button / CLI --sealed), which stamps
//      consumption into the manifest.
//   2. DIRECTION-AGNOSTIC — both sides are evaluated symmetrically with the
//      same costs, splits, simulator structure, and FDR rules. Neither side is
//      assumed better.
//       LONG  (BASE, locked reference): open ≤ EMA20 < close → buy reclaim
//       SHORT (new, pre-registered mirror): open ≥ EMA20 > close → short rejection
//       Entry = next open · Stop = signal candle low (long) / high (short)
//       Targets = entry ± k·risk, k=1..5 (+1.5R diagnostic) · same fees/slippage ·
//       ambiguous same-bar stop+target ⇒ never a win · chronological 60/20/20
//       INSIDE the discovery window · BH-FDR per (tf × direction × family)
//   3. POCKETS — train-FDR-surviving conditions are stratified by regime
//      (bull/bear/sideways) on the validation+test buckets; (condition × regime)
//      cells are themselves BH-corrected inside their family.
//   4. CANDIDATE GATES — a rule/pocket is published as a candidate ONLY IF:
//       (a) train FDR q < 0.05 (win-2R family),
//       (b) n ≥ 30 in discovery-test bucket (overall) or ≥ 25 in the regime cell,
//       (c) same-sign uplift in the validation bucket (replication),
//       (d) net E[R] @2R after costs > 0 in discovery-test,
//       (e) pocket cell FDR q < 0.05 within the cell family.
//   5. The report NEVER ranks anything by train performance. Train numbers are
//      shown only for audit; selection is validation+test guided and FDR-gated.
//   6. If nothing passes, the output says so plainly. That is a discovery too.
// ─────────────────────────────────────────────────────────────────────────────
import { INTERVAL_MS, TF_DISPLAY, validateCandles, resampleToPeriod } from './data.js';
import { computeIndicators } from './indicators.js';
import { signalFeatures, computeDerived } from './features.js';
import { findSignals, buildSignalRecord, netExpectancy } from './signals.js';
import { twoProportionZTest, benjaminiHochberg, median } from './stats.js';
import {
  resolveFrames, buildConditionCatalog, contextAt, partnerIndexAt, evaluateRecords,
} from './mtf.js';
import { chronologicalSplit } from './research.js';

const TF_ORDER = ['15m', '30m', '1h', '4h', '1d'];
const MIN_PARTNER_BARS = 40;
const MIN_DISCO_SIGNALS = 60;
const MIN_TEST_BUCKET = 30;
const MIN_REGIME_CELL = 25;

// ── SHORT-side outcome simulator (mirror of simulateOutcome; long code untouched) ──
export function simulateShortOutcome(candles, signalIndex, params = {}) {
  const feeRate = params.feeRate ?? 0.00045;
  const slippage = params.slippage ?? 0.0002;
  const costPerSide = feeRate + slippage;
  const maxBars = params.maxBars ?? 500;
  const i = signalIndex;
  if (i + 1 >= candles.length) return null;

  const entry = candles[i + 1].o;
  const stop = candles[i].h;
  const risk = stop - entry;
  if (!(risk > 0)) return null; // stop <= entry: invalid for a short per definition

  const targets = [1, 2, 3, 4, 5].map(k => entry - k * risk);
  const targetHalf = entry - 1.5 * risk;
  const end = Math.min(candles.length - 1, i + 1 + maxBars - 1);

  const targetTouch = [null, null, null, null, null];
  let targetHalfTouch = null, stopTouch = null, exitBar = null, mfe = 0, mae = 0;
  for (let j = i + 1; j <= end; j++) {
    const bar = candles[j];
    if (stopTouch === null && targetTouch[4] === null) {
      mfe = Math.max(mfe, entry - bar.l);
      mae = Math.max(mae, bar.h - entry);
    }
    const hitStop = bar.h >= stop;
    for (let k = 0; k < 5; k++) {
      if (targetTouch[k] === null && bar.l <= targets[k]) targetTouch[k] = j;
    }
    if (targetHalfTouch === null && bar.l <= targetHalf) targetHalfTouch = j;
    if (hitStop && stopTouch === null) stopTouch = j;
    if (stopTouch !== null || targetTouch[4] !== null) { exitBar = j; break; }
  }
  if (exitBar === null) exitBar = end;

  const resolve = (tj) => {
    const sj = stopTouch;
    if (tj === null && sj === null) return 'open';
    if (tj !== null && sj === null) return 'win';
    if (tj === null && sj !== null) return 'loss';
    if (tj < sj) return 'win';
    if (tj > sj) return 'loss';
    return 'ambiguous';
  };
  const resolution = targetTouch.map(resolve);
  const resolutionHalf = resolve(targetHalfTouch);
  const barsTo = (idx) => (idx === null ? null : idx - i);
  const costWin = (k) => ((entry + targets[k]) * costPerSide) / risk;
  const costLoss = ((entry + stop) * costPerSide) / risk;
  return {
    entry, stop, risk,
    riskPct: (risk / entry) * 100,
    targets,
    costPerSide, feeRate, slippage,
    stopTouchIndex: stopTouch,
    targetTouchIndex: targetTouch.slice(),
    resolution, ambiguousCount: resolution.filter(r => r === 'ambiguous').length,
    mfe, mae,
    mfeR: mfe / risk, maeR: mae / risk,
    resolutionHalf, targetHalfTouch, barsToHalfTarget: targetHalfTouch === null ? null : targetHalfTouch - i,
    netRWinHalf: 1.5 - ((entry + targetHalf) * costPerSide) / risk,
    barsToStop: barsTo(stopTouch),
    barsToTarget: targetTouch.map(barsTo),
    netRWin: [1, 2, 3, 4, 5].map(k => k - costWin(k - 1)),
    netRLoss: -1 - costLoss,
    resolvedBars: exitBar - i,
    entryTime: candles[i + 1].t,
    entryIndex: i + 1,
    direction: 'short',
  };
}

// SHORT signal: open ≥ EMA20 AND close < EMA20 (mirror of locked BASE reclaim)
export function findShortSignals(candles, ind, { minIndex = 200 } = {}) {
  const out = [];
  for (let i = minIndex; i < candles.length; i++) {
    const em = ind.ema20[i];
    if (!Number.isFinite(em)) continue;
    const c = candles[i];
    const baseShort = c.o >= em && c.c < em;
    if (!baseShort) continue;
    out.push({ index: i, time: candles[i].t, variations: { baseShort: true }, hasEntry: i + 1 < candles.length });
  }
  return out;
}

export function buildShortSignalRecord(candles, ind, der, detection, params) {
  const i = detection.index;
  const features = signalFeatures(candles, ind, der, i, null);
  const outcome = simulateShortOutcome(candles, i, params);
  if (!outcome) return null;
  const c = candles[i];
  return {
    index: i, time: c.t, iso: new Date(c.t).toISOString(),
    open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v,
    ema20: ind.ema20[i],
    variations: detection.variations,
    hasEntry: detection.hasEntry,
    features,
    outcome,
    direction: 'short',
  };
}

function buildShortSignalRecordsForTf(sigTf, frames, params) {
  const frame = frames[sigTf];
  const { candles, ind } = frame;
  const der = computeDerived(candles);
  const detections = findShortSignals(candles, ind, { minIndex: 200 });
  const tfMs = frame.tfMs;
  const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
  const records = [];
  for (const det of detections) {
    if (!det.hasEntry) continue;
    const rec = buildShortSignalRecord(candles, ind, der, det, params);
    if (!rec) continue;
    rec.tf = sigTf;
    rec.signalCloseTime = candles[det.index].t + tfMs;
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

// Long records via the locked BASE engine (detection + outcome untouched),
// context attached by the same rule.
function buildLongSignalRecordsForTf(sigTf, frames, params) {
  const frame = frames[sigTf];
  const { candles, ind } = frame;
  const der = computeDerived(candles);
  const detections = findSignals(candles, ind, der, { minIndex: 200 });
  const tfMs = frame.tfMs;
  const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
  const records = [];
  for (const det of detections) {
    if (!det.hasEntry) continue;
    const rec = buildSignalRecord(candles, ind, der, det, params, null);
    if (!rec) continue;
    rec.tf = sigTf;
    rec.direction = 'long';
    rec.signalCloseTime = candles[det.index].t + tfMs;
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

// ── Sealed holdout ───────────────────────────────────────────────────────────
export function sealedHoldoutIndex(nCandles, sealedFraction) {
  const sealedCount = Math.max(0, Math.floor(nCandles * sealedFraction));
  return { sealedCount, sealedStartIdx: nCandles - sealedCount };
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
const win2 = (r) => { const res = r.outcome?.resolution?.[1]; if (!res || res === 'ambiguous') return null; return res === 'win' ? 1 : 0; };
const fail1 = (r) => { const res = r.outcome?.resolution?.[0]; if (!res || res === 'ambiguous') return null; return res === 'loss' ? 1 : 0; };
const REGIMES = ['bull', 'bear', 'sideways'];

export async function runDiscovery(framesByTfRaw, params = {}, onProgress = null) {
  const t0 = Date.now();
  const feeRate = params.feeRate ?? 0.00045, slippage = params.slippage ?? 0.0002;
  const sealedFraction = params.sealedFraction ?? 0.15;
  const dataNote = params.dataNote ?? null;
  const holdoutOpens = params.holdoutOpens ?? 0;
  const yieldTick = () => new Promise(r => setTimeout(r, 0));
  const { frames, coverage, baseTf } = resolveFrames(framesByTfRaw);
  const allRows = [];
  const regimeCells = [];
  const perTf = {};
  const sealedSpec = {};

  for (const sigTf of TF_ORDER) {
    if (!frames[sigTf]) { perTf[sigTf] = { status: 'missing', note: `no ${TF_DISPLAY[sigTf]} candles provided — side not tested` }; continue; }
    const frame = frames[sigTf];
    const nCandles = frame.candles.length;
    const { sealedCount, sealedStartIdx } = sealedHoldoutIndex(nCandles, sealedFraction);
    const sealedStartT = frame.candles[sealedStartIdx]?.t ?? Number.POSITIVE_INFINITY;
    sealedSpec[sigTf] = {
      sealedFraction,
      sealedCandles: sealedCount,
      sealedStart: Number.isFinite(sealedStartT) ? new Date(sealedStartT).toISOString() : null,
      sealedEnd: sealedCount ? new Date(frame.candles[nCandles - 1].t).toISOString() : null,
      note: 'excluded from every discovery calculation below',
    };
    onProgress?.({ phase: 'signals', tf: sigTf });
    const directionRecords = {};
    directionRecords.long = buildLongSignalRecordsForTf(sigTf, frames, { feeRate, slippage });
    directionRecords.short = buildShortSignalRecordsForTf(sigTf, frames, { feeRate, slippage });

    perTf[sigTf] = { status: 'done', sealed: sealedSpec[sigTf], directions: {} };

    for (const direction of ['long', 'short']) {
      const recordsAll = directionRecords[direction];
      const discovery = recordsAll.filter(r => r.signalCloseTime < sealedStartT);
      const sealed = recordsAll.filter(r => r.signalCloseTime >= sealedStartT);
      const block = {
        direction,
        totalDetected: recordsAll.length,
        sealedSignals: sealed.length,
        discoverySignals: discovery.length,
      };
      if (discovery.length < MIN_DISCO_SIGNALS) {
        block.status = 'insufficient';
        block.note = `${discovery.length} discovery-window reclaims — need ≥${MIN_DISCO_SIGNALS}. Sealed holdout untouched (${sealed.length} signals held back).`;
        perTf[sigTf].directions[direction] = block;
        continue;
      }
      // Baseline on the discovery window only (NOT comparable to full-sample numbers)
      const sp = chronologicalSplit(discovery);
      block.splits = { train: sp.train.length, validation: sp.validation.length, test: sp.test.length };
      block.baselineDiscovery = evaluateRecords(discovery);
      block.baselineTest = evaluateRecords(sp.test);
      block.baselineValidation = evaluateRecords(sp.validation);

      // Conditions — same catalog as MTF, direction-agnostic predicates
      const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
      const catalog = buildConditionCatalog(sigTf, partners);
      const train = sp.train;
      const fnWin = (k) => (r) => { const res = r.outcome?.resolution?.[k]; if (!res || res === 'ambiguous') return null; return res === 'win' ? 1 : 0; };
      const condStats = [];
      for (let ci = 0; ci < catalog.length; ci++) {
        const cond = catalog[ci];
        const pred = buildDiscoPred(cond, train);
        if (!pred) { condStats.push({ cond, pred: null }); continue; }
        const trW = statsFamily(train, pred, fnWin(1), 30);
        const vaW = statsFamily(sp.validation, pred, fnWin(1), 12);
        const teW = statsFamily(sp.test, pred, fnWin(1), 12);
        const trF = statsFamily(train, pred, fail1, 30);
        const trSub = train.filter(pred), vaSub = sp.validation.filter(pred), teSub = sp.test.filter(pred);
        condStats.push({
          cond, pred,
          trW, vaW, teW, trF,
          mTrain: evaluateRecords(trSub), mValid: evaluateRecords(vaSub), mTest: evaluateRecords(teSub),
        });
        if (ci % 60 === 59) await yieldTick();
      }
      // Family FDR: win2R pool and failure pool, per (tf × direction)
      const winPool = condStats.filter(c => Number.isFinite(c.trW?.p));
      const qWin = benjaminiHochberg(winPool.map(c => c.trW.p));
      winPool.forEach((c, i) => { c.qWin = qWin[i]; });
      const failPool = condStats.filter(c => Number.isFinite(c.trF?.p));
      const qFail = benjaminiHochberg(failPool.map(c => c.trF.p));
      failPool.forEach((c, i) => { c.qFail = qFail[i]; });

      const rows = condStats.map(c => {
        const cond = c.cond;
        if (!c.pred) return { tf: sigTf, direction, id: cond.id, label: cond.label, type: cond.type, partners: (cond.partners ?? []).join('|'), signPattern: cond.signPattern ?? '', kind: cond.kind, status: 'insufficient' };
        const verdictWin = classifyDisco(c.trW, c.vaW, c.teW, c.qWin, false);
        const verdictFail = classifyDisco(c.trF, { uplift: null }, { uplift: null }, c.qFail, true);
        return {
          tf: sigTf, direction,
          id: cond.id, label: cond.label, type: cond.type, partners: (cond.partners ?? []).join('|'), signPattern: cond.signPattern ?? '', kind: cond.kind,
          nTrain: c.trW.nPres + c.trW.nAbs, nValid: (c.vaW?.nPres ?? 0) + (c.vaW?.nAbs ?? 0), nTest: (c.teW?.nPres ?? 0) + (c.teW?.nAbs ?? 0),
          nCondTrain: c.trW.nPres, nCondValid: c.vaW?.nPres ?? 0, nCondTest: c.teW?.nPres ?? 0,
          trainRate: c.trW.ratePres, validRate: c.vaW?.ratePres ?? null, testRate: c.teW?.ratePres ?? null,
          trainUplift: c.trW.uplift, validUplift: c.vaW?.uplift ?? null, testUplift: c.teW?.uplift ?? null,
          trainP: c.trW.p, trainQ: c.qWin ?? null,
          metricsTrain: c.mTrain, metricsValid: c.mValid, metricsTest: c.mTest,
          verdictWin, verdictFail,
        };
      });

      // Regime pockets: only train-FDR-survivors, test bucket, family-corrected
      const pocketCandidates = [];
      for (const c of condStats) {
        if (!c.pred || !Number.isFinite(c.qWin) || c.qWin >= 0.05) continue;
        for (const reg of REGIMES) {
          const regTest = sp.test.filter(r => (r.features?.regime ?? 'unknown') === reg);
          const P = rateFor(regTest, c.pred, win2);
          const A = rateFor(regTest, (r) => !c.pred(r), win2);
          if (P.n < MIN_REGIME_CELL || A.n < MIN_REGIME_CELL) { continue; }
          const t = twoProportionZTest(P.hit, P.n, A.hit, A.n);
          pocketCandidates.push({
            tf: sigTf, direction, condId: c.cond.id, label: c.cond.label, regime: reg,
            n: P.n, hit: P.hit, complementN: A.n,
            uplift: t.diff, p: t.p,
            testExp2R: evaluateRecords(regTest.filter(c.pred)).exp2R,
            parentQ: c.qWin,
          });
        }
      }
      if (pocketCandidates.length) {
        const qs = benjaminiHochberg(pocketCandidates.map(c => c.p));
        pocketCandidates.forEach((c, i) => { c.cellQ = qs[i]; });
      }
      for (const pck of pocketCandidates) regimeCells.push(pck);

      // Candidate gates (all required)
      const gated = [];
      for (const c of condStats) {
        if (!c.pred) continue;
        if (!Number.isFinite(c.qWin) || c.qWin >= 0.05) continue;               // (a)
        if ((c.teW?.nPres ?? 0) < MIN_TEST_BUCKET) continue;                    // (b)
        const sameSign = (c.vaW?.uplift != null && c.trW.uplift != null && Math.sign(c.vaW.uplift) === Math.sign(c.trW.uplift));
        if (!sameSign) continue;                                                // (c)
        if (!(c.mTest?.exp2R > 0)) continue;                                    // (d)
        gated.push({
          tf: sigTf, direction, id: c.cond.id, label: c.cond.label, type: c.cond.type,
          partners: (c.cond.partners ?? []).join('|'),
          trainUplift: c.trW.uplift, validUplift: c.vaW?.uplift ?? null, testUplift: c.teW?.uplift ?? null,
          trainQ: c.qWin, nTest: c.teW?.nPres ?? 0, testRate: c.teW?.ratePres ?? null,
          testExp2R: c.mTest?.exp2R ?? null, testExp1R: c.mTest?.exp1R ?? null,
          testWin2R: c.mTest?.win2R ?? null, testProfitFactor: c.mTest?.profitFactor ?? null,
          sealedRequired: true,
        });
      }
      // Regime-pocket candidates join the candidate list (cell-level FDR + same gates on the pocket)
      for (const pck of pocketCandidates) {
        if (!(pck.cellQ < 0.05)) continue;                                      // (e)
        if (!(pck.testExp2R > 0)) continue;                                     // (d, cell)
        const raw = rows.find(r => r.id === pck.condId);
        if (!(raw?.metricsTest?.exp2R > 0) || !(raw?.nCondTest >= 12)) continue;
        gated.push({
          tf: sigTf, direction, id: `${pck.condId} @ ${pck.regime}`, label: `${pck.label} — regime ${pck.regime}`, type: 'regime-pocket',
          partners: raw?.partners ?? '',
          trainUplift: null, validUplift: null, testUplift: pck.uplift,
          trainQ: pck.parentQ, nTest: pck.n, testRate: null,
          testExp2R: pck.testExp2R, testExp1R: null, testWin2R: null, testProfitFactor: null,
          sealedRequired: true,
        });
      }

      block.conditionsTested = catalog.length;
      block.rows = rows;
      block.candidates = gated;
      block.pocketCellsTested = pocketCandidates.length;
      block.status = 'done';
      perTf[sigTf].directions[direction] = block;
      allRows.push(...rows);
    }
    onProgress?.({ phase: 'tf-done', tf: sigTf });
    await yieldTick();
  }

  const candidates = [];
  for (const sigTf of TF_ORDER) {
    const d = perTf[sigTf]?.directions;
    if (!d) continue;
    for (const dir of ['long', 'short']) candidates.push(...(d[dir]?.candidates ?? []));
  }

  const runtimeMs = Date.now() - t0;
  return {
    summary: buildSummary({ t0, runtimeMs, coverage, baseTf, feeRate, slippage, sealedFraction, sealedSpec, perTf, dataNote, holdoutOpens, candidates }),
    perTf, sealedSpec, coverage, baseTf,
    conditions: allRows,
    regimeCells,
    candidates,
    params: { feeRate, slippage, sealedFraction },
    generatedAt: new Date().toISOString(),
  };
}

function buildDiscoPred(cond, train) {
  if (cond.kind === 'bool') return (r) => cond.fn(r.mtfCtx ?? {});
  const vals = train.map(r => r.mtfCtx?.[cond.partner]?.[cond.numKey]).filter(Number.isFinite);
  if (vals.length < 60) return null;
  const med = median(vals);
  return (r) => { const v = r.mtfCtx?.[cond.partner]?.[cond.numKey]; return Number.isFinite(v) && v >= med; };
}

function statsFamily(records, pred, fn, minN) {
  const P = rateFor(records, pred, fn);
  const A = rateFor(records, (r) => !pred(r), fn);
  if (P.n < minN || A.n < minN) return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: null, p: null, insufficient: true };
  const t = twoProportionZTest(P.hit, P.n, A.hit, A.n);
  return { nPres: P.n, nAbs: A.n, ratePres: P.rate, rateAbs: A.rate, uplift: t.diff, z: t.z, p: t.p, insufficient: false };
}

function classifyDisco(tr, va, te, q, isFailure) {
  if (isFailure) return Number.isFinite(q) && q < 0.05 && Math.abs(tr.uplift ?? 0) >= 0.03 ? 'failure' : 'unreliable';
  const trU = tr?.uplift, vaU = va?.uplift, teU = te?.uplift;
  const sTr = Math.sign(trU ?? 0);
  const ok = (x) => x == null ? null : Math.sign(x) === sTr;
  if (Number.isFinite(q) && q < 0.05) {
    if (ok(vaU) === true && ok(teU) === true) return 'promising';
    if (ok(vaU) === false && ok(teU) === false) return 'unreliable';
    return 'weak';
  }
  if (Number.isFinite(q) && q < 0.1 && ok(vaU) === true) return 'weak';
  return 'unreliable';
}

function buildSummary({ t0, runtimeMs, coverage, baseTf, feeRate, slippage, sealedFraction, sealedSpec, perTf, dataNote, holdoutOpens, candidates }) {
  const perDirection = {};
  let conditionsTested = 0, rowsEmitted = 0;
  for (const [tf, blk] of Object.entries(perTf)) {
    perDirection[tf] = {};
    for (const dir of ['long', 'short']) {
      const d = blk.directions?.[dir];
      if (!d) { perDirection[tf][dir] = { status: blk.status ?? 'missing' }; continue; }
      perDirection[tf][dir] = {
        status: d.status,
        totalDetected: d.totalDetected,
        discoverySignals: d.discoverySignals,
        sealedSignals: d.sealedSignals,
        splits: d.splits ?? null,
        conditionsTested: d.conditionsTested ?? null,
        baselineTestExp2R: d.baselineTest?.exp2R ?? null,
        baselineTestWin2R: d.baselineTest?.win2R ?? null,
        candidates: d.candidates?.length ?? 0,
      };
      conditionsTested += d.conditionsTested ?? 0;
      rowsEmitted += d.rows?.length ?? 0;
    }
  }
  return {
    engine: 'ema20-reclaim-discovery-1.0 (additive; locked BASE engine untouched)',
    generatedAt: new Date().toISOString(),
    runtimeMs,
    dataNote,
    holdoutOpens,
    protocol: {
      sealedFraction,
      sealedRule: 'most recent candles per timeframe excluded from ALL discovery estimation; consumed only by explicit single-shot sealed validation',
      sealedSpec,
      directionAgnostic: 'long (BASE locked) and short (pre-registered mirror: open ≥ EMA20 > close, stop = signal high) evaluated symmetrically — neither assumed better',
      gates: ['train FDR q<0.05 (win-2R family)', 'discovery-test n≥30 (bucket) / ≥25 (regime pocket)', 'validation same-sign uplift (replication)', 'net E[R]@2R after costs > 0 in discovery-test', 'regime-pocket cell FDR q<0.05'],
      costs: { feeRate, slippage, adverseNote: 'round-trip taker + slippage both sides; ambiguous same-bar hits never win; net of fees everywhere' },
      splits: 'chronological 60/20/20 inside the discovery window only; holdout never enters these splits',
      ranking: 'train performance is NEVER used for ranking; candidates are FDR-gated + OOS-gated; final confirmation requires one sealed-holdout unlock',
    },
    coverage,
    baseTimeframe: TF_DISPLAY[baseTf] ?? baseTf ?? null,
    perDirection,
    totals: { conditionsTested, rowsEmitted, candidates: candidates.length },
    candidates,
  };
}

// ── Sealed holdout validation — SINGLE SHOT, explicit consumption only ──────
// Evaluates ALREADY-FROZEN candidate ids (from a discovery run) on the sealed
// tail of each timeframe. Nothing here may be used to re-pick or tweak rules:
// callers stamp consumption and surface it loudly.
export async function runSealedValidation(framesByTfRaw, candidates, params = {}) {
  const feeRate = params.feeRate ?? 0.00045, slippage = params.slippage ?? 0.0002;
  const sealedFraction = params.sealedFraction ?? 0.15;
  const { frames, coverage, baseTf } = resolveFrames(framesByTfRaw);
  const results = [];
  const sealedSpec = {};

  for (const sigTf of TF_ORDER) {
    if (!frames[sigTf]) continue;
    const frame = frames[sigTf];
    const n = frame.candles.length;
    const { sealedStartIdx } = sealedHoldoutIndex(n, sealedFraction);
    const sealedStartT = frame.candles[sealedStartIdx]?.t ?? Number.POSITIVE_INFINITY;
    sealedSpec[sigTf] = {
      sealedCandles: n - sealedStartIdx,
      sealedStart: Number.isFinite(sealedStartT) ? new Date(sealedStartT).toISOString() : null,
    };
    const partners = TF_ORDER.filter(p => p !== sigTf && frames[p]);
    const catalog = buildConditionCatalog(sigTf, partners);
    const builderCache = {};
    const builders = {
      long: () => (builderCache.long ??= buildLongSignalRecordsForTf(sigTf, frames, { feeRate, slippage })),
      short: () => (builderCache.short ??= buildShortSignalRecordsForTf(sigTf, frames, { feeRate, slippage })),
    };
    const directionCache = {};
    const baselineSealed = {};
    for (const direction of ['long', 'short']) {
      const recs = builders[direction]();
      const sealed = recs.filter(r => r.signalCloseTime >= sealedStartT);
      baselineSealed[direction] = evaluateRecords(sealed);
      directionCache[direction] = sealed;
      builderCache[direction + '_sealed'] = sealed;
    }
    const tfCandidates = candidates.filter(c => c.tf === sigTf);
    for (const cand of tfCandidates) {
      const direction = cand.direction;
      const sealed = directionCache[direction] ?? [];
      const rawId = String(cand.id).split(' @ ')[0]; // regime pockets carry ' @ regime'
      const isPocket = String(cand.id).includes(' @ ');
      const regime = isPocket ? String(cand.id).split(' @ ')[1] : null;
      const cond = catalog.find(c => c.id === rawId);
      let pred = null;
      if (cond) {
        if (cond.kind === 'bool') pred = (r) => cond.fn(r.mtfCtx ?? {});
        else {
          // numeric predicate: refit train median on the DISCOVERY portion only (never on sealed)
          const disc = builders[direction]().filter(r => r.signalCloseTime < sealedStartT);
          const trainEnd = Math.floor(disc.length * 0.6);
          const vals = disc.slice(0, trainEnd).map(r => r.mtfCtx?.[cond.partner]?.[cond.numKey]).filter(Number.isFinite);
          if (vals.length >= 60) {
            const med = median(vals);
            pred = (r) => { const v = r.mtfCtx?.[cond.partner]?.[cond.numKey]; return Number.isFinite(v) && v >= med; };
          }
        }
      }
      let scoped = pred ? sealed.filter(pred) : [];
      if (regime) scoped = scoped.filter(r => (r.features?.regime ?? 'unknown') === regime);
      const m = evaluateRecords(scoped);
      const n = m.n;
      const confirmed = n >= 30 && Number.isFinite(m.exp2R) && m.exp2R > 0;
      results.push({
        tf: sigTf, direction, id: cand.id, label: cand.label,
        type: cand.type, regime,
        sealedN: n,
        sealedWin2R: m.win2R, sealedExp2R: m.exp2R, sealedExp1R: m.exp1R,
        sealedProfitFactor: m.profitFactor, sealedMaxDrawdownR: m.maxDrawdownR,
        sealedStopBefore1R: m.stopBefore1R,
        confirmed,
        verdict: n < 30 ? 'insufficient-sealed-sample' : confirmed ? 'CONFIRMED-UNDER-HOLDOUT' : 'NOT-CONFIRMED (reject or shelve)',
      });
    }
    // attach sealed baselines per TF for context
    for (const direction of ['long', 'short']) {
      results.push({
        tf: sigTf, direction,
        id: `__baseline_${direction}`, label: `Sealed-holdout BASE (${direction}, locked) — context only`,
        type: 'baseline', regime: null,
        sealedN: baselineSealed[direction].n,
        sealedWin2R: baselineSealed[direction].win2R, sealedExp2R: baselineSealed[direction].exp2R, sealedExp1R: baselineSealed[direction].exp1R,
        sealedProfitFactor: baselineSealed[direction].profitFactor, sealedMaxDrawdownR: baselineSealed[direction].maxDrawdownR,
        sealedStopBefore1R: baselineSealed[direction].stopBefore1R,
        confirmed: null,
        verdict: 'context (locked BASE on sealed tail)',
      });
    }
  }
  return {
    engine: 'ema20-reclaim-discovery-1.0 sealed validation (single-shot)',
    generatedAt: new Date().toISOString(),
    consumedAt: new Date().toISOString(),
    warning: 'This file is an audit stamp: the sealed holdout was unlocked once for THIS candidate set. Re-picking rules from these numbers burns the holdout; treat any second unlock as invalidating prior conclusions.',
    params: { feeRate, slippage, sealedFraction },
    sealedSpec,
    candidatesTested: candidates.length,
    results,
  };
}
