/*
 * 문장 재배치 (관리자 전용, 브라우저): 문장 내용 / id / 잠금 / 사진 연결은 그대로 두고, 각 뿌리(SEED) 안에서 "어느 문장이 어느 가지에 달리는지"와 삽입 순서를 시드 번호로 섞어
 * 새 형태를 만든다. 결과는 TREE JSON (원래 문장 id 유지) 이며, 저장은 하지 않는다 (미리보기 → 적용은 호출하는 쪽이 한다).
 *
 *   relayout({ treeJSON, seed, measure, Layout, CFG, Seeds, Floating }) → { ok, tree, report } | { ok:false, error }
 *
 * 구조 계획은 scripts/roots-layout.html 과 같은 틀(깊이 ≤ 3, SEED 아래 4갈래 → 각 3갈래)에서 각 가지의 갈래 수(2~4)와 문장 배정을 시드로 바꾼다. 같은 시드 → 같은 결과.
 * 삭제된(soft delete) 문장은 그대로 뒤에 붙여 보존한다. 원본 treeJSON 은 수정하지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeRelayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rng(seed) {   // mulberry32
    let a = (seed >>> 0) || 1;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(arr, rand) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function relayout(o) {
    const { treeJSON, Layout, CFG, Seeds } = o, rand = rng(o.seed), PL = o.plan || {};   // plan: { shuffle:false(원래 순서) , rootCap(SEED 아래 갈래 수), kidCap(각 문장의 갈래 수), maxDepth }
    try {
      const by = new Map(treeJSON.nodes.map((x) => [x.id, x])), rootOf = (n) => { let c = n; while (c && c.parentId) c = by.get(c.parentId); return c ? c.id : null; };
      const live = treeJSON.nodes.filter((n) => n.parentId && !n.deleted), deleted = treeJSON.nodes.filter((n) => n.parentId && n.deleted);
      const rootsOnly = Object.assign({}, treeJSON, { nodes: treeJSON.nodes.filter((n) => !n.parentId) });
      if (Number(o.seedSpacing) > 0) { const ids = rootsOnly.roots; rootsOnly.nodes = rootsOnly.nodes.map((n) => (ids.indexOf(n.id) >= 0 ? Object.assign({}, n, { dx: (ids.indexOf(n.id) - (ids.length - 1) / 2) * Number(o.seedSpacing) }) : n)); }   // SEED 간격(px)
      const tree = Layout.PlantTree.fromJSON(rootsOnly, { measure: o.measure, nodeMode: 'measured' });
      const obs = [], limit = Number(o.maxLengthPx) > 0 ? Number(o.maxLengthPx) : 0, ground = CFG.TRUNK_ABOVE_GROUND || 0;
      if (limit) obs.push({ x: 0, y: limit - ground, w: 200000, h: 20000 });   // 뿌리 길이 제한: 기준선에서 limit(px) 아래로는 문장이 들어가지 못하게 막는 넓은 장애물
      if (o.Floating && CFG.FLOATING_SEED_ART === 'stone' && CFG.ENABLE_FLOATING_SEEDS) {   // 돌(공중 씨앗)을 피한다 (화면이 쓰는 deterministic 돌 위치)
        const F = o.Floating, stones = CFG.FLOATING_STONES, ids = Seeds.SEEDS.map((x) => x.id), art = {}, m = CFG.FLOATING_SEED_OBSTACLE_MARGIN;
        Seeds.SEEDS.forEach((sd, i) => { const k = stones[i % stones.length]; art[sd.id] = k.crop[2] / k.crop[3]; });
        for (const c of F.visibleChunks(-4000, 4000, Object.assign({}, CFG, { FLOATING_SEED_BUFFER_PX: 0 }))) for (const q of F.placeChunk(c, CFG, ids, (id) => art[id], { rects: [] })) { const [hx, hy] = F.halfExtents(q.w, q.h, q.rot); obs.push({ x: q.x, y: q.y - hy - m, w: 2 * (hx + m), h: 2 * (hy + m) }); }
      }
      if (obs.length) tree.setFixedObstacles(obs);
      // 뿌리마다: 문장을 섞고, 가지 자리(slot)를 만든다. 각 자리의 갈래 수 = 2~4 (시드)
      const plan = treeJSON.roots.map((seedId) => {
        const own = live.filter((n) => rootOf(n) === seedId), items = PL.shuffle === false ? own.slice().sort((a, b) => a.seq - b.seq) : shuffle(own, rand), slots = [{ id: 'S', depth: 0, kids: 0, cap: PL.rootCap || 4 }], rows = [];
        items.forEach((n, i) => {
          const open = slots.filter((s) => s.kids < s.cap && s.depth < (PL.maxDepth || 3));
          const p = open[PL.shuffle === false ? 0 : Math.floor(rand() * Math.min(open.length, 3))] || slots.find((s) => s.kids < s.cap) || slots[0];   // 앞쪽(얕은) 자리 3곳 중 무작위 → 깊이가 한쪽으로 치우치지 않는다
          p.kids++; slots.push({ id: i, depth: p.depth + 1, kids: 0, cap: PL.kidCap || 2 + Math.floor(rand() * 3) });
          rows.push({ seedId, i, node: n, parent: p.id });
        });
        return rows;
      });
      // 다른 식물로 뻗는 문장 (개수 지정): 가지가 더 달리지 않는 말단 문장 중에서 무작위로 N개를 빼 두었다가, 나머지 배치가 끝난 뒤 이웃 식물 쪽으로 멀리 뻗는 가지로 마지막에 놓는다
      const crossN = Math.max(0, Math.floor(Number(o.crossCount) || 0)), held = [];
      if (crossN && treeJSON.roots.length > 1) {
        const leaves = []; plan.forEach((rows) => rows.forEach((r) => { if (r.i > 3 && !rows.some((q) => q.parent === r.i)) leaves.push(r); }));
        for (const r of shuffle(leaves, rand).slice(0, crossN)) { held.push(r); plan[treeJSON.roots.indexOf(r.seedId)] = plan[treeJSON.roots.indexOf(r.seedId)].filter((q) => q !== r); }
      }
      const idMap = new Map(), newToOld = new Map(), unresolved = [], maxLen = Math.max(0, ...plan.map((r) => r.length));
      const crossInfo = { requested: held.length, placed: 0, crossings: 0 };
      const placeHeld = () => {
        const cf = tree.cfg, savedRise = cf.MIN_RISE_RATIO; cf.MIN_RISE_RATIO = 0;   // 긴 가로 가지 허용 (이 단계에서만)
        const poly = (n) => { const bz = tree.branchBezier(n), pts = [[bz[0][0], bz[0][1]]]; for (const q of n.samples) pts.push([q.x, q.y]); pts.push([bz[3][0], bz[3][1]]); return pts; };
        const segX = (a, b, c, d) => { const f = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); const d1 = f(a, b, c), d2 = f(a, b, d), d3 = f(c, d, a), d4 = f(c, d, b); return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)) && d1 !== 0 && d2 !== 0 && d3 !== 0 && d4 !== 0; };
        const polyX = (A, B) => { for (let i = 0; i + 1 < A.length; i++) for (let j = 0; j + 1 < B.length; j++) if (segX(A[i], A[i + 1], B[j], B[j + 1])) return true; return false; };
        const isFirst = (n) => n.parentId && tree.roots.indexOf(n.parentId) >= 0, related = (a, b) => a.parentId === b.parentId || a.id === b.parentId || b.id === a.parentId;
        const seedXs = tree.roots.map((id) => tree.nodes.get(id).x);
        for (const r of held) {
          const home = r.seedId, me = tree.nodes.get(home).x, others = tree.roots.filter((q) => q !== home).sort((a, b) => Math.abs(tree.nodes.get(a).x - me) - Math.abs(tree.nodes.get(b).x - me)).slice(0, 2), nb = others[Math.floor(rand() * others.length)], target = tree.nodes.get(nb).x + (rand() - 0.5) * 500;
          const data = { text: r.node.text, name: r.node.name || '', locked: r.node.locked === true, authorType: r.node.authorType };
          // 부모 후보: 같은 SEED 의 문장 (SEED 바로 아래 첫 문장 가지는 보호 구간이라 새 가지는 항상 깊이 2 이상이고, 그 가지를 가로지르는 후보는 버린다)
          const parents = [...tree.nodes.values()].filter((n) => !n.deleted && n.parentId && tree.rootOf(n.id) === home && n.children.length < 5).sort((a, b) => Math.abs(a.x - target) - Math.abs(b.x - target));
          let done = false;
          for (const par of parents.slice(0, 16)) {
            const node = tree._newNode(par.id, data); par.children.push(node.id); node.dx = 0; node.level = 1; tree.recompute();
            const want = target - par.x; let best = null;
            for (let lv = 1; lv <= 14 && !best; lv += 0.5) {
              node.level = lv;
              for (let rr = 0; rr <= 1200 && !best; rr += 12) for (const sgn of (rr === 0 ? [1] : [1, -1])) {
                node.dx = want + sgn * rr; if (Math.abs(node.dx) > 2400 || tree._placementConflict(node)) continue;
                const P = poly(node); let x = 0, bad = false;
                for (const m of tree.nodes.values()) { if (m === node || m.deleted || !m.parentId || !m.samples || related(node, m)) continue; if (polyX(P, poly(m))) { if (isFirst(m)) { bad = true; break; } if (tree.rootOf(m.id) !== home) x++; } }
                if (!bad && x >= 1 && x <= 4) { best = { dx: node.dx, level: lv, x }; break; }
              }
            }
            if (best) { node.dx = best.dx; node.level = best.level; tree.recompute(); idMap.set(r.seedId + ':' + r.i, node.id); newToOld.set(node.id, r.node.id); crossInfo.placed++; crossInfo.crossings += best.x; done = true; break; }
            par.children.pop(); tree.nodes.delete(node.id); tree.recompute();
          }
          if (!done) unresolved.push(r.node.id);
        }
        cf.MIN_RISE_RATIO = savedRise;
      };
      for (let k = 0; k < maxLen; k++) for (const rows of plan) {   // 뿌리들을 번갈아 한 문장씩 (같은 공간에서 함께 자란다)
        const r = rows[k]; if (!r) continue;
        const pid = r.parent === 'S' ? r.seedId : idMap.get(r.seedId + ':' + r.parent);
        const data = { text: r.node.text, name: r.node.name || '', locked: r.node.locked === true, authorType: r.node.authorType };
        let res = tree.addChild(pid, data, { timeBudgetMs: 60000 });
        if (res.unresolved || !res.nodeId) {   // 자리가 없으면 같은 SEED 의 다른 부모 (얕은 것부터)
          const cands = [...tree.nodes.values()].filter((n) => !n.deleted && tree.rootOf(n.id) === r.seedId && n.id !== pid && n.children.length < 5)
            .map((n) => { let d = 0; for (let q = n; q.parentId; q = tree.nodes.get(q.parentId)) d++; return { id: n.id, d, c: n.children.length }; }).filter((c) => c.d < 4).sort((a, b) => a.d - b.d || a.c - b.c);
          for (const c of cands) { res = tree.addChild(c.id, data, { timeBudgetMs: 60000 }); if (!res.unresolved && res.nodeId) break; }
          if (!res.nodeId) { unresolved.push(r.node.id); continue; }
        }
        idMap.set(r.seedId + ':' + r.i, res.nodeId); newToOld.set(res.nodeId, r.node.id);
      }
      if (held.length) placeHeld();   // 나머지 배치가 끝난 뒤에 놓는다: 이때 만들어지는 교차만 세어 개수를 정확히 맞춘다
      if (unresolved.length) return { ok: false, error: '자리를 찾지 못한 문장이 ' + unresolved.length + '개 있습니다. 다른 시드로 다시 시도해 주세요.' };
      const out = tree.toJSON(), mapId = (id) => (newToOld.has(id) ? newToOld.get(id) : id);
      out.nodes = out.nodes.map((n) => Object.assign({}, n, { id: mapId(n.id), parentId: n.parentId ? mapId(n.parentId) : null }));
      for (const d of deleted) out.nodes.push(d);   // 삭제된 문장은 그대로 보존
      out.nextId = Math.max(out.nextId, treeJSON.nextId || 0); out.nextSeq = Math.max(out.nextSeq, treeJSON.nextSeq || 0);
      // 원본 문장 순서(seq)는 새 삽입 순서를 따른다 (id 는 그대로)
      const lengths = {}; for (const n of tree.nodes.values()) { if (n.deleted || !n.parentId) continue; const r = tree.rootOf(n.id), len = n.y + n.h + ground; if (!(len <= (lengths[r] || 0))) lengths[r] = len; }
      const longest = Math.max(0, ...Object.values(lengths));
      const report = { seed: o.seed, lengths, maxLength: Math.round(longest), limit, sentences: newToOld.size, cross: crossInfo, conflicts: tree.findConflicts().length, structural: tree.findStructuralViolations().length, bounds: tree.bounds() };
      { const fb = tree.fixedBoxes || []; let hit = 0; for (const n of tree.nodes.values()) { if (n.deleted || !n.parentId || !(n.w > 0)) continue; for (const f of fb) if (Math.abs(n.x - f.x) < (n.w + f.w) / 2 && n.y < f.y + f.h && f.y < n.y + n.h) hit++; } report.stoneOverlaps = hit; }
      if (limit && longest > limit) return { ok: false, error: '뿌리 길이 제한(' + limit + 'px)을 넘는 배치입니다 (가장 긴 뿌리 ' + Math.round(longest) + 'px). 다른 시드로 다시 시도해 주세요.', report };
      if (report.conflicts || report.structural) return { ok: false, error: '겹침 / 구조 위반이 있어 사용할 수 없는 배치입니다. 다른 시드로 다시 시도해 주세요.', report };
      return { ok: true, tree: out, report, preview: tree };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }

  /** 배치 지표: 폭 / 가장 긴 뿌리 / 얽힘 (끼어든 문장, 같은 식물 안 가지선 교차, 다른 식물과 가지선 교차). tree = 계산이 끝난 PlantTree. */
  function metrics(tree, groundPx) {
    const ns = [...tree.nodes.values()].filter((n) => !n.deleted && n.parentId), by = {}, ids = tree.roots, ground = groundPx || 0;
    for (const n of ns) (by[tree.rootOf(n.id)] = by[tree.rootOf(n.id)] || []).push(n);
    const lengths = {}; for (const n of ns) { const r = tree.rootOf(n.id), len = n.y + n.h + ground; if (!(len <= (lengths[r] || 0))) lengths[r] = len; }
    let interleaved = 0;
    for (const r of ids) for (const n of by[r] || []) for (const o of ids) {
      if (o === r) continue; const m = by[o] || [];
      if (m.some((k) => k.x < n.x && k.y < n.y + n.h && n.y < k.y + k.h) && m.some((k) => k.x > n.x && k.y < n.y + n.h && n.y < k.y + k.h)) { interleaved++; break; }
    }
    const segs = ns.map((n) => { const p = tree.nodes.get(n.parentId); return { r: tree.rootOf(n.id), s: [p.x, p.y + (p.parentId ? p.h : 0), n.x, n.y] }; });
    const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
    const X = (s, t) => { const A = [s[0], s[1]], B = [s[2], s[3]], C = [t[0], t[1]], D = [t[2], t[3]]; return ccw(A, C, D) !== ccw(B, C, D) && ccw(A, B, C) !== ccw(A, B, D); };
    let crossSame = 0, crossOther = 0;
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (X(segs[i].s, segs[j].s)) { if (segs[i].r === segs[j].r) crossSame++; else crossOther++; }
    const b = tree.bounds(), depths = Object.values(lengths);
    // 뿌리별 x 범위가 다른 뿌리 범위를 얼마나 넘는지 (침범한 식물 쌍 수)
    const rg = {}; for (const r of ids) { const a = by[r] || []; if (a.length) rg[r] = [Math.min(...a.map((n) => n.x - n.w / 2)), Math.max(...a.map((n) => n.x + n.w / 2))]; }
    let overlapPairs = 0; const rs = Object.keys(rg); for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (Math.min(rg[rs[i]][1], rg[rs[j]][1]) - Math.max(rg[rs[i]][0], rg[rs[j]][0]) > 0) overlapPairs++;
    let longest = 0; for (const n of ns) { const p = tree.nodes.get(n.parentId); longest = Math.max(longest, Math.abs(n.x - p.x)); }
    return { width: Math.round(b.maxX - b.minX), maxLength: Math.round(Math.max(0, ...depths)), lengths, interleaved, crossSame, crossOther, overlapPairs, longestRun: Math.round(longest), score: interleaved + crossSame + crossOther };
  }

  return { relayout, metrics, rng, shuffle };
});
