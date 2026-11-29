import { run, summarise } from './scenario.mjs';
const wasmPath = process.argv[2] || 'wasm/model.wasm', tag = process.argv[3] || 'wasm';
const S = {
  'A marine layer, dry aloft, light W flow': { dT: 0, rhLow: 92, rhMid: 35, rhUp: 20, wind: [6, 8, 12], dir: 270 },
  'B moist W-SW onshore flow (AR-like)':     { dT: 2, rhLow: 97, rhMid: 96, rhUp: 85, wind: [18, 24, 30], dir: 250 },
  'C moist but weak flow':                    { dT: 2, rhLow: 97, rhMid: 95, rhUp: 85, wind: [3, 4, 6], dir: 250 },
};
for (const [name, sc] of Object.entries(S)) {
  const { out, Z } = await run(wasmPath, sc, 6);
  console.log(`\n[${tag}] ${name}`);
  for (const h of [2, 4, 6]) { const s = summarise(out, Z, h); console.log(`  +${h}h mean mm/h  ocean ${s.ocean.toFixed(2)} coast ${s.coast.toFixed(2)} windward ${s.windward.toFixed(2)} crest ${s.crest.toFixed(2)} lee ${s.lee.toFixed(2)} | peak ${s.peak.toFixed(1)} @ ${s.peakLon.toFixed(2)}`); }
}
