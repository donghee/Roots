// node test/seeds.test.js — SEED 4개 / TREE 4개 (하나의 canvas 공유), cross-tree collision, SEED 정보 drawer
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const { createSeedDrawer } = require('../src/seed-drawer.js');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const IDS = Seeds.SEEDS.map((s) => s.id), NAMES = ['뿌리 내릴 수 없는 땅의 힘', '위와 아래의 경계가 없는 땅', '땅의 구멍, 지하의 숨통', '바다도 땅도 아닌 장소에서', '떠나는 존재-요청하는 존재-살아내는 존재'];
const SENTENCES = Seeds.SEEDS.map((s) => s.name);   // intro 없이 만든 SEED root 는 name 을 text 로 쓴다
const mk = (mode, config) => new PlantTree({ nodeMode: mode || 'measured', seeds: Seeds.SEEDS, config });
const xy = (t, filter) => JSON.stringify([...t.nodes.values()].filter((n) => !filter || filter(n)).sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.x, n.y, n.dx, n.level]));
const rnd = (seed) => { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const TEXTS = ['짧은', '비가 온다', '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.', '씨앗', '그 씨앗은 비를 기다리며 조용히 자라나기 시작했어요.'];

// 서로 다른 TREE 의 box overlap / branch-node 관통을 독립적으로 다시 검사한다 (solver 의 findConflicts 와 별개 구현)
function crossTreeViolations(t) {
  const out = []; const live = t.solid;
  for (const a of live) for (const b of live) {
    if (a.id >= b.id || t.rootOf(a.id) === t.rootOf(b.id)) continue;
    if (t._boxesOverlap(a, b)) out.push(['box', a.id, b.id]);
  }
  for (const n of live) { if (!n.samples) continue; for (const b of live) {
    if (t.rootOf(b.id) === t.rootOf(n.id)) continue;
    if (t._branchHits(n, b)) out.push(['branch-node', n.id, b.id]);
  } }
  return out;
}
// 서로 다른 TREE 의 branch-branch 교차 (샘플 polyline 의 선분 교차)
function branchCrossings(t) {
  const segs = []; for (const n of t.solid) if (n.samples) { const pts = [{ x: t.nodes.get(n.parentId).x, y: t.nodes.get(n.parentId).top }, ...n.samples, { x: n.x, y: n.y }]; for (let i = 0; i + 1 < pts.length; i++) segs.push({ r: t.rootOf(n.id), id: n.id, a: pts[i], b: pts[i + 1] }); }
  const ccw = (p, q, r) => (r.y - p.y) * (q.x - p.x) - (q.y - p.y) * (r.x - p.x);
  const inter = (s, u) => { const d1 = ccw(s.a, s.b, u.a), d2 = ccw(s.a, s.b, u.b), d3 = ccw(u.a, u.b, s.a), d4 = ccw(u.a, u.b, s.b); return d1 * d2 < 0 && d3 * d4 < 0; };
  const found = new Set();
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (segs[i].r !== segs[j].r && segs[i].id !== segs[j].id && inter(segs[i], segs[j])) found.add(segs[i].id + '×' + segs[j].id);
  return found.size;
}
function grow(t, steps, seed, only) {
  const r = rnd(seed); let unresolved = 0, ok = 0;
  for (let i = 0; i < steps; i++) {
    const live = [...t.nodes.values()].filter((n) => !n.deleted && (!only || only.includes(t.rootOf(n.id))));
    const res = t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[Math.floor(r() * TEXTS.length)] });
    if (res.unresolved) unresolved++; else ok++;
    assert.strictEqual(t.findConflicts().length, 0, 'step ' + i);
  }
  return { unresolved, ok };
}

