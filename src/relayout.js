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
      const idMap = new Map(), newToOld = new Map(), unresolved = [], maxLen = Math.max(0, ...plan.map((r) => r.length));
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
      if (unresolved.length) return { ok: false, error: '자리를 찾지 못한 문장이 ' + unresolved.length + '개 있습니다. 다른 시드로 다시 시도해 주세요.' };
      const out = tree.toJSON(), mapId = (id) => (newToOld.has(id) ? newToOld.get(id) : id);
      out.nodes = out.nodes.map((n) => Object.assign({}, n, { id: mapId(n.id), parentId: n.parentId ? mapId(n.parentId) : null }));
      for (const d of deleted) out.nodes.push(d);   // 삭제된 문장은 그대로 보존
      out.nextId = Math.max(out.nextId, treeJSON.nextId || 0); out.nextSeq = Math.max(out.nextSeq, treeJSON.nextSeq || 0);
      // 원본 문장 순서(seq)는 새 삽입 순서를 따른다 (id 는 그대로)
      const lengths = {}; for (const n of tree.nodes.values()) { if (n.deleted || !n.parentId) continue; const r = tree.rootOf(n.id), len = n.y + n.h + ground; if (!(len <= (lengths[r] || 0))) lengths[r] = len; }
      const longest = Math.max(0, ...Object.values(lengths));
      const report = { seed: o.seed, lengths, maxLength: Math.round(longest), limit, sentences: newToOld.size, conflicts: tree.findConflicts().length, structural: tree.findStructuralViolations().length, bounds: tree.bounds() };
      { const fb = tree.fixedBoxes || []; let hit = 0; for (const n of tree.nodes.values()) { if (n.deleted || !n.parentId || !(n.w > 0)) continue; for (const f of fb) if (Math.abs(n.x - f.x) < (n.w + f.w) / 2 && n.y < f.y + f.h && f.y < n.y + n.h) hit++; } report.stoneOverlaps = hit; }
      if (limit && longest > limit) return { ok: false, error: '뿌리 길이 제한(' + limit + 'px)을 넘는 배치입니다 (가장 긴 뿌리 ' + Math.round(longest) + 'px). 다른 시드로 다시 시도해 주세요.', report };
      if (report.conflicts || report.structural) return { ok: false, error: '겹침 / 구조 위반이 있어 사용할 수 없는 배치입니다. 다른 시드로 다시 시도해 주세요.', report };
      return { ok: true, tree: out, report, preview: tree };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }

  return { relayout, rng, shuffle };
});
