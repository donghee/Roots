// node test/repair-accum.node.js [--mode=fixed|measured] [--seeds=12] [--steps=150] [--config='{...}'] [--capture=file] [--classify=N]
// 누적 insertion 측정: 구간(30회 단위)별 unresolved 비율 / p95 latency, unresolved 원인 분류.
const fs = require('fs');
const { PlantTree } = require('../src/layout.js');
const RB = require('./repair-bench-core.js');
const args = process.argv.slice(2);
const val = (k, d) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const modes = val('mode') ? [val('mode')] : ['fixed', 'measured'];
const seeds = +val('seeds', 12), steps = +val('steps', 150), config = val('config') ? JSON.parse(val('config')) : undefined;
const classifyN = +val('classify', 0);
const deepMerge = (a, b) => { const o = Object.assign({}, a); for (const k of Object.keys(b || {})) o[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) ? deepMerge(a && a[k], b[k]) : b[k]; return o; };

function buckets(recs) {
  const out = [];
  for (let a = 0; a < steps; a += 30) {
    const r = recs.filter((x) => x.step >= a && x.step < a + 30), un = r.filter((x) => !x.resolved).length, ms = r.map((x) => x.ms);
    out.push(`  insertions ${String(a).padStart(3)}-${String(a + 30).padEnd(3)}: unresolved ${String(un).padStart(3)}/${r.length} (${(100 * un / r.length).toFixed(1).padStart(4)}%)   latency ms p50 ${RB.pct(ms, 0.5).toFixed(0)} p95 ${RB.pct(ms, 0.95).toFixed(0)} max ${Math.max(...ms).toFixed(0)}`);
  }
  return out.join('\n');
}

// 원인 분류 (한 입력당 몇 번 더 풀어 본다)
function classify(mode, c, base) {
  const run = (cfg) => { const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.before)), { nodeMode: mode, solver: 'repair', config: deepMerge(base || {}, cfg) }); return RB.measureInsertion(t, c.pid, c.text, true); };
  const d = run({ REPAIR: { DIAGNOSE: true } });
  if (d.resolved) return 'resolved-on-rerun';
  const diag = d.diag || {};
  if (diag.extended && !diag.extended.insideEnvelope) return 'envelope 제한 (envelope 밖에는 기존 노드를 안 움직이고 둘 자리가 있음)';
  if (run({ REPAIR: { MAX_UNIT_OPS: 8 } }).resolved) return 'unit operation 제한 (MAX_UNIT_OPS 를 올리면 풀림)';
  const bigE = { REPAIR: { STAGES: { E: { beam: 32, depth: 80, budget: 60000 } } } };
  if (run(bigE).resolved) return 'search budget/폭 소진 (E 단계 예산·beam 을 크게 늘리면 풀림)';
  const E = diag.stagesInfo && diag.stagesInfo.E;
  if (E && E.minConf <= 2) return 'local minimum (E 단계가 충돌 ' + E.minConf + '개까지 줄였으나 막힘)';
  return '실제 공간 부족(추정): 위 완화로도 안 풀리고 충돌 ' + (E ? E.minConf : '?') + '개 이상에서 막힘';
}

for (const mode of modes) {
  const cap = [];
  const t0 = Date.now();
  const recs = RB.runGeneral(PlantTree, { mode, solver: 'repair', seeds, steps, config, captureUnresolved: cap });
  const un = recs.filter((r) => !r.resolved);
  console.log(`\n=== ${mode}: ${seeds} seeds × ${steps} insertions (${((Date.now() - t0) / 1000).toFixed(0)}s) — unresolved ${un.length}/${recs.length} (${(100 * un.length / recs.length).toFixed(1)}%), atomic violations ${un.filter((r) => !r.atomicOK).length}`);
  console.log(buckets(recs));
  const ok = recs.filter((r) => r.resolved);
  const sm = RB.summarize(recs);
  console.log(`  existing max-disp p50/p95/max ${sm.maxDisp.p50.toFixed(0)}/${sm.maxDisp.p95.toFixed(0)}/${sm.maxDisp.max.toFixed(0)}  RMS mean ${sm.rms.mean.toFixed(1)}  total mean ${sm.total.mean.toFixed(0)}  new-node dev mean ${sm.newDev.mean.toFixed(0)} p95 ${sm.newDev.p95.toFixed(0)}  branch growth mean ${sm.branchGrowth.mean.toFixed(0)}  bounds growth mean ${sm.boundsGrowth.mean.toFixed(0)}`);
  console.log(`  evals p50/p95/max ${sm.evals.p50.toFixed(0)}/${sm.evals.p95.toFixed(0)}/${sm.evals.max.toFixed(0)}   violations: SEED ${sm.viol.seedMoved} overlap ${sm.viol.overlap} crossing ${sm.viol.crossing} child-above ${sm.viol.childAbove}   stages ${JSON.stringify(sm.stage)}   via-prep ${ok.filter((r) => r.via === 'prep').length}`);
  if (val('capture')) fs.writeFileSync(val('capture') + '.' + mode + '.json', JSON.stringify(cap));
  if (classifyN) {
    const sample = cap.filter((_, i) => i % Math.max(1, Math.floor(cap.length / classifyN)) === 0).slice(0, classifyN);
    const tally = {};
    for (const c of sample) { const k = classify(mode, c, config); tally[k] = (tally[k] || 0) + 1; }
    console.log(`  unresolved cause classification (${sample.length} of ${cap.length} sampled evenly):`);
    for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(`    ${String(v).padStart(3)}  ${k}`);
  }
}
