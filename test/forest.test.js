// node test/forest.test.js — ForestSolver 1차: home-tree repair 가 unresolved 일 때만, 이웃 TREE 그룹을 수평 rigid translation 으로 벌린다
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const Viewport = require('../src/viewport.js');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 7).join('\n      ')); process.exitCode = 1; } }
const IDS = Seeds.SEEDS.map((s) => s.id);
const TEXTS = ['짧은', '비가 온다', '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.', '씨앗', '그 씨앗은 비를 기다리며 조용히 자라나기 시작했어요.'];
const rnd = (seed) => { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const GAP = 200;
const mk = (mode, forest, extra) => new PlantTree({ nodeMode: mode, seeds: Seeds.SEEDS, config: Object.assign({ INITIAL_SEED_GAP: GAP, FOREST: { ENABLED: forest !== false } }, extra) });
const rootDx = (t) => IDS.map((id) => t.nodes.get(id).dx);
const allXY = (t) => JSON.stringify([...t.nodes.values()].sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.x, n.y]));
const rel = (t, rootId) => JSON.stringify([...t.nodes.values()].filter((n) => t.rootOf(n.id) === rootId).sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.id === rootId ? 0 : n.dx, n.level, n.x - t.nodes.get(rootId).x, n.y]));   // SEED 의 dx 는 절대 world x 라서 제외
function crossTreeViolations(t) {
  const out = [];
  for (const a of t.solid) for (const b of t.solid) { if (a.id >= b.id || t.rootOf(a.id) === t.rootOf(b.id)) continue; if (t._boxesOverlap(a, b)) out.push(['box', a.id, b.id]); }
  for (const n of t.solid) { if (!n.samples) continue; for (const b of t.solid) { if (t.rootOf(b.id) !== t.rootOf(n.id) && t._branchHits(n, b)) out.push(['branch-node', n.id, b.id]); } }
  return out;
}

/** weights 로 TREE 를 골라 키우다가, ForestSolver 가 "성공"한 첫 insertion 직전의 상태를 캡처한다 (homeIdx 가 주어지면 그 TREE 의 사례만) */
function capture(mode, homeIdx, weights, seed, maxSteps) {
  const wantHome = (home) => (homeIdx === undefined ? true : (Array.isArray(homeIdx) ? homeIdx.map((i) => IDS[i]).includes(home) : IDS[homeIdx] === home));
  const t = mk(mode); const r = rnd(seed);
  const pick = () => { let x = r() * weights.reduce((a, b) => a + b, 0); for (let i = 0; i < 4; i++) { x -= weights[i]; if (x < 0) return IDS[i]; } return IDS[3]; };
  for (let i = 0; i < maxSteps; i++) {
    const home = pick(), live = [...t.nodes.values()].filter((n) => !n.deleted && t.rootOf(n.id) === home);
    const parent = live[Math.floor(r() * live.length)], text = TEXTS[Math.floor(r() * TEXTS.length)];
    const json = JSON.parse(JSON.stringify(t.toJSON()));
    const res = t.addChild(parent.id, { text });
    if (res.forest && res.forest.success && wantHome(home)) return { mode, json, parentId: parent.id, text, home, step: i };
  }
  return null;
}
function replay(c, forest) {
  const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.json)), { nodeMode: c.mode, config: { INITIAL_SEED_GAP: GAP, FOREST: { ENABLED: forest !== false } } });
  const before = { dx: rootDx(t), xy: allXY(t), json: JSON.stringify(t.toJSON()) };
  const res = t.addChild(c.parentId, { text: c.text });
  return { t, res, before };
}

const CASES = {};
function need(key, mode, homeIdx, weights, seed, maxSteps) {
  if (CASES[key] === undefined) CASES[key] = capture(mode, homeIdx, weights, seed, maxSteps);
  assert.ok(CASES[key], key + ' 사례를 찾지 못했다 (시나리오 조정 필요)');
  return CASES[key];
}

