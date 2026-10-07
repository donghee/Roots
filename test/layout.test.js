// node test/layout.test.js
'use strict';
const assert = require('assert');
const { PlantTree, wrapText } = require('../src/layout.js');
const CFG = require('../src/config.js');

if (process.env.SOLVER) PlantTree.defaultSolver = process.env.SOLVER;   // SOLVER=legacy node test/layout.test.js
const LEGACY = new PlantTree().solver === 'legacy';
console.log('solver =', new PlantTree().solver);

let passed = 0;
function legacyTest(name, fn) { if (LEGACY) test(name, fn); else console.log('  skip (legacy-only assumption) ' + name); }
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); passed++; console.log('  ok  ' + name + ' (' + (Date.now() - t0) + 'ms)'); }
  catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }
}

const SHORT = ['안녕', '비', '씨앗', '햇빛', '바람', 'ok', '달'];
const LONG = [
  '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.',
  'The quick brown fox jumps over the lazy dog while the sun slowly sets behind the hill.',
  '긴문장은자동줄바꿈이되어야하고띄어쓰기가없어도글자단위로끊어져야합니다아주길게길게길게',
];
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const sentence = (kind) => (kind === 'short' ? pick(SHORT) : kind === 'long' ? pick(LONG) : rnd() < 0.5 ? pick(SHORT) : pick(LONG));

function assertValid(t, label) {
  t.recompute();
  const c = t.findConflicts();
  assert.strictEqual(c.length, 0, (label || '') + ' conflicts: ' + c.slice(0, 3).map((x) => x.type + ':' + (x.a ? x.a.text + '|' + x.b.text : x.c.text + '>' + x.b.text)).join(', '));
  for (const n of t.order) {
    if (n.parentId) {
      const p = t.nodes.get(n.parentId);
      assert.strictEqual((n.y - p.top) % CFG.LEVEL_STEP, 0, 'vertical gap must be a multiple of LEVEL_STEP');
      assert.ok(n.y - p.top >= CFG.LEVEL_STEP);
    }
  }
}
const add = (t, pid, kind = 'mix', name = '') => t.addChild(pid, { text: sentence(kind), name });
const rootId = (t) => t.roots[0];

test('wrapText: 고정 폭 안에서 줄바꿈, 긴 단어는 글자 단위로 끊김', () => {
  const m = (s) => s.length * 10;
  assert.deepStrictEqual(wrapText('aa bb cc', 50, m), ['aa bb', 'cc']);
  assert.deepStrictEqual(wrapText('abcdefghij', 40, m), ['abcd', 'efgh', 'ij']);
  assert.deepStrictEqual(wrapText('', 40, m), ['']);
});

test('SEED 1개로 시작, 자식 1개는 부모 바로 위(40px)', () => {
  const t = new PlantTree();
  assert.strictEqual(t.roots.length, 1);
  const r = add(t, rootId(t), 'short');
  const seedN = t.nodes.get(rootId(t));
  assert.strictEqual(r.node.x, seedN.x);
  assert.strictEqual(r.node.y - seedN.top, 40);
  assert.strictEqual(r.moved, 0);
  assertValid(t);
});

legacyTest('자식 2개: 좌우 대칭 한 쌍, 같은 높이, 형제 간격 = 박스폭+여백', () => {
  const t = new PlantTree();
  const a = add(t, rootId(t), 'short').node;
  const b = add(t, rootId(t), 'short').node;
  assert.strictEqual(a.y, b.y);
  assert.strictEqual(b.x - a.x, CFG.NODE_WIDTH + CFG.BOX_CLEARANCE);
  assert.strictEqual(a.x + b.x, 0);
  assertValid(t);
});

legacyTest('자식 3·4·5개: 서로 다른 세로 레벨 사용, 겹침 없음, 폭이 일렬로만 퍼지지 않음', () => {
  const t = new PlantTree();
  const kids = [];
  for (let i = 0; i < 5; i++) { kids.push(add(t, rootId(t), 'short').node); assertValid(t, 'child ' + (i + 1)); }
  const levels = new Set(kids.map((k) => k.level));
  assert.ok(levels.size >= 2, 'levels used: ' + [...levels]);
  const b = t.bounds();
  assert.ok(b.maxX - b.minX < 5 * (CFG.NODE_WIDTH + CFG.BOX_CLEARANCE), 'narrower than a flat row of 5');
  // 공통 branch origin: 모든 가지가 부모 top 중앙에서 시작
  const seedN = t.nodes.get(rootId(t));
  for (const k of kids) { const [p0] = t.branchBezier(k); assert.deepStrictEqual(p0, [seedN.x, seedN.top]); }
});

test('고정 폭: 모든 박스 동일 폭, 긴 문장은 줄이 늘고 높이만 증가', () => {
  const t = new PlantTree();
  const s = add(t, rootId(t), 'short').node;
  const l = t.addChild(rootId(t), { text: LONG[0] }).node;
  assert.ok(l.lines.length > s.lines.length);
  assert.ok(l.h > s.h);
  assert.strictEqual(l.h, 2 * CFG.NODE_PAD + l.lines.length * CFG.LINE_HEIGHT);
  assertValid(t);
});

