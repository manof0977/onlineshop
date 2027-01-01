// app/mtf-ui.js — Multi-Timeframe EMA20 Context Discovery panel (additive)
// Loads each timeframe from the per-timeframe IndexedDB cache (the same cache
// the Market tab writes), runs the locked-baseline MTF research against every
// available timeframe as partner, and exposes the nine mtf_ema20_* artifacts.
import { store, fmtNum, loadDatasetFromCache } from './store.js';
import { TIMEFRAMES, TF_DISPLAY } from '../engine/data.js';
import { runMtfResearch } from '../engine/mtf.js';
import { mtfOutputFiles } from '../engine/mtf-outputs.js';
import { toast } from './research-ui.js';

const $ = (sel) => document.querySelector(sel);
let mtfResult = null;
let mtfFiles = null;

function downloadBlob(name, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));

export async function checkCachedTimeframes(targetSelector = '#mtfAvailability') {
  const wrap = $(targetSelector);
  wrap.innerHTML = TIMEFRAMES.map(tf => `<div class="mtf-tf-cell" data-tf="${tf}"><b>${TF_DISPLAY[tf]}</b><span class="muted">checking…</span></div>`).join('');
  const found = {};
  for (const tf of TIMEFRAMES) {
    const cell = wrap.querySelector(`[data-tf="${tf}"] span`);
    try {
      const ds = await loadDatasetFromCache(tf);
      const n = ds?.candles?.length ?? 0;
      if (n >= 500) {
        found[tf] = { candles: n, source: ds.meta?.source ?? 'cached', first: ds.candles[0].t, last: ds.candles[n - 1].t };
        cell.textContent = `${n.toLocaleString()} candles · ${(ds.meta?.source ?? 'cached').toUpperCase()} · ${new Date(ds.candles[0].t).toISOString().slice(0, 10)} → ${new Date(ds.candles[n - 1].t).toISOString().slice(0, 10)}`;
        cell.className = ds.meta?.source === 'synthetic' ? 'warn-text' : 'ok-text';
      } else {
        cell.textContent = n ? `only ${n} candles (need ≥ 500)` : 'not cached';
        cell.className = 'muted';
      }
    } catch (e) {
      console.warn('[mtf] cache read failed for', tf, e);
      cell.textContent = 'cache read failed';
      cell.className = 'warn-text';
    }
  }
  return found;
}

