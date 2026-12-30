// tools/generate_demo.js — print a quick dataset digest for the bundled synthetic generator
import { generateSynthetic } from '../js/engine/synthetic.js';
import { buildDataset } from '../js/engine/research.js';

const candles = generateSynthetic({ count: 26000, seed: 42 });
console.log(`Synthetic candles: ${candles.length} (${new Date(candles[0].t).toISOString().slice(0, 10)} → ${new Date(candles[candles.length - 1].t).toISOString().slice(0, 10)})`);
console.log(`Price path: $${candles[0].c} → $${candles[candles.length - 1].c}`);
const records = buildDataset(candles, { feeRate: 0.00045, slippage: 0.0002 });
const base = records.filter(r => r.variations.base);
console.log(`Detected signals: ${records.length} total, ${base.length} BASE (bullish EMA20 reclaim)`);
const wins1 = base.filter(r => r.outcome.resolution[0] === 'win').length;
console.log(`BASE reaching 1R before stop (ambiguous excluded): ${wins1}/${base.length} = ${((wins1 / base.length) * 100).toFixed(1)}%`);
console.log('\nNOTE: synthetic random-walk data — statistics here exercise the pipeline, they are NOT market evidence.');
