// Winter-storm-like flow over a ridge: cold, nearly saturated deep layer, strong onshore wind. Only the model's own dynamics + microphysics make precipitation.
import { build } from './ideal.mjs';
const nx = 120, ny = 12, N2 = nx * ny, rd = x => 1500 * Math.exp(-(((x - 150000) / 20000) ** 2));
const cases = { 'cool, 20 m/s, RH 97% below 500 hPa': { dT: () => -8, u: () => 20, rh: p => p > 50000 ? 0.97 : 0.5 }, 'cold, 15 m/s, RH 97%': { dT: () => -15, u: () => 15, rh: p => p > 50000 ? 0.97 : 0.5 },
  'warm, 20 m/s, RH 97% (no ice at low levels)': { dT: () => 6, u: () => 20, rh: p => p > 50000 ? 0.97 : 0.5 } };
for (const [name, o] of Object.entries(cases)) {
  const c = await build({ nx, ny, dx: 3000, terrain: rd, f: 0, ...o }); let res = 'ok';
  for (let s = 0; s < 240; s++) { c.x.step(60, 12, 0); if (s % 60 == 59 && c.T().some(x => x !== x)) { res = 'NaN'; break; } }
  c.x.diag(); const O = c.OUT(), avg = (a, b) => { let t = 0, n = 0; for (let i = a; i < b; i++) for (let j = 3; j < ny - 3; j++) { t += O[N2 + j * nx + i]; n++; } return (t / n).toFixed(2); };
  const T = c.T(); let t0 = 0; for (let k = 0; k < 30; k++) if (T[k * N2 + 6 * nx + 20] < 273.15) { t0 = k; break; }
  console.log(`${name.padEnd(46)} ${res}: precip mm/h upstream ${avg(8, 33)} | windward ${avg(37, 48)} | crest ${avg(48, 53)} | lee(160-220km) ${avg(53, 73)} | lee(220-300) ${avg(73, 100)}  (freezing level ~layer ${t0})`);
}