export async function runMtfFlow() {
  const btn = $('#btnMtfRun');
  btn.disabled = true;
  const prog = $('#mtfProgress'), bar = $('#mtfProgressBar'), txt = $('#mtfProgressText');
  prog.classList.remove('hidden');
  const setProg = (f, t) => { bar.style.width = `${Math.round(f * 100)}%`; txt.textContent = t; };
  setProg(0.02, 'Reading cached timeframes…');
  await new Promise(r => setTimeout(r, 50));
  try {
    const found = await checkCachedTimeframes();
    // The currently loaded dataset may be fresher/bigger than cache — prefer it
    const cur = store.dataset;
    if (cur.candles.length >= 500) {
      const curTf = cur.interval;
      if (!found[curTf] || found[curTf].candles < cur.candles.length) {
        found[curTf] = { candles: cur.candles.length, source: cur.source, first: cur.candles[0].t, last: cur.candles[cur.candles.length - 1].t };
      }
    }
    const tfs = Object.keys(found);
    if (!tfs.length) {
      prog.classList.add('hidden');
      toast('No cached timeframe data found. Load at least one dataset (Market tab) — or import your monthly Binance CSVs — then run again.', 'error');
      btn.disabled = false;
      return;
    }
    const sources = tfs.map(tf => found[tf].source);
    const syntheticAny = sources.includes('synthetic');
    const dataNote = syntheticAny ? 'One or more input timeframes are SYNTHETIC demo data — NOT real market prices. Numbers are pipeline verification, not market evidence.' : null;
    if (syntheticAny) $('#mtfSyntheticWarn').classList.remove('hidden'); else $('#mtfSyntheticWarn').classList.add('hidden');

    const framesRaw = {};
    for (const tf of tfs) {
      let candles = null;
      if (store.dataset.interval === tf && store.dataset.candles.length >= found[tf].candles) candles = store.dataset.candles;
      else { const ds = await loadDatasetFromCache(tf); candles = ds.candles; }
      framesRaw[tf] = candles;
    }
    const feeRate = (+($('#inpFee')?.value || 0.045)) / 100;
    const slippage = (+($('#inpSlip')?.value || 0.02)) / 100;

    setProg(0.05, 'Building indicator frames and detecting reclaim signals…');
    await new Promise(r => setTimeout(r, 30));
    const result = await runMtfResearch(framesRaw, { feeRate, slippage, dataNote }, (p) => {
      if (p.phase === 'signals') setProg(0.08, `${TF_DISPLAY[p.tf] ?? p.tf}: detecting reclaim signals…`);
      else if (p.phase === 'signals-done') setProg(0.18, `${TF_DISPLAY[p.tf] ?? p.tf}: ${p.records.toLocaleString()} signals`);
      else if (p.phase === 'evaluate') setProg(0.35, `${TF_DISPLAY[p.tf] ?? p.tf}: testing ${p.conditions} context conditions…`);
      else if (p.phase === 'tf-done') setProg(0.82, `${TF_DISPLAY[p.tf] ?? p.tf} done — ${p.rows} condition rows`);
    });
    setProg(0.9, 'Building the nine mtf_ema20_* artifacts…');
    mtfResult = result;
    mtfFiles = mtfOutputFiles(result);
    renderMtfResults(result);
    $('#mtfResults').classList.remove('hidden');
    setProg(1, `Done in ${(result.summary.runtimeMs / 1000).toFixed(1)}s.`);
    setTimeout(() => prog.classList.add('hidden'), 1500);
    toast('MTF research complete — results below, and the nine mtf_ema20_* files are ready to download.', 'ok');
  } catch (e) {
    console.error('[mtf]', e);
    prog.classList.add('hidden');
    toast(`MTF research failed: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

function renderMtfResults(result) {
  const el = $('#mtfSummary');
  const done = result.tfComparison;
  const validated = done.filter(c => c.validated).length;
  const bestValidated = done.filter(c => c.validated).map(c => `${c.display}: ${result.perSignalTf[c.tf].bestRule?.label ?? ''}`);
  el.innerHTML = [
    ['Signal timeframes tested', String(done.length)],
    ['Conditions evaluated', String(result.rows.length.toLocaleString())],
    ['FDR-surviving conditions', String(result.rows.filter(r => r.verdict === 'strong' || r.verdict === 'promising').length)],
    ['Timeframes with a validated MTF rule', String(validated)],
  ].map(([k, v]) => `<div class="summary-cell"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')
    + (bestValidated.length ? `<p class="ok-text" style="margin-top:8px">Validated: ${esc(bestValidated.join(' · '))}</p>` : '<p class="muted" style="margin-top:8px">No signal timeframe produced an FDR-surviving, replication-consistent, fee-beating MTF rule on this data. See the report for the full honest accounting.</p>');

  const cmp = $('#mtfComparisonTable');
  const head = '<thead><tr><th>Signal TF</th><th>Signals</th><th>BASE E[R]@2R (test)</th><th>Best single context</th><th>Best validated MTF rule</th><th>Δ vs BASE</th></tr></thead>';
  const body = done.map(c => `<tr><td><b>${esc(c.display)}</b></td><td>${c.signals.toLocaleString()}</td><td>${fmtNum(c.baselineExp2R_Test, 3)}R</td><td>${esc(c.bestSingle)}</td><td>${c.validated ? esc((result.perSignalTf[c.tf].bestRule?.label ?? '') + ' ⇒ ' + fmtNum(result.perSignalTf[c.tf].bestRule?.exp2RTest, 3) + 'R') : 'none validated'}</td><td>${c.improvementExp2R_pp != null ? `${c.improvementExp2R_pp >= 0 ? '+' : ''}${(c.improvementExp2R_pp / 100).toFixed(3)}R` : '—'}</td></tr>`).join('');
  cmp.innerHTML = `${head}<tbody>${body}</tbody>`;

  const grid = $('#mtfExportGrid');
  const cards = [
    ['mtf_ema20_research_report.md', 'The full plain-English report: coverage, methodology, per-timeframe chapters, combination analysis, limitations, verdict glossary.', 'Markdown'],
    ['mtf_ema20_summary.json', 'Machine-readable run summary: params, coverage, verdict totals, per-TF baseline vs MTF, timeframe comparison.', 'JSON'],
    ['mtf_ema20_all_combinations.csv', 'Every condition × signal timeframe with train/validation/test stats, net-of-cost test metrics, MFE/MAE, profit factor, drawdown, verdicts.', 'CSV'],
    ['mtf_ema20_best_rules.csv', 'Only STRONG/PROMISING conditions (FDR survivors), ranked by train q.', 'CSV'],
    ['mtf_ema20_weak_rules.csv', 'Weak / unreliable / failure / insufficient conditions — the avoid-list.', 'CSV'],
    ['mtf_ema20_timeframe_comparison.csv', 'Per signal TF: baseline vs best single/pair/triple/quad/mixed context (out-of-sample test).', 'CSV'],
    ['mtf_ema20_regime_analysis.csv', 'Test-window bull/bear/sideways breakdown for every condition with ≥40 condition-test signals.', 'CSV'],
    ['mtf_ema20_signals_winners.csv', 'Signal-level winners for the best-validated condition per TF (or strongest raw candidate, flagged condition_validated=no).', 'CSV'],
    ['mtf_ema20_signals_losers.csv', 'Signal-level losers for the same condition — failure anatomy with full MTF context annotations.', 'CSV'],
  ];
  grid.innerHTML = cards.map(([name, desc]) => `
    <div class="export-card"><h3>${esc(name)}</h3><p>${esc(desc)}</p>
      <button class="btn btn-primary" data-mtf-file="${esc(name)}">Download</button>
    </div>`).join('')
    + '<div class="export-card"><h3>Everything at once</h3><p>Click each download above — browsers block multi-file auto-downloads. No data ever leaves your machine.</p></div>';
  grid.querySelectorAll('[data-mtf-file]').forEach(b => b.addEventListener('click', () => {
    const f = mtfFiles?.find(x => x.name === b.dataset.mtfFile);
    if (!f) { toast('Run the MTF research first.', 'error'); return; }
    downloadBlob(f.name, f.content, f.mime);
  }));
}

export function initMtfTab() {
  $('#btnMtfCheck')?.addEventListener('click', () => { checkCachedTimeframes().catch(e => { console.error(e); toast(`Cache check failed: ${e.message}`, 'error'); }); });
  $('#btnMtfRun')?.addEventListener('click', () => { runMtfFlow(); });
  // Populate availability when the tab is first opened — cheap once datasets are cached
  const navBtn = document.querySelector('[data-tab="mtf"]');
  navBtn?.addEventListener('click', () => { checkCachedTimeframes().catch(() => {}); });
}
