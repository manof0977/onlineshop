#!/usr/bin/env node
// tools/discovery_export.js — headless Reclaim Discovery (Phase 3)
// Usage:
//   node tools/discovery_export.js --data <dir-with-Binance-monthly-CSVs> [--out dir] [--sealed-frac 0.15]
//   node tools/discovery_export.js --file 15m=path.csv ... --out dir
//   node tools/discovery_export.js --data <dir> --sealed --i-understand-this-burns-the-holdout
//     (single-shot: evaluates the CURRENTLY FROZEN candidate set on the sealed tail and stamps consumption)
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../js/engine/data.js';
import { runDiscovery, runSealedValidation } from '../js/engine/discovery.js';
import { discoveryOutputFiles, discoverySealedFiles } from '../js/engine/discovery-outputs.js';

const TF_TOKENS = { '15m': ['15m', '15minute'], '30m': ['30m', '30minute'], '1h': ['1h', '1hour'], '4h': ['4h', '4hour'], '1d': ['1d', '1day'] };
const args = process.argv.slice(2);
const opts = { data: null, out: './discovery_out', files: [], sealed: false, understand: false, sealedFrac: 0.15 };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--data') opts.data = args[++i];
  else if (a === '--out') opts.out = args[++i];
  else if (a === '--file') { const [tf, p] = String(args[++i]).split('='); opts.files.push({ tf, p }); }
  else if (a === '--sealed') opts.sealed = true;
  else if (a === '--i-understand-this-burns-the-holdout') opts.understand = true;
  else if (a === '--sealed-frac') opts.sealedFrac = +args[++i];
  else if (a === '--help' || a === '-h') {
    console.log('usage: node tools/discovery_export.js --data <dir> [--out dir] [--sealed-frac 0.15] [--sealed --i-understand-this-burns-the-holdout]');
    console.log('       node tools/discovery_export.js --file 15m=x.csv --file 30m=y.csv --out dir');
    process.exit(0);
  }
}
const pickTf = (name) => { const n = name.toLowerCase(); for (const [tf, tokens] of Object.entries(TF_TOKENS)) if (tokens.some(t => n.includes(t))) return tf; return null; };

const framesRaw = {};
if (opts.files.length) {
  for (const { tf, p } of opts.files) {
    if (!TF_TOKENS[tf]) { console.error(`unknown tf '${tf}'`); process.exit(1); }
    framesRaw[tf] = (framesRaw[tf] ?? []).concat(parseCsv(readFileSync(p, 'utf8')));
    console.log(`loaded ${p} [${tf}]`);
  }
} else if (opts.data) {
  for (const f of readdirSync(opts.data)) {
    if (!f.toLowerCase().endsWith('.csv')) continue;
    const tf = pickTf(f);
    if (!tf) { console.warn(`skip (unidentified timeframe): ${f}`); continue; }
    framesRaw[tf] = (framesRaw[tf] ?? []).concat(parseCsv(readFileSync(join(opts.data, f), 'utf8')));
    console.log(`loaded ${f} [${tf}]`);
  }
} else {
  console.error('no input. Use --data <dir> or --file tf=path.csv');
  process.exit(1);
}
for (const tf of Object.keys(framesRaw)) {
  framesRaw[tf].sort((a, b) => a.t - b.t);
  const seen = new Set();
  framesRaw[tf] = framesRaw[tf].filter(c => !seen.has(c.t) && seen.add(c.t));
}

const t0 = Date.now();
const result = await runDiscovery(framesRaw, { sealedFraction: opts.sealedFrac }, (p) => {
  if (p.phase === 'tf-done') console.log(`  ${p.tf} done`);
});
mkdirSync(opts.out, { recursive: true });
for (const f of discoveryOutputFiles(result)) writeFileSync(join(opts.out, f.name), f.content);
console.log(`discovery runtime ${((Date.now() - t0) / 1000).toFixed(1)}s — wrote 6 files to ${opts.out}`);
console.log('candidates passing all gates:', result.candidates.length);
for (const c of result.candidates) console.log('  candidate:', c.tf, c.direction, '|', c.label, `| sealed validation REQUIRES --sealed`);
console.log('sealed holdout: NOT touched (use --sealed with the understand flag to consume it, once)');

if (opts.sealed) {
  if (!opts.understand) {
    console.error('\nREFUSED: --sealed requires --i-understand-this-burns-the-holdout. The sealed holdout is single-shot; passing both flags confirms the candidate set is FROZEN.');
    process.exit(2);
  }
  console.log('\n⚠️  Consuming sealed holdout (single-shot)…');
  const sealed = await runSealedValidation(framesRaw, result.candidates, { sealedFraction: opts.sealedFrac, holdoutOpens: 1 });
  for (const f of discoverySealedFiles(sealed)) writeFileSync(join(opts.out, f.name), f.content);
  for (const r of sealed.results) {
    if (String(r.id).startsWith('__baseline')) continue;
    console.log(`  ${r.verdict === 'CONFIRMED-UNDER-HOLDOUT' ? '✓' : '✗'} ${r.tf} ${r.direction} ${r.id} — sealed n=${r.sealedN}, E[R]@2R=${Number.isFinite(r.sealedExp2R) ? r.sealedExp2R.toFixed(3) : '—'} → ${r.verdict}`);
  }
  console.log('sealed audit files written (discovery_sealed_holdout_consumed_*). Do NOT re-derive rule tweaks from them.');
}
