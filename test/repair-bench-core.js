// 새 insertion solver(repair) vs legacy 비교 벤치 (node / 브라우저 공용).
// 지표: 기존 노드 max/RMS/총 이동, 새 노드 ideal 이탈, 가지 길이·bounds 변화, SEED 이동, 겹침/관통/child-above 위반,
//       단계별 해결 수, 평가 횟수, 실행 시간. movedNodeCount 는 관찰용으로만 기록한다(성공 기준·비용 아님).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./bench-core.js'));
  else root.PlantTreeRepairBench = factory(root.PlantTreeBench);
})(typeof self !== 'undefined' ? self : this, function (Bench) {
  'use strict';

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const rngOf = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
  const BAD = /^(slab|fallback-far|relayout)/;

  function branchStats(t) {
    let sum = 0, max = 0;
    for (const n of t.order) if (n.parentId) { const p = t.nodes.get(n.parentId), l = Math.hypot(n.x - p.x, n.y - p.top); sum += l; if (l > max) max = l; }
    return { sum, max };
  }

  /** 한 번의 insertion 을 실행하고 모든 지표를 외부에서(엔진 내부 값에 의존하지 않고) 측정한다. */
  function measureInsertion(t, parentId, text, keepDiag) {
    t.recompute();
    const parent = t.nodes.get(parentId);
    const S0 = new Map(t.order.map((n) => [n.id, [n.x, n.y, n.dx, n.level]]));
    const ideal = [parent.x, parent.top + t.cfg.LEVEL_STEP];
    const root0 = t.nodes.get(t.roots[0]), rootPos = [root0.x, root0.y];
    const br0 = branchStats(t), b0 = t.bounds(), nodes0 = t.order.length;
    const t0 = now();
    const r = t.addChild(parentId, { text, name: '' });
    const ms = now() - t0;
    t.recompute();
    const rootNow = t.nodes.get(t.roots[0]);
    const cs = t.findConflicts();
    const rec = {
      resolved: !r.unresolved, strategy: r.strategy, stage: r.stage || null, via: r.via || null, evals: r.evals || 0, ms,
      overlap: cs.filter((c) => c.type === 'box').length, crossing: cs.filter((c) => c.type === 'branch').length,
      childAbove: t.findStructuralViolations().length,
      seedMoved: rootNow.x !== rootPos[0] || rootNow.y !== rootPos[1],
    };
    if (r.unresolved) {
      // atomic 검증: 노드 수, 모든 기존 노드의 좌표/dx/level 이 그대로여야 한다
      let same = t.order.length === nodes0;
      for (const n of t.order) { const o = S0.get(n.id); if (!o || o[0] !== n.x || o[1] !== n.y || o[2] !== n.dx || o[3] !== n.level) same = false; }
      if (keepDiag) rec.diag = r.diag;
      return Object.assign(rec, { atomicOK: same, maxDisp: 0, rms: 0, total: 0, newDev: 0, branchGrowth: 0, boundsGrowth: 0, moved: 0 });
    }
    let max = 0, sq = 0, sum = 0, moved = 0;
    for (const [id, o] of S0) { const n = t.nodes.get(id); const d = Math.hypot(n.x - o[0], n.y - o[1]); if (d > max) max = d; sq += d * d; sum += d; if (d > 0.5) moved++; }
    const br1 = branchStats(t), b1 = t.bounds();
    return Object.assign(rec, {
      maxDisp: max, rms: Math.sqrt(sq / S0.size), total: sum, moved,
      newDev: Math.hypot(r.node.x - ideal[0], r.node.y - ideal[1]),
      branchGrowth: br1.sum - br0.sum, maxBranchBefore: br0.max, maxBranchAfter: br1.max,
      boundsGrowth: ((b1.maxX - b1.minX) + b1.maxY) - ((b0.maxX - b0.minX) + b0.maxY),
      flat: t.findFlat().length,
    });
  }

  function pickParent(t, rnd) {
    const ids = t.order.map((x) => x.id), inner = t.order.filter((x) => x.children.length).map((x) => x.id);
    return inner.length && rnd() < 0.6 ? inner[Math.floor(rnd() * inner.length)] : ids[Math.floor(rnd() * ids.length)];
  }

  /** 일반 시나리오: seeds × steps 번의 랜덤 insertion (60% 내부 노드) */
  function runGeneral(PlantTree, o) {
    const out = [], texts = Bench.TEXTS.all;
    for (let seed = 1; seed <= (o.seeds || 24); seed++) {
      const rnd = rngOf(seed);
      const t = new PlantTree({ nodeMode: o.mode, solver: o.solver, measure: o.measure, config: o.config });
      for (let i = 0; i < (o.steps || 60); i++) {
        const pid = pickParent(t, rnd), text = texts[Math.floor(rnd() * texts.length)];
        const before = (o.capture || o.captureUnresolved) ? JSON.parse(JSON.stringify(t.toJSON())) : null;
        const rec = measureInsertion(t, pid, text);
        rec.seed = seed; rec.step = i;
        if (o.capture && BAD.test(rec.strategy)) o.capture.push({ before, pid, text, legacyStrategy: rec.strategy });
        if (o.captureUnresolved && !rec.resolved) o.captureUnresolved.push({ before, pid, text, seed, step: i });
        out.push(rec);
      }
    }
    return out;
  }

  /** legacy 로 일반 시나리오를 돌리면서 slab/far/relayout 으로 끝난 입력 직전 상태를 "문제 상태"로 수집 */
  function captureProblemStates(PlantTree, o) {
    const states = [];
    runGeneral(PlantTree, Object.assign({}, o, { solver: 'legacy', capture: states }));
    return states;
  }

  function runProblemStates(PlantTree, states, o) {
    return states.map((c) => {
      const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.before)), { nodeMode: o.mode, solver: o.solver, measure: o.measure, config: o.config });
      return Object.assign(measureInsertion(t, c.pid, c.text), { legacyStrategy: c.legacyStrategy });
    });
  }

  const pct = (a, p) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '-');

  function summarize(recs) {
    const ok = recs.filter((r) => r.resolved), un = recs.filter((r) => !r.resolved);
    const col = (k) => ok.map((r) => r[k]);
    const dist = (k) => ({ mean: mean(col(k)), p50: pct(col(k), 0.5), p90: pct(col(k), 0.9), p95: pct(col(k), 0.95), max: Math.max(...col(k)) });
    const stage = {}; for (const r of ok) { const k = r.stage || r.strategy.split(':')[0]; stage[k] = (stage[k] || 0) + 1; }
    return {
      n: recs.length, resolved: ok.length, unresolved: un.length, atomicViolations: un.filter((r) => !r.atomicOK).length,
      maxDisp: dist('maxDisp'), rms: dist('rms'), total: dist('total'), newDev: dist('newDev'), branchGrowth: dist('branchGrowth'), boundsGrowth: dist('boundsGrowth'),
      evals: dist('evals'), ms: dist('ms'), moved: dist('moved'),
      viol: { seedMoved: recs.filter((r) => r.seedMoved).length, overlap: recs.filter((r) => r.overlap).length, crossing: recs.filter((r) => r.crossing).length, childAbove: recs.filter((r) => r.childAbove).length },
      stage, totalMs: recs.reduce((a, r) => a + r.ms, 0), flat: mean(col('flat')),
    };
  }

  function fmtRow(name, s) {
    const d = (x) => `${f(x.p50)}/${f(x.p90)}/${f(x.p95)}/${f(x.max)}`;
    return [
      `${name}`,
      `  insertions ${s.n}: resolved ${s.resolved}, unresolved ${s.unresolved} (atomic violations ${s.atomicViolations})`,
      `  existing max-disp p50/p90/p95/max : ${d(s.maxDisp)}   mean ${f(s.maxDisp.mean, 1)}`,
      `  existing RMS      p50/p90/p95/max : ${d(s.rms)}   mean ${f(s.rms.mean, 1)}`,
      `  existing total    p50/p90/p95/max : ${d(s.total)}   mean ${f(s.total.mean, 0)}`,
      `  new-node ideal deviation          : ${d(s.newDev)}   mean ${f(s.newDev.mean, 1)}`,
      `  branch length growth (Σ)          : ${d(s.branchGrowth)}   mean ${f(s.branchGrowth.mean, 1)}`,
      `  bounds growth (w+h)               : ${d(s.boundsGrowth)}   mean ${f(s.boundsGrowth.mean, 1)}`,
      `  observation only: moved nodes     : ${d(s.moved)}   mean ${f(s.moved.mean, 1)}`,
      `  evals p50/p90/p95/max             : ${d(s.evals)}   time ms p50/p90/p95/max ${d(s.ms)}   total ${f(s.totalMs / 1000, 1)}s`,
      `  violations (insertions): SEED moved ${s.viol.seedMoved}, overlap ${s.viol.overlap}, branch-crossing ${s.viol.crossing}, child-above ${s.viol.childAbove}`,
      `  resolved by stage/strategy: ${JSON.stringify(s.stage)}`,
    ].join('\n');
  }

  return { measureInsertion, runGeneral, captureProblemStates, runProblemStates, summarize, fmtRow, pct, mean };
});
