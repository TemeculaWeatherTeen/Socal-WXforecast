// SoCal 3-D core (AssemblyScript -> WASM). Hydrostatic primitive equations in terrain-following sigma-pressure coordinates:
//   sigma = (p - PT) / PI,  PI = ps - PT.   Arakawa C grid, j increases NORTH, k = 0 is the lowest layer.
// Prognostics: u, v, T, PI, qv, qc, qr.  Everything inside the domain is computed here; the ONLY outside input is the
// initial state and lateral-boundary targets (setTarget*/relax).  Moist physics = WRF's Kessler scheme (module_mp_kessler.F).
// Time stepping per big step: semi-Lagrangian advection -> surface drag -> N forward-backward gravity-wave substeps
// (pressure gradient, Coriolis, continuity, adiabatic term) -> Kessler microphysics -> diffusion -> boundary relaxation.
const R_: f64 = 287.04, CP_: f64 = 1004.6, G_: f64 = 9.80665, KAP: f64 = R_ / CP_;

let NX: i32 = 0, NY: i32 = 0, NL: i32 = 0, N2: i32 = 0, N3: i32 = 0, NU3: i32 = 0, NV3: i32 = 0;
let FLAGS: i32 = 0;   // debug: bit0 no vmix, bit1 no diffuse, bit2 no drag, bit3 no relax
let SURF: i32 = 0, DOY: f64 = 150, TSEC: f64 = 0;   // surface scheme on/off, day of year, seconds since 00 UTC
let DIFFM: f64 = 0.0;   // momentum diffusion: OFF by default (Laplacian smoothing of u,v along sloping sigma surfaces destabilised the lee flow)
let QC0: f64 = 0.001;   // Kessler autoconversion threshold (kg/kg); WRF default 1e-3
let DX: f64 = 3000, PT: f64 = 5000, BW: i32 = 6, TAUB: f64 = 900, DIFF: f64 = 0.04, REFSUB: i32 = 1;
const F0 = new Float32Array(0);
let U = F0, V = F0, T = F0, QV = F0, QC = F0, QR = F0, PH = F0, PHR = F0, TV = F0, TR = F0, PI = F0, PIR = F0, PHIS = F0, PRATE = F0, FC = F0,
  CD = F0, PGUR = F0, PGVR = F0, TMP = F0, SD = F0, DPI = F0, OUT = F0, SI = F0, SM = F0, DS = F0,
  TG = F0, TGI = F0, LAND = F0, LATR = F0, LONC = F0, EXN = F0, KK = F0, DZL = F0, TU0 = F0, TU1 = F0, TV0 = F0, TV1 = F0, TT0 = F0, TT1 = F0, TQ0 = F0, TQ1 = F0, TP0 = F0, TP1 = F0;

export function init(nx: i32, ny: i32, nl: i32, dx: f64, pt: f64, bw: i32): void {
  NX = nx; NY = ny; NL = nl; DX = dx; PT = pt; BW = bw; N2 = nx * ny; N3 = N2 * nl; NU3 = (nx + 1) * ny * nl; NV3 = nx * (ny + 1) * nl;
  U = new Float32Array(NU3); V = new Float32Array(NV3);
  T = new Float32Array(N3); QV = new Float32Array(N3); QC = new Float32Array(N3); QR = new Float32Array(N3);
  PH = new Float32Array(N3); PHR = new Float32Array(N3); TV = new Float32Array(N3); TR = new Float32Array(N3);
  PI = new Float32Array(N2); PIR = new Float32Array(N2); PHIS = new Float32Array(N2); PRATE = new Float32Array(N2); CD = new Float32Array(N2); DPI = new Float32Array(N2);
  TG = new Float32Array(N2); TGI = new Float32Array(N2); LAND = new Float32Array(N2); LATR = new Float32Array(ny); LONC = new Float32Array(nx);
  EXN = new Float32Array(N3); KK = new Float32Array((nl + 1) * N2); DZL = new Float32Array(N3);
  FC = new Float32Array(ny); PGUR = new Float32Array(NU3); PGVR = new Float32Array(NV3);
  TMP = new Float32Array(NU3 > NV3 ? NU3 : NV3); SD = new Float32Array((nl + 1) * N2); OUT = new Float32Array(8 * N2);
  SI = new Float32Array(nl + 1); SM = new Float32Array(nl); DS = new Float32Array(nl);
  TU0 = new Float32Array(NU3); TU1 = new Float32Array(NU3); TV0 = new Float32Array(NV3); TV1 = new Float32Array(NV3);
  TT0 = new Float32Array(N3); TT1 = new Float32Array(N3); TQ0 = new Float32Array(N3); TQ1 = new Float32Array(N3); TP0 = new Float32Array(N2); TP1 = new Float32Array(N2);
}
export function ptr(id: i32): usize {
  switch (id) {
    case 0: return U.dataStart; case 1: return V.dataStart; case 2: return T.dataStart; case 3: return QV.dataStart; case 4: return QC.dataStart;
    case 5: return QR.dataStart; case 6: return PI.dataStart; case 7: return PHIS.dataStart; case 8: return FC.dataStart; case 9: return CD.dataStart;
    case 10: return SI.dataStart; case 11: return OUT.dataStart; case 12: return PRATE.dataStart; case 13: return TR.dataStart; case 14: return PIR.dataStart;
    case 15: return TU0.dataStart; case 16: return TU1.dataStart; case 17: return TV0.dataStart; case 18: return TV1.dataStart;
    case 19: return TT0.dataStart; case 20: return TT1.dataStart; case 21: return TQ0.dataStart; case 22: return TQ1.dataStart;
    case 23: return TP0.dataStart; case 24: return TP1.dataStart; case 25: return PH.dataStart; case 26: return SD.dataStart;
    case 27: return TG.dataStart; case 28: return LAND.dataStart; case 29: return LATR.dataStart; case 30: return LONC.dataStart; case 31: return TGI.dataStart;
  }
  return 0;
}
export function setDiffM(c: f64): void { DIFFM = c; }
export function setFlags(m: i32): void { FLAGS = m; }
export function setKessler(c2: f64): void { QC0 = c2; }
export function setOptions(refsub: i32, diff: f64, taub: f64): void { REFSUB = refsub; DIFF = diff; TAUB = taub; }

