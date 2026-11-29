import { build } from './ideal.mjs';
const nx = 120, ny = 12, dx = 3000, xr = 150000;
const ridge = (x, y) => 1500 * Math.exp(-(((x - xr) / 20000) ** 2));
const cases = {
  'deep moist onshore flow (RH 92% below 600 hPa)': { rh: (p) => p > 60000 ? 0.92 : 0.4, u: () => 12 },
  'marine layer, dry aloft (RH 95% <900 hPa, 20% above)': { rh: (p) => p > 90000 ? 0.95 : 0.2, u: () => 12 },
  'dry flow (RH 25%)': { rh: () => 0.25, u: () => 12 },
};
for (const [name, o] of Object.entries(cases)) {
  const c = await build({ nx, ny, dx, terrain: ridge, f: 0, diff: 0.04, bw: 12, ...o });
  const row = 6, prof = [];
  for (let h = 1; h <= 4; h++) { for (let s = 0; s < 60; s++) c.x.step(60, 12, 0); }
  c.x.diag(); const OUT = c.OUT(), N2 = nx * ny, QC = c.QC();
  const avg = (a, b) => { let s = 0, n = 0; for (let i = a; i < b; i++) for (let j = 3; j < ny - 3; j++) { s += OUT[N2 + j * nx + i]; n++; } return s / n; };
  const x2i = km => Math.round(km * 1000 / dx);
  let cwp = 0, cn = 0; for (let i = x2i(120); i < x2i(150); i++) for (let j = 3; j < ny - 3; j++) { cwp += OUT[4 * N2 + j * nx + i]; cn++; }
  let mxp = 0, mxi = 0; for (let i = 8; i < nx - 8; i++) { const v = OUT[N2 + row * nx + i]; if (v > mxp) { mxp = v; mxi = i; } }
  console.log(`\n${name} — after 4 h`);
  console.log(`  mean precip mm/h: upstream(0-100km) ${avg(8, x2i(100)).toFixed(2)} | windward slope(110-145km) ${avg(x2i(110), x2i(145)).toFixed(2)} | crest(145-160km) ${avg(x2i(145), x2i(160)).toFixed(2)} | lee(160-220km) ${avg(x2i(160), x2i(220)).toFixed(2)}`);
  console.log(`  peak precip ${mxp.toFixed(2)} mm/h at x = ${(mxi * dx / 1000).toFixed(0)} km (ridge crest at 150 km) | windward cloud water path ${(cwp / cn * 1000).toFixed(0)} g/m2 | max |u| ${Math.max(...OUT.slice(6 * N2, 7 * N2)).toFixed(1)} m/s`);
}
