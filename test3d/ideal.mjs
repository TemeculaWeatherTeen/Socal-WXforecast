// Idealised set-ups for the 3-D core (no network, no outside data): standard-atmosphere sounding, ridge terrain, optional wind / moisture.
import { loadCore } from '../js/core3d.js';
const G = 9.80665;
export const Tstd = p => Math.max(216.65, 288.15 * Math.pow(p / 101325, 0.19026));
export const psOf = z => 101325 * Math.pow(1 - 0.0065 * z / 288.15, 5.2559);
export const qsat = (p, T) => { const e = 611.2 * Math.exp(17.67 * (T - 273.15) / (T - 29.65)); return 0.622 * e / (p - e); };
export async function build(o) {
  const c = await loadCore('wasm/core3d.wasm'), nx = o.nx, ny = o.ny, nl = o.nl ?? 30, PT = 5000;
  c.init(nx, ny, nl, o.dx, PT, o.bw ?? 12); c.x.setOptions(o.refsub ?? 1, o.diff ?? 0.04, o.taub ?? 300);
  const SI = c.SI(); for (let k = 0; k <= nl; k++) SI[k] = 1 - Math.pow(k / nl, 1.6); c.x.finishSigma();
  const N2 = nx * ny, SM = k => 0.5 * (SI[k] + SI[k + 1]);
  const zs = (i, j) => o.terrain ? o.terrain(i * o.dx, j * o.dx) : 0;
  const PHIS = c.PHIS(), PI = c.PI(), CD = c.CD(), FC = c.FC();
  for (let j = 0; j < ny; j++) { FC[j] = o.f ?? 0; for (let i = 0; i < nx; i++) { const z = zs(i, j); PHIS[j * nx + i] = G * z; PI[j * nx + i] = psOf(z) - PT + (o.dps ? o.dps(i, j) : 0); CD[j * nx + i] = 0.0015; } }
  c.x.initRef();
  const T = c.T(), QV = c.QV(), U = c.U(), V = c.V();
  for (let k = 0; k < nl; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const n = (k * ny + j) * nx + i, p = PT + SM(k) * PI[j * nx + i], t = Tstd(p) + (o.dT ? o.dT(p) : 0);
    T[n] = t; QV[n] = (o.rh ? o.rh(p, SM(k)) : 0.05) * qsat(p, t);
  }
  const u0 = o.u ?? (() => 0);
  for (let k = 0; k < nl; k++) for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) U[(k * ny + j) * (nx + 1) + i] = u0(PT + SM(k) * 90000);
  // lateral-boundary targets = the initial state (a stand-in for GFS boundary frames)
  const cp = (a, b) => { b.set(a); };
  cp(U, c.v(15, c.NU3)); cp(U, c.v(16, c.NU3)); cp(V, c.v(17, c.NV3)); cp(V, c.v(18, c.NV3)); cp(T, c.v(19, c.N3)); cp(T, c.v(20, c.N3));
  cp(QV, c.v(21, c.N3)); cp(QV, c.v(22, c.N3)); cp(PI, c.v(23, N2)); cp(PI, c.v(24, N2));
  c.zs = zs; c.PT = PT; c.SIa = Array.from(SI);
  return c;
}
export const stats = a => { let m = 0; for (const x of a) m = Math.max(m, Math.abs(x)); return m; };
