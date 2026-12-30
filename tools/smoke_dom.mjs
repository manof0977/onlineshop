// tools/smoke_dom.mjs — DOM-level smoke test (jsdom; canvas/fetch stubbed)
// Verifies: module graph loads, boot() runs without errors, dataset → research → signals → exports flow works.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const virtualConsole = new (await import('jsdom')).VirtualConsole();
const consoleErrors = [];
virtualConsole.on('jsdomError', e => consoleErrors.push(String(e?.detail ?? e)));
virtualConsole.on('error', (...a) => consoleErrors.push(a.join(' ')));
virtualConsole.on('warn', () => {});

const dom = new JSDOM(html, {
  url: 'http://localhost:8080/',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  virtualConsole,
});
const { window } = dom;

// ── Stubs ──────────────────────────────────────────────────────────
const noopCtx = new Proxy({}, {
  get: (target, prop) => {
    if (prop === 'measureText') return () => ({ width: 24 });
    if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
    if (prop === 'canvas') return {};
    return () => {};
  },
  set: () => true,
});
window.HTMLCanvasElement.prototype.getContext = () => noopCtx;
window.URL.createObjectURL = () => 'blob:mock';
window.URL.revokeObjectURL = () => {};
if (!window.ResizeObserver) window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

// Canned Binance responses
const cannedKlines = Array.from({ length: 3 }, (_, i) => [Date.now() - 900_000 * (3 - i), '67000', '67100', '66900', '67050', '123.4', Date.now() - 900_000 * (3 - i) + 899_999]);
const fetchStub = async (url) => {
  const u = String(url);
  const okJson = (obj) => ({ ok: true, status: 200, json: async () => obj });
  if (u.includes('/fapi/v1/ping')) return okJson({});
  if (u.includes('/premiumIndex')) return okJson({ markPrice: '67050.5', lastFundingRate: '0.0001', nextFundingTime: Date.now() + 5_400_000 });
  if (u.includes('/ticker/24hr')) return okJson({ priceChangePercent: '1.83' });
  if (u.includes('/klines')) return okJson(cannedKlines);
  return okJson({});
};
window.fetch = fetchStub;
globalThis.fetch = fetchStub;

// Expose globals main.js expects
globalThis.window = window;
globalThis.document = window.document;
try { Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true }); } catch { /* node has its own navigator */ }
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.devicePixelRatio = 1;
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.removeEventListener = window.removeEventListener.bind(window);