for (const mode of ['measured', 'fixed']) {
  console.log('--- ' + mode);
  const MID = () => need('mid-' + mode, mode, [1, 2], [1, 3, 3, 1], 3, 500);         // 가운데 TREE(환삼덩굴/돼지풀) 우선
  const LEFT = () => need('left-' + mode, mode, 0, [5, 3, 1, 1], 11, 600);
  const RIGHT = () => need('right-' + mode, mode, 3, [1, 1, 3, 5], 17, 600);

  test('E. unresolved 였던 insertion 이 ForestSolver 로 성공한다 (' + mode + ')', () => {
    const c = MID(); const off = replay(c, false); assert.strictEqual(off.res.unresolved, true, 'ForestSolver 없이는 unresolved 여야 하는 사례');
    const on = replay(c, true); assert.strictEqual(on.res.unresolved, false); assert.ok(on.res.node); assert.strictEqual(on.t.rootOf(on.res.node.id), c.home);
    assert.ok(on.res.forest && on.res.forest.success); assert.strictEqual(on.t.findConflicts().length, 0);
    console.log(`        ${mode} home ${c.home} option ${on.res.forest.option} D=${on.res.forest.D} shifts ${JSON.stringify(on.res.forest.shifts)} tested ${on.res.forest.tested} (${Math.round(on.res.forest.ms)}ms)`);
  });
  test('A. 가운데 TREE 공간 부족 → 인접 그룹이 바깥으로 이동, home 은 고정 (' + mode + ')', () => {
    const c = MID(); const { t, res, before } = replay(c, true); const f = res.forest, h = IDS.indexOf(c.home);
    assert.ok(h === 1 || h === 2, 'middle home');
    const moved = IDS.map((id, i) => [i, t.nodes.get(id).dx - before.dx[i]]).filter(([, d]) => d !== 0);
    assert.ok(moved.length > 0); assert.strictEqual(t.nodes.get(c.home).dx, before.dx[h], 'home SEED 는 안 움직인다');
    for (const [i, d] of moved) { if (i < h) assert.ok(d < 0, '왼쪽 그룹은 왼쪽으로'); else assert.ok(d > 0 && i > h, '오른쪽 그룹은 오른쪽으로'); assert.strictEqual(Math.abs(d), f.D); }
    const gapBefore = [1, 2, 3].map((i) => before.dx[i] - before.dx[i - 1]), gapAfter = [1, 2, 3].map((i) => t.nodes.get(IDS[i]).dx - t.nodes.get(IDS[i - 1]).dx);
    assert.ok(gapAfter.some((g, i) => g > gapBefore[i]), 'SEED 간격이 벌어졌다'); assert.ok(gapAfter.every((g, i) => g >= gapBefore[i]), '간격이 줄어든 곳 없음');
  });
  test('B. 왼쪽 끝 TREE 공간 부족 → 오른쪽 그룹만 오른쪽으로 (' + mode + ')', () => {
    const c = LEFT(); const { t, res, before } = replay(c, true); assert.strictEqual(c.home, IDS[0]); assert.strictEqual(res.forest.option, 'R');
    IDS.forEach((id, i) => { const d = t.nodes.get(id).dx - before.dx[i]; if (i === 0) assert.strictEqual(d, 0); else assert.ok(d >= 0 && d === res.forest.D, 'suffix 전체가 같은 dx'); });
  });
  test('C. 오른쪽 끝 TREE 공간 부족 → 왼쪽 그룹만 왼쪽으로 (' + mode + ')', () => {
    const c = RIGHT(); const { t, res, before } = replay(c, true); assert.strictEqual(c.home, IDS[3]); assert.strictEqual(res.forest.option, 'L');
    IDS.forEach((id, i) => { const d = t.nodes.get(id).dx - before.dx[i]; if (i === 3) assert.strictEqual(d, 0); else assert.ok(d <= 0 && -d === res.forest.D, 'prefix 전체가 같은 dx'); });
  });
  test('G/H. SEED 좌우 순서 유지, 이동한 TREE 의 내부 상대 좌표는 완전히 동일 (' + mode + ')', () => {
    for (const c of [MID(), LEFT(), RIGHT()]) {
      const off = replay(c, false).before; const { t, res } = replay(c, true); const t0 = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.json)), { nodeMode: mode });
      const xs = IDS.map((id) => t.nodes.get(id).x); for (let i = 1; i < 4; i++) assert.ok(xs[i] > xs[i - 1], 'SEED order');
      for (const id of IDS) { if (id === c.home) continue; assert.strictEqual(rel(t, id), rel(t0, id), id + ' 내부 상대 좌표/구조 불변'); }   // home 만 repair 로 내부가 바뀔 수 있다
      assert.ok(IDS.every((id) => t.nodes.get(id).y === 0), '수평 이동만: SEED y 불변'); void off; void res;
    }
  });
  test('I/J/K. forest 이동 후 cross-tree overlap 0, branch-node 관통 0 (branch-branch 교차는 허용) (' + mode + ')', () => {
    for (const c of [MID(), LEFT(), RIGHT()]) { const { t } = replay(c, true); assert.strictEqual(t.findConflicts().length, 0); assert.deepStrictEqual(crossTreeViolations(t), []); assert.strictEqual(t.findStructuralViolations().length, 0, 'child-above-parent'); }
  });
  test('L. 저장/불러오기 후 벌어진 SEED 위치 유지 (' + mode + ')', () => {
    const c = MID(); const { t, res } = replay(c, true); const json = JSON.parse(JSON.stringify(t.toJSON()));
    const t2 = PlantTree.fromJSON(json, { nodeMode: mode }); assert.deepStrictEqual(rootDx(t2), rootDx(t)); assert.strictEqual(allXY(t2), allXY(t)); assert.ok(res.forest.success);
    assert.notDeepStrictEqual(rootDx(t), replay(c, false).before.dx, '실제로 간격이 벌어진 채로 저장된다');
  });
  test('D. forest 없이 해결되는 insertion 은 SEED/TREE 이동 0, forest 미실행 (' + mode + ')', () => {
    const t = mk(mode, true); const r = rnd(2); const dx0 = rootDx(t);
    for (let i = 0; i < 30; i++) { const live = [...t.nodes.values()].filter((n) => !n.deleted); const res = t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[Math.floor(r() * 3)] }); assert.ok(!res.unresolved); assert.strictEqual(res.forest, undefined, 'forest 는 실행되지 않았다'); }
    assert.deepStrictEqual(rootDx(t), dx0);
  });
  test('F. forest 가 시도됐지만 최종 insertion 이 실패하면 모든 SEED/TREE 원상복구 (atomic) (' + mode + ')', () => {
    const c = MID(); const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.json)), { nodeMode: mode, config: { INITIAL_SEED_GAP: GAP, FOREST: { ENABLED: true } } });
    const snap = JSON.stringify(t.toJSON()), xy0 = allXY(t), dx0 = rootDx(t);
    const real = t._addChildRepair.bind(t); let calls = 0;
    t._addChildRepair = (p, d, o) => { calls++; if (o) return real(p, d, o); if (calls === 1) return real(p, d); return { nodeId: null, node: null, unresolved: true, strategy: 'unresolved', moved: 0, movedIds: [], maxDisp: 0, totalDisp: 0, growth: 0, conflicts: 0 }; };   // 재시도만 실패시킨다
    const res = t.addChild(c.parentId, { text: c.text });
    assert.strictEqual(res.unresolved, true); assert.ok(res.forest && res.forest.tried && res.forest.success === false);
    assert.deepStrictEqual(rootDx(t), dx0); assert.strictEqual(allXY(t), xy0); assert.strictEqual(JSON.stringify(t.toJSON()), snap);
  });
  test('F2. forest 로도 못 푸는 insertion(한 TREE 자체가 꽉 참) → unresolved + 전체 원상 (' + mode + ')', () => {
    const t = mk(mode, true, { INITIAL_SEED_GAP: 600, REPAIR: { STAGES: { B: { budget: 20 }, C: { budget: 20 }, D: { budget: 20 }, E: { budget: 20, prep: false } } } });
    const r = rnd(4); let fails = 0, tried = 0;
    for (let i = 0; i < 120; i++) {
      const live = [...t.nodes.values()].filter((n) => !n.deleted && t.rootOf(n.id) === IDS[1]); const snap = JSON.stringify(t.toJSON());
      const res = t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[Math.floor(r() * 5)] });
      if (res.unresolved) { fails++; assert.strictEqual(JSON.stringify(t.toJSON()), snap, 'unresolved 는 atomic'); if (res.forest) tried++; }
    }
    assert.ok(fails > 0 && tried > 0, `unresolved ${fails}, forest 시도 ${tried}`);
  });
  test('M. 왼쪽 확장이 생겨도 viewport 는 recenter 하지 않는다: home SEED 의 screenX 불변 (' + mode + ')', () => {
    const M = 80, VIEW = 1200; for (const c of [LEFT(), MID(), RIGHT()]) {
      const t0 = PlantTree.fromJSON(JSON.parse(JSON.stringify(c.json)), { nodeMode: mode }); const { t } = replay(c, true);
      let state = null, scrollLeft = 0, frame;
      const upd = (b) => { const fr = Viewport.computeFrame(state, b, { viewW: VIEW, M, below: 40, seedX: 0, scrollLeft }); const had = !!state; state = fr.state; if (had) scrollLeft += fr.dx; frame = fr; scrollLeft = Math.max(0, Math.min(Math.max(0, fr.width - VIEW), scrollLeft)); };
      upd(t0.bounds()); const sx = (x) => x + frame.ox - scrollLeft; const homeX = t0.nodes.get(c.home).x, before = sx(homeX);
      upd(t.bounds()); assert.strictEqual(t.nodes.get(c.home).x, homeX, 'home SEED world x 불변'); assert.strictEqual(sx(homeX), before, 'home SEED screenX 불변');
    }
  });
}

test('N. 단일 TREE(roots 1개)는 ForestSolver 와 무관: ENABLED 여부와 상관없이 결과 동일', () => {
  const run = (enabled) => { const t = new PlantTree({ nodeMode: 'measured', config: { FOREST: { ENABLED: enabled } } }); const r = rnd(8); let un = 0;
    for (let i = 0; i < 70; i++) { const live = [...t.nodes.values()].filter((n) => !n.deleted); const res = t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[Math.floor(r() * 5)] }); if (res.unresolved) un++; assert.strictEqual(res.forest, undefined); }
    return JSON.stringify(t.toJSON()) + '|' + un; };
  assert.strictEqual(run(true), run(false));
});
test('O. forest 가 꺼져 있으면(ENABLED:false) 기존 동작: unresolved 그대로', () => {
  const c = CASES['mid-measured'] || need('mid-measured', 'measured', [1, 2], [1, 3, 3, 1], 3, 500); const { res } = replay(c, false); assert.strictEqual(res.unresolved, true); assert.strictEqual(res.forest, undefined);
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
