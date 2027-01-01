// app/discovery-ui.js — Reclaim DISCOVERY protocol panel (additive)
// The question here is "under what conditions does the reclaim concept work —
// long or short — after costs?", never "how do we force the long setup to win?".
// Discovery excludes a sealed holdout; the holdout is consumed only by the
// explicit single-shot button in the Danger Zone.
import { store, fmtNum, loadDatasetFromCache } from './store.js';
import { TIMEFRAMES, TF_DISPLAY } from '../engine/data.js';
import { runDiscovery, runSealedValidation } from '../engine/discovery.js';
import { discoveryOutputFiles, discoverySealedFiles } from '../engine/discovery-outputs.js';
import { checkCachedTimeframes } from './mtf-ui.js';
import { toast } from './research-ui.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const HOLDOUT_KEY = 'ema20.discovery.holdoutOpens';

let discoveryResult = null;
let discoveryFiles = null;
let lastFramesRaw = null;
let lastParams = null;

function downloadBlob(name, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function getHoldoutOpens() {
  try { return +(window.localStorage?.getItem(HOLDOUT_KEY) ?? 0) || 0; } catch { return 0; }
}
function bumpHoldoutOpens() {
  try { window.localStorage?.setItem(HOLDOUT_KEY, String(getHoldoutOpens() + 1)); } catch { /* private mode */ }
}

export async function runDiscoveryFlow() {
  const btn = $('#btnDiscoveryRun');
  btn.disabled = true;
  const prog = $('#discoveryProgress'), bar = $('#discoveryProgressBar'), txt = $('#discoveryProgressText');
  prog.classList.remove('hidden');
  const setProg = (f, t) => { bar.style.width = `${Math.round(f * 100)}%`; txt.textContent = t; };
  setProg(0.02, 'Reading cached timeframes…');
  await new Promise(r => setTimeout(r, 50));
  try {
    const found = await checkCachedTimeframes('#discoveryAvailability');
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
      toast('No cached timeframe data found. Load/import at least one timeframe in the Market tab first.', 'error');
      btn.disabled = false;
      return;
    }
    const syntheticAny = tfs.map(tf => found[tf].source).includes('synthetic');
    const dataNote = syntheticAny ? 'One or more input timeframes are SYNTHETIC demo data — NOT real market prices. Numbers are pipeline verification, not market evidence.' : null;
    $('#discoverySyntheticWarn').classList.toggle('hidden', !syntheticAny);

    const framesRaw = {};
    for (const tf of tfs) {
      let candles = null;
      if (store.dataset.interval === tf && store.dataset.candles.length >= found[tf].candles) candles = store.dataset.candles;
      else { const ds = await loadDatasetFromCache(tf); candles = ds.candles; }
      framesRaw[tf] = candles;
    }
    const feeRate = (+($('#inpFee')?.value || 0.045)) / 100;
    const slippage = (+($('#inpSlip')?.value || 0.02)) / 100;
    const sealedFraction = Math.min(0.4, Math.max(0.05, (+($('#inpSealedPct')?.value || 15)) / 100));
    lastFramesRaw = framesRaw;
    lastParams = { feeRate, slippage, sealedFraction, dataNote, holdoutOpens: getHoldoutOpens() };

    setProg(0.05, 'Building frames and detecting LONG + SHORT reclaims (discovery window only)…');
    await new Promise(r => setTimeout(r, 30));
    const result = await runDiscovery(framesRaw, lastParams, (p) => {
      if (p.phase === 'signals') setProg(0.1, `${TF_DISPLAY[p.tf] ?? p.tf}: detecting…`);
      else if (p.phase === 'tf-done') setProg(0.75, `${TF_DISPLAY[p.tf] ?? p.tf} done`);
    });
    setProg(0.92, 'Building the discovery artifacts…');
    discoveryResult = result;
    discoveryFiles = discoveryOutputFiles(result);
    lastFramesRaw = framesRaw;
    renderDiscoveryResults(result);
    $('#discoveryResults').classList.remove('hidden');
    setProg(1, `Done in ${(result.summary.runtimeMs / 1000).toFixed(1)}s — sealed holdout untouched (0 unlocks this run).`);
    setTimeout(() => prog.classList.add('hidden'), 1500);
    toast(`Discovery complete (long + short). ${result.candidates.length} candidate(s) passed all gates — see §5 of the report. Sealed holdout NOT touched.`, 'ok');
  } catch (e) {
    console.error('[discovery]', e);
    prog.classList.add('hidden');
    toast(`Discovery failed: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

function renderDiscoveryResults(result) {
  const el = $('#discoverySummary');
  const s = result.summary;
  const longN = Object.entries(s.perDirection).filter(([, v]) => v.long?.status === 'done').length;
  const shortN = Object.entries(s.perDirection).filter(([, v]) => v.short?.status === 'done').length;
  const candidates = result.candidates.length;
  el.innerHTML = [
    ['Timeframes tested (long)', String(longN)],
    ['Timeframes tested (short)', String(shortN)],
    ['Conditions evaluated', s.totals.rowsEmitted.toLocaleString()],
    ['Candidates passing ALL gates', String(candidates)],
    ['Sealed-holdout unlocks so far', String(getHoldoutOpens())],
  ].map(([k, v]) => `<div class="summary-cell"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');

  const cand = $('#discoveryCandidatesWrap');
  if (!candidates) {
    cand.innerHTML = '<div class="panel discovery-none"><div class="panel-title">Candidates: NONE</div><p class="muted">No condition and no (condition × regime) pocket survived FDR + replication + net-of-cost expectancy on the discovery window. That is a valid, decisive discovery — not a failure of the tool. Read §5 of the report and §7 (the overfitting gallery) before changing anything.</p></div>';
  } else {
    cand.innerHTML = `<div class="panel"><div class="panel-title">Candidates passing all discovery gates <span class="muted">(still NOT validated — §8 requires one sealed-holdout unlock)</span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>TF</th><th>Side</th><th>Rule</th><th>n</th><th>test E[R]@2R</th><th>train FDR q</th></tr></thead><tbody>${
        result.candidates.map(c => `<tr><td><b>${esc(TF_DISPLAY[c.tf] ?? c.tf)}</b></td><td>${esc(c.direction)}</td><td>${esc(c.label)}</td><td>${c.nTest}</td><td>${fmtNum(c.testExp2R, 3)}R</td><td>${Number.isFinite(c.trainQ) ? c.trainQ.toFixed(4) : '—'}</td></tr>`).join('')
      }</tbody></table></div></div>`;
  }

  const grid = $('#discoveryExportGrid');
  const cards = [
    ['discovery_research_report.md', 'The protocol, sealed-holdout spec, per TF×side results, symmetry analysis, candidates or an explicit NONE, limitations, and the sealed-holdout ritual.'],
    ['discovery_summary.json', 'Manifest: params, protocol, sealed spec (what is excluded), per TF×side discovery-window coverage and splits.'],
    ['discovery_all_conditions.csv', 'Every condition × TF × direction with full train/valid/test statistics — published in full, including failures.'],
    ['discovery_regime_pockets.csv', '(Condition × regime) cells with FDR q-values — the only legitimate pocket hunting ground.'],
    ['discovery_candidates.csv', 'Rules clearing every gate. May be empty — honestly.'],
    ['discovery_avoid_list.csv', 'Train-significant traps that failed out-of-sample replication. Study these so you don\'t fall for them live.'],
  ];
  grid.innerHTML = cards.map(([name, desc]) => `
    <div class="export-card"><h3>${esc(name)}</h3><p>${esc(desc)}</p><button class="btn btn-primary" data-discovery-file="${esc(name)}">Download</button></div>`).join('');
  grid.querySelectorAll('[data-discovery-file]').forEach(b => b.addEventListener('click', () => {
    const f = discoveryFiles?.find(x => x.name === b.dataset.discoveryFile);
    if (!f) { toast('Run discovery first.', 'error'); return; }
    downloadBlob(f.name, f.content, f.mime);
  }));

  // Danger zone state
  const opens = getHoldoutOpens();
  $('#discoveryHoldoutCount').textContent = opens === 0 ? 'never unlocked' : `${opens} unlock(s) — every additional unlock further burns the holdout`;
  $('#btnDiscoverySealed').disabled = candidates === 0;
}

export async function unlockSealedHoldout() {
  if (!discoveryResult) { toast('Run discovery first — there is nothing to validate yet.', 'error'); return; }
  if (!discoveryResult.candidates.length) { toast('No candidates passed the gates — there is nothing legitimate to validate. The holdout stays sealed.', 'error'); return; }
  const opens = getHoldoutOpens();
  const ok = window.confirm(
    `You are about to unlock the SEALED HOLDOUT for this candidate set.\n\n`
    + `This is a single-shot instrument: its value is that it is unseen. Every unlock is stamped and counted (currently ${opens}).\n\n`
    + `After this, re-picking or tweaking rules based on these numbers is statistically meaningless. Proceed only if the candidates are frozen.\n\n`
    + `Continue?`);
  if (!ok) return;
  bumpHoldoutOpens();
  const btn = $('#btnDiscoverySealed');
  btn.disabled = true;
  const txt = $('#discoverySealedText');
  txt.textContent = 'Unlocking holdout and evaluating frozen candidates on unseen candles…';
  try {
    const sealed = await runSealedValidation(lastFramesRaw, discoveryResult.candidates, { ...lastParams, holdoutOpens: getHoldoutOpens() });
    const files = discoverySealedFiles(sealed);
    for (const f of files) downloadBlob(f.name, f.content, f.mime);
    const confirmed = sealed.results.filter(r => r.confirmed === true).length;
    const tested = sealed.results.filter(r => !String(r.id).startsWith('__baseline')).length;
    $('#discoverySealedResult').innerHTML = `<div class="panel discovery-sealed"><div class="panel-title">Sealed holdout consumed — ${esc(sealed.consumedAt.replace('T', ' ').slice(0, 19))} UTC</div>
      <p><b>${confirmed} of ${tested}</b> candidate(s) confirmed on truly unseen data (n ≥ 30, net E[R]@2R > 0). The audit files just downloaded — archive them, never re-derive decisions from them.</p>
      <div class="table-wrap"><table class="table"><thead><tr><th>TF</th><th>Side</th><th>Rule</th><th>sealed n</th><th>sealed E[R]@2R</th><th>verdict</th></tr></thead><tbody>${
        sealed.results.filter(r => !String(r.id).startsWith('__baseline')).map(r => `<tr><td>${esc(TF_DISPLAY[r.tf] ?? r.tf)}</td><td>${esc(r.direction)}</td><td>${esc(r.label)}</td><td>${r.sealedN}</td><td>${fmtNum(r.sealedExp2R, 3)}R</td><td>${esc(r.verdict)}</td></tr>`).join('')
      }</tbody></table></div></div>`;
    $('#discoverySealedResult').classList.remove('hidden');
    txt.textContent = 'Sealed holdout consumed. The downloads are the audit stamp.';
    $('#discoveryHoldoutCount').textContent = `${getHoldoutOpens()} unlock(s) — holdout burned for further research`;
    toast('Sealed holdout consumed and stamped. See the table above.', 'ok');
  } catch (e) {
    console.error('[discovery sealed]', e);
    txt.textContent = `Sealed validation failed: ${e.message}`;
    toast(`Sealed validation failed: ${e.message}`, 'error');
    btn.disabled = false;
  }
}

export function initDiscoveryTab() {
  $('#btnDiscoveryCheck')?.addEventListener('click', () => { checkCachedTimeframes('#discoveryAvailability').catch(e => { console.error(e); toast(`Cache check failed: ${e.message}`, 'error'); }); });
  $('#btnDiscoveryRun')?.addEventListener('click', () => { runDiscoveryFlow(); });
  $('#btnDiscoverySealed')?.addEventListener('click', () => { unlockSealedHoldout(); });
  const navBtn = document.querySelector('[data-tab="discovery"]');
  navBtn?.addEventListener('click', () => { checkCachedTimeframes('#discoveryAvailability').catch(() => {}); });
}
