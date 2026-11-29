// Synthetic scenarios for regression-testing the physics core (no network needed).
import fs from 'node:fs';
import { BOX, STEP, NLON, NLAT, LV, NL, ST, W, H, NC, colLon, rowLat, PRESETS, FD } from '../js/config.js';
import { loadModel, setAnalysis, initState, runHour, configure, unpack } from '../js/model.js';

const dew = (T, rh) => { const g = Math.log(rh / 100) + 17.67 * T / (243.5 + T); return 243.5 * g / (17.67 - g); };
// idealised terrain: ocean west of -118.6, coastal plain, N-S ridge (2200 m) centred at -117.2
function terrain() {
  const Z = new Float32Array(NC);
  for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) {
    const lon = colLon[i]; let z = 0;
    if (lon > -118.6) z = 40 + 2200 * Math.exp(-(((lon + 117.2) / 0.22) ** 2)) + 700 * Math.exp(-(((lon + 115.8) / 0.4) ** 2));
    Z[r * W + i] = lon > -118.6 ? Math.max(z, 5) : 0;
  }
  return Z;
}
// scenario: {name, rhLow, rhMid, rhUp, wind:[850,700,500 speed], dir, T850}
function analysis(sc, nh) {
  const npts = NLAT * NLON, ana = new Float32Array(nh * npts * ST), b = 5 * NL, rad = Math.PI / 180;
  const Tstd = p => 288.15 * Math.pow(p / 1013.25, 0.19) - 273.15 + sc.dT; // crude std-atm-ish temperature
  const zstd = p => 44330 * (1 - Math.pow(p / 1013.25, 0.1903));
  const spd = p => p >= 975 ? sc.wind[0] * 0.6 : p >= 850 ? sc.wind[0] : p >= 700 ? sc.wind[1] : sc.wind[2];
  const rh = p => p >= 900 ? sc.rhLow : p >= 600 ? sc.rhMid : sc.rhUp;
  for (let h = 0; h < nh; h++) for (let p = 0; p < npts; p++) {
    const f = ana.subarray((h * npts + p) * ST, (h * npts + p + 1) * ST);
    LV.forEach((l, k) => {
      const T = Tstd(l), s = spd(l), d = sc.dir * rad;
      f[k] = T; f[NL + k] = dew(T, rh(l)); f[2 * NL + k] = -s * Math.sin(d); f[3 * NL + k] = -s * Math.cos(d); f[4 * NL + k] = zstd(l);
    });
    const s = spd(1000) , d = sc.dir * rad;
    f[b] = Tstd(1013) - 1; f[b + 1] = dew(Tstd(1013) - 1, sc.rhLow); f[b + 2] = 1013; f[b + 3] = -s * Math.sin(d); f[b + 4] = -s * Math.cos(d); f[b + 7] = 0;
    f[b + 5] = sc.gfsPrecip ? sc.gfsPrecip(p, h) : 0;   // GFS precip rate (mm/h) at column p (new field; ignored by the old core)
  }
  return { ana, npts };
}
export async function run(wasmPath, sc, hours = 6, preset = 'browser') {
  const nh = sc.firstOnly ? 1 : hours + 1, { ana, npts } = analysis(sc, nh), cfg = preset === 'accurate_fast' ? { dt: 300, dp: 30, muStep: 0, blk: 2, bw: 10 } : PRESETS[preset];
  await loadModel(npts, nh, fs.readFileSync(wasmPath)); configure(cfg); setAnalysis(ana);
  initState(terrain());
  const Z = terrain(), T0 = Date.UTC(2026, 0, 15, 18), out = [];
  for (let h = 0; h <= hours; h++) out.push(unpack(runHour(h, T0, cfg)));
  return { out, Z };
}
// summarise: mean precip (mm/h) over four zones and the peak location
export function summarise(out, Z, h) {
  const P = out[h].pcp, z = { ocean: [], coast: [], windward: [], crest: [], lee: [] }, n = { ocean: 0, coast: 0, windward: 0, crest: 0, lee: 0 };
  let mx = 0, mxi = 0;
  for (let r = 15; r < H - 15; r++) for (let i = 15; i < W - 15; i++) {
    const k = r * W + i, lon = colLon[i], v = P[k] || 0; let zn;
    if (lon <= -118.6) zn = 'ocean'; else if (lon < -117.6) zn = 'coast'; else if (lon < -117.3) zn = 'windward'; else if (lon < -117.05) zn = 'crest'; else if (lon < -116.4) zn = 'lee'; else continue;
    z[zn].push(v); if (v > mx) { mx = v; mxi = lon; }
  }
  const m = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
  return { ocean: m(z.ocean), coast: m(z.coast), windward: m(z.windward), crest: m(z.crest), lee: m(z.lee), peak: mx, peakLon: mxi };
}
