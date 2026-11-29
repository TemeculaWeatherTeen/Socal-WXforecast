import { run } from './scenario.mjs';
import { W, H, NC, colLon, FD } from '../js/config.js';
const wasmPath = process.argv[2], tag = process.argv[3], preset = process.argv[4] || 'browser';
const sc = { dT: 12, rhLow: 78, rhMid: 62, rhUp: 40, wind: [5, 8, 14], dir: 250 };   // warm, humid, unstable (summer-afternoon-like)
const t = Date.now(); const { out, Z } = await run(wasmPath, sc, 3, preset);
const o = out[3]; let bad = 0, mtn = 0, mn = 0, fl = 0, fn = 0;
for (const f of FD) for (let c = 0; c < NC; c++) { const v = o[f[0]][c]; if (v === Infinity || v === -Infinity) bad++; }
for (let c = 0; c < NC; c++) { const rain = (o.pcp[c] || 0); if (Z[c] > 1200) { mtn += rain; mn++; } else if (Z[c] > 5) { fl += rain; fn++; } }
console.log(`[${tag}/${preset}] ${((Date.now() - t) / 1000).toFixed(1)}s  inf-values ${bad}  mean pcp: mountains(>1200 m) ${(mtn / mn).toFixed(3)} mm/h, lowlands ${(fl / fn).toFixed(3)} mm/h  max CAPE ${Math.max(...Array.from(o.mucape).filter(x => x === x)).toFixed(0)}`);
