// Production-size grid (from js/config.js) with the fake GFS: memory + measured cost per step.
import { runForecast } from '../scripts/forecast3d.mjs';
import { W, H, colLon, rowLat, FD } from '../js/config.js';
import { coarsen } from "../scripts/forecast3d.mjs";
const nl = 32, ZT = new Float32Array(W * H);
for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) ZT[r * W + i] = 50 + 1800 * Math.exp(-(((colLon[i] + 117.2) / 0.5) ** 2));
const F = +process.env.COARSEN || 2, g2 = coarsen({ W, H, colLon, rowLat }, ZT, F);
const t0 = Date.now(); const c = await runForecast({ gfsDir: '/tmp/gfsout', grid: g2.grid, ZT: g2.ZT, FD, hours: 0, dt: 20 * F, nsub: 12, nl, bw: 20, outDir: '/tmp/full_out', log: () => {} });
console.log(`grid ${g2.grid.W}x${g2.grid.H}x${nl} (dx ${g2.grid.dx} m) = ${(g2.grid.W * g2.grid.H * nl / 1e6).toFixed(2)} M points; init (read GFS, interpolate, reference state) ${((Date.now() - t0) / 1000).toFixed(0)} s; wasm memory ${(c.x.memory.buffer.byteLength / 1e6).toFixed(0)} MB`);
const t1 = Date.now(); const n = 5; for (let s = 0; s < n; s++) c.x.step(20 * F, 12, 0); const ms = (Date.now() - t1) / n;
console.log(`measured ${ms.toFixed(0)} ms per ${20 * F} s step -> ${(3600 / (20 * F) * ms / 1000 / 60).toFixed(1)} min per forecast hour -> 24 h = ${(24 * 3600 / (20 * F) * ms / 3.6e6).toFixed(1)} h, 60 h = ${(60 * 3600 / (20 * F) * ms / 3.6e6).toFixed(1)} h (single thread, this sandbox)`);
console.log('NaN check:', c.T().some(x => x !== x) ? 'NaN!' : 'clean');
