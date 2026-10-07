// node test/repair.test.js — 새 insertion solver(2D displacement repair)의 불변식 테스트
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PlantTree } = require('../src/layout.js');
const CFG = require('../src/config.js');
const { TEXTS } = require('./bench-core.js');

let passed = 0;
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); passed++; console.log('  ok  ' + name + ' (' + (Date.now() - t0) + 'ms)'); }
  catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }
}
const rngOf = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const mk = (mode, extra) => new PlantTree(Object.assign({ nodeMode: mode || 'fixed', solver: 'repair' }, extra));
const pickParent = (t, rnd) => { const ids = t.order.map((x) => x.id), inner = t.order.filter((x) => x.children.length).map((x) => x.id); return inner.length && rnd() < 0.6 ? inner[Math.floor(rnd() * inner.length)] : ids[Math.floor(rnd() * ids.length)]; };
const snap = (t) => t.order.map((n) => [n.id, n.x, n.y, n.dx, n.level, n.text]);

function assertHard(t, label) {
  t.recompute();
  assert.strictEqual(t.findConflicts().length, 0, (label || '') + ' overlap/crossing');
  assert.strictEqual(t.findStructuralViolations().length, 0, (label || '') + ' child must stay above parent');
  for (const n of t.order) if (n.parentId) assert.ok(n.level >= 1 && n.y > t.nodes.get(n.parentId).y, 'level>=1 and child above parent');
}

test('기본 solver 는 repair 이고 legacy 는 옵션으로만 선택된다', () => {
  assert.strictEqual(CFG.INSERT_SOLVER, 'repair');
  assert.strictEqual(new PlantTree().solver, 'repair');
  assert.strictEqual(new PlantTree({ solver: 'legacy' }).solver, 'legacy');
});

test('자리가 있으면 기존 노드는 하나도 움직이지 않는다 (stage A)', () => {
  for (const mode of ['fixed', 'measured']) {
    const t = mk(mode);
    for (let i = 0; i < 8; i++) {
      const before = new Map(t.order.map((n) => [n.id, [n.x, n.y]]));
      const r = t.addChild(t.roots[0], { text: TEXTS.all[i % TEXTS.all.length] });
      if (r.stage === 'A') for (const [id, [x, y]] of before) { const n = t.nodes.get(id); assert.deepStrictEqual([n.x, n.y], [x, y]); }
      assertHard(t, mode + ' ' + i);
    }
  }
});

test('불변식: SEED 불변, 겹침 0, 관통 0, child-above 0 (랜덤 120회 × fixed/measured)', () => {
  for (const mode of ['fixed', 'measured']) for (const seed of [3, 11]) {
    const rnd = rngOf(seed), t = mk(mode);
    const root = t.nodes.get(t.roots[0]), rx = root.x, ry = root.y;
    let unresolved = 0;
    for (let i = 0; i < 120; i++) {
      const r = t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] });
      if (r.unresolved) unresolved++;
      else { assert.ok(r.node.level >= 1 && r.node.level <= CFG.MAX_LEVEL, 'new node stays inside the normal envelope (no far placement)'); }
      assertHard(t, mode + ' seed ' + seed + ' step ' + i);
      assert.deepStrictEqual([t.nodes.get(t.roots[0]).x, t.nodes.get(t.roots[0]).y], [rx, ry], 'SEED must not move');
    }
    // 알려진 한계: 삽입이 누적될수록 unresolved 비율이 오른다(120회에서 10% 안팎). 여기서는 불변식과 atomic 만 검증하고 비율은 상한으로만 둔다.
    console.log('        ' + mode + ' seed ' + seed + ': unresolved ' + unresolved + '/120');
    assert.ok(unresolved <= 30, 'unresolved ' + unresolved);
  }
});

test('전역 재배치·legacy 경로는 insertion 에서 호출되지 않는다', () => {
  const P = PlantTree.prototype, saved = {};
  for (const m of ['_globalRelayout', '_slab', '_resolve', '_choosePlacement', '_bestResolution']) { saved[m] = P[m]; P[m] = function () { throw new Error(m + ' must not be used by the repair solver'); }; }
  try {
    const rnd = rngOf(5), t = mk('measured');
    for (let i = 0; i < 80; i++) t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] });
  } finally { Object.assign(P, saved); }
});

test('S1 = S0 + Δ: 움직이지 않은 노드의 dx/level 은 그대로, 움직인 노드만 바뀐다', () => {
  const rnd = rngOf(21), t = mk('fixed');
  for (let i = 0; i < 90; i++) {
    const before = new Map(t.order.map((n) => [n.id, [n.x, n.y, n.dx, n.level]]));
    const r = t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] });
    if (r.unresolved) continue;
    const moved = new Set(r.movedIds);
    for (const [id, o] of before) {
      const n = t.nodes.get(id);
      if (!moved.has(id)) assert.deepStrictEqual([n.x, n.y], [o[0], o[1]]);
      // 서브트리 루트가 아닌 노드(부모가 같이 움직인 노드)는 dx/level 도 그대로 — 변위는 unit 루트에만 더해진다
      if (n.parentId && moved.has(n.parentId) && Math.hypot(n.x - o[0], n.y - o[1]) === Math.hypot(t.nodes.get(n.parentId).x - before.get(n.parentId)[0], t.nodes.get(n.parentId).y - before.get(n.parentId)[1])) {
        assert.strictEqual(n.dx, o[2]); assert.strictEqual(n.level, o[3]);
      }
    }
  }
});

