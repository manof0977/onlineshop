// engine/research.js — historical research engine
// Chronological 60/20/20 split, FDR-corrected feature discovery, walk-forward stability,
// regime segmentation, kNN "similar setups" retrieval. NO lookahead anywhere.

import { FEATURE_REGISTRY } from './features.js';
import { aggregateOutcomes, netExpectancy, buildSignalRecord, findSignals } from './signals.js';
import { computeIndicators, atr } from './indicators.js';
import { computeDerived, computeHtf } from './features.js';
import { INTERVAL_MS, htfMinutesFor } from './data.js';
import { mean, median, twoProportionZTest, benjaminiHochberg, wilsonInterval } from './stats.js';

export const MIN_BUCKET_TRAIN = 20;
export const MIN_BUCKET_VALID = 8;
export const SPLIT = [0.6, 0.2, 0.2];

export function prepareFrame(candles, { includeHtf = true, interval = '15m' } = {}) {
  const ind = computeIndicators(candles);
  const der = computeDerived(candles);
  const htf = includeHtf ? computeHtf(candles, INTERVAL_MS[interval] ?? 900_000, htfMinutesFor(interval)) : null;
  return { ind, der, htf };
}

export function buildDataset(candles, params, { includeHtf = true, interval = null, progress = null } = {}) {
  const tf = interval ?? params?.interval ?? '15m';
  const { ind, der, htf } = prepareFrame(candles, { includeHtf, interval: tf });
  const detections = findSignals(candles, ind, der, { minIndex: 200 });
  const records = [];
  for (let k = 0; k < detections.length; k++) {
    const rec = buildSignalRecord(candles, ind, der, detections[k], params, htf);
    if (rec.outcome) records.push(rec);
    if (progress && (k % 500 === 0)) progress(k, detections.length);
  }
  return records;
}

// Chronological split of a signal list (must already be time-ordered)
export function chronologicalSplit(records) {
  const n = records.length;
  const tEnd = Math.floor(n * SPLIT[0]);
  const vEnd = Math.floor(n * (SPLIT[0] + SPLIT[1]));
  return { train: records.slice(0, tEnd), validation: records.slice(tEnd, vEnd), test: records.slice(vEnd) };
}

export function variationRecords(records, variationId) {
  return records.filter(r => r.variations[variationId]);
}

function bucketValue(key, type, trainMedian) {
  if (type === 'bool') return (f) => !!f[key];
  return (f) => Number.isFinite(f[key]) && f[key] >= trainMedian;
}

function rate(records, predicate, outcomeOf) {
  let n = 0, hit = 0;
  for (const r of records) {
    if (!predicate(r.features)) continue;
    const o = outcomeOf(r);
    if (o === null) continue; // excluded (e.g., ambiguous trades under 'exclude' accounting)
    n++;
    if (o === 1) hit++;
  }
  return { n, hit, rate: n ? hit / n : null };
}

// Outcome evaluators — accounting 'exclude' removes ambiguous trades entirely
const outcomeFns = (k, accounting = 'exclude') => (r) => {
  const res = r.outcome.resolution[k];
  if (res === 'win') return 1;
  if (res === 'loss') return 0;
  if (res === 'ambiguous') {
    if (accounting === 'exclude') return null;
    return accounting === 'win' ? 1 : 0;
  }
  return null; // open — unresolved, excluded
};
const stopBefore1RFn = (accounting = 'exclude') => (r) => {
  const res = r.outcome.resolution[0];
  if (res === 'loss') return 1;  // stopped before/at 1R without winning it
  if (res === 'win') return 0;
  if (res === 'ambiguous') {
    if (accounting === 'exclude') return null;
    return accounting === 'loss' ? 1 : 0; // ambiguous → count as loss in conservative mode
  }
  return null;
};

