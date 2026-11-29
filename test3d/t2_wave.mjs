import { build, stats } from './ideal.mjs';
const nx = 200, ny = 10, dx = 3000, cx = 100;
const c = await build({ nx, ny, dx, refsub: 1, diff: 0.02, rh: () => 0, bw: 6, dps: (i, j) => 200 * Math.exp(-(((i - cx) / 4) ** 2)) });
const N = c.nx * c.ny;
for (const mins of [3, 6, 9]) {
  while ((c._t ?? 0) < mins) { c.x.step(60, 12, 0); c._t = (c._t ?? 0) + 1; }
  const U = c.U(), nu = nx + 1; let edge = cx; const thr = 0.04;
  for (let i = nx - 12; i > cx; i--) { let m = 0; for (let k = 0; k < 30; k++) m = Math.max(m, Math.abs(U[(k * ny + 5) * nu + i])); if (m > thr) { edge = i; break; } }
  console.log(`t=${mins} min: leading edge (|u| > ${thr} m/s) ${((edge - cx) * dx / 1000).toFixed(0)} km from the bump -> ${((edge - cx) * dx / (mins * 60)).toFixed(0)} m/s`);
}
