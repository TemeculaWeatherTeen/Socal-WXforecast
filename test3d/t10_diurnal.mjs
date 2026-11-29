// Flat coast (sea west of x=90 km, land east), calm start at 12 UTC (~4 am local at -117). Does the surface scheme give a diurnal cycle and a sea breeze?
import { build } from './ideal.mjs';
const nx = 80, ny = 14, nl = 24, N2 = nx * ny, dx = 3000, coast = 30;
const c = await build({ nx, ny, nl, dx, f: 8e-5, rh: () => 0.5, bw: 8 });
const T = c.T(), LAND = c.v(28, N2), TG = c.v(27, N2), TGI = c.v(31, N2), LATR = c.v(29, ny), LONC = c.v(30, nx);
for (let j = 0; j < ny; j++) LATR[j] = 33.75; for (let i = 0; i < nx; i++) LONC[i] = -118.0 + i * dx / 92500;
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = j * nx + i; LAND[q] = i >= coast ? 1 : 0; TG[q] = i >= coast ? T[q] - 3 : 290.0; TGI[q] = TG[q]; }
c.x.enableSurface(1, 12 * 3600, 170);
const j = 7, cl = 60, sea = 12, U = c.U(), line = [];
for (let h = 0; h <= 30; h++) {
  if (h % 3 == 0) { const Tn = c.T(), U2 = c.U(), TGn = c.v(27, N2); const lt = (12 + h - 7.8 + 24) % 24;
    const onshore = 0.5 * (U2[(0 * ny + j) * (nx + 1) + coast + 2] + U2[(0 * ny + j) * (nx + 1) + coast + 3]);
    line.push(`  local ${lt.toFixed(0).padStart(2)}h  land T(lowest layer) ${(Tn[j * nx + cl] - 273.15).toFixed(1).padStart(5)} C  skin ${(TGn[j * nx + cl] - 273.15).toFixed(1).padStart(5)} C | sea T ${(Tn[j * nx + sea] - 273.15).toFixed(1)} C | near-coast u (+ = onshore) ${onshore.toFixed(1).padStart(5)} m/s`); }
  for (let s = 0; s < 60; s++) c.x.step(60, 12, 0);
  if (c.T().some(x => x !== x)) { line.push('  NaN at hour ' + h); break; }
}
console.log(line.join('\n'));
