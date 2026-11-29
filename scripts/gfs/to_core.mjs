// Converts decoded GFS frames (scripts/gfs/fetch_gfs.py output) into the 3-D core's state on the 1.5 km grid.
// Used for the initial state (hour 0, whole domain) and for lateral-boundary frames (edge ring only).
import fs from 'node:fs';
const RD = 287.04, G0 = 9.80665, LAPSE = 0.0065;
export const qsatW = (p, T) => { const e = 611.2 * Math.exp(17.67 * (T - 273.15) / (T - 29.65)); return 0.622 * e / (p - e); };

export function loadGfs(dir) {
  const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`, 'utf8')), nla = meta.lat.length, nlo = meta.lon.length, n = nla * nlo;
  const frames = meta.frames.map(fr => {
    const b = fs.readFileSync(`${dir}/${fr.file}`), a = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), F = {};
    meta.names.forEach((nm, i) => F[nm] = a.subarray(i * n, (i + 1) * n)); return { fh: fr.fh, F };
  });
  return { meta, frames, T0: Date.parse(meta.cycle) };
}

// bilinear sampler on the (ascending) GFS lat/lon grid
function sampler(meta) {
  const { lat, lon } = meta, nla = lat.length, nlo = lon.length;
  const f = (a, x, v) => { let i = 0, lo = 0, hi = a.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m; else hi = m; } i = lo; return [i, Math.max(0, Math.min(1, (v - a[i]) / (a[i + 1] - a[i])))]; };
  return (arr, lo, la) => { const [i, fx] = f(lon, 0, lo), [j, fy] = f(lat, 0, la), k = j * nlo + i;
    return (arr[k] * (1 - fx) + arr[k + 1] * fx) * (1 - fy) + (arr[k + nlo] * (1 - fx) + arr[k + nlo + 1] * fx) * fy; };
}

// One model column: GFS profile sampled at (lon, lat) -> pressure at the model terrain height + T, qv, u, v at the sigma mid-levels.
export function makeColumnFn(meta, PT, sigMid) {
  const at = sampler(meta), PL = meta.plevs, nk = sigMid.length, out = { pi: 0, T: new Float64Array(nk), qv: new Float64Array(nk), u: new Float64Array(nk), v: new Float64Array(nk) };
  const P = new Float64Array(PL.length + 1), Z = new Float64Array(PL.length + 1), TT = new Float64Array(PL.length + 1), RH = new Float64Array(PL.length + 1), UU = new Float64Array(PL.length + 1), VV = new Float64Array(PL.length + 1);
  return (F, lon, lat, zm) => {
    // sounding from the GFS surface upward (levels below the GFS ground are dropped)
    if (!F.lnsp) F.lnsp = Float32Array.from(F.sp, Math.log);                // interpolate ln(ps): consistent with the orography interpolation (p is exponential in height)
    const ps = Math.exp(at(F.lnsp, lon, lat)), zs = at(F.orog, lon, lat), ts = at(F.t2m, lon, lat);
    let n = 0; P[0] = ps; Z[0] = zs; TT[0] = ts; RH[0] = at(F.rh2m, lon, lat); UU[0] = at(F.u10, lon, lat); VV[0] = at(F.v10, lon, lat); n = 1;
    for (let k = 0; k < PL.length; k++) { const p = PL[k] * 100; if (p >= ps - 300) continue;
      P[n] = p; Z[n] = at(F['gh@' + PL[k]], lon, lat); TT[n] = at(F['t@' + PL[k]], lon, lat); RH[n] = at(F['rh@' + PL[k]], lon, lat); UU[n] = at(F['u@' + PL[k]], lon, lat); VV[n] = at(F['v@' + PL[k]], lon, lat); n++; }
    // pressure at the model terrain height
    let pm;
    if (zm <= zs) pm = ps * Math.exp(G0 * (zs - zm) / (RD * (ts + 0.5 * LAPSE * (zs - zm))));        // model ground below GFS ground: extend hydrostatically
    else { let k = 0; while (k < n - 2 && Z[k + 1] < zm) k++; const w = Math.max(0, Math.min(1, (zm - Z[k]) / (Z[k + 1] - Z[k]))); pm = Math.exp(Math.log(P[k]) * (1 - w) + Math.log(P[k + 1]) * w); }
    out.pi = pm - PT;
    for (let m = 0; m < nk; m++) {
      const p = PT + sigMid[m] * out.pi; let T, rh, u, v;
      if (p >= ps) { const dz = RD * ts / G0 * Math.log(p / ps); T = ts + LAPSE * dz; rh = RH[0]; u = UU[0]; v = VV[0]; }          // below the GFS surface: lapse-rate extension
      else { let k = 0; while (k < n - 2 && P[k + 1] > p) k++; const w = Math.max(0, Math.min(1, Math.log(P[k] / p) / Math.log(P[k] / P[k + 1])));
        T = TT[k] * (1 - w) + TT[k + 1] * w; rh = RH[k] * (1 - w) + RH[k + 1] * w; u = UU[k] * (1 - w) + UU[k + 1] * w; v = VV[k] * (1 - w) + VV[k + 1] * w; }
      out.T[m] = T; out.u[m] = u; out.v[m] = v; out.qv[m] = Math.max(0, Math.min(1, rh / 100)) * qsatW(p, T);
    }
    return out;
  };
}

// Fill dst = {U, V, T, QV, PI} (core layout, j = north) for a whole grid or only an edge ring.
// grid = {W, H, colLon, rowLat (row 0 = north)}, ZT = terrain [r*W+i] (m, row 0 = north), sigMid = sigma at the layer mid-points.
export function fillState(gfs, F, grid, ZT, PT, sigMid, dst, ring = 0) {
  const { W, H, colLon, rowLat } = grid, nl = sigMid.length, col = makeColumnFn(gfs.meta, PT, sigMid), N2 = W * H;
  const T = dst.T, QV = dst.QV, PI = dst.PI, U = dst.U, V = dst.V, Um = new Float32Array(N2 * nl), Vm = new Float32Array(N2 * nl), done = new Uint8Array(N2);
  for (let j = 0; j < H; j++) { const r = H - 1 - j;
    for (let i = 0; i < W; i++) { if (ring && Math.min(i, W - 1 - i, j, H - 1 - j) > ring) continue;
      const c = j * W + i, s = col(F, colLon[i], rowLat[r], ZT[r * W + i]); done[c] = 1; PI[c] = s.pi;
      for (let k = 0; k < nl; k++) { const n = k * N2 + c; T[n] = s.T[k]; QV[n] = s.qv[k]; Um[n] = s.u[k]; Vm[n] = s.v[k]; } } }
  // mass-point winds -> C-grid faces (edge faces copy the nearest cell)
  for (let k = 0; k < nl; k++) for (let j = 0; j < H; j++) for (let i = 0; i <= W; i++) { const a = j * W + Math.max(i - 1, 0), b = j * W + Math.min(i, W - 1); if (!done[a] || !done[b]) continue; U[(k * H + j) * (W + 1) + i] = 0.5 * (Um[k * N2 + a] + Um[k * N2 + b]); }
  for (let k = 0; k < nl; k++) for (let j = 0; j <= H; j++) for (let i = 0; i < W; i++) { const a = Math.max(j - 1, 0) * W + i, b = Math.min(j, H - 1) * W + i; if (!done[a] || !done[b]) continue; V[(k * (H + 1) + j) * W + i] = 0.5 * (Vm[k * N2 + a] + Vm[k * N2 + b]); }
}

// Sample one GFS field at (lon, lat) (bilinear). Used for the land mask and skin / sea-surface temperature of the first frame.
export function sampleField(gfs, F, name, lon, lat) { return sampler(gfs.meta)(F[name], lon, lat); }