@inline function iu(i: i32, j: i32, k: i32): i32 { return (k * NY + j) * (NX + 1) + i; }
@inline function iv(i: i32, j: i32, k: i32): i32 { return (k * (NY + 1) + j) * NX + i; }
@inline function im(i: i32, j: i32, k: i32): i32 { return (k * NY + j) * NX + i; }
@inline function mn(a: i32, b: i32): i32 { return a < b ? a : b; }
@inline function mx(a: i32, b: i32): i32 { return a > b ? a : b; }
@inline function f(a: Float32Array, k: i32): f64 { return <f64>unchecked(a[k]); }

// ---------- thermodynamics (constants as in WRF) ----------
@inline function esat(Tk: f64): f64 { return 611.2 * Math.exp(17.67 * (Tk - 273.15) / (Tk - 29.65)); }
@inline function qvsat(p: f64, Tk: f64): f64 { const e = esat(Tk); return 0.622 * e / (p - e); }

// sigma levels: JS writes SI (nl+1 values, SI[0] = 1 at the ground, SI[nl] = 0 at the top), then calls this
export function finishSigma(): void { for (let k = 0; k < NL; k++) { SM[k] = <f32>(0.5 * (f(SI, k) + f(SI, k + 1))); DS[k] = <f32>(f(SI, k) - f(SI, k + 1)); } }

// hydrostatic geopotential at layer mid-points: d(phi)/d(sigma) = -R Tv PI / p
function geo(tvv: Float32Array, pii: Float32Array, ph: Float32Array): void {
  for (let c = 0; c < N2; c++) {
    let lo = f(PHIS, c); const pi = f(pii, c);
    for (let k = 0; k < NL; k++) {
      const p = PT + f(SM, k) * pi, a = R_ * f(tvv, k * N2 + c) * pi / p;
      unchecked(ph[k * N2 + c] = <f32>(lo + a * (f(SI, k) - f(SM, k)))); lo += a * f(DS, k);
    }
  }
}
function virt(): void { for (let n = 0; n < N3; n++) TV[n] = <f32>(f(T, n) * (1.0 + 0.61 * f(QV, n) - f(QC, n) - f(QR, n))); }

// pressure-gradient force at a u-face / v-face (i-1 | i  or  j-1 | j):  -(dphi/dx)_sigma - (R Tv / p) sigma dPI/dx
function pgu(ph: Float32Array, tv: Float32Array, pi: Float32Array, i: i32, j: i32, k: i32): f64 {
  const a = im(i - 1, j, k), b = im(i, j, k), a2 = j * NX + i - 1, b2 = a2 + 1, pm = 0.5 * (f(pi, a2) + f(pi, b2));
  const p = PT + f(SM, k) * pm;
  return -((f(ph, b) - f(ph, a)) / DX + R_ * 0.5 * (f(tv, a) + f(tv, b)) / p * f(SM, k) * (f(pi, b2) - f(pi, a2)) / DX);
}
function pgv(ph: Float32Array, tv: Float32Array, pi: Float32Array, i: i32, j: i32, k: i32): f64 {
  const a = im(i, j - 1, k), b = im(i, j, k), a2 = (j - 1) * NX + i, b2 = a2 + NX, pm = 0.5 * (f(pi, a2) + f(pi, b2));
  const p = PT + f(SM, k) * pm;
  return -((f(ph, b) - f(ph, a)) / DX + R_ * 0.5 * (f(tv, a) + f(tv, b)) / p * f(SM, k) * (f(pi, b2) - f(pi, a2)) / DX);
}

// Reference atmosphere (standard lapse rate) over the actual terrain. Its discrete pressure-gradient force is subtracted from the full one,
// so a resting atmosphere stays exactly at rest over mountains (the classic sigma-coordinate pressure-gradient error is removed).
export function initRef(): void {
  for (let c = 0; c < N2; c++) {
    const z = f(PHIS, c) / G_, ps = 101325.0 * Math.pow(1.0 - 0.0065 * z / 288.15, 5.2559); PIR[c] = <f32>(ps - PT);
    for (let k = 0; k < NL; k++) { const p = PT + f(SM, k) * (ps - PT); TR[k * N2 + c] = <f32>Math.max(216.65, 288.15 * Math.pow(p / 101325.0, 0.19026)); }
  }
  geo(TR, PIR, PHR);
  for (let k = 0; k < NL; k++) {
    for (let j = 0; j < NY; j++) for (let i = 1; i < NX; i++) PGUR[iu(i, j, k)] = REFSUB == 1 ? <f32>pgu(PHR, TR, PIR, i, j, k) : 0;
    for (let j = 1; j < NY; j++) for (let i = 0; i < NX; i++) PGVR[iv(i, j, k)] = REFSUB == 1 ? <f32>pgv(PHR, TR, PIR, i, j, k) : 0;
  }
}

// ---------- continuity: dPI/dt and sigma-dot at the interfaces ----------
function contin(): void {
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, pw = i > 0 ? 0.5 * (f(PI, c) + f(PI, c - 1)) : f(PI, c), pe = i < NX - 1 ? 0.5 * (f(PI, c) + f(PI, c + 1)) : f(PI, c),
      ps = j > 0 ? 0.5 * (f(PI, c) + f(PI, c - NX)) : f(PI, c), pn = j < NY - 1 ? 0.5 * (f(PI, c) + f(PI, c + NX)) : f(PI, c);
    let dsum: f64 = 0;
    for (let k = 0; k < NL; k++) {
      const dv = ((pe * f(U, iu(i + 1, j, k)) - pw * f(U, iu(i, j, k))) + (pn * f(V, iv(i, j + 1, k)) - ps * f(V, iv(i, j, k)))) / DX;
      TMP[k] = <f32>dv; dsum += dv * f(DS, k);
    }
    DPI[c] = <f32>(-dsum); const pi = f(PI, c); let cum: f64 = 0;
    SD[NL * N2 + c] = 0;
    for (let k = NL - 1; k >= 0; k--) { cum += f(TMP, k) * f(DS, k); SD[k * N2 + c] = <f32>((f(SI, k) * dsum - cum) / pi); }
    SD[c] = 0;   // sigma-dot is exactly zero at the ground (k = 0 interface), guard against round-off
  }
}

