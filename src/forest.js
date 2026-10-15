/*
 * ForestSolver (1차): 일반 insertion 의 home-tree repair 가 unresolved 일 때만, SEED 사이 간격을 벌려 공간을 만든다.
 *
 *  - 이동 단위 = TREE 전체(SEED + 모든 descendant) 를 하나의 rigid group 으로, 수평 평행이동 (dx, 0) 만.
 *    node.dx 는 parent-relative 이고 SEED 의 dx 만 절대 x 이므로, TREE 하나를 옮기는 것 = 그 SEED 의 dx 하나를 바꾸는 것이다.
 *    descendants 의 좌표/branch 곡선은 recompute() 가 알아서 따라온다 (TREE 내부 상대 좌표는 완전히 그대로).
 *  - home TREE 는 움직이지 않는다. home 바로 왼쪽의 연속 그룹(prefix: [0..h-1]) 은 왼쪽으로, 오른쪽 연속 그룹(suffix: [h+1..n-1]) 은 오른쪽으로.
 *    그룹 전체가 같은 dx 로 움직이므로 SEED 의 좌우 순서는 항상 유지된다.
 *  - 필요한 최소 이동량을 찾는다: 복제본(clone)에서 "그룹 이동 → 같은 insertion repair" 를 시험해 보며 (한 번에 최대 shift 부터 시험하고
 *    이분 탐색 → 4px 씩 반복 탐색하지 않는다). 시험은 복제본에서만 하므로 실제 tree 는 마지막 적용 전까지 변하지 않는다.
 *  - 목적: insertion 성공 > SEED 순서 유지 > 이동한 TREE 의 최대 |dx| 최소 > 전체 이동량 최소 > forest 폭 증가 최소.
 *    양쪽 동시(B) → 한쪽만(R/L) 순으로 시험하고, 한쪽만으로 같은 최대 이동량에 성공하면 이동량이 더 적은 한쪽을 택한다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeForest = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  /** rootId → 그 TREE 의 노드 수 */
  function treeSizes(tree) {
    const m = new Map(tree.roots.map((r) => [r, 0]));
    for (const n of tree.nodes.values()) { const r = tree.rootOf(n.id); m.set(r, (m.get(r) || 0) + 1); }
    return m;
  }

  /** SEED world 위치 = root.dx. TREE 전체 평행이동: shifts (rootId → Δdx) 를 root 의 dx 에만 더한다. */
  function applyShifts(tree, shifts, sign) {
    for (const [id, d] of shifts) tree.nodes.get(id).dx += sign * d;
    tree.recompute();
  }

  /**
   * @returns null(시도 조건 아님) | { none:true, tested, ms }(forest 이동으로 못 풂) | { option:'R'|'L'|'B', D, shifts:Map(rootId→Δdx), tested, ms }
   *   tree 는 변하지 않는다 (시험은 복제본에서).
   */
  function plan(tree, parent, data) {
    try { return planInner(tree, parent, data); }
    catch (e) { if (e && e.timeBudget) return { none: true, timedOut: true, tested: 0, ms: 0 }; throw e; }   // plan 은 tree 를 바꾸지 않는다
  }

  function planInner(tree, parent, data) {
    const t0 = now(), F = tree.cfg.FOREST;
    const roots = tree.roots.slice(), h = roots.indexOf(tree.rootOf(parent.id));
    if (h < 0 || roots.length < 2) return null;
    tree.recompute();
    for (let i = 1; i < roots.length; i++) if (!(tree.nodes.get(roots[i]).x > tree.nodes.get(roots[i - 1]).x)) return null;   // SEED 순서가 이미 깨져 있으면 시도하지 않는다
    const left = roots.slice(0, h), right = roots.slice(h + 1);
    const slot = tree.cfg.NODE_WIDTH + tree.cfg.BOX_CLEARANCE, Dmax = Math.round(F.MAX_SHIFT_SLOTS * slot);
    const json = tree.toJSON(), Tree = tree.constructor;
    const seedOverlap0 = tree.fixedBoxes.length ? new Set(tree.order.filter((n) => n.parentId && !n.deleted && tree.fixedConflictsFor(n).length).map((n) => n.id)) : null;
    let tested = 0;

    const shiftsOf = (opt, D) => {
      const m = new Map();
      if (opt !== 'R') for (const r of left) m.set(r, -D);
      if (opt !== 'L') for (const r of right) m.set(r, D);
      return m;
    };
    const works = (opt, D) => {            // 복제본에서: 그룹 이동 → 충돌 없음 → 같은 insertion (낮은 단계까지) 성공?
      if (tree._deadline && now() >= tree._deadline) throw { timeBudget: true };   // insertion 전체 deadline 공유
      tested++;
      const c = Tree.fromJSON(json, { measure: tree.measure, nodeMode: tree.nodeMode, solver: 'repair', config: tree.cfg });
      c._deadline = tree._deadline; if (tree.fixedBoxes.length) c.setFixedObstacles(tree.fixedBoxes);   // 공중 씨앗 장애물도 복제본에 전달
      applyShifts(c, shiftsOf(opt, D), +1);
      if (c.findConflicts().length) return false;                        // 이동 자체가 새 충돌을 만들면 후보가 아니다
      if (seedOverlap0 && c.order.some((n) => n.parentId && !n.deleted && !seedOverlap0.has(n.id) && c.fixedConflictsFor(n).length)) return false;   // 그룹 이동으로 문장이 새로 공중 씨앗과 겹치게 되면 후보가 아니다
      const r = c._addChildRepair(c.nodes.get(parent.id), data, { MAX_STAGE: F.DRY_RUN_MAX_STAGE });
      if (r.timedOut) throw { timeBudget: true };
      return !r.unresolved;
    };

    // 시험할 옵션: R(오른쪽 그룹만 오른쪽으로) / L(왼쪽 그룹만 왼쪽으로) / B(양쪽). 같은 이동량이면 움직이는 TREE 가 적은 쪽을 먼저 시험한다.
    const opts = [];
    if (right.length) opts.push(['R', right.length]);
    if (left.length) opts.push(['L', left.length]);
    if (left.length && right.length) opts.push(['B', left.length + right.length]);
    opts.sort((a, b) => a[1] - b[1]);
    const cache = new Map();
    const test = (o, D) => { const k = o + D; if (!cache.has(k)) cache.set(k, works(o, D)); return cache.get(k); };

    // 1) 최대로 벌려도 어떤 옵션도 안 되면 forest 이동으로는 못 푼다 → 바로 포기 (home TREE 자체가 꽉 찬 경우 등)
    let anyAtMax = false;
    for (const [o] of opts) if (test(o, Dmax)) { anyAtMax = true; break; }
    if (!anyAtMax) return { none: true, tested, ms: now() - t0 };

    // 2) 이동량을 키워 가며(사다리: slot 의 분수/배수) 처음 성공하는 (이동량, 옵션) 을 찾는다.
    //    "이동으로 충돌이 생기는 D" 는 시험 없이 탈락하므로 값이 비단조(non-monotone)여도 안전하다. 최대 이동량이 작은 해가 먼저 걸린다.
    const ladder = [...new Set(F.LADDER_SLOTS.map((f) => Math.max(F.RESOLUTION, Math.round(f * slot))).filter((D) => D < Dmax))].sort((a, b) => a - b);
    let found = null, prev = 0;
    outer: for (const D of ladder) {
      for (const [o] of opts) if (test(o, D)) { found = { o, lo: prev, hi: D }; break outer; }
      prev = D;
    }
    if (!found) { const o = opts.find(([oo]) => test(oo, Dmax))[0]; found = { o, lo: prev, hi: Dmax }; }

    // 3) 직전 사다리 값(모든 옵션 실패)과 성공값 사이를 이분 탐색해서 최소 이동량에 가깝게 줄인다.
    let { o: opt, lo, hi } = found;
    while (hi - lo > F.RESOLUTION) { const mid = Math.ceil((lo + hi) / 2); if (test(opt, mid)) hi = mid; else lo = mid; }
    return { option: opt, D: hi, shifts: shiftsOf(opt, hi), tested, ms: now() - t0, Dmax, groups: { left, right } };
  }

  return { plan, applyShifts, treeSizes };
});
