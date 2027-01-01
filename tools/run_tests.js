// tools/run_tests.js — Node test runner (no external deps)
import { ema, sma, stdev, rsi, atr, macd, adx, bollinger } from '../js/engine/indicators.js';
import { validateCandles, parseCsv, parseJsonCandles, resampleToPeriod, INTERVAL_MS, TIMEFRAMES, TF_DISPLAY, htfMinutesFor, htfLabel } from '../js/engine/data.js';
import { computeDerived } from '../js/engine/features.js';
import { detectVariations, findSignals, simulateOutcome, aggregateOutcomes, buildSignalRecord } from '../js/engine/signals.js';
import { computeIndicators } from '../js/engine/indicators.js';
import { runResearch, buildDataset, similarSetups } from '../js/engine/research.js';
import { scoreSignal } from '../js/engine/scoring.js';
import { exportSignalsCsv, exportBacktestCsv, exportFeatureComparisonCsv } from '../js/engine/exports.js';
import { generateSynthetic } from '../js/engine/synthetic.js';
import { unzipListEntries, unzipEntryText } from '../js/app/unzip.js';
import { monthlyKlineUrl, listArchiveMonths, fetchVisionArchive } from '../js/app/binance.js';

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; failures.push({ name, error: e }); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
const asyncTests = [];
function testAsync(name, fn) {
  asyncTests.push(async () => {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { failed++; failures.push({ name, error: e }); console.log(`  ✗ ${name}\n      ${e.message}`); }
  });
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertClose(a, b, tol, msg) { if (!Number.isFinite(a) || Math.abs(a - b) > tol) throw new Error(msg || `expected ${a} ≈ ${b} (±${tol})`); }
const approx = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const mkC = (t, o, h, l, c, v = 100) => ({ t, o, h, l, c, v });

console.log('\n── indicators ──────────────────────────────');
test('sma computes simple average with correct warmup', () => {
  const out = sma([1, 2, 3, 4, 5], 3);
  assert(Number.isNaN(out[0]) && Number.isNaN(out[1]), 'warmup should be NaN');
  assertClose(out[2], 2, 1e-12); assertClose(out[3], 3, 1e-12); assertClose(out[4], 4, 1e-12);
});
test('ema is SMA-seeded and follows +1 increments on arithmetic series', () => {
  const vals = Array.from({ length: 10 }, (_, i) => i + 1);
  const out = ema(vals, 3);
  assertClose(out[2], 2, 1e-12, 'seed = SMA(1,2,3) = 2');
  assertClose(out[3], 3, 1e-12); assertClose(out[4], 4, 1e-12); assertClose(out[9], 9, 1e-12);
});
test('ema matches hand-computed recursive value', () => {
  const vals = [10, 12, 11, 13, 15, 14, 16];
  const out = ema(vals, 3);
  const k = 0.5;
  const e3 = (10 + 12 + 11) / 3; // 11
  const e4 = 13 * k + e3 * (1 - k);
  const e5 = 15 * k + e4 * (1 - k);
  assertClose(out[2], e3, 1e-12); assertClose(out[3], e4, 1e-12); assertClose(out[4], e5, 1e-12);
});
test('stdev of constant series is 0; bollinger mid equals sma', () => {
  const consts = new Array(30).fill(7);
  const sd = stdev(consts, 20);
  assertClose(sd[19], 0, 1e-12);
  const closes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
  const bb = bollinger(closes, 20, 2);
  const midRef = sma(closes, 20);
  assertClose(bb.mid[20], midRef[20], 1e-9);
});
test('rsi of a strictly rising series is 100; bounded in [0,100]', () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i);
  const r = rsi(up, 14);
  assertClose(r[39], 100, 1e-9);
  const mixed = [44, 44.15, 43.9, 44.5, 43.5, 44.3, 45, 44.8, 45.4, 46.1, 45.6, 46, 46.8, 47.3, 46.5, 47.9];
  const r2 = rsi(mixed, 14);
  assert(r2[15] >= 0 && r2[15] <= 100, 'RSI out of bounds');
});
test('atr of constant-range candles equals the range', () => {
  const cs = Array.from({ length: 30 }, (_, i) => mkC(i * 900_000, 100, 103, 99, 101));
  const a = atr(cs, 14);
  // TR = max(h-l=4, |h-prevC|, |l-prevC|) — with close 101: max(4, 2, 2) = 4
  assertClose(a[29], 4, 1e-9);
});
test('macd histogram = macd - signal; adx within [0,100]', () => {
  const closes = generateSynthetic({ count: 300, seed: 7 }).map(c => c.c);
  const { macdLine, signal, histogram } = macd(closes, 12, 26, 9);
  const i = closes.length - 1;
  assertClose(histogram[i], macdLine[i] - signal[i], 1e-9);
  const cs = generateSynthetic({ count: 300, seed: 7 });
  const a = adx(cs, 14);
  const last = a[a.length - 1];
  assert(!Number.isNaN(last) && last >= 0 && last <= 100, 'ADX out of bounds');
});