// ---------- fast (gravity-wave) substep: forward-backward ----------
function fastStep(dt: f64): void {
  virt(); geo(TV, PI, PH);
  for (let k = 0; k < NL; k++) {
    for (let j = 0; j < NY; j++) for (let i = 1; i < NX; i++) {
      const i0 = mx(i - 1, 0), vb = 0.25 * (f(V, iv(i0, j, k)) + f(V, iv(i, j, k)) + f(V, iv(i0, j + 1, k)) + f(V, iv(i, j + 1, k)));
      const n = iu(i, j, k); U[n] = <f32>(f(U, n) + dt * (pgu(PH, TV, PI, i, j, k) - f(PGUR, n) + f(FC, j) * vb));
    }
    for (let j = 1; j < NY; j++) for (let i = 0; i < NX; i++) {
      const ub = 0.25 * (f(U, iu(i, j - 1, k)) + f(U, iu(i + 1, j - 1, k)) + f(U, iu(i, j, k)) + f(U, iu(i + 1, j, k)));
      const n = iv(i, j, k); V[n] = <f32>(f(V, n) + dt * (pgv(PH, TV, PI, i, j, k) - f(PGVR, n) - 0.5 * (f(FC, j - 1) + f(FC, j)) * ub));
    }
  }
  contin();
  // adiabatic term  dT/dt = (R T / cp p) omega,  omega = sigma (dPI/dt + V.grad PI) + PI sigma-dot   (uses PI before it is updated)
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, ie = mn(i + 1, NX - 1), iw = mx(i - 1, 0), jn = mn(j + 1, NY - 1), js = mx(j - 1, 0),
      dpx = (f(PI, j * NX + ie) - f(PI, j * NX + iw)) / ((ie - iw) * DX), dpy = (f(PI, jn * NX + i) - f(PI, js * NX + i)) / ((jn - js) * DX), pi = f(PI, c);
    for (let k = 0; k < NL; k++) {
      const ub = 0.5 * (f(U, iu(i, j, k)) + f(U, iu(i + 1, j, k))), vb = 0.5 * (f(V, iv(i, j, k)) + f(V, iv(i, j + 1, k))),
        om = f(SM, k) * (f(DPI, c) + ub * dpx + vb * dpy) + pi * 0.5 * (f(SD, k * N2 + c) + f(SD, (k + 1) * N2 + c)), p = PT + f(SM, k) * pi, n = k * N2 + c;
      const sd = 0.5 * (f(SD, k * N2 + c) + f(SD, (k + 1) * N2 + c));
      let dts: f64 = 0;                                   // upwind d(T)/d(sigma): sd > 0 = sinking, air arrives from above (k+1); otherwise from below (k-1)
      if (sd > 0) { if (k < NL - 1) dts = (f(T, n) - f(T, n + N2)) / (f(SM, k) - f(SM, k + 1)); } else { if (k > 0) dts = (f(T, n - N2) - f(T, n)) / (f(SM, k - 1) - f(SM, k)); }
      TMP[n] = <f32>(dt * (R_ * f(T, n) / (CP_ * p) * om - sd * dts));   // adiabatic term + vertical advection of T
    }
  }
  for (let n = 0; n < N3; n++) T[n] = <f32>(f(T, n) + f(TMP, n));
  for (let c = 0; c < N2; c++) PI[c] = <f32>(f(PI, c) + dt * f(DPI, c));
}

// ---------- semi-Lagrangian advection (trilinear) ----------
function tri(a: Float32Array, nx: i32, ny: i32, x: f64, y: f64, kf: f64): f64 {
  x = x < 0 ? 0 : x > <f64>(nx - 1) - 0.001 ? <f64>(nx - 1) - 0.001 : x; y = y < 0 ? 0 : y > <f64>(ny - 1) - 0.001 ? <f64>(ny - 1) - 0.001 : y;
  kf = kf < 0 ? 0 : kf > <f64>(NL - 1) - 0.001 ? <f64>(NL - 1) - 0.001 : kf;
  const i0 = <i32>x, j0 = <i32>y, k0 = <i32>kf, fx = x - <f64>i0, fy = y - <f64>j0, fz = kf - <f64>k0, b = (k0 * ny + j0) * nx + i0, pl = nx * ny;
  const lo = (f(a, b) * (1 - fx) + f(a, b + 1) * fx) * (1 - fy) + (f(a, b + nx) * (1 - fx) + f(a, b + nx + 1) * fx) * fy,
    hi = (f(a, b + pl) * (1 - fx) + f(a, b + pl + 1) * fx) * (1 - fy) + (f(a, b + pl + nx) * (1 - fx) + f(a, b + pl + nx + 1) * fx) * fy;
  return lo * (1 - fz) + hi * fz;
}
@inline function sdm(c: i32, k: i32): f64 { return 0.5 * (f(SD, k * N2 + c) + f(SD, (k + 1) * N2 + c)); }
function advectScalar(a: Float32Array, dt: f64, out: Float32Array, vert: f64): void {
  const r = dt / DX;
  for (let k = 0; k < NL; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, n = k * N2 + c, ub = 0.5 * (f(U, iu(i, j, k)) + f(U, iu(i + 1, j, k))), vb = 0.5 * (f(V, iv(i, j, k)) + f(V, iv(i, j + 1, k)));
    out[n] = <f32>tri(a, NX, NY, <f64>i - ub * r, <f64>j - vb * r, <f64>k + vert * sdm(c, k) * dt / f(DS, k));
  }
}
let S3 = F0;
function advectAll(dt: f64): void {
  if (S3.length != N3) S3 = new Float32Array(N3);
  advectScalar(T, dt, S3, 0.0); for (let n = 0; n < N3; n++) T[n] = S3[n];
  advectScalar(QV, dt, S3, 1.0); for (let n = 0; n < N3; n++) QV[n] = S3[n];
  advectScalar(QC, dt, S3, 1.0); for (let n = 0; n < N3; n++) QC[n] = S3[n];
  advectScalar(QR, dt, S3, 1.0); for (let n = 0; n < N3; n++) QR[n] = S3[n];
  const r = dt / DX;
  for (let k = 0; k < NL; k++) for (let j = 0; j < NY; j++) for (let i = 0; i <= NX; i++) {          // u points
    const i0 = mx(i - 1, 0), i1 = mn(i, NX - 1), u = f(U, iu(i, j, k)), v = 0.25 * (f(V, iv(i0, j, k)) + f(V, iv(i1, j, k)) + f(V, iv(i0, j + 1, k)) + f(V, iv(i1, j + 1, k))),
      sd = 0.5 * (sdm(j * NX + i0, k) + sdm(j * NX + i1, k));
    TMP[iu(i, j, k)] = <f32>tri(U, NX + 1, NY, <f64>i - u * r, <f64>j - v * r, <f64>k + sd * dt / f(DS, k));
  }
  for (let n = 0; n < NU3; n++) U[n] = TMP[n];
  for (let k = 0; k < NL; k++) for (let j = 0; j <= NY; j++) for (let i = 0; i < NX; i++) {          // v points
    const j0 = mx(j - 1, 0), j1 = mn(j, NY - 1), v = f(V, iv(i, j, k)), u = 0.25 * (f(U, iu(i, j0, k)) + f(U, iu(i + 1, j0, k)) + f(U, iu(i, j1, k)) + f(U, iu(i + 1, j1, k))),
      sd = 0.5 * (sdm(j0 * NX + i, k) + sdm(j1 * NX + i, k));
    TMP[iv(i, j, k)] = <f32>tri(V, NX, NY + 1, <f64>i - u * r, <f64>j - v * r, <f64>k + sd * dt / f(DS, k));
  }
  for (let n = 0; n < NV3; n++) V[n] = TMP[n];
}