const results = [];
const check = (name, cond, extra = '') => {
  results.push([name, !!cond, extra]);
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const flush = async (ms = 30) => { for (let i = 0; i < 4; i++) await sleep(ms); };

console.log('\n── boot ─────────────────────────────────────');
try {
  await import(path.join(root, 'js/app/main.js'));
  window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
  await flush(80);
  check('main.js imported and boot() ran without throwing', true);
} catch (e) {
  check('main.js imported and boot() ran without throwing', false, e.message);
}
check('UTC clock rendered', /UTC/.test(window.document.querySelector('#utcClock')?.textContent ?? ''));

console.log('\n── synthetic dataset load ───────────────────');
try {
  window.document.querySelector('#btnLoadSynthetic').click();
  await flush(120);
  const n = window.document.querySelector('#dsCount')?.textContent ?? '0';
  check('synthetic dataset loads (26,000 candles)', n.replace(/\D/g, '').length >= 5, n);
  check('dataset badge shows source', /SYNTHETIC/.test(window.document.querySelector('#datasetBadge')?.textContent ?? ''));
} catch (e) { check('synthetic dataset loads', false, e.message); }

console.log('\n── signals tab ──────────────────────────────');
try {
  window.document.querySelector('[data-tab="signals"]').click();
  await flush(400);
  const rows = window.document.querySelectorAll('#signalsTable tbody tr');
  check('signals table populated', rows.length > 0, `${rows.length} rows on page 1`);
  const pageInfo = window.document.querySelector('#sigPageInfo')?.textContent ?? '';
  check('pagination info rendered', /signals/.test(pageInfo), pageInfo);
} catch (e) { check('signals tab', false, e.message); }

console.log('\n── research run ─────────────────────────────');
try {
  window.document.querySelector('[data-tab="research"]').click();
  window.document.querySelector('#btnRunResearch').click();
  // research is synchronous CPU work once started; wait generously
  let waited = 0;
  while (waited < 120_000 && window.document.querySelector('#researchProgress:not(.hidden)')) {
    await sleep(250); waited += 250;
  }
  await flush(150);
  const summaryHidden = window.document.querySelector('#researchSummary')?.classList.contains('hidden');
  check('research completed (progress hidden)', !summaryHidden, `waited ${(waited / 1000).toFixed(1)}s`);
  const cells = window.document.querySelectorAll('#researchSummary .summary-cell b');
  check('summary cards populated', cells.length >= 6, `${cells.length} cells`);
  const outcomeRows = window.document.querySelectorAll('#outcomeTable tbody tr');
  check('outcome table rendered (ALL/TRAIN/VALIDATION/TEST)', outcomeRows.length === 4, `${outcomeRows.length} rows`);
  const findingRows = window.document.querySelectorAll('#findingsTable tbody tr');
  check('findings table rendered', findingRows.length > 0, `${findingRows.length} rows`);
  const resHidden = window.document.querySelector('#researchResults')?.classList.contains('hidden');
  check('research results visible', !resHidden);
} catch (e) { check('research run', false, e.message); }

console.log('\n── backtest tab ─────────────────────────────');
try {
  window.document.querySelector('[data-tab="backtest"]').click();
  await flush(150);
  const cards = window.document.querySelectorAll('#btStatCards .stat-card');
  check('backtest stat cards rendered', cards.length >= 6, `${cards.length} cards`);
} catch (e) { check('backtest tab', false, e.message); }

console.log('\n── exports tab ──────────────────────────────');
try {
  window.document.querySelector('[data-tab="exports"]').click();
  await flush(120);
  const btns = [...window.document.querySelectorAll('#exportGrid [data-export]')];
  const enabled = btns.filter(b => !b.disabled).length;
  check('export buttons rendered & enabled after research', enabled >= 8, `${enabled}/${btns.length} enabled`);
} catch (e) { check('exports tab', false, e.message); }

console.log('\n── scanner tab ──────────────────────────────');
try {
  window.document.querySelector('[data-tab="scanner"]').click();
  await flush(120);
  check('scanner pill shows IDLE', /IDLE/.test(window.document.querySelector('#scannerStatePill')?.textContent ?? ''));
  window.document.querySelector('#btnScannerStart').click();
  await flush(250);
  const pill = window.document.querySelector('#scannerStatePill')?.textContent ?? '';
  check('scanner starts (not IDLE)', !/IDLE/.test(pill), pill);
  check('live signals table responsive', !!window.document.querySelector('#liveSignalsTable tbody'));
  window.document.querySelector('#btnScannerStop').click();
  await flush(80);
  check('scanner stops back to IDLE', /IDLE/.test(window.document.querySelector('#scannerStatePill')?.textContent ?? ''));
} catch (e) { check('scanner tab', false, e.message); }

console.log('\n── chart tab ───────────────────────────────');
try {
  window.document.querySelector('[data-tab="chart"]').click();
  await flush(200);
  check('chart tab switched', window.document.querySelector('#tab-chart')?.classList.contains('active'));
} catch (e) { check('chart tab', false, e.message); }

console.log('\n── console errors captured ──────────────────');
const fatal = consoleErrors.filter(e => !/getContext|canvas|Could not parse CSS|not implemented/i.test(e));
check('no fatal console errors', fatal.length === 0, fatal.slice(0, 3).join(' | '));

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${'═'.repeat(46)}\n  SMOKE: ${results.length - failed} passed, ${failed} failed\n${'═'.repeat(46)}`);
process.exit(failed ? 1 : 0);