console.log('\n── data ───────────────────────────────────');
test('validateCandles sorts, dedupes and repairs high/low', () => {
  const raw = [
    mkC(2000, 10, 11, 9, 10.5),   // will be sorted to front? no: t=2000 > t=1000
    mkC(1000, 10, 10.4, 9.6, 10.2), // high 10.4 < max(o,c)=10.2? no, 10.4 ok
    mkC(1000, 10, 10, 9, 10),      // duplicate t=1000 → dropped
    mkC(3000, 10, 10, 9, 9.9),     // high 10 < max(o,c)=10 → ok; low 9 > min(o,c)=9.9? no
  ];
  const v = validateCandles(raw, '15m');
  assert(v.clean.length === 3, `expected 3 clean candles, got ${v.clean.length}`);
  assert(v.clean[0].t === 1000 && v.clean[2].t === 3000, 'must be sorted ascending');
});
test('validateCandles repairs high < max(o,c)', () => {
  const v = validateCandles([mkC(1000, 10, 9, 8, 10.5)], '15m');
  assertClose(v.clean[0].h, 10.5, 1e-12);
  assert(v.warnings.length >= 1, 'expected a repair warning');
});
test('parseCsv handles header row and microsecond timestamps', () => {
  const csv = 'open_time,open,high,low,close,volume,close_time,qv,count,tbv,tbqv,ignore\n1640995200000000,100,105,95,102,10,0,0,0,0,0,0\n';
  const cs = parseCsv(csv);
  assert(cs.length === 1, 'one candle expected');
  assert(cs[0].t === 1640995200000, 'µs → ms conversion');
  assertClose(cs[0].o, 100, 1e-12);
});
test('parseJsonCandles accepts {t,o,h,l,c,v} list', () => {
  const cs = parseJsonCandles(JSON.stringify([{ t: 1000, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }]));
  assert(cs.length === 1 && cs[0].c === 1.5, 'parse failed');
});
test('resampleToPeriod aggregates OHLCV correctly', () => {
  const cs = [mkC(0, 100, 101, 99, 100.5), mkC(900_000, 100.5, 103, 100, 102), mkC(1_800_000, 102, 104, 101.5, 103.5), mkC(2_700_000, 103.5, 105, 103, 104)];
  const h1 = resampleToPeriod(cs, 60);
  assert(h1.length === 1, 'all in one 60m bucket');
  assertClose(h1[0].h, 105, 1e-12); assertClose(h1[0].l, 99, 1e-12); assertClose(h1[0].o, 100, 1e-12); assertClose(h1[0].c, 104, 1e-12);
});

console.log('\n── signal detection & outcomes ─────────────');
function fakeIndicators(ema20Arr, n) {
  const closes = Array.from({ length: n }, () => 100);
  return {
    closes, volumes: closes.map(() => 100),
    ema20: ema20Arr, ema50: ema20Arr.map(() => 100), ema200: ema20Arr.map(() => 100),
    rsi14: ema20Arr.map(() => 50), macdLine: [], macdSignal: [], macdHist: ema20Arr.map(() => 0),
    atr14: ema20Arr.map(() => 2), bb: { mid: [], upper: [], lower: [], widthPct: ema20Arr.map(() => 5) },
    adx14: ema20Arr.map(() => 20), don: { upper: ema20Arr.map(() => 110), lower: ema20Arr.map(() => 90) },
    volSma5: [], volSma10: [], volSma20: [],
  };
}
const derOf = (cs) => computeDerived(cs);