// ── Feature discovery ───────────────────────────────────────────────
export function discoverFeatures(train, validation, test, { accounting = 'exclude', targetKeys = [0, 1, 2, 3, 4] } = {}) {
  const findings = [];
  const families = [];

  const outcomeSpecs = [];
  for (const k of targetKeys) outcomeSpecs.push({ id: `win${k + 1}R`, label: `Reaches ${k + 1}R before stop`, fn: outcomeFns(k, accounting), failure: false });
  outcomeSpecs.push({ id: 'stopBefore1R', label: 'Stopped before 1R', fn: stopBefore1RFn(accounting), failure: true });

  for (const spec of outcomeSpecs) {
    // Pre-compute medians on train for numeric features
    const numerics = FEATURE_REGISTRY.filter(([, , , t]) => t === 'num').map(([k]) => k);
    const medians = {};
    for (const key of numerics) {
      const vs = train.map(r => r.features[key]).filter(Number.isFinite);
      medians[key] = vs.length ? median(vs) : NaN;
    }

    const raw = [];
    for (const [key, label, group, type] of FEATURE_REGISTRY) {
      const med = medians[key];
      const bin = bucketValue(key, type, med);
      const trP = rate(train, bin, spec.fn);
      const trA = rate(train, (f) => !bin(f), spec.fn);
      if (trP.n < MIN_BUCKET_TRAIN || trA.n < MIN_BUCKET_TRAIN) {
        raw.push({ key, label, group, type, threshold: type === 'num' ? med : null, insufficient: true });
        continue;
      }
      const tr = twoProportionZTest(trP.hit, trP.n, trA.hit, trA.n);
      const vaP = rate(validation, bin, spec.fn), vaA = rate(validation, (f) => !bin(f), spec.fn);
      const teP = rate(test, bin, spec.fn), teA = rate(test, (f) => !bin(f), spec.fn);
      const va = (vaP.n >= MIN_BUCKET_VALID && vaA.n >= MIN_BUCKET_VALID) ? twoProportionZTest(vaP.hit, vaP.n, vaA.hit, vaA.n) : { z: NaN, p: NaN, diff: NaN };
      const te = (teP.n >= MIN_BUCKET_VALID && teA.n >= MIN_BUCKET_VALID) ? twoProportionZTest(teP.hit, teP.n, teA.hit, teA.n) : { z: NaN, p: NaN, diff: NaN };
      raw.push({
        key, label, group, type, threshold: type === 'num' ? med : null, insufficient: false,
        train: { nPres: trP.n, nAbs: trA.n, ratePres: trP.rate, rateAbs: trA.rate, uplift: tr.diff, z: tr.z, p: tr.p },
        validation: { nPres: vaP.n, nAbs: vaA.n, ratePres: vaP.rate, rateAbs: vaA.rate, uplift: Number.isFinite(va.diff) ? va.diff : null, z: va.z, p: va.p },
        test: { nPres: teP.n, nAbs: teA.n, ratePres: teP.rate, rateAbs: teA.rate, uplift: Number.isFinite(te.diff) ? te.diff : null, z: te.z, p: te.p },
      });
    }
    // FDR within this family (only for tests that ran)
    const testable = raw.filter(r => !r.insufficient);
    const qvals = benjaminiHochberg(testable.map(r => r.train.p));
    testable.forEach((r, idx) => { r.train.q = qvals[idx]; });
    families.push({ family: spec.id, tested: testable.length });

    for (const r of testable) {
      r.verdict = classifyFinding(r, spec.failure);
      r.outcomeFamily = spec.id;
      r.outcomeLabel = spec.label;
      findings.push(r);
    }
  }
  return { findings, families };
}

