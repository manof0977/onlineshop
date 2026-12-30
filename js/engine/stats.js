// engine/stats.js — statistics helpers: descriptives, proportions tests, FDR correction

export function mean(xs) {
  if (!xs.length) return NaN;
  let s = 0; for (const x of xs) s += x;
  return s / xs.length;
}
export function median(xs) {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function stdev(xs) {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  let acc = 0;
  for (const x of xs) acc += (x - m) * (x - m);
  return Math.sqrt(acc / (xs.length - 1));
}
export function percentile(xs, p) {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}
export function sum(xs) { let s = 0; for (const x of xs) s += x; return s; }

// Standard normal CDF (Abramowitz & Stegun 26.2.17, |error| < 7.5e-8)
export function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  // erf approximation
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const t = 1 / (1 + p * ax);
  const erf = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

// Two-sided p-value from z
export function zToP(z) { return 2 * (1 - normCdf(Math.abs(z))); }

export function twoProportionZTest(x1, n1, x2, n2) {
  if (n1 === 0 || n2 === 0) return { z: NaN, p: NaN, diff: NaN };
  const p1 = x1 / n1, p2 = x2 / n2;
  const pooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return { z: 0, p: 1, diff: p1 - p2 };
  const z = (p1 - p2) / se;
  return { z, p: zToP(z), diff: p1 - p2 };
}

// Wilson score interval for a binomial proportion
export function wilsonInterval(x, n, z = 1.96) {
  if (n === 0) return { low: NaN, high: NaN };
  const phat = x / n;
  const denom = 1 + z * z / n;
  const center = (phat + z * z / (2 * n)) / denom;
  const half = (z * Math.sqrt((phat * (1 - phat) + z * z / (4 * n)) / n)) / denom;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

// Benjamini–Hochberg False Discovery Rate. Returns adjusted p-values (q-values), aligned to input order.
export function benjaminiHochberg(pValues) {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, i) => ({ p: Number.isFinite(p) ? p : 1, i }));
  indexed.sort((a, b) => a.p - b.p);
  const q = new Array(m);
  let cumMin = 1;
  for (let rank = m; rank >= 1; rank--) {
    const adj = Math.min(1, indexed[rank - 1].p * m / rank);
    cumMin = Math.min(cumMin, adj);
    q[indexed[rank - 1].i] = cumMin;
  }
  return q;
}

// Welch two-sample t-test p-value (two-sided), normal approximation for df>30
export function welchTTest(xs, ys) {
  if (xs.length < 2 || ys.length < 2) return { t: NaN, p: NaN, diff: NaN };
  const mx = mean(xs), my = mean(ys);
  const vx = stdev(xs) ** 2, vy = stdev(ys) ** 2;
  const se = Math.sqrt(vx / xs.length + vy / ys.length);
  if (se === 0) return { t: 0, p: 1, diff: mx - my };
  const t = (mx - my) / se;
  // Approximate with normal for large samples; conservative for small
  const df = Math.pow(vx / xs.length + vy / ys.length, 2) /
    (Math.pow(vx / xs.length, 2) / (xs.length - 1) + Math.pow(vy / ys.length, 2) / (ys.length - 1));
  const p = df > 60 ? zToP(t) : tApproxP(t, df);
  return { t, p, diff: mx - my };
}

function tApproxP(t, df) {
  // Lanczos-approximated regularized incomplete beta for Student-t CDF
  const x = df / (df + t * t);
  const ib = regularizedBeta(x, df / 2, 0.5);
  return Math.min(1, Math.max(0, ib));
}

function regularizedBeta(x, a, b) {
  // Continued-fraction evaluation of the incomplete beta function (Numerical Recipes)
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const MAXIT = 300, EPS = 3e-12, FPMIN = 1e-300;
  const lnGamma = (z) => {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let xx = z, y = z;
    let tmp = xx + 5.5;
    tmp -= (xx + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) { y += 1; ser += c[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / xx);
  };
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cont = (aa, bb) => {
    let qab = aa + bb, qap = aa + 1, qam = aa - 1;
    let c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m;
      let aa2 = m * (bb - m) * x / ((qam + m2) * (aa + m2));
      d = 1 + aa2 * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa2 / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa2 = -(aa + m) * (qab + m) * x / ((aa + m2) * (qap + m2));
      d = 1 + aa2 * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa2 / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c; h *= del;
      if (Math.abs(del - 1) <= EPS) break;
    }
    return h;
  };
  if (x < (a + 1) / (a + b + 2)) return bt * cont(a, b) / a;
  return 1 - bt * cont(b, a) / b;
}

export function meanSafe(xs) { return xs.length ? mean(xs) : NaN; }
