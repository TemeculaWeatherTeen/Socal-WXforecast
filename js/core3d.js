// Thin wrapper around wasm/core3d.wasm: allocates the model, exposes typed-array views, steps it.
import fs from 'node:fs';
export async function loadCore(src) {
  const bytes = typeof src === 'string' ? fs.readFileSync(src) : src;
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw new Error('wasm abort'); } } });
  const x = instance.exports;
  return {
    x,
    init(nx, ny, nl, dx, pt, bw) { this.nx = nx; this.ny = ny; this.nl = nl; this.dx = dx; this.pt = pt; x.init(nx, ny, nl, dx, pt, bw); },
    // live view into wasm memory (re-created each call: memory can move when it grows)
    v(id, len) { return new Float32Array(x.memory.buffer, x.ptr(id), len); },
    get N2() { return this.nx * this.ny; }, get N3() { return this.nx * this.ny * this.nl; },
    get NU3() { return (this.nx + 1) * this.ny * this.nl; }, get NV3() { return this.nx * (this.ny + 1) * this.nl; },
    U() { return this.v(0, this.NU3); }, V() { return this.v(1, this.NV3); }, T() { return this.v(2, this.N3); }, QV() { return this.v(3, this.N3); },
    QC() { return this.v(4, this.N3); }, QR() { return this.v(5, this.N3); }, PI() { return this.v(6, this.N2); }, PHIS() { return this.v(7, this.N2); },
    FC() { return this.v(8, this.ny); }, CD() { return this.v(9, this.N2); }, SI() { return this.v(10, this.nl + 1); }, OUT() { return this.v(11, 8 * this.N2); },
    TR() { return this.v(13, this.N3); },
  };
}