test('BASE signal: open at/below EMA20, close above → detected', () => {
  const cs = [mkC(0, 99, 101, 98, 100.5)]; // close 100.5 > ema 100, open 99 <= ema
  const ind = fakeIndicators([100], 1);
  const v = detectVariations(cs, ind, derOf(cs), 0);
  assert(v.base === true && v.v1 === true, 'base & v1 expected true');
});
test('V2: open above EMA, dips below, closes above', () => {
  const cs = [mkC(0, 101, 102, 98.5, 101.5)]; // open>=ema, low<ema, close>ema
  const ind = fakeIndicators([100], 1);
  const v = detectVariations(cs, ind, derOf(cs), 0);
  assert(v.base === false && v.v2 === true, 'v2 only');
});
test('V4: close above EMA after ≥3 consecutive closes below', () => {
  const emaArr = [100, 100, 100, 100, 100];
  const cs = [
    mkC(0, 99, 99.5, 98, 99), mkC(1, 99, 99.5, 97, 98), mkC(2, 98, 99, 97.5, 98.5), mkC(3, 98.5, 99, 98, 99), // three closes below 100
    mkC(4, 99, 101.5, 98.8, 101), // reclaim
  ];
  const ind = fakeIndicators(emaArr, 5);
  const v = detectVariations(cs, ind, derOf(cs), 4);
  assert(v.v4 === true, 'v4 expected');
});
test('simulateOutcome: entry = next open, stop = signal low, 1R correct', () => {
  const cs = [mkC(0, 100, 103, 97, 102), mkC(900_000, 104, 106, 103, 105)];
  const out = simulateOutcome(cs, 0, { feeRate: 0, slippage: 0 });
  assertClose(out.entry, 104, 1e-12);
  assertClose(out.stop, 97, 1e-12);
  assertClose(out.risk, 7, 1e-12);
  assertClose(out.targets[0], 111, 1e-12);
  assertClose(out.targets[4], 139, 1e-12);
});
test('simulateOutcome: straight-to-target path wins all targets', () => {
  const cs = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 200, 103, 150)];
  const out = simulateOutcome(cs, 0, { feeRate: 0.00045, slippage: 0.0002 });
  assert(out.resolution.every(r => r === 'win'), `expected all win, got ${out.resolution}`);
  assert(out.mfeR >= 5 - 1e-9, 'MFE should exceed 5R');
  assert(out.maeR >= 0, 'MAE tracked');
  assert(out.barsToStop === null, 'no stop');
});
test('simulateOutcome: stopped out on first bar → all losses', () => {
  const cs = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 105, 90, 92)];
  const out = simulateOutcome(cs, 0, { feeRate: 0.00045, slippage: 0.0002 });
  assert(out.resolution.every(r => r === 'loss'), `expected all loss, got ${out.resolution}`);
  assertClose(out.barsToStop, 1, 1e-12);
  assert(out.netRLoss < -1, 'net R should include round-trip costs');
});
test('simulateOutcome: same bar touches stop and 1R → AMBIGUOUS, never a win', () => {
  const cs = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 112, 97.5, 108)]; // high≥111 (1R), low≤98 (stop)
  const out = simulateOutcome(cs, 0, { feeRate: 0, slippage: 0 });
  assert(out.resolution[0] === 'ambiguous', `expected ambiguous, got ${out.resolution[0]}`);
});
test('simulateOutcome: target reached in an EARLIER bar than stop → win', () => {
  const cs = [mkC(0, 100, 101, 98, 102),
    mkC(900_000, 104, 112, 103, 110),   // reaches 1R (111)? high 112 ≥ 111 → touch at bar 1
    mkC(1_800_000, 110, 111, 90, 91)];  // stop hit bar 2
  const out = simulateOutcome(cs, 0, { feeRate: 0, slippage: 0 });
  assert(out.resolution[0] === 'win', `expected win, got ${out.resolution[0]}`);
  assert(out.resolution[1] === 'loss', '2R never reached before stop');
});
test('simulateOutcome: higher targets resolve independently', () => {
  const cs = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 125, 103, 120)]; // 1R..3R reached (111,118,125), not 4R/5R
  const out = simulateOutcome(cs, 0, { feeRate: 0, slippage: 0 });
  assert(out.resolution[0] === 'win' && out.resolution[1] === 'win' && out.resolution[2] === 'win', '1-3R win');
  assert(out.resolution[3] === 'open' || out.resolution[3] === 'loss', '4R not reached');
});
test('aggregateOutcomes: exclude accounting drops ambiguous from rate denominator', () => {
  const cs1 = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 112, 97.5, 108)]; // ambiguous at 1R
  const cs2 = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 200, 103, 150)];  // win
  const trades = [
    { outcome: simulateOutcome(cs1, 0, { feeRate: 0, slippage: 0 }) },
    { outcome: simulateOutcome(cs2, 0, { feeRate: 0, slippage: 0 }) },
  ];
  const agg = aggregateOutcomes(trades, 'exclude');
  assertClose(agg.perTarget[0].successRate, 1.0, 1e-9, 'ambiguous excluded → 1/1 win');
  const aggLoss = aggregateOutcomes(trades, 'loss');
  assertClose(aggLoss.perTarget[0].successRate, 0.5, 1e-9, 'ambiguous as loss → 1/2');
});
test('win-counts propagate: reaching 5R counts toward 1-4R', () => {
  const cs = [mkC(0, 100, 101, 98, 102), mkC(900_000, 104, 200, 103, 150)];
  const out = simulateOutcome(cs, 0, { feeRate: 0, slippage: 0 });
  assert(out.resolution.slice(0, 5).every(r => r === 'win'), 'a 5R winner must win 1R-4R too');
});

