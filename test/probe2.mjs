import { H, W, colLon } from '../js/config.js';
const { run } = await import('./scenario.mjs');
const sc = { dT: 0, rhLow: 92, rhMid: 35, rhUp: 20, wind: [6, 8, 12], dir: 270 };
const { out, Z } = await run(process.argv[2], sc, 4);
const r = (H / 2) | 0, o = out[4];
for (let i = 0; i < W; i += 1) { const lon = colLon[i]; if (lon < -118.2 || lon > -117.0) continue; if (i % 4) continue; const k = r * W + i;
  console.log(lon.toFixed(2), 'z', Z[k].toFixed(0).padStart(5), 't2m', o.t2m[k].toFixed(1).padStart(5), 'pcp', (o.pcp[k] || 0).toFixed(2), 'dbz', (o.dbz[k] || 0).toFixed(0).padStart(3), 'mucape', (o.mucape[k] || 0).toFixed(0)); }
