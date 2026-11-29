// A rain band in the analysis precip field moves through the domain; does the modelled band move the same way?
import { run } from './scenario.mjs';
import { W, H, NC, colLon, rowLat, NLON, NLAT } from '../js/config.js';
const wasmPath = process.argv[2], tag = process.argv[3];
const cen = (P, f) => { let s = 0, w = 0; for (let k = 0; k < NC; k++) { const v = P[k] || 0; if (v > 0.1) { s += v * f(k); w += v; } } return w ? [s / w, w / NC] : [NaN, 0]; };
const cases = {
  'W-to-E band (flow from 260 deg, 20 m/s aloft)': { dir: 260, wind: [14, 20, 28], band: (p, h) => { const b = p % NLON; return Math.abs(b - (2 + h * 1.0)) < 1.2 ? 4 : 0; }, c: k => colLon[k % W], u: 'lon' },
  'S-to-N band (flow from 180 deg)':               { dir: 180, wind: [14, 20, 28], band: (p, h) => { const a = (p / NLON) | 0; return Math.abs(a - (0 + h * 0.8)) < 0.9 ? 4 : 0; }, c: k => rowLat[(k / W) | 0], u: 'lat' },
};
for (const [name, c] of Object.entries(cases)) {
  const sc = { dT: 2, rhLow: 97, rhMid: 96, rhUp: 85, wind: c.wind, dir: c.dir, firstOnly: true, gfsPrecip: (p, h) => h === 0 ? c.band(p, 0) : 0 };
  const { out } = await run(wasmPath, sc, 6, 'accurate_fast');
  console.log(`\n[${tag}] ${name}`);
  console.log('  hour: ' + out.map((o, h) => { const [m, a] = cen(o.pcp, c.c); return `+${h}h ${c.u} ${isNaN(m) ? ' none ' : m.toFixed(2)} (${a.toFixed(2)})`; }).join(' | '));
}