console.log('\n── research pipeline (synthetic data) ──────');
test('runResearch produces consistent counts and chronological split', () => {
  const candles = generateSynthetic({ count: 6000, seed: 123 });
  const res = runResearch(candles, { feeRate: 0.00045, slippage: 0.0002 });
  const base = res.perVariation.base;
  assert(base.total > 0, 'expected at least one base signal in 6000 candles');
  assert(base.splitSizes.train + base.splitSizes.validation + base.splitSizes.test === base.total, 'split sums to total');
  for (const k of [0, 1, 2, 3, 4]) {
    const p = base.outcomes.exclude.overall.perTarget[k];
    assert(p.wins + p.losses + p.ambiguous + p.open === base.total, `target ${k + 1} counts must sum`);
  }
  assert(base.outcomes.exclude.train.perTarget[0].resolved + base.outcomes.exclude.test.perTarget[0].resolved <= base.outcomes.exclude.overall.perTarget[0].resolved + 1, 'train+test ≤ overall');
  for (const f of base.findings) {
    if (f.train?.q !== undefined) assert(f.train.q >= 0 && f.train.q <= 1, 'q must be in [0,1]');
  }
  for (const y of base.perYear) assert(y.total > 0, 'year bucket non-empty');
});
test('research is deterministic on identical input', () => {
  const candles = generateSynthetic({ count: 4000, seed: 999 });
  const a = runResearch(candles, { feeRate: 0.00045, slippage: 0.0002 });
  const b = runResearch(candles, { feeRate: 0.00045, slippage: 0.0002 });
  const summarize = (res) => VARIATION_SUMMARY(res);
  assert(JSON.stringify(summarize(a)) === JSON.stringify(summarize(b)), 'identical input must produce identical output');
});
function VARIATION_SUMMARY(res) {
  return Object.entries(res.perVariation).map(([k, v]) => ({
    k, total: v.total,
    wins: v.outcomes.exclude.overall.perTarget.map(p => p.wins),
    ambiguous: v.outcomes.exclude.overall.ambiguousTotal,
    findings: v.findings.filter(f => !f.insufficient).map(f => [f.key, f.outcomeFamily, f.label, f.train.uplift?.toFixed(6), f.train.q?.toFixed(6)]),
  }));
}
test('kNN similarSetups returns requested count, self excluded', () => {
  const candles = generateSynthetic({ count: 4000, seed: 55 });
  const records = buildDataset(candles, { feeRate: 0.00045, slippage: 0.0002 });
  assert(records.length > 30, 'need enough records for kNN');
  const sim = similarSetups(records, records[10], 10);
  assert(sim.count === 10, 'k respected');
  assert(sim.nearest.every(n => n.record.index !== records[10].index), 'self excluded');
  assert(Number.isFinite(sim.aggregate.avgMfeR), 'aggregate MFE finite');
});
test('scoring returns bounded score with evidence arrays', () => {
  const candles = generateSynthetic({ count: 4000, seed: 77 });
  const res = runResearch(candles, { feeRate: 0.00045, slippage: 0.0002 });
  const base = res.perVariation.base;
  const rec = res.records.find(r => r.variations.base);
  const s = scoreSignal(rec, base, res.records, { knnK: 10 });
  assert(s.score >= 5 && s.score <= 95, 'score bounded');
  assert(Array.isArray(s.positives) && Array.isArray(s.failureRisks), 'arrays present');
  assert(typeof s.explanation === 'string' && s.explanation.length > 50, 'explanation generated');
});
test('exports: CSV headers, row counts, winners/losers filters', () => {
  const candles = generateSynthetic({ count: 4000, seed: 31 });
  const res = runResearch(candles, { feeRate: 0.00045, slippage: 0.0002 });
  const all = exportSignalsCsv(res.records);
  const lines = all.trim().split('\n');
  const nWithOutcome = res.records.filter(r => r.outcome).length;
  assert(lines.length - 1 === nWithOutcome, `expected ${nWithOutcome} rows, got ${lines.length - 1}`);
  const winners = exportSignalsCsv(res.records, { winnersOnly: true }).trim().split('\n').length - 1;
  const losers = exportSignalsCsv(res.records, { losersOnly: true }).trim().split('\n').length - 1;
  assert(winners + losers <= nWithOutcome, 'winners + losers ≤ total');
  assert(exportBacktestCsv(res.perVariation).includes('variation,accounting'), 'backtest header');
  assert(exportFeatureComparisonCsv(res.perVariation.base).includes('outcome_family'), 'feature comparison header');
});

