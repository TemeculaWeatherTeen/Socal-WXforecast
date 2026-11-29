// Stability matrix at the production settings (dx 1.5 km, dt 20 s, 12 gravity-wave substeps) and a Coriolis + moist case.
import { build, stats } from './ideal.mjs';
const [name] = process.argv.slice(2);
const rd25 = x => 1800 * Math.exp(-(((x - 150000) / 40000) ** 2)), moist = p => p > 60000 ? 0.92 : 0.4;
const cases = {
  dx2500: { o: { nx: 120, ny: 40, dx: 2500, bw: 14, terrain: rd25, u: p => 12 + 10 * (1 - p / 1e5), rh: moist, f: 8e-5 }, dt: 40, nsub: 12, hours: 4 },
  dx2500_u30: { o: { nx: 120, ny: 40, dx: 2500, bw: 14, terrain: rd25, u: () => 30, rh: moist, f: 8e-5 }, dt: 40, nsub: 12, hours: 3 },
  dx1500: { o: { nx: 200, ny: 50, dx: 1500, terrain: x => 1800 * Math.exp(-(((x - 150000) / 23000) ** 2)), u: p => 12 + 10 * (1 - p / 1e5), rh: () => 0, f: 8e-5 }, dt: 20, nsub: 12, hours: 3 },
  moist8h: { o: { nx: 100, ny: 50, dx: 3000, terrain: x => 1800 * Math.exp(-(((x - 150000) / 46000) ** 2)), u: p => 12 + 10 * (1 - p / 1e5), rh: p => p > 60000 ? 0.92 : 0.4, f: 8e-5 }, dt: 60, nsub: 12, hours: 8 },
  fast30: { o: { nx: 100, ny: 50, dx: 3000, terrain: x => 1800 * Math.exp(-(((x - 150000) / 46000) ** 2)), u: () => 30, rh: () => 0 }, dt: 60, nsub: 30, hours: 4 },
};
const k = cases[name], c = await build(k.o), nst = Math.round(3600 / k.dt), t0 = Date.now(); let res = 'stable';
for (let h = 1; h <= k.hours && res === "stable"; h++) { for (let s = 0; s < nst; s++) c.x.step(k.dt, k.nsub, 0); if (c.T().some(x => x !== x)) res = `NaN in hour ${h}`; console.log(`  ${name} hour ${h} ok, max|u| ${stats(c.U()).toFixed(1)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`); }
console.log(`${name}: ${res} after ${k.hours} h, max|u| ${stats(c.U()).toFixed(1)} m/s, max|v| ${stats(c.V()).toFixed(2)} m/s (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