for (const mode of ['fixed', 'measured']) {
  console.log('--- ' + mode);
  test('A. reset(초기 상태) 후 SEED 정확히 5개 (' + mode + ')', () => { const t = mk(mode); assert.strictEqual(t.roots.length, 5); assert.deepStrictEqual(t.roots, IDS); assert.ok(t.roots.every((id) => t.nodes.get(id).parentId === null && !t.nodes.get(id).deleted)); assert.strictEqual(t.nodes.size, 5); });
  test('B. SEED 이름 (' + mode + ')', () => { const t = mk(mode); assert.deepStrictEqual(t.roots.map((id) => t.nodes.get(id).name), NAMES); assert.deepStrictEqual(t.roots.map((id) => t.nodes.get(id).text), SENTENCES);  assert.deepStrictEqual(Seeds.SEEDS.map((s) => s.name), NAMES); });
  test('C. 각 SEED 삭제 불가, SEED 편집도 불가 (' + mode + ')', () => {
    const t = mk(mode); const before = xy(t);
    for (const id of IDS) { const r = t.deleteNode(id); assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'seed'); const e = t.editNode(id, { text: '바꿈' }); assert.strictEqual(e.editConflict, true); assert.strictEqual(e.reason, 'seed'); }
    assert.strictEqual(xy(t), before); assert.deepStrictEqual(t.roots.map((id) => t.nodes.get(id).text), SENTENCES);
  });
  test('D/E. 각 SEED 에서 child 추가 가능, child 는 올바른 TREE 에 속함 (' + mode + ')', () => {
    const t = mk(mode);
    for (const id of IDS) { const a = t.addChild(id, { text: '첫 문장' }); assert.ok(!a.unresolved); const b = t.addChild(a.node.id, { text: '이어서' }); assert.ok(!b.unresolved);
      assert.strictEqual(t.rootOf(a.node.id), id); assert.strictEqual(t.rootOf(b.node.id), id); assert.strictEqual(a.node.parentId, id); }
    for (const n of t.nodes.values()) if (n.parentId) assert.strictEqual(t.rootOf(n.id), t.rootOf(n.parentId));
    assert.strictEqual(t.findConflicts().length, 0);
  });
  test('F/G. 한 TREE 에 insertion 해도 모든 SEED 의 world 좌표 고정, 다른 TREE 의 node 도 움직이지 않음 — home-tree repair 단계 (ForestSolver 끔) (' + mode + ')', () => {
    const t = mk(mode, { FOREST: { ENABLED: false } }); grow(t, 40, 5);   // ForestSolver 는 unresolved 일 때만 SEED 를 옮긴다 (test/forest.test.js)                                    // 먼저 4 TREE 모두 키운다
    const seedsBefore = IDS.map((id) => [t.nodes.get(id).x, t.nodes.get(id).y]);
    for (const home of IDS) {
      const others = (n) => t.rootOf(n.id) !== home; const before = xy(t, others);
      grow(t, 15, home.length * 7, [home]);
      assert.strictEqual(xy(t, others), before, home + ' insertion 이 다른 TREE 를 움직였다');
      assert.deepStrictEqual(IDS.map((id) => [t.nodes.get(id).x, t.nodes.get(id).y]), seedsBefore, 'SEED world 좌표 변화');
    }
  });
  test('H/I/J. 가까운 SEED 간격에서 4 TREE 가 섞여 자라도: cross-tree box overlap / branch-node 관통 0, branch-branch 교차는 허용 (' + mode + ')', () => {
    const t = mk(mode, { INITIAL_SEED_GAP: 156 }); let un = 0, ok = 0;   // SEED box 가 서로 겹치지 않을 만큼만 가깝게
    for (let k = 0; k < 6; k++) { const r = grow(t, 25, 40 + k); un += r.unresolved; ok += r.ok; assert.deepStrictEqual(crossTreeViolations(t), [], 'cross-tree 위반'); }
    assert.strictEqual(t.findConflicts().length, 0);
    const cx = branchCrossings(t);
    console.log('        ' + mode + ': 성공 ' + ok + ' / unresolved ' + un + ' / 서로 다른 TREE 의 branch-branch 교차 ' + cx + '쌍 (허용)');
    assert.ok(cx > 0, '이 시나리오에서 branch-branch 교차가 한 번도 안 생겼다면 테스트가 의미 없다');
    assert.ok(ok > 0);
  });
  test('K. save/load 후 SEED 4개 / id / 이름 / TREE 관계 / 좌표 유지 (' + mode + ')', () => {
    const t = mk(mode); grow(t, 60, 9);
    const json = JSON.parse(JSON.stringify(t.toJSON())); const t2 = PlantTree.fromJSON(json, { nodeMode: mode });
    assert.deepStrictEqual(t2.roots, IDS); assert.deepStrictEqual(t2.roots.map((id) => t2.nodes.get(id).name), NAMES);
    for (const n of t.nodes.values()) assert.strictEqual(t2.rootOf(n.id), t.rootOf(n.id));
    assert.strictEqual(xy(t2), xy(t)); assert.strictEqual(JSON.stringify(t2.toJSON()), JSON.stringify(t.toJSON()));
    for (const id of IDS) assert.strictEqual(t2.deleteNode(id).ok, false);
  });
}

test('초기 SEED 배치: 같은 ground line(y=0), INITIAL_SEED_GAP 간격, 순서 유지, 고정 lane 없음', () => {
  const CFG = require('../src/config.js'); const t = mk('measured');
  const xs = t.roots.map((id) => t.nodes.get(id).x); assert.ok(t.roots.every((id) => t.nodes.get(id).y === 0));
  for (let i = 1; i < 5; i++) assert.strictEqual(xs[i] - xs[i - 1], CFG.INITIAL_SEED_GAP);
  assert.ok(CFG.INITIAL_SEED_GAP > 0); console.log('        initial SEED x = ' + xs.join(', ') + ' (gap ' + CFG.INITIAL_SEED_GAP + ')');
  const t3 = mk('measured', { INITIAL_SEED_GAP: 200 }); assert.strictEqual(t3.nodes.get(IDS[1]).x - t3.nodes.get(IDS[0]).x, 200);
  // SEED world 위치는 immutable 이 아니다: dx 만 바꾸면 forest-level 이동이 가능하다 (이번 단계에서는 사용하지 않음)
  const s = t.nodes.get(IDS[2]); s.dx += 50; t.recompute(); assert.strictEqual(s.x, xs[2] + 50);
});