console.log('\n── unzip (ZIP archive reader) ───────────────');
testAsync('unzipListEntries + unzipEntryText round-trip DEFLATE and STORE entries', async () => {
  // Built inline so the test has zero fixture dependencies; CRC left 0 (reader ignores it)
  const enc = new TextEncoder();
  const deflateRaw = async (data) => {
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([data]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  const entriesIn = [
    { name: 'BTCUSDT-15m-2024-01.csv', text: 'open_time,open,high,low,close,volume\n1704067200000,100,105,95,102,10\n', deflate: true },
    { name: 'BTCUSDT-15m-2024-02.csv', text: 'open_time,open,high,low,close,volume\n1706745600000,102,107,101,106,12\n', deflate: false },
    { name: 'README.txt', text: 'not a csv — must be skipped by the importer logic', deflate: true },
  ];
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entriesIn) {
    const nameBytes = enc.encode(e.name);
    const raw = enc.encode(e.text);
    const comp = e.deflate ? await deflateRaw(raw) : raw;
    const method = e.deflate ? 8 : 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, method, true);
    local.setUint32(14, 0, true); local.setUint32(18, comp.length, true); local.setUint32(22, raw.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, comp);
    central.push({ nameBytes, method, compSize: comp.length, uncompSize: raw.length, localOffset: offset });
    offset += 30 + nameBytes.length + comp.length;
  }
  const cdStart = offset;
  for (const c of central) {
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(10, c.method, true);
    cd.setUint32(20, c.compSize, true); cd.setUint32(24, c.uncompSize, true); cd.setUint16(28, c.nameBytes.length, true);
    cd.setUint32(42, c.localOffset, true);
    parts.push(new Uint8Array(cd.buffer), c.nameBytes);
    offset += 46 + c.nameBytes.length;
  }
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, central.length, true); eocd.setUint16(10, central.length, true);
  eocd.setUint32(12, offset - cdStart, true); eocd.setUint32(16, cdStart, true);
  parts.push(new Uint8Array(eocd.buffer));
  const zipBytes = new Uint8Array(offset + 22);
  let p = 0;
  for (const part of parts) { zipBytes.set(part, p); p += part.length; }

  const entries = unzipListEntries(zipBytes.buffer);
  assert(entries.length === 3, `expected 3 entries, got ${entries.length}`);
  const csvs = [];
  for (const e of entries) {
    if (e.name.endsWith('.csv')) csvs.push({ name: e.name, text: await unzipEntryText(zipBytes.buffer, e) });
  }
  assert(csvs.length === 2, 'only CSV entries are kept');
  assert(csvs.find(c => c.name.includes('2024-01')).text.includes('1704067200000'), 'deflated CSV round-trips');
  assert(csvs.find(c => c.name.includes('2024-02')).text.includes('1706745600000'), 'stored CSV round-trips');
});
testAsync('unzipListEntries rejects non-ZIP data', async () => {
  let threw = false;
  try { unzipListEntries(new TextEncoder().encode('definitely not a zip file at all......................................').buffer); } catch { threw = true; }
  assert(threw, 'expected an error for non-ZIP input');
});

console.log('\n── archive downloader (stubbed fetch) ───────');
function makeStoredZip(name, text) {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name), raw = enc.encode(text);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true);
  local.setUint32(18, raw.length, true); local.setUint32(22, raw.length, true); local.setUint16(26, nameBytes.length, true);
  const cd = new DataView(new ArrayBuffer(46));
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
  cd.setUint32(20, raw.length, true); cd.setUint32(24, raw.length, true); cd.setUint16(28, nameBytes.length, true);
  const cdStart = 30 + nameBytes.length + raw.length;
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, 1, true); eocd.setUint16(10, 1, true);
  eocd.setUint32(12, 46 + nameBytes.length, true); eocd.setUint32(16, cdStart, true);
  const out = new Uint8Array(cdStart + 46 + nameBytes.length + 22);
  let p = 0; const put = (u) => { out.set(u, p); p += u.length; };
  put(new Uint8Array(local.buffer)); put(nameBytes); put(raw);
  put(new Uint8Array(cd.buffer)); put(nameBytes); put(new Uint8Array(eocd.buffer));
  return out.buffer;
}
const tinyCsv = 'open_time,open,high,low,close,volume,close_time,qv,count,tbv,tbqv,ignore\n1704067200000,100,105,95,102,10,0,0,0,0,0,0\n1704068100000,102,107,101,106,12,0,0,0,0,0,0\n';
test('monthlyKlineUrl and listArchiveMonths build correct archive paths', () => {
  assert(monthlyKlineUrl('BTCUSDT', '15m', 2024, 1).endsWith('/data/futures/um/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-2024-01.zip'), 'URL shape');
  assert(monthlyKlineUrl('BTCUSDT', '15m', 2026, 12).endsWith('2026-12.zip'), 'zero-padded month');
  const months = listArchiveMonths({ y: 2024, m: 11 });
  assert(months[0][0] === 2024 && months[0][1] === 11, 'starts at requested month');
  assert(months[months.length - 1][0] === new Date().getUTCFullYear(), 'ends at current year');
});
console.log('\n── timeframes ─────────────────────────────');
test('timeframe registry: intervals, display labels, HTF mapping', () => {
  assert(TIMEFRAMES.join() === '15m,30m,1h,4h,1d', 'TIMEFRAMES order');
  assert(INTERVAL_MS['30m'] === 1_800_000 && INTERVAL_MS['4h'] === 14_400_000 && INTERVAL_MS['1d'] === 86_400_000, 'ms steps');
  assert(TF_DISPLAY['1h'] === '1H' && TF_DISPLAY['4h'] === '4H' && TF_DISPLAY['1d'] === '1D', 'display labels');
  assert(htfMinutesFor('15m').join() === '60,240', '15m HTF = 1H/4H');
  assert(htfMinutesFor('30m').join() === '60,240', '30m HTF = 1H/4H');
  assert(htfMinutesFor('1h').join() === '240,1440', '1H HTF = 4H/1D');
  assert(htfMinutesFor('4h').join() === '1440,10080', '4H HTF = 1D/1W');
  assert(htfMinutesFor('1d').join() === '10080', '1D HTF = 1W');
  assert(htfLabel(60) === '1H' && htfLabel(1440) === '1D' && htfLabel(10080) === '1W' && htfLabel(30) === '30m', 'htfLabel');
});
test('monthlyKlineUrl builds per-timeframe archive paths', () => {
  assert(monthlyKlineUrl('BTCUSDT', '1d', 2024, 1).endsWith('/klines/BTCUSDT/1d/BTCUSDT-1d-2024-01.zip'), '1d path');
  assert(monthlyKlineUrl('BTCUSDT', '30m', 2024, 6).endsWith('/klines/BTCUSDT/30m/BTCUSDT-30m-2024-06.zip'), '30m path');
  assert(monthlyKlineUrl('BTCUSDT', '4h', 2025, 12).endsWith('/4h/BTCUSDT-4h-2025-12.zip'), '4h path');
  assert(monthlyKlineUrl('BTCUSDT', '1h', 2023, 3).endsWith('/1h/BTCUSDT-1h-2023-03.zip'), '1h path');
});
testAsync('fetchVisionArchive threads the requested interval into every archive URL', async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response('nf', { status: 404 }); };
  try {
    await fetchVisionArchive({ interval: '4h', delayMs: 0 });
    throw new Error('expected zero-candle archive to throw');
  } catch (e) {
    assert(/no data/i.test(e.message), 'throws the zero-candle error with all months 404');
    assert(seen.length > 50, 'months attempted');
    assert(seen.every(u => u.includes('/4h/BTCUSDT-4h-')), 'every URL uses the requested interval');
  } finally { globalThis.fetch = realFetch; }
});