export function classifyFinding(r, isFailureOutcome = false) {
  const trQ = r.train.q ?? 1;
  const trU = r.train.uplift ?? 0;
  const vaU = r.validation.uplift, teU = r.test.uplift;
  const signOf = (x) => Number.isFinite(x) ? Math.sign(x) : 0;
  const trainSign = Math.sign(trU);
  const vaSign = signOf(vaU), teSign = signOf(teU);
  const vaOk = vaSign === 0 ? null : vaSign === trainSign;
  const teOk = teSign === 0 ? null : teSign === trainSign;
  const teP = r.test.p ?? 1;
  const MIN_EFFECT = 0.03; // 3 percentage points — below this, call it flat/weak

  if (isFailureOutcome) {
    // Failure characteristic = predicts stop-before-1R better than average
    if (trQ < 0.05 && Math.abs(trU) >= MIN_EFFECT && vaOk !== false && teOk !== false) return 'failure';
    return 'unreliable';
  }
  if (trU < 0) {
    // Significant negative effect on success = also a failure characteristic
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

// ── Combo discovery (pairs only; kept narrow to limit multiplicity) ──
export function discoverCombos(train, validation, test, findings, { accounting = 'exclude', targetK = 2, maxCandidates = 10, pairLimit = 12 } = {}) {
  const fam = `win${targetK}R`;
  const candidates = findings
    .filter(f => f.outcomeFamily === fam && !f.insufficient && (f.verdict === 'strong' || f.verdict === 'promising' || f.verdict === 'weak') && f.train.uplift > 0)
    .sort((a, b) => Math.abs(b.train.uplift) - Math.abs(a.train.uplift))
    .slice(0, maxCandidates)
    .map(f => f.key);
  const fn = outcomeFns(targetK - 1, accounting);
  const combos = [];
  for (let a = 0; a < candidates.length; a++) {
    for (let b = a + 1; b < candidates.length; b++) {
      const ka = candidates[a], kb = candidates[b];
      const binA = makeBinner(train, ka), binB = makeBinner(train, kb);
      const both = (f) => binA(f) && binB(f);
      const trP = rate(train, both, fn), trRest = rate(train, (f) => !(binA(f) && binB(f)), fn);
      if (trP.n < 15 || trRest.n < 15) continue;
      const tr = twoProportionZTest(trP.hit, trP.n, trRest.hit, trRest.n);
      const vaP = rate(validation, both, fn), vaRest = rate(validation, (f) => !(binA(f) && binB(f)), fn);
      const teP = rate(test, both, fn), teRest = rate(test, (f) => !(binA(f) && binB(f)), fn);
      combos.push({
        features: [ka, kb],
        train: { n: trP.n, rate: trP.rate, restRate: trRest.rate, uplift: tr.diff, p: tr.p },
        validation: { n: vaP.n, rate: vaP.rate, uplift: vaP.rate !== null && vaRest.rate !== null ? vaP.rate - vaRest.rate : null },
        test: { n: teP.n, rate: teP.rate, uplift: teP.rate !== null && teRest.rate !== null ? teP.rate - teRest.rate : null },
      });
    }
  }
  combos.sort((x, y) => (y.test.uplift ?? -Infinity) - (x.test.uplift ?? -Infinity));
  return combos.slice(0, pairLimit);
}
function makeBinner(train, key) {
  const vals = train.map(r => r.features[key]);
  const finite = vals.filter(Number.isFinite);
  const isBoolLike = finite.length === 0 || finite.every(v => v === 0 || v === 1 || typeof v === 'boolean');
  if (isBoolLike) return (f) => !!f[key];
  const med = median(finite);
  return (f) => Number.isFinite(f[key]) && f[key] >= med;
}

// ── Walk-forward stability (expanding window, 4 checkpoints) ────────
export function walkForward(records, { accounting = 'exclude', targetK = 2 } = {}) {
  const n = records.length;
  const checkpoints = [0.4, 0.6, 0.8].map(f => Math.floor(n * f));
  const fn = outcomeFns(targetK - 1, accounting);
  const folds = [];
  for (const cp of checkpoints) {
    const tr = records.slice(0, cp), te = records.slice(cp, Math.min(n, cp + Math.floor(n * 0.2)));
    folds.push({ trainSize: tr.length, testSize: te.length, train: tr, test: te });
  }
  return folds.map(f => {
    const perFeature = {};
    for (const [key, , , type] of FEATURE_REGISTRY) {
      const bin = makeBinner(f.train, key);
      const trP = rate(f.train, bin, fn), trA = rate(f.train, x => !bin(x), fn);
      const teP = rate(f.test, bin, fn), teA = rate(f.test, x => !bin(x), fn);
      if (trP.n >= 15 && trA.n >= 15 && teP.n >= 8 && teA.n >= 8) {
        perFeature[key] = { trainUplift: trP.rate - trA.rate, testUplift: (teP.rate ?? 0) - (teA.rate ?? 0) };
      }
    }
    return { trainSize: f.trainSize, testSize: f.testSize, perFeature };
  });
}

// ── Full per-variation research report ──────────────────────────────
export function researchVariation(records, variationId, params) {
  const vRecords = variationRecords(records, variationId);
  const n = vRecords.length;
  const { train, validation, test } = chronologicalSplit(vRecords);
  const byAccounting = {};
  for (const acc of ['exclude', 'loss']) {
    byAccounting[acc] = {
      overall: aggregateOutcomes(vRecords, acc),
      train: aggregateOutcomes(train, acc),
      validation: aggregateOutcomes(validation, acc),
      test: aggregateOutcomes(test, acc),
      netExpectancy: netExpectancy(vRecords, acc),
      netExpectancyTest: netExpectancy(test, acc),
    };
  }
  // Per-year and per-regime breakdown
  const perYear = {}, perRegime = {};
  for (const r of vRecords) {
    const y = new Date(r.time).getUTCFullYear();
    (perYear[y] ||= []).push(r);
    (perRegime[r.features.regime || 'unknown'] ||= []).push(r);
  }
  const yearReport = Object.entries(perYear).sort().map(([y, rs]) => ({ year: y, ...aggregateOutcomes(rs, 'exclude'), netExpectancy: netExpectancy(rs, 'exclude') }));
  const regimeReport = Object.entries(perRegime).map(([g, rs]) => ({ regime: g, ...aggregateOutcomes(rs, 'exclude'), netExpectancy: netExpectancy(rs, 'exclude') }));

  const { findings, families } = discoverFeatures(train, validation, test, { accounting: 'exclude' });
  // Label promising combos on 2R
  const combos = discoverCombos(train, validation, test, findings, { accounting: 'exclude', targetK: 2 });
  const wf = walkForward(vRecords, { accounting: 'exclude', targetK: 2 });

  // Overfitting detection: train-vs-test uplift gap for discovered candidates
  for (const f of findings) {
    const gap = (f.train.uplift ?? 0) - (f.test.uplift ?? 0);
    f.overfitGap = Number.isFinite(f.train.uplift) && Number.isFinite(f.test.uplift) ? gap : null;
    f.overfit = Number.isFinite(gap) && Math.abs(f.train.uplift) > 0.05 && gap > 0.15 && Math.sign(f.test.uplift ?? 0) !== Math.sign(f.train.uplift);
  }

  return {
    variationId,
    total: n,
    splitSizes: { train: train.length, validation: validation.length, test: test.length },
    firstSignal: vRecords[0]?.iso ?? null,
    lastSignal: vRecords[vRecords.length - 1]?.iso ?? null,
    outcomes: byAccounting,
    perYear: yearReport,
    perRegime: regimeReport,
    findings,
    families,
    walkForward: wf,
    combos,
  };
}

export function runResearch(candles, params) {
  const t0 = Date.now();
  const records = buildDataset(candles, params, { includeHtf: true, interval: params?.interval ?? null });
  const variations = ['base', 'v1', 'v2', 'v3', 'v4'];
  const perVariation = {};
  for (const v of variations) perVariation[v] = researchVariation(records, v, params);
  return {
    generatedAt: new Date().toISOString(),
    runtimeMs: Date.now() - t0,
    candleCount: candles.length,
    firstCandle: new Date(candles[0].t).toISOString(),
    lastCandle: new Date(candles[candles.length - 1].t).toISOString(),
    params,
    totalRecords: records.length,
    records, // retained for exports & kNN (not serialized wholesale to storage without trimming)
    perVariation,
  };
}

// ── kNN similar-setups retrieval ────────────────────────────────────
const SIM_KEYS = FEATURE_REGISTRY.map(([k]) => k);

export function similarSetups(records, targetRecord, k = 25) {
  const finite = (r) => SIM_KEYS.map(key => {
    const v = r.features[key];
    return typeof v === 'boolean' ? (v ? 1 : 0) : (Number.isFinite(v) ? v : NaN);
  });
  const vecs = records.map(r => ({ r, v: finite(r) }));
  // z-score normalization using dataset stats (skip NaN pairs)
  const dims = SIM_KEYS.length;
  const means = new Array(dims).fill(0), stds = new Array(dims).fill(1);
  const counts = new Array(dims).fill(0);
  for (const { v } of vecs) for (let d = 0; d < dims; d++) if (Number.isFinite(v[d])) { means[d] += v[d]; counts[d]++; }
  for (let d = 0; d < dims; d++) means[d] = counts[d] ? means[d] / counts[d] : 0;
  for (const { v } of vecs) for (let d = 0; d < dims; d++) if (Number.isFinite(v[d])) stds[d] += (v[d] - means[d]) ** 2;
  for (let d = 0; d < dims; d++) stds[d] = Math.sqrt(counts[d] ? stds[d] / counts[d] : 1) || 1;

  const tv = finite(targetRecord).map((x, d) => Number.isFinite(x) ? x : means[d]);
  const distances = [];
  for (const { r, v } of vecs) {
    if (r.index === targetRecord.index) continue;
    let acc = 0, used = 0;
    for (let d = 0; d < dims; d++) {
      const x = Number.isFinite(v[d]) ? v[d] : means[d];
      const diff = (x - tv[d]) / stds[d];
      acc += diff * diff; used++;
    }
    distances.push({ record: r, distance: Math.sqrt(acc / used) });
  }
  distances.sort((a, b) => a.distance - b.distance);
  const nearest = distances.slice(0, k);
  const outcomes = nearest.map(n => n.record.outcome);
  const agg = aggregateOutcomes(nearest.map(n => n.record), 'exclude');
  return { nearest, aggregate: agg, count: nearest.length };
}
