import { build, stats } from './ideal.mjs';
// (a) geostrophic adjustment with Coriolis: a pressure bump should settle into a balanced vortex, not blow up
{ const c = await build({ nx: 80, ny: 80, dx: 3000, f: 8.0e-5, diff: 0.03, rh: () => 0, bw: 6, nl: 20, dps: (i, j) => -300 * Math.exp(-(((i - 40) / 6) ** 2 + ((j - 40) / 6) ** 2)) });
  for (let h = 1; h <= 6; h++) { for (let s = 0; s < 60; s++) c.x.step(60, 12, 0); if (h % 2 == 0) console.log(`Coriolis adjustment, t=${h} h: max|u| ${stats(c.U()).toFixed(2)} m/s, max|v| ${stats(c.V()).toFixed(2)} m/s, min PI anomaly ${Math.min(...c.PI().map((x, n) => x - 96325)).toFixed(0)} Pa`); } }
// (b) cost: time per big step on a mid-size grid, extrapolated to the 1.5 km SoCal box
{ const nx = 160, ny = 100, nl = 30, c = await build({ nx, ny, dx: 3000, diff: 0.04, nl, rh: () => 0.5 }); const t0 = Date.now(); const n = 20;
  for (let s = 0; s < n; s++) c.x.step(60, 12, 0); const ms = (Date.now() - t0) / n, pts = nx * ny * nl;
  console.log(`\ncost: ${ms.toFixed(0)} ms per 60 s step on ${pts} points => ${(ms / pts * 1e6).toFixed(0)} ns per point-step`);
  const full = 401 * 270 * 40, dt15 = 20, nsub = 8; // 1.5 km: SL dt ~ 20 s; fast substeps ~2.5 s
  console.log(`1.5 km box (${full} pts), dt 20 s: ~${(ms / pts * full / 60 * 20 * (nsub / 12) / 1000).toFixed(1)} s per step -> 24 h = ${(86400 / 20 * (ms / pts * full / 60 * 20 * (nsub / 12) / 1000) / 3600).toFixed(1)} h of compute (single thread)`);
  const d3 = 3 * full / 4 / 4 / 1; }
