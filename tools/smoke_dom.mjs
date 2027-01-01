// tools/smoke_dom.mjs — DOM-level smoke test (jsdom; canvas/fetch stubbed)
// Two targets:
//   npm run smoke                      → index.html + manual ESM import (dev source)
//   SMOKE_TARGET=dist/EMA20-Reclaim-Terminal.html npm run smoke  → the real single-file artifact
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const targetRel = process.env.SMOKE_TARGET ?? 'index.html';
const targetFile = path.resolve(root, targetRel);
const inlineMode = !!process.env.SMOKE_TARGET;
const html = fs.readFileSync(targetFile, 'utf8');

const virtualConsole = new VirtualConsole();
const consoleErrors = [];
virtualConsole.on('jsdomError', e => consoleErrors.push(String(e?.detail ?? e)));
virtualConsole.on('error', (...a) => consoleErrors.push(a.join(' ')));
virtualConsole.on('warn', () => {});

// ── Stub factory shared by both modes (runs before any page script) ──
function beforeParse(window) {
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

  const okJson = (obj) => ({ ok: true, status: 200, json: async () => obj });
  const cannedKlines = Array.from({ length: 3 }, (_, i) => [Date.now() - 900_000 * (3 - i), '67000', '67100', '66900', '67050', '123.4', Date.now() - 900_000 * (3 - i) + 899_999]);
  // Minimal STORE (uncompressed) ZIP builder for canned archive responses
  const makeStoredZip = (name, text) => {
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
  };
  const tinyMonthCsv = (y, m) => {
    let rows = 'open_time,open,high,low,close,volume\n';
    for (let i = 0; i < 8; i++) rows += `${Date.UTC(y, m - 1, 1, 0, i * 15)},100,101,99,100.5,10\n`;
    return rows;
  };
  const fetchStub = async (url) => {
    const u = String(url);
    const archiveMatch = u.match(/(\d{4})-(\d{2})\.zip$/);
    if (u.includes('data.binance.vision') && archiveMatch) {
      const [, yy, mm] = archiveMatch;
      const zip = makeStoredZip(`BTCUSDT-15m-${yy}-${mm}.csv`, tinyMonthCsv(+yy, +mm));
      return new Response(zip, { status: 200 });
    }
    if (u.includes('/fapi/v1/ping')) return okJson({});
    if (u.includes('/premiumIndex')) return okJson({ markPrice: '67050.5', lastFundingRate: '0.0001', nextFundingTime: Date.now() + 5_400_000 });
    if (u.includes('/ticker/24hr')) return okJson({ priceChangePercent: '1.83' });
    if (u.includes('/klines')) return okJson(cannedKlines);
    return okJson({});
  };
  window.fetch = fetchStub;

  // Expose browser globals for Node-side ESM evaluation (module mode)
  globalThis.window = window;
  globalThis.document = window.document;
  try { Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true }); } catch { /* node has its own navigator */ }
  globalThis.fetch = fetchStub;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.devicePixelRatio = 1;
  globalThis.addEventListener = window.addEventListener.bind(window);
  globalThis.removeEventListener = window.removeEventListener.bind(window);
}

const dom = new JSDOM(html, {
  url: inlineMode ? `file:///${targetFile.replace(/\\/g, '/')}` : 'http://localhost:8080/',
  runScripts: inlineMode ? 'dangerously' : 'outside-only',
  pretendToBeVisual: true,
  virtualConsole,
  beforeParse,
});
const { window } = dom;

