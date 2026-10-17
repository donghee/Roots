/*
 * 테스트 fixture: TEST_SENTENCES(4 TREE × 25) 로 tree state 를 "solver 없이" 구성한다. 개발용 (관련 문장 선택기 평가).
 *
 *  - insertion solver (repair / ForestSolver) 를 실행하지 않는다. addChild 를 쓰지 않고, node 를 만들어 부모에 이어 붙인 뒤
 *    결정적인 tidy-tree 공식으로 dx / level 을 "직접" 정한다:
 *      · 잎은 왼쪽→오른쪽 슬롯(= 가장 넓은 box + 여백) 에 차례로 놓고, 부모는 자식들의 가운데 위에 놓는다 (node.dx = 부모 기준 상대 x).
 *      · level = max(깊이별 기본 level, 가지 기울기 하한(MIN_RISE_RATIO)을 만족하는 최소 level).
 *      · TREE 들은 SEED 를 왼쪽→오른쪽으로 나란히 두고, 서로의 폭 + 간격만큼 떨어뜨린다.
 *  - 만들어진 상태는 findConflicts / findStructuralViolations 로 검증하고, 걸리면 슬롯 배율/기본 level 을 키워 다시 만든다 (실측 폰트 폭에 맞추기 위함).
 *  - node 에는 text 만 넣는다. theme 은 별도 map(themeById) 으로만 돌려주며 연관성 알고리즘은 읽지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./layout.js'), require('./seeds.js'), require('./test-sentences.js'));
  else root.PlantTreeTestFixture = factory(root.PlantTreeLayout, root.PlantTreeSeeds, root.PlantTreeTestSentences);
})(typeof self !== 'undefined' ? self : this, function (Layout, Seeds, Sentences) {
  'use strict';

  /**
   * TREE 하나(25문장)의 모양. 값 = 부모 문장 index (-1 = SEED). 부모 index < 자식 index.
   * SEED 아래 5가지, 최대 깊이 4, 분기 1~3. (sentence i 는 TEST_SENTENCES 배열 순서대로 i 번째 자리에 놓인다.)
   */
  const SHAPE = [-1, -1, -1, -1, -1,                 // 0..4   depth 1 (SEED 의 자식 5)
                 0, 0, 0, 1, 1, 2, 2, 2, 3, 4, 4,   // 5..15  depth 2
                 5, 5, 6, 8, 8, 10, 11, 14,         // 16..23 depth 3
                 16];                               // 24     depth 4

  function layoutTree(tree, rootId, ids, slotScale, baseLevels) {
    const c = tree.cfg, nodes = ids.map((id) => tree.nodes.get(id)), root = tree.nodes.get(rootId);
    const maxW = Math.max(...nodes.map((n) => n.w));
    const slot = (maxW + c.BOX_CLEARANCE) * slotScale;
    let leaf = 0; const ax = new Map();                        // 상대 절대 x (이 TREE 의 SEED 기준)
    const place = (n) => {
      if (!n.children.length) { ax.set(n.id, leaf++ * slot); return; }
      for (const cid of n.children) place(tree.nodes.get(cid));
      const xs = n.children.map((cid) => ax.get(cid));
      ax.set(n.id, (Math.min(...xs) + Math.max(...xs)) / 2);
    };
    place(root);
    const center = ax.get(root.id);
    const depth = (n) => { let d = 0; for (let p = n; p.parentId && p.id !== rootId; p = tree.nodes.get(p.parentId)) d++; return d; };   // rootId(SEED 또는 intro) 기준 깊이
    let minX = Infinity, maxX = -Infinity;
    for (const n of nodes) {
      const x = ax.get(n.id) - center;                        // SEED 기준 x
      minX = Math.min(minX, x - n.w / 2); maxX = Math.max(maxX, x + n.w / 2);
      if (n.id === root.id) continue;
      const p = tree.nodes.get(n.parentId), dx = Math.round(x - (ax.get(p.id) - center));
      n.dx = dx;
      n.level = Math.max(baseLevels[Math.min(depth(n), baseLevels.length) - 1], Math.ceil(Math.abs(dx) * c.MIN_RISE_RATIO / c.LEVEL_STEP) + 1);
    }
    return { minX, maxX };
  }

  /**
   * @param o { PlantTree?, measure?, nodeMode?, config?, solver?, intros?, introTexts? }
   *  o.intros = true 면 처음부터 SEED root + intro node 를 만들고(text 는 o.introTexts[seedId], 없으면 INITIAL_INTRO_TEXT; 빈 문자열도 node 는 만든다), 문장 25개는 intro 아래에 놓는다.
   * @returns { tree, themeById:{nodeId→theme}, textBySeed, stats:{ total, perTree:{seedId→n}, depth, maxBranch, ms, attempts, conflicts, structural } }
   */
  function buildFixture(o) {
    o = o || {};
    const PlantTree = o.PlantTree || Layout.PlantTree, now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t0 = now();
    const data = Sentences.TEST_SENTENCES;
    let last = null;
    for (let attempt = 0; attempt < 14; attempt++) {
      const slotScale = 1 + 0.12 * attempt, baseLevels = [2 + (attempt >> 1), 2 + (attempt >> 1), 2 + (attempt >> 1), 2 + (attempt >> 1)];
      const tree = new PlantTree({ nodeMode: o.nodeMode, measure: o.measure, solver: o.solver, config: o.config, seeds: o.intros ? Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: Seeds.introId(s.id), text: (o.introTexts && typeof o.introTexts[s.id] === 'string') ? o.introTexts[s.id] : (Seeds.INITIAL_INTRO_TEXT[s.id] || '') } })) : Seeds.SEEDS });
      const themeById = {}, treeIds = {};
      for (const s of Seeds.SEEDS) {
        const list = data[s.id] || [], ids = [o.intros ? Seeds.introId(s.id) : s.id];   // ids[0] = 문장이 매달리는 최상위(intro 또는 SEED)   // fixture 문장이 아직 없는 SEED (양미역취 / 털물참새피)는 SEED 만
        list.forEach((d, i) => {
          const pid = SHAPE[i] < 0 ? ids[0] : ids[SHAPE[i] + 1];
          const n = tree._newNode(pid, { text: d.text });     // solver 없이 직접 생성
          tree.nodes.get(pid).children.push(n.id);
          ids.push(n.id); themeById[n.id] = d.theme;
        });
        treeIds[s.id] = ids;
      }
      // TREE 별 상대 배치 → SEED 를 폭만큼 떨어뜨려 나란히
      const gap = tree.cfg.NODE_WIDTH * 2;
      let cursor = 0;
      for (const s of Seeds.SEEDS) {
        const ext = layoutTree(tree, treeIds[s.id][0], treeIds[s.id], slotScale, baseLevels);
        tree.nodes.get(s.id).dx = Math.round(cursor - ext.minX); cursor = Math.round(cursor - ext.minX) + ext.maxX + gap;
      }
      tree.recompute();
      const conflicts = tree.findConflicts().length, structural = tree.findStructuralViolations().length;
      last = { tree, themeById, attempt, conflicts, structural };
      if (!conflicts && !structural) break;
    }
    const tree = last.tree;
    const depthOf = (n) => { let d = 0; for (let p = n; p.parentId; p = tree.nodes.get(p.parentId)) d++; return d; };
    const perTree = {}, perTreeDepth = {}, perTreeBranch = {};
    for (const n of tree.nodes.values()) {
      const r = tree.rootOf(n.id); if (n.id === r || Seeds.isIntroId(n.id)) continue;   // intro 는 문장 수에 넣지 않는다
      perTree[r] = (perTree[r] || 0) + 1; perTreeDepth[r] = Math.max(perTreeDepth[r] || 0, depthOf(n));
      perTreeBranch[r] = Math.max(perTreeBranch[r] || 0, n.children.length);
    }
    for (const r of tree.roots) if (!o.intros) perTreeBranch[r] = Math.max(perTreeBranch[r], tree.nodes.get(r).children.length);
    return { tree, themeById: last.themeById, stats: { total: Object.values(perTree).reduce((a, b) => a + b, 0), perTree, depth: perTreeDepth, maxBranch: perTreeBranch,
      ms: now() - t0, attempts: last.attempt + 1, conflicts: last.conflicts, structural: last.structural } };
  }

  return { buildFixture, SHAPE };
});