for (const mode of ['fixed', 'measured']) {
  test('unresolved 는 atomic: S0 그대로, 새 노드/카운터/Δ 없음 — 실제 unresolved 입력 (' + mode + ')', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'unresolved-' + mode + '.json')));
    const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(fx.before)), { nodeMode: fx.mode, solver: 'repair' });
    t.recompute();
    const s0 = snap(t), counters = [t._nextId, t._nextSeq], kids = t.nodes.get(fx.pid).children.slice(), json0 = JSON.stringify(t.toJSON());
    const r = t.addChild(fx.pid, { text: fx.text });
    if (r.unresolved) {
      assert.strictEqual(r.node, null);
      assert.deepStrictEqual(snap(t), s0, 'S0 unchanged');
      assert.deepStrictEqual([t._nextId, t._nextSeq], counters, 'id/seq counters restored');
      assert.deepStrictEqual(t.nodes.get(fx.pid).children, kids);
      assert.strictEqual(JSON.stringify(t.toJSON()), json0, 'serialized state unchanged (nothing to commit)');
    } else assertHard(t, 'now solvable');       // 탐색이 개선되어 풀리게 되면 그 해도 hard 제약을 만족해야 한다
  });
}

test('결정성: 같은 입력 → 같은 JSON, JSON 왕복 후 좌표 동일', () => {
  const run = () => { const rnd = rngOf(77), t = mk('measured'); for (let i = 0; i < 50; i++) t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] }); return t; };
  const a = run(), b = run();
  assert.deepStrictEqual(a.toJSON(), b.toJSON());
  const c = PlantTree.fromJSON(JSON.parse(JSON.stringify(a.toJSON())), { nodeMode: 'measured' });
  assert.deepStrictEqual(a.order.map((n) => [n.id, n.x, n.y]), c.order.map((n) => [n.id, n.x, n.y]));
});

test('level -1 후보를 허용해도 어떤 child 도 parent 와 같은 높이/아래로 내려가지 않는다 (stress, 많은 level 변경)', () => {
  const rnd = rngOf(1234), t = mk('fixed');
  for (let i = 0; i < 100; i++) { t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] }); for (const n of t.order) if (n.parentId) assert.ok(n.y > t.nodes.get(n.parentId).y); }
});

test('설정 병합: STAGES 는 필드 단위로 병합된다 (E 를 일부만 덮어써도 beam/budget 유지)', () => {
  const t = new PlantTree({ config: { REPAIR: { STAGES: { E: { prep: false } } } } });
  const E = t.cfg.REPAIR.STAGES.E;
  assert.strictEqual(E.prep, false);
  assert.ok(E.beam >= 12 && E.depth >= 40 && E.budget >= 5000 && E.all === true, 'E keeps beam/depth/budget/all');
  assert.strictEqual(t.cfg.REPAIR.MAX_UNIT_OPS, 4, 'MAX_UNIT_OPS stays 4');
  assert.strictEqual(CFG.REPAIR.STAGES.E.prep && CFG.REPAIR.STAGES.E.prep.from, 'stuck', 'frozen defaults are not mutated');
});

test('ENVELOPE_SCALE 0.75 / 0.5: 새 노드는 scaled envelope(level)을 넘지 않고 불변식을 지킨다', () => {
  for (const scale of [0.75, 0.5]) {
    const rnd = rngOf(8), t = mk('fixed', { config: { REPAIR: { ENVELOPE_SCALE: scale } } });
    const maxLv = Math.max(1, Math.round(CFG.MAX_LEVEL * scale));
    for (let i = 0; i < 60; i++) {
      const r = t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] });
      if (!r.unresolved) assert.ok(r.node.level <= maxLv, 'scale ' + scale + ' new node level ' + r.node.level + ' > ' + maxLv);
      assertHard(t, 'scale ' + scale + ' step ' + i);
    }
  }
});

test('RUN_SIZES basic / diverse 모두 불변식을 지키고 결정적이다', () => {
  for (const runs of ['basic', 'diverse']) {
    const go = () => { const rnd = rngOf(31), t = mk('measured', { config: { REPAIR: { RUN_SIZES: runs } } }); for (let i = 0; i < 70; i++) { t.addChild(pickParent(t, rnd), { text: TEXTS.all[Math.floor(rnd() * TEXTS.all.length)] }); assertHard(t, runs + ' ' + i); } return JSON.stringify(t.toJSON()); };
    assert.strictEqual(go(), go());
  }
});

for (const prep of [false, { from: 'initial' }, { from: 'stuck' }]) {
  test('E 단계 preparatory displacement (' + JSON.stringify(prep) + '): 풀리면 hard 제약 만족, 못 풀면 atomic', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'unresolved-fixed.json')));
    const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(fx.before)), { nodeMode: fx.mode, solver: 'repair', config: { REPAIR: { STAGES: { E: { prep } } } } });
    t.recompute(); const s0 = snap(t), root = t.nodes.get(t.roots[0]), rx = root.x;
    const r = t.addChild(fx.pid, { text: fx.text });
    if (r.unresolved) assert.deepStrictEqual(snap(t), s0); else { assertHard(t, 'prep'); assert.strictEqual(t.nodes.get(t.roots[0]).x, rx); }
  });
}

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
