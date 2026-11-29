// print the near-surface state of one mountain cell in scenario A, to see why it is saturated
import fs from 'node:fs';
import { W, H, NC, colLon, PRESETS } from '../js/config.js';
const wasmPath = process.argv[2];
const { run } = await import('./scenario.mjs');
const sc = { dT: 0, rhLow: 92, rhMid: 35, rhUp: 20, wind: [6, 8, 12], dir: 270 };
const { out, Z } = await run(wasmPath, sc, 2);
const r = (H / 2) | 0; let i = 0; while (colLon[i] < -117.34) i++;
const k = r * W + i, o = out[2];
console.log('terrain', Z[k].toFixed(0), 'm | t2m', o.t2m[k].toFixed(1), 'C | pcp', o.pcp[k], '| dbz', o.dbz[k], '| mucape', o.mucape[k]);