testAsync('fetchVisionArchive merges OK months, skips 404s, collects errors', async () => {
  const realFetch = globalThis.fetch;
  const csvZip = makeStoredZip('BTCUSDT-15m-2024-01.csv', tinyCsv);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('2024-01')) return new Response(csvZip.slice(0), { status: 200 });
    if (u.includes('2023-06')) throw new TypeError('Failed to fetch');
    return new Response('nf', { status: 404 });
  };
  try {
    const res = await fetchVisionArchive({ delayMs: 0 });
    assert(res.candles.length >= 2, `expected merged candles from 2024-01 (and any other non-404 months are 404-skipped), got ${res.candles.length}`);
    assert(res.okMonths === 1, `exactly one month ok, got ${res.okMonths}`);
    assert(res.errors.length === 1 && res.errors[0].month === '2023-06', 'one error month recorded');
    assert(res.skippedMonths > 50, 'pre-listing months skipped via 404');
  } finally { globalThis.fetch = realFetch; }
});


console.log('\n── mtf context engine ─────────────────────');
test('simulateOutcome exposes additive 1.5R resolution without touching 1R–5R arrays', () => {
  const candles = [];
  const t0 = Date.UTC(2024, 0, 1);
  // signal candle: open 100.5, high 102, low 100, close 101 → EMA irrelevant here
  candles.push({ t: t0, o: 100.5, h: 102, l: 100, c: 101, v: 10 });
  // entry at next open 101, stop 100 → risk 1, 1.5R target = 102.5
  candles.push({ t: t0 + 900_000, o: 101, h: 102.6, l: 100.8, c: 102.2, v: 10 }); // touches 102.5
  candles.push({ t: t0 + 2 * 900_000, o: 102.2, h: 102.9, l: 101.5, c: 102.4, v: 10 });
  const out = simulateOutcome(candles, 0, {});
  assert(out !== null, 'outcome computed');
  assert(out.resolutionHalf === 'win', `1.5R should win, got ${out.resolutionHalf}`);
  assert(out.resolution.length === 5, '1R–5R arrays untouched');
  assert(out.barsToHalfTarget === 1, `barsToHalfTarget=${out.barsToHalfTarget}`);
  assert(out.netRWinHalf !== undefined && Number.isFinite(out.netRWinHalf), 'netRWinHalf computed');
  // 2nd scenario — never reaches 1.5R but stops out
  const candles2 = [
    { t: t0, o: 100.5, h: 102, l: 100, c: 101, v: 10 },
    { t: t0 + 900_000, o: 101, h: 102.4, l: 99.5, c: 100.1, v: 10 },
  ];
  const out2 = simulateOutcome(candles2, 0, {});
  assert(out2.resolutionHalf === 'loss', `1.5R should lose, got ${out2.resolutionHalf}`);
});
test('partnerIndexAt never selects an incomplete partner candle (no lookahead)', async () => {
  const { partnerIndexAt, resolveFrames, crossStats, contextAt } = await import('../js/engine/mtf.js');
  const mk = (t) => ({ t, o: 100, h: 101, l: 99, c: 100.5, v: 1 });
  const frame = { tfMs: 3_600_000, candles: [mk(0), mk(3_600_000), mk(7_200_000), mk(10_800_000)] };
  // signal closing mid-candle index 2 (t=7.2M, closes at 10.8M): complete partner candles are idx 0,1 (t+1h ≤ 9.9M)
  assert(partnerIndexAt(frame, 9_900_000) === 1, `expected 1, got ${partnerIndexAt(frame, 9_900_000)}`);
  // signal closing exactly at close of candle idx 2 → idx 2 becomes complete
  assert(partnerIndexAt(frame, 10_800_000) === 2, `expected 2, got ${partnerIndexAt(frame, 10_800_000)}`);
  // signal inside candle 0 → no complete candle
  assert(partnerIndexAt(frame, 1_800_000) === -1, 'no complete candle yet');
  // cross stats sanity on a hand-made zigzag
  const { ema } = await import('../js/engine/indicators.js');
  const zzCandles = [];
  const prices = [10, 10, 10, 12, 10, 8, 10, 12, 14, 12];
  prices.forEach((p, i) => zzCandles.push(mkC(i * 900_000, p, p + 0.5, p - 0.5, p)));
  const e20 = ema(prices, 3);
  const cs = crossStats(zzCandles, e20);
  assert(cs.crosses10[9] >= 0 && cs.durAbove[9] >= 0, 'cross stats finite');
  // resolveFrames derives higher TF from 15m by UTC buckets
  const fifteen = generateSynthetic({ count: 64, seed: 5, intervalMs: 900_000 });
  const rf = resolveFrames({ '15m': fifteen });
  assert(rf.frames['1h'].candles.length === 16, `4× resample 15m→1h, got ${rf.frames['1h'].candles.length}`);
  assert(rf.frames['1d'].candles.length >= 1, '1d derived');
  assert(rf.coverage.every(c => c.candles > 0 || c.tf === 'missing'), 'coverage entries coherent');
});
testAsync('runMtfResearch end-to-end produces summary and nine files (synthetic smoke only)', async () => {
  const { runMtfResearch } = await import('../js/engine/mtf.js');
  const { mtfOutputFiles } = await import('../js/engine/mtf-outputs.js');
  const fifteen = generateSynthetic({ count: 7000, seed: 11, intervalMs: 900_000 });
  const result = await runMtfResearch({ '15m': fifteen }, { feeRate: 0.00045, slippage: 0.0002 }, null);
  assert(result.summary && result.summary.generatedAt, 'summary generated');
  // 1h/4h/1d must exist as derived frames; 30m derived too
  for (const tf of ['30m', '1h', '4h', '1d']) assert(result.coverage.some(c => c.tf === tf && c.candles > 0), `${tf} coverage`);
  const files = mtfOutputFiles(result);
  assert(files.length === 9, `expected 9 files, got ${files.length}`);
  const names = files.map(f => f.name);
  for (const required of ['mtf_ema20_summary.json', 'mtf_ema20_all_combinations.csv', 'mtf_ema20_best_rules.csv', 'mtf_ema20_weak_rules.csv', 'mtf_ema20_timeframe_comparison.csv', 'mtf_ema20_regime_analysis.csv', 'mtf_ema20_signals_winners.csv', 'mtf_ema20_signals_losers.csv', 'mtf_ema20_research_report.md']) {
    assert(names.includes(required), `missing ${required}`);
  }
  const summary = JSON.parse(files.find(f => f.name === 'mtf_ema20_summary.json').content);
  assert(summary.noLookahead.includes('COMPLETE'), 'no-lookahead rule documented');
  const report = files.find(f => f.name === 'mtf_ema20_research_report.md').content;
  assert(report.includes('Data coverage'), 'report carries coverage');
  assert(report.toLowerCase().includes('no lookahead'), 'report documents lookahead rule');
  // any signal row must reference a real condition id
  const winners = files.find(f => f.name === 'mtf_ema20_signals_winners.csv').content.trim().split('\n');
  assert(winners[0].startsWith('signal_tf'), 'winners CSV has signal_tf header');
});