// ---------- surface drag on the lowest layer ----------
function drag(dt: f64): void {
  virt();
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, p = PT + f(SM, 0) * f(PI, c), dz = R_ * f(TV, c) * f(PI, c) * f(DS, 0) / (p * G_), cd = f(CD, c);
    const ub = 0.5 * (f(U, iu(i, j, 0)) + f(U, iu(i + 1, j, 0))), vb = 0.5 * (f(V, iv(i, j, 0)) + f(V, iv(i, j + 1, 0))), sp = Math.sqrt(ub * ub + vb * vb);
    const damp = 1.0 / (1.0 + dt * cd * sp / dz);
    U[iu(i, j, 0)] *= <f32>damp; V[iv(i, j, 0)] *= <f32>damp;
  }
}

// ---------- microphysics: WRF Kessler (T >= 0 C) + WRF WSM3 cold-phase processes (T < 0 C) ----------
// As in WSM3 the two condensate arrays are phase-dependent: QC = cloud water (T >= 0 C) or cloud ice (T < 0 C), QR = rain or snow.
// Cold phase (module_mp_wsm3.F): ice deposition/sublimation (pisd), nucleation (pgen), aggregation to snow (paut), accretion of ice by snow (pacr),
// snow deposition/sublimation (pres). Fall speeds from the WSM3 snow size distribution; snow melts (latent cooling) when it falls through 0 C.
const PVTS: f64 = 20.0713, PRECS1: f64 = 5.2e6, PRECS2: f64 = 1.8689e7, PIDN0S: f64 = 6.2832e8, ROQIMAX: f64 = 8.125e-5, N0S: f64 = 2.0e6, DEN0: f64 = 1.28,
  QCRMIN: f64 = 1.0e-9, RV_: f64 = 461.6, XLS_: f64 = 2.834e6, LF_: f64 = 3.34e5;
