// node test/repair-envelope.node.js [--mode=...] [--seeds=24] [--steps=60]
// 새 노드 envelope 배율 비교: 1.0(현재) / 0.75 / 0.5 — unresolved, 기존 노드 이동(max/RMS/total), 새 노드 ideal 이탈, 가지/bounds, 시간.
const { PlantTree } = require('../src/layout.js');
const RB = require('./repair-bench-core.js');
const args = process.argv.slice(2);
const val = (k, d) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const modes = val('mode') ? [val('mode')] : ['fixed', 'measured'];
const seeds = +val('seeds', 24), steps = +val('steps', 60);
const scales = (val('scales', '1,0.75,0.5')).split(',').map(Number);
const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '-');
console.log(`envelope comparison — ${seeds} seeds × ${steps} insertions (each condition evolves its own trees)`);
for (const mode of modes) {
  console.log(`\n=== ${mode}`);
  console.log('scale  unresolved        existing max-disp p50/p95/max   RMS mean  total mean  new-node dev mean/p95   branch Δ mean  bounds Δ mean   evals p50/p95   ms p50/p95/max  stage A share');
  for (const scale of scales) {
    const recs = RB.runGeneral(PlantTree, { mode, solver: 'repair', seeds, steps, config: { REPAIR: { ENVELOPE_SCALE: scale } } });
    const s = RB.summarize(recs);
    console.log([
      String(scale).padEnd(6),
      `${s.unresolved}/${s.n} (${(100 * s.unresolved / s.n).toFixed(1)}%)`.padEnd(17),
      `${f(s.maxDisp.p50)}/${f(s.maxDisp.p95)}/${f(s.maxDisp.max)}`.padEnd(31),
      f(s.rms.mean, 1).padEnd(9), f(s.total.mean).padEnd(11),
      `${f(s.newDev.mean)}/${f(s.newDev.p95)}`.padEnd(23), f(s.branchGrowth.mean).padEnd(14), f(s.boundsGrowth.mean, 1).padEnd(15),
      `${f(s.evals.p50)}/${f(s.evals.p95)}`.padEnd(15), `${f(s.ms.p50)}/${f(s.ms.p95)}/${f(s.ms.max)}`.padEnd(15),
      `${((s.stage.A || 0) / s.resolved * 100).toFixed(0)}%`,
    ].join(' '));
    const v = s.viol; if (v.seedMoved || v.overlap || v.crossing || v.childAbove || s.atomicViolations) console.log('  !! violations', JSON.stringify(v), 'atomic', s.atomicViolations);
  }
}
