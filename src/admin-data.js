/*
 * 관리자 화면용 데이터 계층 (순수 함수 + 얇은 localStorage/fetch 어댑터). DOM 과 무관하다.
 *  - TREE 데이터는 participant 화면과 같은 서버 상태(GET/PUT /api/tree)를 쓴다. localStorage key 규칙(app.js 의 STORAGE_KEY 와 동일)은 fallback 용.
 *  - 삭제는 PlantTree.deleteNode (soft delete 정책) 를 그대로 재사용한다. 관리자용 별도 규칙 없음.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'), require('./layout.js'), require('./seeds.js'));
  else root.PlantTreeAdminData = factory(root.PlantTreeConfig, root.PlantTreeLayout, root.PlantTreeSeeds);
})(typeof self !== 'undefined' ? self : this, function (CFG, Layout, Seeds) {
  'use strict';
  const { PlantTree } = Layout;

  /** app.js 의 STORAGE_KEY 와 같은 규칙 (기본: measured / repair / config 의 NODE_FONT). */
  function storageKey(search) {
    const q = new URLSearchParams(search || '');
    const mode = ['fixed', 'measured'].includes(q.get('nodeSize')) ? q.get('nodeSize') : 'measured';
    const solver = ['legacy', 'repair'].includes(q.get('solver')) ? q.get('solver') : CFG.INSERT_SOLVER;
    const font = CFG.NODE_FONT_STACKS[q.get('font')] ? q.get('font') : CFG.NODE_FONT;
    return { isDefault: mode === 'measured' && solver === CFG.INSERT_SOLVER && font === CFG.NODE_FONT, key: CFG.STORAGE_KEY + ':' + mode + (solver === 'legacy' ? ':legacy' : '') + (font === 'sans' ? '' : ':' + font), mode, solver };
  }

  /** TREE JSON → PlantTree (없거나 깨졌으면 null). 읽기/저장은 TreeRepository (서버 우선, localStorage fallback) 가 맡는다. */
  function treeFromJSON(json, search) {
    const k = storageKey(search);
    try { return json ? PlantTree.fromJSON(json, { nodeMode: k.mode, solver: k.solver }) : null; } catch (e) { return null; }
  }

  /** 참여자 문장 행 목록 (SEED 제외, 생성 순서 seq 오름차순). */
  function sentenceRows(tree) {
    if (!tree) return [];
    const rows = [];
    for (const n of tree.nodes.values()) {
      if (n.parentId === null) continue;
      const seedId = tree.rootOf(n.id), seed = tree.nodes.get(seedId);
      rows.push({ id: n.id, seq: n.seq, text: n.text, displayName: n.name || '', seedId, seedName: (Seeds.byId[seedId] && Seeds.byId[seedId].name) || (seed && seed.name) || seedId, deleted: n.deleted === true });
    }
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /** 상태 요약. 문장 수 = 실제 participant 문장 (SEED 제외, soft-deleted 도 포함한 전체). */
  function summarize(rows, prints) {
    const perSeed = Seeds.SEEDS.map((s) => ({ seedId: s.id, name: s.name, count: rows.filter((r) => r.seedId === s.id).length }));
    return { total: rows.length, perSeed, deleted: rows.filter((r) => r.deleted).length, prints: (prints || []).length };
  }

  /** 문장 필터: seedId('all' 또는 id), includeDeleted, 검색어(text / displayName, 대소문자 무시). */
  function filterRows(rows, { seedId = 'all', includeDeleted = false, query = '' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    return rows.filter((r) => (seedId === 'all' || r.seedId === seedId) && (includeDeleted || !r.deleted)
      && (!q || r.text.toLowerCase().includes(q) || r.displayName.toLowerCase().includes(q)));
  }

  /** 기존 정책 그대로 삭제 (PlantTree.deleteNode). 저장은 호출한 쪽(repository)이 한다. → { ok, reason? } */
  function deleteSentence(tree, id) {
    if (!tree || !tree.nodes.get(id)) return { ok: false, reason: 'not-found' };
    const res = tree.deleteNode(id);
    return !res || res.ok === false ? { ok: false, reason: (res && res.reason) || 'failed' } : { ok: true };
  }

  /** 출력 기록: 최신순(createdAt 내림차순), seedId 필터. */
  function sortPrints(list) { return list.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }
  function filterPrints(list, seedId) { return seedId && seedId !== 'all' ? list.filter((p) => p.seedId === seedId) : list; }

  async function fetchPrints(fetchFn) {
    const r = await (fetchFn || fetch)('/api/prints', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return Array.isArray(j.prints) ? j.prints : [];
  }

  const DELETE_MESSAGES = { 'has-children': '하위 문장이 있는 문장은 삭제할 수 없습니다.', seed: 'SEED 는 삭제할 수 없습니다.', 'already-deleted': '이미 삭제된 문장입니다.', 'not-found': '문장을 찾을 수 없습니다.', conflict: '다른 화면에서 먼저 변경되어 최신 상태로 갱신했습니다. 다시 시도해 주세요.' };

  return { storageKey, treeFromJSON, sentenceRows, summarize, filterRows, deleteSentence, sortPrints, filterPrints, fetchPrints, DELETE_MESSAGES };
});
