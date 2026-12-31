#!/usr/bin/env node
// tools/mtf_export.js — headless MTF EMA20 research export
// Usage:
//   node tools/mtf_export.js --data <dir-with-BTCUSDT-<tf>-*.csv|zip.csv> [--out <dir>]
//   node tools/mtf_export.js --file 15m=path.csv --file 30m=path.csv ... --out ./out
// CSV: Binance kline format (open_time[,]open,high,low,close,volume,...) — the same
// files the in-app importer accepts. Native timeframes missing from the input are
// derived from the smallest provided one via UTC-aligned resampling.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parseCsv } from '../js/engine/data.js';
import { runMtfResearch } from '../js/engine/mtf.js';
import { mtfOutputFiles } from '../js/engine/mtf-outputs.js';

const TF_TOKENS = { '15m': ['15m', '15minute'], '30m': ['30m', '30minute'], '1h': ['1h', '1hour'], '4h': ['4h', '4hour'], '1d': ['1d', '1day'] };

const args = process.argv.slice(2);
const opts = { data: null, out: './mtf_out', files: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--data') opts.data = args[++i];
  else if (a === '--out') opts.out = args[++i];
  else if (a === '--file') { const [tf, p] = String(args[++i]).split('='); opts.files.push({ tf, p }); }
  else if (a === '--help' || a === '-h') { console.log('usage: node tools/mtf_export.js --data <dir> [--out dir]  |  node tools/mtf_export.js --file 15m=x.csv ... --out dir'); process.exit(0); }
}

function pickTf(name) {
  const n = name.toLowerCase();
  for (const [tf, tokens] of Object.entries(TF_TOKENS)) if (tokens.some(t => n.includes(t))) return tf;
  return null;
}

const framesRaw = {};
async function main() {
  if (opts.files.length) {
    for (const { tf, p } of opts.files) {
      if (!TF_TOKENS[tf]) { console.error(`unknown tf '${tf}' in --file`); process.exit(1); }
      const candles = parseCsv(readFileSync(p, 'utf8'));
      framesRaw[tf] = (framesRaw[tf] ?? []).concat(candles);
      console.log(`loaded ${p} → ${candles.length} candles [${tf}]`);
    }
  } else if (opts.data) {
    const entries = readdirSync(opts.data);
    for (const f of entries) {
      if (!f.toLowerCase().endsWith('.csv')) continue;
      const tf = pickTf(f);
      if (!tf) { console.warn(`skip (cannot identify timeframe from filename): ${f}`); continue; }
      const candles = parseCsv(readFileSync(join(opts.data, f), 'utf8'));
      framesRaw[tf] = (framesRaw[tf] ?? []).concat(candles);
      console.log(`loaded ${f} → ${candles.length} candles [${tf}]`);
    }
  } else {
    console.error('no input. Use --data <dir> or --file tf=path.csv ...');
    process.exit(1);
  }
  for (const tf of Object.keys(framesRaw)) {
    framesRaw[tf].sort((a, b) => a.t - b.t);
    const seen = new Set();
    framesRaw[tf] = framesRaw[tf].filter(c => !seen.has(c.t) && seen.add(c.t));
  }
  const provided = Object.entries(framesRaw).map(([tf, c]) => `${tf}=${c.length}`).join('  ');
  console.log('inputs:', provided || '(none)');
  const t0 = Date.now();
  const result = await runMtfResearch(framesRaw, {}, (p) => {
    if (p.phase === 'signals-done') console.log(`  ${p.tf}: ${p.records} reclaim signals detected`);
    else if (p.phase === 'evaluate') console.log(`  ${p.tf}: evaluating ${p.conditions} conditions × ${p.records} signals…`);
    else if (p.phase === 'tf-done') console.log(`  ${p.tf}: done (${p.rows} condition rows)`);
  });
  mkdirSync(opts.out, { recursive: true });
  const files = mtfOutputFiles(result);
  for (const f of files) writeFileSync(join(opts.out, f.name), f.content);
  console.log(`\nwrote ${files.length} files to ${opts.out}`);
  console.log('coverage:', result.coverage.map(c => `${c.display}:${c.candles} (${c.source})`).join('  '));
  console.log(`total runtime ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
main().catch(e => { console.error(e); process.exit(1); });