@inline function diffus(t: f64, p: f64): f64 { return 8.794e-5 * Math.pow(t, 1.81) / p; }
@inline function viscos(t: f64, den: f64): f64 { return 1.496e-6 * t * Math.sqrt(t) / (t + 120.0) / den; }
@inline function n0sf(supcol: f64): f64 { return Math.max(Math.min(Math.exp(0.12 * supcol), 1.0e11 / N0S), 1.0); }
function vtfall(qr: f64, rho: f64, rho0: f64, temp: f64): f64 {
  if (qr <= 0) return 0;
  if (temp >= 273.15) return 36.34 * Math.pow(Math.max(0.0, qr * 0.001 * rho), 0.1364) * Math.sqrt(rho0 / rho);              // rain (Kessler)
  if (qr <= QCRMIN) return 0;
  const rsl = 1.0 / Math.sqrt(Math.sqrt(PIDN0S * n0sf(273.15 - temp) / (rho * qr)));                                           // snow (WSM3)
  return PVTS * Math.pow(rsl, 0.41) * Math.sqrt(DEN0 / rho);
}
function micro(dt: f64): void {
  const c1 = 0.001, c2 = QC0, c3 = 2.2, c4 = 0.875, f5 = 17.67 * (273.15 - 29.65) * 2.5e6 / CP_;
  for (let c = 0; c < N2; c++) {
    const pi = f(PI, c);
    // --- sedimentation (time-split upwind); snow falling into a warm layer melts and cools it ---
    let rho0: f64 = 0, crmax: f64 = 0;
    for (let k = 0; k < NL; k++) {
      const p = PT + f(SM, k) * pi, n = k * N2 + c, rho = p / (R_ * f(T, n)), dz = R_ * f(T, n) * pi * f(DS, k) / (p * G_);
      if (k == 0) rho0 = rho;
      crmax = Math.max(crmax, vtfall(f(QR, n), rho, rho0, f(T, n)) * dt / dz);
    }
    const nfall = <i32>Math.max(1.0, Math.ceil(crmax / 0.8)), dtf = dt / <f64>nfall; let rain: f64 = 0;
    for (let it = 0; it < nfall; it++) {
      let fin: f64 = 0, finCold = false;
      for (let k = NL - 1; k >= 0; k--) {
        const p = PT + f(SM, k) * pi, n = k * N2 + c, tk = f(T, n), rho = p / (R_ * tk), dz = R_ * tk * pi * f(DS, k) / (p * G_), qr = f(QR, n);
        const fout = rho * qr * vtfall(qr, rho, rho0, tk);
        if (finCold && tk >= 273.15 && fin > 0) T[n] = <f32>(tk - Math.min(3.0, LF_ / CP_ * dtf * fin / (rho * dz)));      // melting
        QR[n] = <f32>Math.max(0.0, qr + dtf * (fin - fout) / (rho * dz)); fin = fout; finCold = tk < 273.15;
        if (k == 0) rain += fout * dtf;
      }
    }
    PRATE[c] = <f32>(rain / dt * 3600.0);
    // --- per-layer processes ---
    for (let k = 0; k < NL; k++) {
      const n = k * N2 + c, p = PT + f(SM, k) * pi, rho = p / (R_ * f(T, n)), rcgs = 0.001 * rho;
      let qc = f(QC, n), qr = f(QR, n), qv = f(QV, n), temp = f(T, n);
      if (temp >= 273.15) {
        // Kessler (module_mp_kessler.F): autoconversion, accretion, saturation adjustment, rain evaporation
        const factorn = 1.0 / (1.0 + c3 * dt * Math.pow(Math.max(0.0, qr), c4)), qrprod = qc * (1.0 - factorn) + factorn * c1 * dt * Math.max(qc - c2, 0.0);
        qc = Math.max(qc - qrprod, 0.0); qr = Math.max(qr + qrprod, 0.0);
        const es = esat(temp), qvs = 0.622 * es / (p - es), prod = (qv - qvs) / (1.0 + p / (p - es) * qvs * f5 / ((temp - 29.65) * (temp - 29.65)));
        const rq = rcgs * qr, ern = Math.min(dt * (((1.6 + 124.9 * Math.pow(rq, 0.2046)) * Math.pow(rq, 0.525)) / (2.55e8 / (p * qvs) + 5.4e5)) * (Math.max(qvs - qv, 0.0) / (rcgs * qvs)),
          Math.min(Math.max(-prod - qc, 0.0), qr));
        const pr = Math.max(prod, -qc);
        temp += 2.5e6 / CP_ * (pr - ern); qv = Math.max(qv - pr + ern, 0.0); qc += pr; qr -= ern;
      } else {
        // WSM3 cold phase
        const qmin: f64 = 1.0e-12, tr = 273.16 / temp, supcol = 273.15 - temp, n0sfac = n0sf(supcol);
        let qsi = Math.min(610.78 * Math.pow(tr, 0.5633) * Math.exp(23.16 * (1.0 - tr)), 0.99 * p); qsi = Math.max(0.622 * qsi / (p - qsi), qmin);
        const rh = Math.max(qv / qsi, qmin), supsat = qv - qsi, satdt = supsat / dt, denfac = Math.sqrt(DEN0 / rho);
        const w1 = rho * XLS_ * XLS_ / (1.414e3 * viscos(temp, rho) * rho * RV_ * temp * temp) + 1.0 / (qsi * diffus(temp, p));
        const w2 = Math.cbrt(viscos(temp, rho) / diffus(temp, p)) / Math.sqrt(viscos(temp, rho)) * Math.sqrt(Math.sqrt(DEN0 / rho));
        let rsl: f64 = 1.0e-5, rslb: f64 = Math.pow(1.0e-5, 0.41);
        if (qr > QCRMIN) { rsl = 1.0 / Math.sqrt(Math.sqrt(PIDN0S * n0sfac / (rho * qr))); rslb = Math.pow(rsl, 0.41); }
        const rsl2 = rsl * rsl, rsl3 = rsl2 * rsl, xni = Math.min(Math.max(5.38e7 * Math.pow(rho * Math.max(qc, qmin), 0.75), 1.0e3), 1.0e6);
        let pacr: f64 = 0, pisd: f64 = 0, pres: f64 = 0, pgen: f64 = 0, paut: f64 = 0, sat = false;
        if (qr > QCRMIN && qc > qmin) {
          const dia = Math.min(11.9 * Math.sqrt(rho * qc / xni), 500.0e-6), vt2i = 1.49e4 * Math.pow(dia, 1.31), vt2s = PVTS * rslb * denfac, acr = 2.0 * rsl3 + 2.0 * dia * rsl2 + dia * dia * rsl;
          pacr = Math.min(Math.PI * qc * Math.exp(-0.07 * supcol) * N0S * n0sfac * Math.abs(vt2s - vt2i) * acr / 4.0, qc / dt);
        }
        if (qc > 0) {
          pisd = 4.0 * 11.9 * Math.sqrt(rho * qc / xni) * xni * (rh - 1.0) / w1;
          if (pisd < 0) { pisd = Math.max(pisd, satdt / 2.0); pisd = Math.max(pisd, -qc / dt); } else pisd = Math.min(pisd, satdt / 2.0);
          if (Math.abs(pisd) >= Math.abs(satdt)) sat = true;
        }
        if (qr > 0 && !sat) {
          pres = (rh - 1.0) * n0sfac * (PRECS1 * rsl2 + PRECS2 * w2 * rsl2 * Math.sqrt(rsl * rslb)) / w1; const supice = satdt - pisd;
          if (pres < 0) { pres = Math.max(pres, -qr / dt); pres = Math.max(Math.max(pres, satdt / 2.0), supice); } else pres = Math.min(Math.min(pres, satdt / 2.0), supice);
          if (Math.abs(pisd + pres) >= Math.abs(satdt)) sat = true;
        }
        if (supsat > 0 && !sat) {
          const supice = satdt - pisd - pres, xni0 = 1.0e3 * Math.exp(0.1 * supcol), roqi0 = 4.92e-11 * Math.pow(xni0, 1.33);
          pgen = Math.max(0.0, (roqi0 / rho - Math.max(qc, 0.0)) / dt); pgen = Math.min(Math.min(pgen, satdt), supice);
        }
        if (qc > 0) paut = Math.max(0.0, (qc - ROQIMAX / rho) / dt);                      // ice -> snow once ice exceeds ~0.07 g/kg (Kessler needs 1 g/kg)
        const qciik = Math.max(qmin, qc), delqci = (paut + pacr - pgen - pisd) * dt;
        if (delqci >= qciik) { const fc = qciik / delqci; paut *= fc; pacr *= fc; pgen *= fc; pisd *= fc; }
        const qik = Math.max(qmin, qv), delq = (pres + pgen + pisd) * dt;
        if (delq >= qik) { const fq = qik / delq; pres *= fq; pgen *= fq; pisd *= fq; }
        const dqv = -(pres + pgen + pisd);
        qv += dqv * dt; qc = Math.max(qc - (paut + pacr - pgen - pisd) * dt, 0.0); qr = Math.max(qr + (paut + pacr + pres) * dt, 0.0); temp -= XLS_ / CP_ * dqv * dt;
        const es = esat(temp), qvs = 0.622 * es / (p - es), cond = Math.min(Math.max((qv - qvs) / (1.0 + 2.5e6 * 2.5e6 * qvs / (CP_ * RV_ * temp * temp)), 0.0), Math.max(qv, 0.0));
        qv -= cond; qc += cond; temp += cond * 2.5e6 / CP_;                                    // residual supersaturation wrt water -> condensate
      }
      T[n] = <f32>temp; QV[n] = <f32>qv; QC[n] = <f32>qc; QR[n] = <f32>(qr <= QCRMIN ? 0.0 : qr);
    }
  }
}

