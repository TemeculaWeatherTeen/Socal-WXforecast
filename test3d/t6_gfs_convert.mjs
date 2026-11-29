import { loadGfs, fillState } from '../scripts/gfs/to_core.mjs';
import { Tstd, psOf, qsat } from './ideal.mjs';
const dir = process.argv[2] || '/tmp/gfsout', gfs = loadGfs(dir), PT = 5000, nl = 30;
const SI = Array.from({ length: nl + 1 }, (_, k) => 1 - Math.pow(k / nl, 1.6)), sigMid = SI.slice(0, nl).map((s, k) => 0.5 * (s + SI[k + 1]));
const W = 90, H = 40, colLon = Float32Array.from({ length: W }, (_, i) => -118.6 + i * 0.03), rowLat = Float32Array.from({ length: H }, (_, r) => 34.5 - r * 0.03);
const ridge = lon => 50 + 1800 * Math.exp(-(((lon + 117.2) / 0.5) ** 2)), ZT = new Float32Array(W * H); for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) ZT[r * W + i] = ridge(colLon[i]);
const N2 = W * H, dst = { U: new Float32Array((W + 1) * H * nl), V: new Float32Array(W * (H + 1) * nl), T: new Float32Array(N2 * nl), QV: new Float32Array(N2 * nl), PI: new Float32Array(N2) };
const t0 = Date.now(); fillState(gfs, gfs.frames[0].F, { W, H, colLon, rowLat }, ZT, PT, sigMid, dst); console.log(`converted ${W}x${H}x${nl} in ${Date.now() - t0} ms`);
let ePi = 0, eT = 0, eQ = 0, eU = 0, eV = 0; const j = 20;
for (let i = 2; i < W - 2; i++) { const c = j * W + i, pie = psOf(ridge(colLon[i])) - PT; ePi = Math.max(ePi, Math.abs(dst.PI[c] - pie));
  for (let k = 0; k < nl; k++) { const n = k * N2 + c, p = PT + sigMid[k] * dst.PI[c], Te = Tstd(p); eT = Math.max(eT, Math.abs(dst.T[n] - Te));
    const rh = p > 60000 ? 0.92 : p > 59000 ? 0.7 : 0.40; if (Math.abs(p - 60000) > 3000) eQ = Math.max(eQ, Math.abs(dst.QV[n] - rh * qsat(p, dst.T[n])) / qsat(p, dst.T[n]));
    const ue = 12 + 10 * (1 - p / 100000); eU = Math.max(eU, Math.abs(dst.U[(k * H + j) * (W + 1) + i] - ue)); eV = Math.max(eV, Math.abs(dst.V[(k * (H + 1) + j) * W + i] - 2)); } }
console.log(`vs analytic atmosphere (standard-atm temperature, RH 92%/40%, u = 12+10(1-p/1000), v = 2):`);
console.log(`  surface pressure at model terrain: max error ${ePi.toFixed(0)} Pa | T: ${eT.toFixed(2)} K | RH: ${(eQ * 100).toFixed(1)} % | u: ${eU.toFixed(2)} m/s | v: ${eV.toFixed(2)} m/s`);
const c = j * W + Math.round((-117.2 + 118.6) / 0.03); console.log(`  at the ridge crest: terrain ${ridge(-117.2).toFixed(0)} m -> ps ${((dst.PI[c] + PT) / 100).toFixed(1)} hPa (standard atmosphere: ${(psOf(ridge(-117.2)) / 100).toFixed(1)}), lowest-layer T ${(dst.T[c] - 273.15).toFixed(1)} C`);
console.log('\nper-column diagnostics (i, lon, model terrain, PI error Pa, max T error K above the lowest 3 layers):');
for (let i = 4; i < W - 2; i += 8) { const c = j * W + i; let et = 0; for (let k = 3; k < nl; k++) { const n = k * N2 + c, p = PT + sigMid[k] * dst.PI[c]; et = Math.max(et, Math.abs(dst.T[n] - Tstd(p))); }
  console.log(' ', i, colLon[i].toFixed(2), ridge(colLon[i]).toFixed(0).padStart(5), (dst.PI[c] - (psOf(ridge(colLon[i])) - PT)).toFixed(0).padStart(5), et.toFixed(2)); }