console.log('\n── discovery protocol ─────────────────────');
test('simulateShortOutcome mirrors the long simulator (windows + resolution)', async () => {
  const { simulateShortOutcome } = await import('../js/engine/discovery.js');
  const t0 = Date.UTC(2024, 0, 1);
  const candles = [
    { t: t0, o: 101, h: 101.2, l: 99.8, c: 100.2, v: 10 },          // signal: open ≥ EMA20, close < EMA20
    { t: t0 + 900_000, o: 100, h: 100.4, l: 99.3, c: 99.6, v: 10 }, // entry @100, stop @101.2 → risk 1.2
    { t: t0 + 2 * 900_000, o: 99.6, h: 99.9, l: 98.6, c: 98.9, v: 10 }, // target1 = 98.8? compute: 1R=98.8; low 98.6 ≤ 98.8 → win
  ];
  const out = simulateShortOutcome(candles, 0, { feeRate: 0.00045, slippage: 0.0002 });
  assert(out !== null, 'short outcome built');
  const risk = out.risk;
  assertClose(risk, 1.2, 1e-9, 'risk = stop − entry');
  assert(out.targets[0] < out.entry, 'short targets are BELOW entry');
  assert(out.resolution[0] === 'win', `target1 should win, got ${out.resolution[0]}`);
  assert(out.resolution.length === 5, '1R–5R array shape preserved');
  assert(Number.isFinite(out.netRWin[0]) && Number.isFinite(out.netRLoss), 'net R computed');
  // stop-out scenario
  const candles2 = [
    { t: t0, o: 101, h: 101.2, l: 100.1, c: 100.3, v: 10 },
    { t: t0 + 900_000, o: 100, h: 102.0, l: 99.7, c: 101.6, v: 10 }, // high ≥ stop → stopped
  ];
  const out2 = simulateShortOutcome(candles2, 0, {});
  assert(out2.resolution[0] === 'loss', `should stop out, got ${out2.resolution[0]}`);
  assert(out2.barsToStop === 1, `barsToStop=${out2.barsToStop}`);
});
test('findShortSignals detects only mirrored-reclaim candles', async () => {
  const { findShortSignals } = await import('../js/engine/discovery.js');
  const candles = generateSynthetic({ count: 800, seed: 23, intervalMs: 900_000 });
  const { computeIndicators } = await import('../js/engine/indicators.js');
  const ind = computeIndicators(candles);
  const dets = findShortSignals(candles, ind, { minIndex: 200 });
  for (const d of dets.slice(0, 40)) {
    const c = candles[d.index];
    assert(c.o >= ind.ema20[d.index], 'short signal requires open ≥ EMA20');
    assert(c.c < ind.ema20[d.index], 'short signal requires close < EMA20');
  }
  assert(dets.some(d => d.hasEntry), 'at least one detection has an entry bar');
  assert(dets.every(d => typeof d.hasEntry === 'boolean'), 'hasEntry is always boolean');
  assert(dets.every(d => d.hasEntry || d.index === candles.length - 1), 'only the final candle may lack an entry bar');
});
test('sealedHoldoutIndex seals exactly the newest fraction', async () => {
  const { sealedHoldoutIndex } = await import('../js/engine/discovery.js');
  const { sealedCount, sealedStartIdx } = sealedHoldoutIndex(1000, 0.15);
  assert(sealedCount === 150 && sealedStartIdx === 850, `sealedCount=${sealedCount} start=${sealedStartIdx}`);
  const zero = sealedHoldoutIndex(100, 0);
  assert(zero.sealedCount === 0 && zero.sealedStartIdx === 100, 'zero fraction seals nothing');
});
testAsync('runDiscovery + runSealedValidation end-to-end (synthetic smoke only)', async () => {
  const { runDiscovery, runSealedValidation, sealedHoldoutIndex } = await import('../js/engine/discovery.js');
  const { discoveryOutputFiles, discoverySealedFiles } = await import('../js/engine/discovery-outputs.js');
  const fifteen = generateSynthetic({ count: 5000, seed: 77, intervalMs: 900_000 });
  const result = await runDiscovery({ '15m': fifteen }, { feeRate: 0.00045, slippage: 0.0002, sealedFraction: 0.15, holdoutOpens: 0 }, null);
  assert(result.summary?.protocol?.sealedFraction === 0.15, 'sealed fraction recorded');
  assert(result.summary.holdoutOpens === 0, 'holdout untouched in discovery');
  const spec = result.summary.protocol.sealedSpec['15m'];
  assert(spec && spec.sealedCandles >= 700, `sealed candles ≥700, got ${spec?.sealedCandles}`);
  const files = discoveryOutputFiles(result);
  const names = files.map(f => f.name);
  for (const req of ['discovery_summary.json', 'discovery_all_conditions.csv', 'discovery_regime_pockets.csv', 'discovery_candidates.csv', 'discovery_avoid_list.csv', 'discovery_research_report.md']) {
    assert(names.includes(req), `missing ${req}`);
  }
  const report = files.find(f => f.name === 'discovery_research_report.md').content;
  assert(/sealed/i.test(report) && /long/i.test(report) && /short/i.test(report), 'report covers sealed + both sides');
  assert(report.includes('Discovery is not validation'), 'report carries the disclaimer');
  const sealed = await runSealedValidation({ '15m': fifteen }, result.candidates, { sealedFraction: 0.15 });
  assert(Array.isArray(sealed.results) && sealed.results.some(r => String(r.id).startsWith('__baseline')), 'sealed validation emits per-side sealed baselines');
  assert(sealed.warning.includes('burns the holdout') || sealed.warning.includes('invalidating'), 'sealed stamp carries the burn warning');
  const sfiles = discoverySealedFiles(sealed);
  assert(sfiles.every(f => f.name.includes('sealed_holdout_consumed')), 'sealed artifacts carry the consumed-stamp name');
});

for (const t of asyncTests) await t(); // sequential — async tests stub globalThis.fetch and must not interleave
console.log(`\n${'═'.repeat(46)}\n  ${passed} passed, ${failed} failed\n${'═'.repeat(46)}`);
if (failed) { console.log('\nFailures:'); for (const f of failures) console.log(`  - ${f.name}: ${f.error.message}`); process.exit(1); }