const results = [];
const check = (name, cond, extra = '') => {
  results.push([name, !!cond]);
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const flush = async (ms = 30) => { for (let i = 0; i < 4; i++) await sleep(ms); };

console.log(`\nTarget: ${targetRel}\n`);
console.log('\n── boot ─────────────────────────────────────');
if (inlineMode) {
  check('standalone file parses & inline script executes (no exceptions at parse)', consoleErrors.length === 0, consoleErrors[0] ?? '');
} else {
  try {
    await import(path.join(root, 'js/app/main.js'));
    window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
    check('main.js imported and boot() ran without throwing', true);
  } catch (e) {
    check('main.js imported and boot() ran without throwing', false, e.message);
  }
}
// boot happens on DOMContentLoaded in both modes; give it a chance to settle
window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
await flush(80);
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
  let waited = 0;
  while (waited < 180_000 && window.document.querySelector('#researchProgress:not(.hidden)')) {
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
  check('export buttons rendered & enabled after research', enabled >= 10, `${enabled}/${btns.length} enabled`);
  let printed = 0;
  const prevPrint = window.print;
  window.print = () => { printed++; };
  const reportCard = [...window.document.querySelectorAll('#exportGrid .export-card')]
    .find(c => /ALL timeframes/.test(c.querySelector('h3')?.textContent ?? ''));
  reportCard?.querySelector('[data-export]')?.click();
  await flush(200);
  window.print = prevPrint;
  const reportHtml = window.document.querySelector('#printReport')?.innerHTML ?? '';
  check('all-timeframes PDF report rendered + print invoked', printed === 1 && reportHtml.includes('Master summary') && reportHtml.includes('15m') && reportHtml.includes('1D') && reportHtml.includes('Disclaimers'), `print() calls=${printed}, html=${reportHtml.length}B`);
  check('report covers all five timeframe chapters', ['15m', '30m', '1H', '4H', '1D'].every(t => reportHtml.includes(`>${t}`)), 'chapters present');
  check('FULL appendix (every finding dump) present for the researched TF', reportHtml.includes('Appendix A') && reportHtml.includes('Appendix B'), `html ${reportHtml.length}B`);
} catch (e) { check('exports tab', false, e.message); }

console.log('\n── mtf study tab ────────────────────────────');
try {
  window.document.querySelector('[data-tab="mtf"]').click();
  await flush(150);
  check('mtf tab switched', window.document.querySelector('#tab-mtf')?.classList.contains('active'));
  window.document.querySelector('#btnMtfCheck').click();
  await flush(300);
  const cells = window.document.querySelectorAll('#mtfAvailability .mtf-tf-cell');
  check('availability grid renders all five timeframes', cells.length === 5, `${cells.length} cells`);
  window.document.querySelector('#btnMtfRun').click();
  let mtfWaited = 0;
  while (mtfWaited < 150_000 && window.document.querySelector('#mtfResults.hidden')) { await sleep(300); mtfWaited += 300; }
  await flush(200);
  check('mtf research completes on the loaded dataset', !window.document.querySelector('#mtfResults.hidden'), `${(mtfWaited / 1000).toFixed(1)}s`);
  const cmpRows = window.document.querySelectorAll('#mtfComparisonTable tbody tr');
  check('baseline-vs-MTF comparison table populated', cmpRows.length >= 2, `${cmpRows.length} signal timeframes compared`);
  const exportBtns = window.document.querySelectorAll('#mtfExportGrid [data-mtf-file]');
  check('nine mtf_ema20_* downloads rendered', exportBtns.length === 9, `${exportBtns.length} buttons`);
  check('synthetic warning surfaced for demo data', !window.document.querySelector('#mtfSyntheticWarn.hidden'));
  exportBtns[0]?.click();
  await flush(120);
  check('download click does not throw', true);
} catch (e) { check('mtf study tab', false, e.message); }

console.log('\n── discovery protocol tab ───────────────────');
try {
  window.document.querySelector('[data-tab="discovery"]').click();
  await flush(150);
  check('discovery tab switched', window.document.querySelector('#tab-discovery')?.classList.contains('active'));
  window.document.querySelector('#btnDiscoveryCheck').click();
  await flush(300);
  const cells = window.document.querySelectorAll('#discoveryAvailability .mtf-tf-cell');
  check('availability grid renders all five timeframes', cells.length === 5, `${cells.length} cells`);
  const countLabel = window.document.querySelector('#discoveryHoldoutCount')?.textContent ?? '';
  check('sealed holdout counter rendered (starts unopened)', /never unlocked|unlock\(s\)/.test(countLabel), countLabel.trim());
  window.document.querySelector('#btnDiscoveryRun').click();
  let dWaited = 0;
  while (dWaited < 240_000 && window.document.querySelector('#discoveryResults.hidden')) { await sleep(300); dWaited += 300; }
  await flush(200);
  check('discovery completes (long + short) on the loaded dataset', !window.document.querySelector('#discoveryResults.hidden'), `${(dWaited / 1000).toFixed(1)}s`);
  const btns = window.document.querySelectorAll('#discoveryExportGrid [data-discovery-file]');
  check('six discovery_* downloads rendered', btns.length === 6, `${btns.length} buttons`);
  check('candidates panel rendered (gates empty or populated)', !!window.document.querySelector('#discoveryCandidatesWrap .table, #discoveryCandidatesWrap .discovery-none'));
  check('synthetic provenance warning surfaced', !window.document.querySelector('#discoverySyntheticWarn.hidden'));
  // sealed holdout MUST stay sealed in smoke — never click the unlock button here
  const sealedBtn = window.document.querySelector('#btnDiscoverySealed');
  check('sealed-holdout unlock button present (not clicked — holdout stays sealed)', !!sealedBtn);
} catch (e) { check('discovery protocol tab', false, e.message); }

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

console.log('\n── archive one-click download ───────────────');
try {
  window.document.querySelector('[data-tab="market"]').click();
  const btn = window.document.querySelector('#btnFetchVision');
  btn.click();
  let waited = 0;
  while (waited < 45_000 && window.document.querySelector('#fetchProgress:not(.hidden)')) {
    await sleep(250); waited += 250;
  }
  await flush(150);
  const count = (window.document.querySelector('#dsCount')?.textContent ?? '0').replace(/\D/g, '');
  check('archive button downloads + imports months', +count >= 500, `${+count} candles · ${(waited / 1000).toFixed(1)}s`);
  check('dataset badge reflects archive source', /BINANCE-CSV/.test(window.document.querySelector('#datasetBadge')?.textContent ?? ''));
} catch (e) { check('archive one-click download', false, e.message); }

console.log('\n── timeframe switcher ─────────────────────');
try {
  const sel = window.document.querySelector('#tfSelect');
  const brandOf = () => window.document.querySelector('.brand-sub')?.textContent ?? '';
  sel.value = '4h';
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush(120);
  check('switch to 4H updates brand labels', /4H/.test(brandOf()), brandOf().trim());
  check('switch to 4H resets dataset to empty state', /NO DATASET · 4H/.test(window.document.querySelector('#datasetBadge')?.textContent ?? ''), window.document.querySelector('#datasetBadge')?.textContent);
  const stored4h = (() => { try { return window.localStorage.getItem('ema20.timeframe'); } catch { return 'opaque-origin'; } })();
  check('timeframe persisted to localStorage (or unavailable by design on file://)', stored4h === '4h' || stored4h === 'opaque-origin', stored4h);
  sel.value = '1d';
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush(120);
  check('switch to 1D updates labels + badge', /1D/.test(brandOf()) && /NO DATASET · 1D/.test(window.document.querySelector('#datasetBadge')?.textContent ?? ''), brandOf().trim());
  sel.value = '15m';
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush(120);
  const storedBack = (() => { try { return window.localStorage.getItem('ema20.timeframe'); } catch { return 'opaque-origin'; } })();
  check('switch back to 15m restores labels', /15m/.test(brandOf()) && (storedBack === '15m' || storedBack === 'opaque-origin'), brandOf().trim());
} catch (e) { check('timeframe switcher', false, e.message); }

console.log('\n── console errors captured ──────────────────');
const fatal = consoleErrors.filter(e => !/getContext|canvas|Could not parse CSS|not implemented/i.test(e));
check('no fatal console errors', fatal.length === 0, fatal.slice(0, 3).join(' | '));

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${'═'.repeat(46)}\n  SMOKE: ${results.length - failed} passed, ${failed} failed\n${'═'.repeat(46)}`);
process.exit(failed ? 1 : 0);
