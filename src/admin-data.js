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
  function treeFromJSON(json, search, measure) {   // measure: participant 와 같은 canvas 측정 함수 (수정 / 추가 시 box 크기를 같게 만든다). 생략하면 근사 측정
    const k = storageKey(search);
    try { return json ? PlantTree.fromJSON(json, { nodeMode: k.mode, solver: k.solver, measure }) : null; } catch (e) { return null; }
  }

  /** 참여자 문장 행 목록 (SEED 제외, 생성 순서 seq 오름차순). */
  function sentenceRows(tree) {
    if (!tree) return [];
    const rows = [];
    for (const n of tree.nodes.values()) {
      if (n.parentId === null) continue;
      const seedId = tree.rootOf(n.id), seed = tree.nodes.get(seedId);
      rows.push({ id: n.id, intro: Seeds.isIntroId(n.id), seq: n.seq, text: n.text, displayName: n.name || '', seedId, seedName: (Seeds.byId[seedId] && Seeds.byId[seedId].name) || (seed && seed.name) || seedId, deleted: n.deleted === true });
    }
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /** 상태 요약. 문장 수 = 실제 participant 문장 (SEED 와 첫 문장 intro 제외, soft-deleted 도 포함한 전체). */
  function summarize(allRows, prints) {
    const rows = allRows.filter((r) => !r.intro);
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
    if (Seeds.isIntroId(id)) return { ok: false, reason: 'intro' };   // 첫 문장은 전시 구조상 반드시 존재한다 (수정만 가능)
    const res = tree.deleteNode(id);
    return !res || res.ok === false ? { ok: false, reason: (res && res.reason) || 'failed' } : { ok: true };
  }

  /** 관리자 수정 — 기존 PlantTree.editNode (repair 모드: geometry frozen) 를 그대로 쓴다. 실패하면 tree 는 rollback 되어 있다. 저장은 호출한 쪽. → { ok, reason? } */
  function editSentence(tree, id, { text, name }) {
    const n = tree && tree.nodes.get(id);
    if (!n) return { ok: false, reason: 'not-found' };
    if (n.parentId === null) return { ok: false, reason: 'seed' };
    if (n.deleted) return { ok: false, reason: 'deleted' };
    const t = String(text || '').trim();
    if (!t) return { ok: false, reason: 'empty' };
    const r = tree.editNode(id, { text: t, name: String(name || '').trim() });
    return r.editConflict ? { ok: false, reason: r.reason || 'edit-conflict' } : { ok: true };
  }

  /** 관리자 새 문장 추가 — participant 와 같은 PlantTree.addChild (measurement / solver / repair / ForestSolver / collision 정책). 좌표는 직접 만들지 않는다.
   *  배치 실패(unresolved)면 addChild 가 atomic rollback 하므로 tree 는 그대로다. → { ok, nodeId? , reason? } */
  function addSentence(tree, parentId, { text, name }) {
    const p = tree && tree.nodes.get(parentId);
    if (!p) return { ok: false, reason: 'not-found' };
    if (p.deleted) return { ok: false, reason: 'deleted' };
    const t = String(text || '').trim();
    if (!t) return { ok: false, reason: 'empty' };
    const r = tree.addChild(parentId, { text: t, name: String(name || '').trim() });
    return r.unresolved ? { ok: false, reason: r.timedOut ? 'timeout' : 'no-space' } : { ok: true, nodeId: r.node.id };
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

  const DELETE_MESSAGES = { 'has-children': '하위 문장이 있는 문장은 삭제할 수 없습니다.', seed: 'SEED 는 삭제할 수 없습니다.', intro: '첫 문장은 삭제할 수 없습니다. 수정만 할 수 있습니다.', 'already-deleted': '이미 삭제된 문장입니다.', 'not-found': '문장을 찾을 수 없습니다.', conflict: '다른 화면에서 먼저 변경되어 최신 상태로 갱신했습니다. 다시 시도해 주세요.' };
  const EDIT_MESSAGES = { seed: 'SEED 는 수정할 수 없습니다.', deleted: '삭제된 문장입니다.', empty: '문장을 입력해 주세요.', 'not-found': '문장을 찾을 수 없습니다.', 'height-changed': '수정한 문장이 차지하는 높이가 달라져 하위 문장 배치가 바뀌므로 저장할 수 없습니다. 기존 문장은 그대로입니다.', collision: '수정한 문장이 현재 공간에 들어가지 않아 저장할 수 없습니다. 기존 문장은 그대로입니다.', 'no-space': '새 문장을 놓을 공간이 없습니다. TREE 는 그대로입니다.', timeout: '배치 시간이 초과되었습니다. TREE 는 그대로입니다.', 'save-failed': '서버에 저장하지 못했습니다. 최신 서버 상태로 다시 불러왔습니다.', unauthorized: '관리자 token 이 없거나 올바르지 않습니다. setup.html 에서 admin token 을 확인해 주세요. TREE 는 그대로입니다.', forbidden: '이 token 은 관리자 권한이 없습니다. TREE 는 그대로입니다.' };

  return { storageKey, treeFromJSON, sentenceRows, summarize, filterRows, deleteSentence, editSentence, addSentence, sortPrints, filterPrints, fetchPrints, DELETE_MESSAGES, EDIT_MESSAGES };
});