// ---------- vertical turbulent mixing (implicit): Louis-type K(Ri) in stable air, strong mixing where the column is statically unstable ----------
let VA = new Float64Array(0), VB = new Float64Array(0), VC = new Float64Array(0), VD = new Float64Array(0), VX = new Float64Array(0);
function tridiag(n: i32): void {              // solves VA x(k-1) + VB x(k) + VC x(k+1) = VD, result in VX
  for (let k = 1; k < n; k++) { const m = VA[k] / VB[k - 1]; VB[k] -= m * VC[k - 1]; VD[k] -= m * VD[k - 1]; }
  VX[n - 1] = VD[n - 1] / VB[n - 1];
  for (let k = n - 2; k >= 0; k--) VX[k] = (VD[k] - VC[k] * VX[k + 1]) / VB[k];
}
function vmix(dt: f64): void {
  if (VA.length < NL) { VA = new Float64Array(NL); VB = new Float64Array(NL); VC = new Float64Array(NL); VD = new Float64Array(NL); VX = new Float64Array(NL); }
  virt();
  for (let c = 0; c < N2; c++) {
    const pi = f(PI, c), i = c % NX, j = c / NX;
    for (let k = 0; k < NL; k++) { const p = PT + f(SM, k) * pi; DZL[k * N2 + c] = <f32>(R_ * f(TV, k * N2 + c) * pi * f(DS, k) / (p * G_)); }
    KK[c] = 0; KK[NL * N2 + c] = 0;
    for (let k = 1; k < NL; k++) {
      const n1 = (k - 1) * N2 + c, n2 = k * N2 + c, pa = PT + f(SM, k - 1) * pi, pb = PT + f(SM, k) * pi, dzi = 0.5 * (f(DZL, n1) + f(DZL, n2));
      const th1 = f(T, n1) * Math.pow(1.0e5 / pa, KAP), th2 = f(T, n2) * Math.pow(1.0e5 / pb, KAP), dth = (th2 - th1) / dzi;
      const du = 0.5 * (f(U, iu(i, j, k)) + f(U, iu(i + 1, j, k))) - 0.5 * (f(U, iu(i, j, k - 1)) + f(U, iu(i + 1, j, k - 1))),
        dv = 0.5 * (f(V, iv(i, j, k)) + f(V, iv(i, j + 1, k))) - 0.5 * (f(V, iv(i, j, k - 1)) + f(V, iv(i, j + 1, k - 1))), sh2 = (du * du + dv * dv) / (dzi * dzi) + 1e-8;
      const ri = G_ / (0.5 * (th1 + th2)) * dth / sh2; let K: f64;
      if (dth < 0) K = 300.0; else { const fr = 1.0 / ((1.0 + 5.0 * ri) * (1.0 + 5.0 * ri)); K = Math.min(300.0, 1600.0 * Math.sqrt(sh2) * fr + 0.1); }
      KK[k * N2 + c] = <f32>K;
    }
  }
  // theta (-> T), qv, qc at mass points
  for (let c = 0; c < N2; c++) {
    const pi = f(PI, c);
    for (let pass = 0; pass < 3; pass++) {
      for (let k = 0; k < NL; k++) { const n = k * N2 + c; VD[k] = pass == 0 ? f(T, n) * Math.pow(1.0e5 / (PT + f(SM, k) * pi), KAP) : pass == 1 ? f(QV, n) : f(QC, n); }
      for (let k = 0; k < NL; k++) {
        const dzk = f(DZL, k * N2 + c); let a: f64 = 0, cc: f64 = 0;
        if (k > 0) a = -dt * f(KK, k * N2 + c) / (0.5 * (f(DZL, (k - 1) * N2 + c) + dzk) * dzk);
        if (k < NL - 1) cc = -dt * f(KK, (k + 1) * N2 + c) / (0.5 * (dzk + f(DZL, (k + 1) * N2 + c)) * dzk);
        VA[k] = a; VC[k] = cc; VB[k] = 1.0 - a - cc;
      }
      tridiag(NL);
      for (let k = 0; k < NL; k++) { const n = k * N2 + c; if (pass == 0) T[n] = <f32>(VX[k] * Math.pow((PT + f(SM, k) * pi) / 1.0e5, KAP)); else if (pass == 1) QV[n] = <f32>Math.max(0.0, VX[k]); else QC[n] = <f32>Math.max(0.0, VX[k]); }
    }
  }
  // u, v at faces (K and thickness averaged from the two neighbouring columns)
  for (let j = 0; j < NY; j++) for (let i = 1; i < NX; i++) {
    const a = j * NX + i - 1, b = a + 1;
    for (let k = 0; k < NL; k++) { VD[k] = f(U, iu(i, j, k)); const dzk = 0.5 * (f(DZL, k * N2 + a) + f(DZL, k * N2 + b)); let aa: f64 = 0, cc: f64 = 0;
      if (k > 0) aa = -dt * 0.5 * (f(KK, k * N2 + a) + f(KK, k * N2 + b)) / (0.5 * (0.5 * (f(DZL, (k - 1) * N2 + a) + f(DZL, (k - 1) * N2 + b)) + dzk) * dzk);
      if (k < NL - 1) cc = -dt * 0.5 * (f(KK, (k + 1) * N2 + a) + f(KK, (k + 1) * N2 + b)) / (0.5 * (dzk + 0.5 * (f(DZL, (k + 1) * N2 + a) + f(DZL, (k + 1) * N2 + b))) * dzk);
      VA[k] = aa; VC[k] = cc; VB[k] = 1.0 - aa - cc; }
    tridiag(NL); for (let k = 0; k < NL; k++) U[iu(i, j, k)] = <f32>VX[k];
  }
  for (let j = 1; j < NY; j++) for (let i = 0; i < NX; i++) {
    const a = (j - 1) * NX + i, b = a + NX;
    for (let k = 0; k < NL; k++) { VD[k] = f(V, iv(i, j, k)); const dzk = 0.5 * (f(DZL, k * N2 + a) + f(DZL, k * N2 + b)); let aa: f64 = 0, cc: f64 = 0;
      if (k > 0) aa = -dt * 0.5 * (f(KK, k * N2 + a) + f(KK, k * N2 + b)) / (0.5 * (0.5 * (f(DZL, (k - 1) * N2 + a) + f(DZL, (k - 1) * N2 + b)) + dzk) * dzk);
      if (k < NL - 1) cc = -dt * 0.5 * (f(KK, (k + 1) * N2 + a) + f(KK, (k + 1) * N2 + b)) / (0.5 * (dzk + 0.5 * (f(DZL, (k + 1) * N2 + a) + f(DZL, (k + 1) * N2 + b))) * dzk);
      VA[k] = aa; VC[k] = cc; VB[k] = 1.0 - aa - cc; }
    tridiag(NL); for (let k = 0; k < NL; k++) V[iv(i, j, k)] = <f32>VX[k];
  }
}


