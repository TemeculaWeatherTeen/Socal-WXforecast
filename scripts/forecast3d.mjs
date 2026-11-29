// Forecast driver for the 3-D core. GFS enters in exactly two ways: the hour-0 initial state and lateral-boundary frames (edge ring only).
// Everything inside the domain after hour 0 is computed by assembly/core3d.ts. Writes site/data/* in the same packed format the viewer already reads.
//   node scripts/forecast3d.mjs GFS_DIR            (GFS_DIR from scripts/gfs/fetch_gfs.py)     env: HOURS (default 24), DT (default dx/62.5 s = 40 s at 2.5 km), NSUB (12), NL (32), SNAPSHOT_DIR (optional: copy of the site after each hour, for deployment)
import fs from 'node:fs';
import { loadCore } from '../js/core3d.js';
import { loadGfs, fillState, sampleField } from './gfs/to_core.mjs';

const G0 = 9.80665, PT = 5000, OMEGA = 7.2921e-5;
const FDK = ['dbz', 'etop', 'vil', 'ivt', 'mucape', 'mlcin', 'li', 't2m', 'gust', 'wind', 'pcp'];

export async function runForecast({ gfsDir, grid, ZT, FD, hours = 24, dt: dtGiven = null, nsub = 12, nl = 32, bw: bwGiven = null, taub = 300, outDir = 'site/data', wasm = 'wasm/core3d.wasm', log = console.log, onHour = null }) {
  const gfs = loadGfs(gfsDir), { W, H, colLon, rowLat, dx } = grid, N2 = W * H, NC = N2, c = await loadCore(wasm);
  let dt = dtGiven ?? Math.round(dx / 62.5);                 // advective step scales with grid spacing (2.5 km -> 40 s); gravity-wave substep = dt / nsub stays < ~3.5 s
  const bw = bwGiven ?? Math.round(36000 / dx);                // ~36 km relaxation zone whatever the grid spacing
  c.init(W, H, nl, dx, PT, bw); c.x.setOptions(1, 0.04, taub);   // reference-PGF subtraction on, horizontal diffusion, boundary relaxation time (s)
  const SI = c.SI(); for (let k = 0; k <= nl; k++) SI[k] = 1 - Math.pow(k / nl, 1.6); c.x.finishSigma();
  const sigMid = Array.from({ length: nl }, (_, k) => 0.5 * (SI[k] + SI[k + 1]));
  const PHIS = c.PHIS(), FC = c.FC(), CD = c.CD();
  for (let j = 0; j < H; j++) { FC[j] = 2 * OMEGA * Math.sin(rowLat[H - 1 - j] * Math.PI / 180); for (let i = 0; i < W; i++) { PHIS[j * W + i] = G0 * ZT[(H - 1 - j) * W + i]; CD[j * W + i] = 0.002; } }
  c.x.initRef();
  // surface: land mask + skin temperature (land) / sea-surface temperature (sea) from the hour-0 GFS frame; solar geometry from the cycle time
  const LAND = c.v(28, N2), TG = c.v(27, N2), TGI = c.v(31, N2), LATR = c.v(29, H), LONC = c.v(30, W), Fz = gfs.frames[0].F;
  for (let i = 0; i < W; i++) LONC[i] = colLon[i];
  for (let j = 0; j < H; j++) { LATR[j] = rowLat[H - 1 - j]; for (let i = 0; i < W; i++) { const q = j * W + i, lo = colLon[i], la = rowLat[H - 1 - j];
    LAND[q] = sampleField(gfs, Fz, 'land', lo, la) > 0.5 && ZT[(H - 1 - j) * W + i] > 1 ? 1 : 0; TG[q] = TGI[q] = sampleField(gfs, Fz, 'skt', lo, la); } }
  const d0 = new Date(gfs.T0), doy = Math.floor((Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()) - Date.UTC(d0.getUTCFullYear(), 0, 0)) / 864e5);
  c.x.enableSurface(1, d0.getUTCHours() * 3600, doy);
  const live = () => ({ U: c.U(), V: c.V(), T: c.T(), QV: c.QV(), PI: c.PI() }), tgt = s => ({ U: c.v(15 + s, c.NU3), V: c.v(17 + s, c.NV3), T: c.v(19 + s, c.N3), QV: c.v(21 + s, c.N3), PI: c.v(23 + s, N2) });
  const fr = gfs.frames, ring = bw + 1;
  fillState(gfs, fr[0].F, grid, ZT, PT, sigMid, live());                     // hour-0 state: the only interior data from GFS
  for (const k of ['U', 'V', 'T', 'QV', 'PI']) tgt(0)[k].set(live()[k]);
  let b = 1; fillState(gfs, fr[b].F, grid, ZT, PT, sigMid, tgt(1), ring);
  log(`3-D core ${W}x${H}x${nl}, dx ${dx} m, dt ${dt} s (${nsub} gravity-wave substeps); boundary frames every ${fr[1].fh - fr[0].fh} h`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(`${outDir}/terrain.bin`, Buffer.from(Int16Array.from(ZT, v => Math.round(v)).buffer));
  const nsteps = Math.round(3600 / dt), frame = h => {
    c.x.diag(); const O = c.OUT(), QR = c.QR(), QV = c.QV(), U = c.U(), V = c.V(), PI = c.PI(), PH = c.v(25, c.N3), SIg = Array.from(c.SI()), T = c.T();
    const F = {}; for (const k of FDK) F[k] = new Float32Array(NC).fill(NaN);
    for (let j = 0; j < H; j++) { const r = H - 1 - j;
      for (let i = 0; i < W; i++) { const cc = j * W + i, o = r * W + i, pi = PI[cc]; let vil = 0, ivt = 0, top = NaN;
        for (let k = 0; k < nl; k++) { const n = k * N2 + cc, m = pi * (SIg[k] - SIg[k + 1]) / G0, p = PT + sigMid[k] * pi, rho = p / (287.04 * T[n]);
          vil += QR[n] * m; ivt += QV[n] * m * Math.hypot(0.5 * (U[(k * H + j) * (W + 1) + i] + U[(k * H + j) * (W + 1) + i + 1]), 0.5 * (V[(k * (H + 1) + j) * W + i] + V[(k * (H + 1) + j + 1) * W + i]));
          if (rho * QR[n] > 1e-7) top = PH[n] / G0 / 1000; }
        F.dbz[o] = O[cc]; F.pcp[o] = O[N2 + cc]; F.t2m[o] = O[2 * N2 + cc]; F.wind[o] = O[3 * N2 + cc]; F.vil[o] = vil; F.ivt[o] = ivt; F.etop[o] = top; } }
    const P = new Uint8Array(FD.length * NC);
    FD.forEach((f, k) => { const a = F[f[0]], lo = f[7], sc = 254 / (f[8] - lo); for (let q = 0; q < NC; q++) { const v = a ? a[q] : NaN; P[k * NC + q] = v !== v ? 0 : 1 + Math.max(0, Math.min(254, Math.round((v - lo) * sc))); } });
    fs.writeFileSync(`${outDir}/h${String(h).padStart(2, '0')}.bin`, P);
  };
  const writeManifest = nh => fs.writeFileSync(`${outDir}/manifest.json`, JSON.stringify({
    T0: gfs.T0, source: gfs.meta.source || 'GFS', cycle: gfs.meta.cycle.slice(0, 13) + 'Z', W, H, nh,
    fields: FD.map(f => f[0]), config: { engine: 'core3d', dt, nsub, nl, bw, dx }
  }));
  frame(0); writeManifest(1); log('hour +0 written (initial state)');
  if (onHour) await onHour(0, { outDir, W, H });
  for (let h = 1; h <= hours; h++) {
    const t0 = Date.now();
    for (let s = 0; s < nsteps; s++) {
      const th = (h - 1) + s / nsteps;                                        // forecast hour at the start of this step
      while (b < fr.length - 1 && th >= fr[b].fh) {                           // moved past a boundary frame: shift targets, load the next
        for (const k of ['U', 'V', 'T', 'QV', 'PI']) tgt(0)[k].set(tgt(1)[k]);
        b++; fillState(gfs, fr[b].F, grid, ZT, PT, sigMid, tgt(1), ring); }
      const a = fr[b - 1].fh, e = fr[b].fh; c.x.step(dt, nsub, Math.max(0, Math.min(1, (th - a) / (e - a))));
    }
    frame(h); writeManifest(h + 1);
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    log(`hour +${h} done (${elapsed} s)`);
    // The frame and manifest are complete before the publisher is called.
    if (onHour) await onHour(h, { outDir, W, H, elapsed });
  }
  return c;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { W, H, DX, colLon, rowLat, FD } = await import('../js/config.js'), { loadTerrainNode } = await import('./terrain.mjs');
  const log = m => console.log(new Date().toISOString().slice(11, 19), m);
  await runForecast({ gfsDir: process.argv[2], grid: { W, H, colLon, rowLat, dx: DX }, ZT: await loadTerrainNode(log), FD, hours: +process.env.HOURS || 24, dt: +process.env.DT || null, nsub: +process.env.NSUB || 12, nl: +process.env.NL || 32, log,
    // copy then rename, so the deploying step never sees a half-written snapshot
    onHour: process.env.SNAPSHOT_DIR ? async h => {
      const dst = `${process.env.SNAPSHOT_DIR}/h${h}`;
      fs.cpSync('site', `${dst}.tmp`, { recursive: true });
      fs.renameSync(`${dst}.tmp`, dst);
    } : null
  });
  log('finished');
}
