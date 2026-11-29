import { build, stats } from './ideal.mjs';
for (const refsub of [0, 1]) {
  const ridge = (x, y) => 2000 * Math.exp(-(((x - 120000) / 25000) ** 2));
  const c = await build({ nx: 80, ny: 14, dx: 3000, terrain: ridge, refsub, diff: 0.04 });
  const T0 = Float32Array.from(c.T()); let worst = 0;
  for (let s = 0; s < 60; s++) { c.x.step(60, 12, 0); worst = Math.max(worst, stats(c.U())); }
  const T1 = c.T(); let dT = 0; for (let n = 0; n < T1.length; n++) dT = Math.max(dT, Math.abs(T1[n] - T0[n]));
  console.log(`rest atmosphere over 2 km ridge, 1 h, reference-PGF subtraction ${refsub ? 'ON ' : 'OFF'}: max |u| ${worst.toFixed(3)} m/s, max |dT| ${dT.toFixed(3)} K`);
}