// ---------- surface: land slab energy balance + bulk fluxes into the lowest layer (fixed SST over sea) ----------
// Shortwave from solar zenith angle (clear-sky transmissivity 0.75, reduced by cloud water path), Brunt-type longwave, bulk sensible/latent heat,
// slab skin temperature (heat capacity 2e5 J m-2 K-1, weak restoring to its initial value). LAND: 1 land, 0 sea. Needs LATR, LONC, TG, LAND, TGI.
export function enableSurface(on: i32, utcSec: f64, doy: f64): void { SURF = on; TSEC = utcSec; DOY = doy; }
function surface(dt: f64): void {
  const decl = 0.40928 * Math.sin(6.283185 * (284.0 + DOY) / 365.0), sdec = Math.sin(decl), cdec = Math.cos(decl), SIG = 5.670e-8;
  virt();
  for (let j = 0; j < NY; j++) {
    const lat = f(LATR, j) * 0.017453293, slat = Math.sin(lat), clat = Math.cos(lat);
    for (let i = 0; i < NX; i++) {
      const c = j * NX + i, pi = f(PI, c), p0 = PT + f(SM, 0) * pi, ps = PT + pi, rho = p0 / (R_ * f(TV, c)), dz0 = R_ * f(TV, c) * pi * f(DS, 0) / (p0 * G_);
      const land = f(LAND, c) > 0.5, tg = f(TG, c), ta = f(T, c), qa = f(QV, c);
      const ub = 0.5 * (f(U, iu(i, j, 0)) + f(U, iu(i + 1, j, 0))), vb = 0.5 * (f(V, iv(i, j, 0)) + f(V, iv(i, j + 1, 0))), V00 = Math.sqrt(ub * ub + vb * vb);
      let cwp: f64 = 0; for (let k = 0; k < NL; k++) cwp += f(QC, k * N2 + c) * pi * f(DS, k) / G_;
      const cf = 1.0 - Math.exp(-cwp / 0.03), ha = ((TSEC / 3600.0 + f(LONC, i) / 15.0) - 12.0) * 0.261799, cosz = slat * sdec + clat * cdec * Math.cos(ha);
      const sw = cosz > 0 ? 1361.0 * cosz * 0.75 * (1.0 - 0.75 * cf) : 0.0;
      const exn0 = Math.pow(1.0e5 / p0, KAP), thA = ta * exn0, thG = tg * Math.pow(1.0e5 / ps, KAP);
      const vc = 0.5 * Math.sqrt(Math.max(0.0, thG - thA)), V0 = Math.max(1.0, Math.sqrt(V00 * V00 + vc * vc));   // convective gustiness: free convection mixes even in calm air
      const ri = G_ / (0.5 * (thA + thG)) * (thA - thG) * (0.5 * dz0) / (V0 * V0);
      const fs = ri < 0 ? Math.min(3.0, Math.sqrt(1.0 - 15.0 * ri)) : 1.0 / ((1.0 + 10.0 * ri) * (1.0 + 10.0 * ri)), ch = (land ? 0.004 : 0.0012) * Math.max(0.05, fs);
      const H = rho * CP_ * ch * V0 * (thG - thA) / exn0, beta = land ? 0.25 : 1.0, E = rho * ch * V0 * beta * (qvsat(ps, tg) - qa);
      if (land) {
        const e = qa * p0 / 0.622 * 0.01, eps0 = Math.min(0.95, Math.max(0.6, 0.52 + 0.065 * Math.sqrt(e))), eps = eps0 + (1.0 - eps0) * 0.9 * cf;
        const lwn = 0.97 * (eps * SIG * ta * ta * ta * ta - SIG * tg * tg * tg * tg), rnet = 0.8 * sw + lwn - H - 2.5e6 * E;
        TG[c] = <f32>(tg + dt * (rnet / 2.0e5 - (tg - f(TGI, c)) / 172800.0));
      }
      T[c] = <f32>(ta + dt * H / (rho * CP_ * dz0)); QV[c] = <f32>Math.max(1e-6, qa + dt * E / (rho * dz0));
    }
  }
}

