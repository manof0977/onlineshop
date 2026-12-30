// engine/synthetic.js — deterministic SYNTHETIC demo data (seeded).
// Clearly labeled as synthetic everywhere it is shown. Used only when the user
// has no real data loaded, or for automated tests. NOT real market data.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand) {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export function generateSynthetic({ count = 24000, seed = 42, startPrice = 30000, intervalMs = 900_000, startTime = Date.UTC(2022, 0, 1) } = {}) {
  const rand = mulberry32(seed);
  const candles = [];
  let price = startPrice;
  let t = startTime;
  let regime = 'bull', regimeLeft = 200, drift = 0.00042, vol = 0.0028;
  const regimeParams = {
    bull: { drift: 0.00048, vol: 0.0026 },
    bear: { drift: -0.00052, vol: 0.0030 },
    sideways: { drift: 0.0000, vol: 0.0021 },
  };
  for (let i = 0; i < count; i++) {
    if (regimeLeft <= 0) {
      const r = rand();
      regime = r < 0.38 ? 'bull' : r < 0.72 ? 'bear' : 'sideways';
      regimeLeft = 150 + Math.floor(rand() * 450);
      ({ drift, vol } = regimeParams[regime]);
    }
    regimeLeft--;
    // Volatility clustering + occasional shock
    let shock = 1;
    if (rand() < 0.012) shock = 2.6 + rand() * 1.6; // ~1% of bars are "news" bars
    const v = vol * shock * (0.75 + rand() * 0.6);
    const z = gaussian(rand);
    const ret = drift + v * z;
    const open = price;
    let close = open * (1 + ret);
    if (close <= 0) close = open * 0.5;
    const bodyHi = Math.max(open, close), bodyLo = Math.min(open, close);
    const wickUp = (rand() ** 2) * v * open * 0.9;
    const wickDn = (rand() ** 2) * v * open * 0.9;
    const high = bodyHi + wickUp;
    const low = Math.max(1, bodyLo - wickDn);
    const baseVol = 850;
    const volume = baseVol * (0.55 + rand() * 0.9 + Math.abs(ret) / (vol * 2.2)) * (shock > 1 ? 1.9 : 1);
    candles.push({
      t, o: round2(open), h: round2(high), l: round2(low), c: round2(close), v: Math.round(volume * 10) / 10,
    });
    price = close;
    t += intervalMs;
  }
  return candles;
}

function round2(x) { return Math.round(x * 100) / 100; }