test('다른 TREE 는 repair 에서 obstacle: 못 풀면 unresolved (다른 TREE 노드를 밀지 않음, atomic)', () => {
  const t = mk('measured', { INITIAL_SEED_GAP: 156, FOREST: { ENABLED: false } }); let seen = 0;   // ForestSolver 끔: repair 만으로는 못 푸는 경우의 atomic unresolved
  const r = rnd(77);
  for (let i = 0; i < 200; i++) {
    const home = IDS[Math.floor(r() * 5)]; const live = [...t.nodes.values()].filter((n) => !n.deleted && t.rootOf(n.id) === home);
    const snap = JSON.stringify(t.toJSON()), others = (n) => t.rootOf(n.id) !== home, ob = xy(t, others);
    const res = t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[Math.floor(r() * TEXTS.length)] });
    assert.strictEqual(xy(t, others), ob);
    if (res.unresolved) { seen++; assert.strictEqual(JSON.stringify(t.toJSON()), snap, 'unresolved 는 atomic'); }
  }
  console.log('        unresolved ' + seen + '/200 (ForestSolver 없이 TREE 가 서로 맞닿은 경우)');
  assert.ok(seen > 0 && seen < 200, 'unresolved 가 일부(전부는 아님)여야 한다');
});

// ── 정보 drawer (컨트롤러; DOM 은 가짜 요소) ──
function fakeEls() {
  const el = () => ({ textContent: '', hidden: true, dataset: {}, src: '', alt: '', handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } });
  return { root: el(), title: el(), image: el(), imagePlaceholder: el(), description: el(), close: el() };
}
test('L/M/N. SEED click → drawer open, 다른 SEED click → 내용 교체, close → close', () => {
  const els = fakeEls(); const toggles = []; const d = createSeedDrawer({ seeds: Seeds.byId, els, onToggle: (o) => toggles.push(o) });
  assert.strictEqual(d.isOpen(), false);
  assert.ok(d.open('seed-paulownia')); assert.strictEqual(d.isOpen(), true); assert.strictEqual(els.root.hidden, false); assert.strictEqual(els.title.textContent, '뿌리 내릴 수 없는 땅의 힘'); assert.strictEqual(els.root.dataset.open, 'true');
  assert.strictEqual(els.description.textContent, Seeds.PLACEHOLDER_DESCRIPTION); assert.strictEqual(els.image.hidden, false); assert.strictEqual(els.image.src, Seeds.byId['seed-paulownia'].image); assert.strictEqual(els.imagePlaceholder.hidden, true);   // 이미지 있음 → placeholder 숨김
  assert.ok(d.open('seed-solidago')); assert.strictEqual(els.title.textContent, '바다도 땅도 아닌 장소에서'); assert.strictEqual(d.current(), 'seed-solidago'); assert.strictEqual(els.root.dataset.seed, 'seed-solidago'); assert.strictEqual(els.root.hidden, false);
  els.close.handlers.click(); assert.strictEqual(d.isOpen(), false); assert.strictEqual(els.root.hidden, true); assert.strictEqual(els.root.dataset.open, 'false');
  assert.strictEqual(d.open('없는-seed'), false); assert.strictEqual(d.isOpen(), false);
  for (const s of Seeds.SEEDS) { d.open(s.id); assert.strictEqual(els.title.textContent, s.name.replace(' (', '\n(')); }   // 괄호 가칭만 두 줄
});
test('O. drawer open/close 는 TREE world 좌표와 저장 JSON 을 바꾸지 않는다', () => {
  const t = mk('measured'); grow(t, 40, 3); const els = fakeEls(); const d = createSeedDrawer({ seeds: Seeds.byId, els });
  const before = xy(t), json = JSON.stringify(t.toJSON());
  for (const id of IDS) { d.open(id); assert.strictEqual(xy(t), before); } d.close();
  assert.strictEqual(xy(t), before); assert.strictEqual(JSON.stringify(t.toJSON()), json);
});
test('식물 정보 데이터: 실제 이름, image 경로 연결 / description 은 placeholder, id 안정적', () => {
  assert.deepStrictEqual(IDS, ['seed-paulownia', 'seed-humulus', 'seed-ragweed', 'seed-solidago', 'seed-paspalum']);
  for (const s of Seeds.SEEDS) { assert.ok(s.image === null || /^\.\/assets\/plants\/[a-z]+\.png$/.test(s.image)); assert.strictEqual(s.description, Seeds.PLACEHOLDER_DESCRIPTION); assert.ok(Seeds.byId[s.id]); }
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