// ---------- horizontal diffusion (Laplacian on departures from the reference for T) ----------
function lap(a: Float32Array, nx: i32, ny: i32, nz: i32, cf: f64): void {
  for (let k = 0; k < nz; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const n = (k * ny + j) * nx + i; TMP[n] = <f32>(f(a, n) + cf * (f(a, n - 1) + f(a, n + 1) + f(a, n - nx) + f(a, n + nx) - 4.0 * f(a, n)));
  }
  for (let k = 0; k < nz; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const n = (k * ny + j) * nx + i; a[n] = TMP[n]; }
}
function diffuse(): void {
  if (DIFF <= 0) return;
  for (let n = 0; n < N3; n++) T[n] -= TR[n];
  if (DIFFM > 0) { lap(U, NX + 1, NY, NL, DIFFM); lap(V, NX, NY + 1, NL, DIFFM); }
  if ((FLAGS & 32) == 0) lap(T, NX, NY, NL, DIFF);
  if ((FLAGS & 64) == 0) lap(QV, NX, NY, NL, DIFF);
  for (let n = 0; n < N3; n++) T[n] += TR[n];
}

// ---------- lateral boundary forcing: relaxation zone toward targets (the only outside influence after frame 0) ----------
@inline function rate(d: i32, dt: f64): f64 { if (d <= 0) return 1.0; if (d >= BW) return 0.0; const w = <f64>(BW - d) / <f64>BW; return Math.min(1.0, w * w * dt / TAUB); }
export function relax(wt: f64, dt: f64): void {
  const a = 1.0 - wt;
  for (let k = 0; k < NL; k++) {
    for (let j = 0; j < NY; j++) for (let i = 0; i <= NX; i++) {
      const r = rate(mn(mn(i, NX - i), mn(j, NY - 1 - j)), dt); if (r > 0) { const n = iu(i, j, k); U[n] = <f32>(f(U, n) + r * (a * f(TU0, n) + wt * f(TU1, n) - f(U, n))); }
    }
    for (let j = 0; j <= NY; j++) for (let i = 0; i < NX; i++) {
      const r = rate(mn(mn(i, NX - 1 - i), mn(j, NY - j)), dt); if (r > 0) { const n = iv(i, j, k); V[n] = <f32>(f(V, n) + r * (a * f(TV0, n) + wt * f(TV1, n) - f(V, n))); }
    }
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const r = rate(mn(mn(i, NX - 1 - i), mn(j, NY - 1 - j)), dt); if (r > 0) {
        const n = im(i, j, k);
        T[n] = <f32>(f(T, n) + r * (a * f(TT0, n) + wt * f(TT1, n) - f(T, n))); QV[n] = <f32>(f(QV, n) + r * (a * f(TQ0, n) + wt * f(TQ1, n) - f(QV, n)));
        QC[n] = <f32>(f(QC, n) * (1.0 - r)); QR[n] = <f32>(f(QR, n) * (1.0 - r));   // no hydrometeors are imported
      }
    }
  }
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const r = rate(mn(mn(i, NX - 1 - i), mn(j, NY - 1 - j)), dt); if (r > 0) { const c = j * NX + i; PI[c] = <f32>(f(PI, c) + r * (a * f(TP0, c) + wt * f(TP1, c) - f(PI, c))); }
  }
}

export function step(dt: f64, nsub: i32, wt: f64): void {
  contin(); advectAll(dt); if ((FLAGS & 4) == 0) drag(dt);
  for (let s = 0; s < nsub; s++) fastStep(dt / <f64>nsub);
  micro(dt); if (SURF == 1) surface(dt); if ((FLAGS & 1) == 0) vmix(dt); if ((FLAGS & 2) == 0) diffuse(); relax(wt, dt); TSEC += dt;
}

// frame diagnostics: 0 composite dBZ, 1 precip rate mm/h, 2 lowest-layer T (C), 3 lowest-layer wind (m/s), 4 cloud water path (kg/m2), 5 PI (Pa), 6 max |u| (m/s) per column
export function diag(): void {
  for (let c = 0; c < N2; c++) {
    const pi = f(PI, c); let zmax: f64 = -30, cwp: f64 = 0, um: f64 = 0;
    for (let k = 0; k < NL; k++) {
      const n = k * N2 + c, p = PT + f(SM, k) * pi, rho = p / (R_ * f(T, n)), rq = rho * f(QR, n);
      if (rq > 1e-9) { const z = 10.0 * Math.log10(3.63e9 * Math.pow(rq, 1.75)); if (z > zmax) zmax = z; }
      cwp += f(QC, n) * pi * f(DS, k) / G_;
    }
    const i = c % NX, j = c / NX, ub = 0.5 * (f(U, iu(i, j, 0)) + f(U, iu(i + 1, j, 0))), vb = 0.5 * (f(V, iv(i, j, 0)) + f(V, iv(i, j + 1, 0)));
    OUT[c] = <f32>zmax; OUT[N2 + c] = PRATE[c]; OUT[2 * N2 + c] = <f32>(f(T, c) - 273.15); OUT[3 * N2 + c] = <f32>Math.sqrt(ub * ub + vb * vb); OUT[4 * N2 + c] = <f32>cwp; OUT[5 * N2 + c] = <f32>pi;
    for (let k = 0; k < NL; k++) { const s = Math.abs(0.5 * (f(U, iu(i, j, k)) + f(U, iu(i + 1, j, k)))); if (s > um) um = s; }
    OUT[6 * N2 + c] = <f32>um;
  }
}