test('중간 노드에 자식 추가', () => {
  const t = new PlantTree();
  for (let i = 0; i < 3; i++) add(t, rootId(t));
  const mid = t.nodes.get(t.nodes.get(rootId(t)).children[1]);
  for (let i = 0; i < 3; i++) { add(t, mid.id); assertValid(t, 'mid child ' + i); }
});

test('공간 부족: 새 노드를 멀리 보내지 않고 주변을 민다 (이동 수 적음, 겹침 없음)', () => {
  const t = new PlantTree();
  const r = rootId(t);
  const lvl1 = [];
  for (let i = 0; i < 3; i++) lvl1.push(add(t, r, 'short').node);
  const lvl2 = [];
  for (const p of lvl1) for (let i = 0; i < 2; i++) lvl2.push(add(t, p.id, 'short').node);
  for (const p of lvl2) add(t, p.id, 'short');
  assertValid(t);
  const target = lvl2[2]; // 가운데 근처
  const before = t.order.length;
  let worstDist = 0, movedTotal = 0;
  for (let i = 0; i < 4; i++) {
    const res = add(t, target.id, 'long');
    assertValid(t, 'crowded add ' + i);
    movedTotal += res.moved;
    worstDist = Math.max(worstDist, Math.abs(res.node.x - target.x));
    assert.ok(res.node.y > target.top, 'new node above parent');
  }
  assert.strictEqual(t.order.length, before + 4);
  assert.ok(worstDist <= 7 * (CFG.NODE_WIDTH + CFG.BOX_CLEARANCE), 'new nodes stay local: ' + worstDist);
  assert.ok(movedTotal < before * 4, 'moved ' + movedTotal);
});

test('밀어내기가 실제로 일어나는 시나리오: 이동 노드가 보고되고 이웃 서브트리는 통째로 이동', () => {
  const t = new PlantTree();
  const r = rootId(t);
  const a = add(t, r, 'short').node, b = add(t, r, 'short').node; // 쌍
  // 두 형제 위를 빽빽하게 채운다
  for (let i = 0; i < 3; i++) { add(t, a.id, 'long'); add(t, b.id, 'long'); }
  assertValid(t);
  let pushes = 0;
  for (let i = 0; i < 6; i++) {
    const res = add(t, a.id, 'long');
    assertValid(t, 'push ' + i);
    if (res.strategy.startsWith('push')) { pushes++; assert.ok(res.moved >= 1); assert.ok(res.movedIds.length === res.moved); }
  }
  console.log('        (push 발생 횟수: ' + pushes + ')');
});

test('빽빽한 곳에 반복 추가 + 편집/삭제 섞기: 항상 겹침 0, unresolved 없음', () => {
  seed = 99;
  const t = new PlantTree();
  for (let i = 0; i < 40; i++) add(t, pick([...t.nodes.keys()].slice(-8)));
  const slot = CFG.NODE_WIDTH + CFG.BOX_CLEARANCE;
  const strategies = {};
  for (let i = 0; i < 30; i++) {
    let best = [], score = -1;
    for (const n of t.order) {
      let c = 0;
      for (const o of t.order) if (o !== n && Math.abs(o.x - n.x) < 2.2 * slot && o.y >= n.y - 20 && o.y < n.top + 200) c++;
      if (c > score) { score = c; best = [n]; } else if (c === score) best.push(n);
    }
    const res = add(t, pick(best).id);
    const k = res.strategy.split('/')[0];
    strategies[k] = (strategies[k] || 0) + 1;
    assert.notStrictEqual(res.strategy, 'unresolved');
    assertValid(t, 'tight ' + i);
    if (i % 7 === 3) { t.editNode(pick([...t.nodes.keys()]), { text: sentence('long') }); assertValid(t, 'edit in tight'); }
    if (i % 9 === 5) { t.deleteNode(res.node.id); assertValid(t, 'delete in tight'); }
  }
  console.log('        ' + JSON.stringify(strategies));
});

test('전역 재배치(최후의 수단)는 항상 겹침 0, 부모 위 중앙 정렬 유지', () => {
  seed = 5;
  const t = new PlantTree();
  for (let i = 0; i < 60; i++) add(t, pick([...t.nodes.keys()]));
  t._globalRelayout();
  assertValid(t, 'relayout');
  for (const n of t.order) if (n.children.length === 1) assert.strictEqual(t.nodes.get(n.children[0]).dx, 0, '자식 1개는 부모 바로 위');
});

