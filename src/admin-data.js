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

  /** 문장 행 목록 (SEED 제외, 생성 순서 seq 오름차순). locked: 삭제 / 초기화 보호, authorType: 서버가 찍은 작성자 유형 ('admin' | 'participant' | '' = 기록 없음) */
  function sentenceRows(tree) {
    if (!tree) return [];
    const rows = [];
    for (const n of tree.nodes.values()) {
      if (n.parentId === null) continue;
      const seedId = tree.rootOf(n.id), seed = tree.nodes.get(seedId);
      rows.push({ id: n.id, seq: n.seq, text: n.text, displayName: n.name || '', seedId, seedName: (Seeds.byId[seedId] && Seeds.byId[seedId].name) || (seed && seed.name) || seedId, deleted: n.deleted === true, locked: n.locked === true, authorType: n.authorType || '' });
    }
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /** 상태 요약. 문장 수 = 모든 문장 (soft-deleted 포함한 전체). locked = 활성이면서 잠긴 문장. */
  function summarize(rows, prints) {
    const perSeed = Seeds.SEEDS.map((s) => ({ seedId: s.id, name: s.name, count: rows.filter((r) => r.seedId === s.id).length }));
    return { total: rows.length, perSeed, deleted: rows.filter((r) => r.deleted).length, locked: rows.filter((r) => r.locked && !r.deleted).length, prints: (prints || []).length };
  }

  /** 문장 필터: seedId('all' 또는 id), includeDeleted, 검색어(text / displayName, 대소문자 무시), lock('all' | 'locked' | 'unlocked'), author('all' | 'admin' | 'participant'). */
  function filterRows(rows, { seedId = 'all', includeDeleted = false, query = '', lock = 'all', author = 'all' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    return rows.filter((r) => (seedId === 'all' || r.seedId === seedId) && (includeDeleted || !r.deleted)
      && (lock === 'all' || (lock === 'locked') === r.locked) && (author === 'all' || r.authorType === author)
      && (!q || r.text.toLowerCase().includes(q) || r.displayName.toLowerCase().includes(q)));
  }

  /** 기존 정책 그대로 삭제 (PlantTree.deleteNode: soft delete). 잠긴 문장은 삭제할 수 없다. 저장은 호출한 쪽(repository)이 한다. → { ok, reason? } */
  function deleteSentence(tree, id) {
    if (!tree || !tree.nodes.get(id)) return { ok: false, reason: 'not-found' };
    const res = tree.deleteNode(id);
    return !res || res.ok === false ? { ok: false, reason: (res && res.reason) || 'failed' } : { ok: true };
  }

  /** 관리자 수정 — 기존 PlantTree.editNode (repair 모드: geometry frozen) 를 그대로 쓴다. 잠긴 문장도 수정할 수 있다. 실패하면 tree 는 rollback 되어 있다. 저장은 호출한 쪽. → { ok, reason? } */
  function editSentence(tree, id, { text, name }) {
    const n = tree && tree.nodes.get(id);
    if (!n) return { ok: false, reason: 'not-found' };
    if (n.parentId === null) return { ok: false, reason: 'seed' };
    if (n.deleted) return { ok: false, reason: 'deleted' };
    const t = String(text || '').trim();
    if (!t) return { ok: false, reason: 'empty' };
    const r = tree.editNode(id, { text: t, name: String(name || '').trim() }, { reflow: true });   // 현재 자리에 안 들어가면 영향받는 문장만 최소 이동
    return r.editConflict ? { ok: false, reason: r.reason || 'edit-conflict' } : { ok: true, reflowed: !!r.reflowed, moved: r.moved || 0 };
  }

  // ── 새 문장 (관리자 작성) ───────────────────────────────────────────
  /** 자동 부모 선택 규칙 (배치 알고리즘과 분리: 이 함수만 바꾸면 규칙이 바뀐다). 선택한 SEED 의 TREE 안에서 살아 있는 노드를 '붙이기 좋은 순서'로 돌려준다.
   *  기준: 자식 수가 적고(한 부모에 몰리지 않게, MAX_CHILDREN 이상은 뒤로) → 얕고(가로로 먼저 퍼지게) → 오래된 순. SEED 자신은 자식이 적을 때만 앞쪽에 온다. → [nodeId…] */
  const MAX_CHILDREN = 3;
  function rankParents(tree, seedId) {
    const root = tree && tree.nodes.get(seedId);
    if (!root || root.parentId !== null) return [];
    const out = [], walk = (n, depth) => {
      if (n.deleted) return;
      const kids = tree.activeChildren(n);
      out.push({ id: n.id, depth, kids: kids.length, seq: n.seq || 0 });
      for (const c of kids) walk(c, depth + 1);
    };
    walk(root, 0);
    const over = (x) => x.kids >= MAX_CHILDREN ? 1 : 0;
    return out.sort((a, b) => over(a) - over(b) || (over(a) ? a.kids - b.kids : 0) || a.depth - b.depth || a.kids - b.kids || a.seq - b.seq).map((x) => x.id);
  }

  /** 선택한 SEED(seedId) 에 새 문장을 자동 연결 · 배치한다. 부모는 rankParents 순서로 시도하고, 배치(addChild)가 실패하면 tree 는 그 시도 이전 상태로 돌아가므로 다음 후보로 넘어간다.
   *  실패하면 tree 는 호출 전과 같다. 저장은 호출한 쪽. → { ok, nodeId? , parentId?, reason? } */
  const MAX_PARENT_TRIES = 6;
  function addSentence(tree, seedId, text) {
    const t = String(text || '').trim();
    if (!tree || !tree.nodes.get(seedId) || tree.nodes.get(seedId).parentId !== null) return { ok: false, reason: 'no-seed' };
    if (!t) return { ok: false, reason: 'empty' };
    if (!Layout.plainText(t)) return { ok: false, reason: 'empty' };
    const cands = rankParents(tree, seedId).slice(0, MAX_PARENT_TRIES);
    for (const pid of cands) {
      const r = tree.addChild(pid, { text: t, name: '' });
      if (r && !r.unresolved && r.nodeId) return { ok: true, nodeId: r.nodeId, parentId: pid };
    }
    return { ok: false, reason: 'no-space' };
  }

  /** 잠금 / 해제. 잠금은 삭제 · 초기화로부터의 보호일 뿐이다 (text / dx / level 은 건드리지 않는다). SEED 와 soft-deleted 문장은 대상이 아니다. 저장은 호출한 쪽. → { ok, reason? } */
  function setLocked(tree, id, locked) {
    const n = tree && tree.nodes.get(id);
    if (!n) return { ok: false, reason: 'not-found' };
    if (n.parentId === null) return { ok: false, reason: 'seed' };
    if (n.deleted) return { ok: false, reason: 'deleted' };
    n.locked = locked === true;
    return { ok: true };
  }
  /** 모든 활성 문장(검색 / 필터 / SEED 소속과 무관)을 한 번에 잠그거나 푼다. 이미 그 상태인 문장은 그대로 둔다. 저장은 호출한 쪽(한 번의 PUT). → { count } 바뀐 문장 수 */
  function setAllLocked(tree, locked) {
    let count = 0;
    for (const n of tree.nodes.values()) if (n.parentId !== null && !n.deleted && (n.locked === true) !== locked) { n.locked = locked; count++; }
    return { count };
  }
  /** setAllLocked 가 바꿀 문장 수 (확인창용, 변경 없음) */
  function countLockChange(tree, locked) {
    let count = 0;
    for (const n of tree.nodes.values()) if (n.parentId !== null && !n.deleted && (n.locked === true) !== locked) count++;
    return count;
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

  const DELETE_MESSAGES = { 'has-children': '하위 문장이 있는 문장은 삭제할 수 없습니다.', seed: 'SEED 는 삭제할 수 없습니다.', locked: '잠긴 문장은 삭제할 수 없습니다. 잠금을 해제한 뒤 삭제하세요.', 'already-deleted': '이미 삭제된 문장입니다.', 'not-found': '문장을 찾을 수 없습니다.', conflict: '다른 화면에서 먼저 변경되어 최신 상태로 갱신했습니다. 다시 시도해 주세요.' };
  const EDIT_MESSAGES = { seed: 'SEED 는 수정할 수 없습니다.', deleted: '삭제된 문장입니다.', empty: '문장을 입력해 주세요.', 'no-seed': '카테고리를 선택해 주세요.', 'no-space': '이 카테고리에 새 문장이 들어갈 자리를 찾지 못했습니다. 기존 문장은 그대로입니다.', 'not-found': '문장을 찾을 수 없습니다.', 'height-changed': '줄 수가 바뀌면서 하위 문장이 아래로 밀려 다른 문장이나 연결선과 겹치게 되어 저장할 수 없습니다. 줄 수를 줄이거나 `|` 위치를 바꿔 보세요. 기존 문장은 그대로입니다.', collision: '수정한 문장이 현재 공간에 들어가지 않아 저장할 수 없습니다. 기존 문장은 그대로입니다.', 'reflow-failed': '주변 문장을 옮겨 봐도 수정한 문장이 들어갈 자리를 찾지 못했습니다. 문장을 줄이거나 `|` 위치를 바꿔 보세요. 기존 문장은 그대로입니다.', 'time-budget': '자리를 찾는 데 시간이 너무 오래 걸려 중단했습니다. 문장을 줄여 다시 시도해 주세요. 기존 문장은 그대로입니다.', 'save-failed': '서버에 저장하지 못했습니다. 최신 서버 상태로 다시 불러왔습니다.', unauthorized: '관리자 token 이 없거나 올바르지 않습니다. setup.html 에서 admin token 을 확인해 주세요. TREE 는 그대로입니다.', forbidden: '이 token 은 관리자 권한이 없습니다. TREE 는 그대로입니다.' };

  return { storageKey, treeFromJSON, sentenceRows, summarize, filterRows, deleteSentence, setLocked, setAllLocked, countLockChange, editSentence, rankParents, addSentence, sortPrints, filterPrints, fetchPrints, DELETE_MESSAGES, EDIT_MESSAGES };
});
