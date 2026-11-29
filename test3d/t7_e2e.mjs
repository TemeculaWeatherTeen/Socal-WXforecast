// end-to-end: fake GRIB2 -> fetch_gfs.py -> to_core -> 3-D core -> packed frames
import fs from 'node:fs';
import { runForecast } from '../scripts/forecast3d.mjs';
import { FD } from '../js/config.js';
const W = 100, H = 50, dx = 3000, lon0 = -117.2, lat0 = 33.75, kmLon = 111.32 * Math.cos(lat0 * Math.PI / 180);
const colLon = Float32Array.from({ length: W }, (_, i) => lon0 + (i - W / 2 + .5) * dx / 1000 / kmLon), rowLat = Float32Array.from({ length: H }, (_, r) => lat0 + (H / 2 - r - .5) * dx / 1000 / 111.2);
const ZT = new Float32Array(W * H); for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) ZT[r * W + i] = 50 + 1800 * Math.exp(-(((colLon[i] - lon0) / 0.5) ** 2));
const out = '/tmp/e2e_out'; fs.rmSync(out, { recursive: true, force: true });
const t0 = Date.now(); await runForecast({ gfsDir: '/tmp/gfsout', grid: { W, H, colLon, rowLat, dx }, ZT, FD, hours: 6, dt: 60, nsub: 12, nl: 30, bw: 12, outDir: out, log: m => console.log(' ', m) });
console.log(`6 h forecast on ${W}x${H}x30 in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const NC = W * H, man = JSON.parse(fs.readFileSync(out + '/manifest.json')), k = key => FD.findIndex(f => f[0] === key);
const dec = (P, key) => { const f = FD[k(key)], a = new Float32Array(NC); for (let q = 0; q < NC; q++) { const c = P[k(key) * NC + q]; a[q] = c ? f[7] + (c - 1) * (f[8] - f[7]) / 254 : NaN; } return a; };
for (const h of [0, 2, 4, 6]) { const P = fs.readFileSync(`${out}/h${String(h).padStart(2, '0')}.bin`), pcp = dec(P, 'pcp'), t2 = dec(P, 't2m'), w = dec(P, 'wind'), ivt = dec(P, 'ivt'), z = dec(P, 'dbz');
  const zone = (a, b) => { let s = 0, n = 0; for (let r = 15; r < 35; r++) for (let i = 0; i < W; i++) { const lo = colLon[i]; if (lo >= a && lo < b) { s += pcp[r * W + i] || 0; n++; } } return (s / n).toFixed(2); };
  let mx = -99; for (const v of z) if (v > mx) mx = v;
  console.log(`h+${h}: precip mm/h  upstream ${zone(-118.8, -117.9)} | windward ${zone(-117.9, -117.3)} | crest ${zone(-117.3, -117.0)} | lee ${zone(-117.0, -115.6)} || max dBZ ${mx.toFixed(0)} | mean wind ${(w.reduce((s, x) => s + (x || 0), 0) / NC).toFixed(1)} m/s | mean IVT ${(ivt.reduce((s, x) => s + (x || 0), 0) / NC).toFixed(0)}`); }