legacyTest('삭제(legacy): 다른 노드는 움직이지 않고(압축 없음), 서브트리가 같이 삭제됨', () => {
  const t = new PlantTree();
  const r = rootId(t);
  for (let i = 0; i < 4; i++) add(t, r);
  const k = t.nodes.get(t.nodes.get(r).children[2]);
  add(t, k.id); add(t, k.id);
  const sibling = t.nodes.get(t.nodes.get(r).children[0]);
  const before = t.order.filter((n) => !t.order.includes(k) || (n !== k && !t._isAncestorOrSelf(k, n))).map((n) => [n.id, n.x, n.y]);
  const res = t.deleteNode(k.id);
  assert.strictEqual(res.removed.length, 3);
  for (const [id, x, y] of before) { const n = t.nodes.get(id); assert.ok(n); assert.strictEqual(n.x, x); assert.strictEqual(n.y, y); }
  assert.ok(sibling);
  assert.strictEqual(t.deleteNode(r), null, '마지막 SEED 는 삭제 불가');
  assertValid(t);
});

test('추가 후 삭제 후 재추가', () => {
  const t = new PlantTree();
  const r = rootId(t);
  for (let i = 0; i < 5; i++) add(t, r);
  const last = add(t, r).node;
  t.deleteNode(last.id);
  assertValid(t);
  add(t, r); add(t, r);
  assertValid(t);
});

test('문장 편집(길이 변경)으로 높이가 달라져도 충돌 없음', () => {
  const t = new PlantTree();
  const r = rootId(t);
  const kids = [];
  for (let i = 0; i < 4; i++) kids.push(add(t, r, 'short').node);
  for (const k of kids) { add(t, k.id, 'short'); add(t, k.id, 'short'); }
  for (const k of kids) { t.editNode(k.id, { text: LONG[2] }); assertValid(t, 'edit'); }
});

test('SEED 여러 개(구조 확장성): 새 SEED 는 오른쪽에 겹치지 않게 배치', () => {
  const t = new PlantTree();
  for (let i = 0; i < 3; i++) add(t, rootId(t));
  const s2 = t.addSeed({ text: 'SEED 2' });
  assert.strictEqual(t.roots.length, 2);
  for (let i = 0; i < 4; i++) { add(t, s2.id); add(t, rootId(t)); assertValid(t, 'multi seed'); }
  if (LEGACY) assert.ok(t.deleteNode(s2.id), '두 번째 SEED 삭제 가능(legacy)');
  else assert.strictEqual(t.deleteNode(s2.id).ok, false, 'repair 모드: SEED 삭제 금지');
  assertValid(t);
});

test('viewport 독립 + 결정성: 같은 조작 → 같은 JSON, JSON 왕복 후 좌표 동일', () => {
  const run = () => {
    seed = 777; const t = new PlantTree();
    for (let i = 0; i < 40; i++) add(t, pick([...t.nodes.keys()]));
    return t;
  };
  const a = run(), b = run();
  assert.deepStrictEqual(a.toJSON(), b.toJSON());
  const c = PlantTree.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
  for (const n of a.order) { const m = c.nodes.get(n.id); assert.strictEqual(m.x, n.x); assert.strictEqual(m.y, n.y); }
  assertValid(c);
});

test('랜덤 스트레스: 노드 150개 추가 + 간헐적 삭제/편집, 매 단계 겹침 0', () => {
  seed = 2024;
  const t = new PlantTree();
  let pushes = 0, fallbacks = 0, unresolved = 0, movedSum = 0, maxMoved = 0, worstMs = 0;
  for (let i = 0; i < 150; i++) {
    const ids = [...t.nodes.keys()].filter((id) => !t.nodes.get(id).deleted);
    const op = rnd();
    if (op < 0.08 && ids.length > 8) {
      const victim = pick(ids.filter((id) => t.nodes.get(id).parentId));
      t.deleteNode(victim);
    } else if (op < 0.14) {
      t.editNode(pick(ids), { text: sentence('mix') });
    } else {
      // 중간 노드(자식 있는 노드) 쪽으로 편향시켜 빽빽한 곳에 자주 추가
      const inner = ids.filter((id) => t.nodes.get(id).children.length > 0);
      const pid = inner.length && rnd() < 0.6 ? pick(inner) : pick(ids);
      const t0 = Date.now();
      const res = add(t, pid, 'mix');
      worstMs = Math.max(worstMs, Date.now() - t0);
      if (res.strategy.startsWith('push')) pushes++;
      if (res.strategy === 'fallback-far') fallbacks++;
      if (res.strategy === 'unresolved' || res.unresolved) unresolved++;
      movedSum += res.moved; maxMoved = Math.max(maxMoved, res.moved);
    }
    assertValid(t, 'step ' + i);
  }
  console.log(`        nodes=${t.nodes.size} push=${pushes} fallback=${fallbacks} unresolved=${unresolved} avgMoved=${(movedSum / 150).toFixed(2)} maxMoved=${maxMoved} worstAdd=${worstMs}ms`);
  // legacy 는 항상 해를 만든다(필요하면 전체 재배치). repair 는 못 찾으면 atomic 하게 unresolved 를 돌려주므로 비율만 제한한다.
  if (LEGACY) assert.strictEqual(unresolved, 0); else assert.ok(unresolved <= 12, 'unresolved ' + unresolved);
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
