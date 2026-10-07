// node test/measured.test.js — measured-size 모드 전용 테스트 (fixed 모드는 layout.test.js 가 그대로 검증)
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const CFG = require('../src/config.js');

if (process.env.SOLVER) PlantTree.defaultSolver = process.env.SOLVER;
const LEGACY = new PlantTree().solver === 'legacy';
let passed = 0;
function legacyTest(name, fn) { if (LEGACY) test(name, fn); else console.log('  skip (legacy-only assumption) ' + name); }
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); passed++; console.log('  ok  ' + name + ' (' + (Date.now() - t0) + 'ms)'); }
  catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }
}

// 글자 폭: 7px/글자, bold(>=600)는 1.2배 → 계산이 쉬운 가짜 측정기
const measure = (s, weight) => s.length * 7 * (weight >= 600 ? 1.2 : 1);
const mk = (extra) => new PlantTree(Object.assign({ nodeMode: 'measured', measure }, extra));
const PAD = CFG.NODE_PAD, MAXW = CFG.NODE_WIDTH, C = CFG.BOX_CLEARANCE;
const LONGS = [
  '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.',
  'The quick brown fox jumps over the lazy dog while the sun slowly sets behind the hill.',
  '긴문장은자동줄바꿈이되어야하고띄어쓰기가없어도글자단위로끊어져야합니다아주길게길게길게',
];
const SHORTS = ['안녕', '비', 'ok', '씨앗 하나', '달'];
let seed = 4242;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];

// 엔진과 독립적인 박스 겹침 검사(노드별 실측 폭 사용)
function independentOverlaps(t) {
  let n = 0;
  for (let i = 0; i < t.order.length; i++) for (let j = i + 1; j < t.order.length; j++) {
    const a = t.order[i], b = t.order[j];
    const sib = a.parentId !== null && a.parentId === b.parentId;
    const gap = C + (sib ? CFG.SIBLING_HORIZONTAL_GAP : 0);
    if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && a.y < b.top + C && b.y < a.top + C) n++;
  }
  return n;
}

test('폭: 짧은 문장은 실측 폭+패딩, 긴 문장은 최대 140px 에서 줄바꿈, 노드마다 폭이 다르다', () => {
  const t = mk();
  const s = t.addChild(t.roots[0], { text: '비' }).node;       // 7px
  const m = t.addChild(t.roots[0], { text: '안녕하세요 여러분' }).node; // 9글자 63px
  const l = t.addChild(t.roots[0], { text: LONGS[0] }).node;
  assert.strictEqual(s.w, 7 + 2 * PAD);
  assert.strictEqual(m.w, 9 * 7 + 2 * PAD);
  assert.ok(l.lines.length > 1 && l.w <= MAXW);
  assert.ok(new Set([s.w, m.w, l.w]).size === 3);
});

test('줄바꿈 일관성: 모든 줄이 내부 폭 안에 들어가고 box 폭이 가장 긴 줄을 감싼다', () => {
  const t = mk();
  for (let i = 0; i < 30; i++) t.addChild(pick(t.order).id, { text: pick(i % 2 ? LONGS : SHORTS) });
  for (const n of t.order) {
    const wt = n.parentId === null ? CFG.SEED_FONT_WEIGHT : CFG.FONT_WEIGHT;
    const widest = Math.max(...n.lines.map((ln) => measure(ln, wt)));
    assert.ok(widest <= MAXW - 2 * PAD + 1e-9, 'line fits: ' + n.text);
    assert.strictEqual(n.w, Math.min(MAXW, Math.ceil(widest) + 2 * PAD));
    assert.strictEqual(n.h, 2 * PAD + n.lines.length * CFG.LINE_HEIGHT);
  }
});

test('굵기: SEED(700)는 bold 폭으로 측정된다', () => {
  const t = mk();
  const seedN = t.nodes.get(t.roots[0]);
  assert.strictEqual(seedN.fontWeight, CFG.SEED_FONT_WEIGHT);
  assert.strictEqual(seedN.w, Math.ceil(measure('SEED', 700)) + 2 * PAD);
  assert.ok(seedN.w > Math.ceil(measure('SEED', 400)) + 2 * PAD);
});

test('이름은 박스 크기에 영향이 없고 데이터로 보존된다(JSON 왕복)', () => {
  const t = mk();
  const a = t.addChild(t.roots[0], { text: '문장', name: '' }).node;
  const b = t.addChild(t.roots[0], { text: '문장', name: '홍길동' }).node;
  assert.strictEqual(a.w, b.w); assert.strictEqual(a.h, b.h);
  const t2 = PlantTree.fromJSON(JSON.parse(JSON.stringify(t.toJSON())), { measure, nodeMode: 'measured' });
  assert.strictEqual(t2.nodes.get(b.id).name, '홍길동');
});

legacyTest('자식 2개(짧은 문장): 폭이 달라도 좌우 대칭, 간격 = (w1+w2)/2 + 여백', () => {
  const t = mk();
  const a = t.addChild(t.roots[0], { text: '비' }).node;
  const b = t.addChild(t.roots[0], { text: '아침 햇살이 좋다' }).node;
  assert.strictEqual(a.y, b.y);
  assert.strictEqual(b.x - a.x, (a.w + b.w) / 2 + C);
  assert.strictEqual(a.x + b.x, 0);
  assert.strictEqual(t.findConflicts().length, 0);
});

test('충돌 검사는 실측 폭을 쓴다: 좁은 박스는 가까이, 넓은 박스는 멀리 떨어져야 겹침이 아님', () => {
  const t = mk();
  const a = t.addChild(t.roots[0], { text: '비' }).node;       // 좁음
  const b = t.addChild(t.roots[0], { text: '달' }).node;
  assert.ok(b.x - a.x < MAXW / 2, 'narrow pair sits closer than half a fixed box: ' + (b.x - a.x));
  assert.strictEqual(t.findConflicts().length, 0);
  assert.strictEqual(independentOverlaps(t), 0);
});

test('branch-node crossing 은 박스의 실측 폭 기준', () => {
  const t = mk();
  const k = t.addChild(t.roots[0], { text: '비' }).node;
  k.dx = 200; k.level = 3; t.recompute();
  const mid = k.samples[Math.floor(k.samples.length / 2)];
  const box = (w) => ({ x: mid.x + 30, y: mid.y - 4, top: mid.y + 4, w, h: 8 });
  assert.ok(t._branchHits(k, box(100)), 'wide box (half 50 > 30) is crossed');
  assert.strictEqual(t._branchHits(k, box(20)), null, 'narrow box (half 10 + margin < 30) is not');
});

test('스트레스: 가변 폭 노드 120개(랜덤 부모) — 매 단계 겹침 0, 가지 관통 0, 독립 검사도 0', () => {
  const t = mk();
  let unresolved = 0;
  for (let i = 0; i < 120; i++) {
    var before = t.order.length;
    const inner = t.order.filter((n) => n.children.length);
    const pid = inner.length && rnd() < 0.5 ? pick(inner).id : pick(t.order).id;
    const r = t.addChild(pid, { text: rnd() < 0.5 ? pick(SHORTS) : pick(LONGS) });
    if (r.unresolved) { unresolved++; assert.strictEqual(t.order.length, before, 'atomic: unresolved leaves the tree unchanged'); }
    assert.strictEqual(t.findConflicts().length, 0, 'step ' + i + ' ' + r.strategy);
    assert.strictEqual(independentOverlaps(t), 0, 'independent overlap at step ' + i);
  }
  if (LEGACY) assert.strictEqual(unresolved, 0); else assert.ok(unresolved <= 30, 'unresolved ' + unresolved);   // 알려진 한계: 누적될수록 증가
});

legacyTest('스트레스: sibling 30개(짧은/긴 섞임) 한 부모 — 겹침 0, 여러 level 사용', () => {
  const t = mk();
  for (let i = 0; i < 30; i++) {
    t.addChild(t.roots[0], { text: i % 3 ? pick(SHORTS) : pick(LONGS) });
    assert.strictEqual(t.findConflicts().length, 0, 'sibling ' + i);
  }
  assert.ok(new Set(t.nodes.get(t.roots[0]).children.map((id) => t.nodes.get(id).level)).size >= 3);
  assert.strictEqual(independentOverlaps(t), 0);
});

test('문장 편집(폭/높이 변경) 후에도 겹침 0, 삭제 시 다른 노드 이동 없음', () => {
  const t = mk();
  const ids = [];
  for (let i = 0; i < 20; i++) ids.push(t.addChild(pick(t.order).id, { text: pick(SHORTS) }).node.id);
  for (let i = 0; i < 10; i++) {
    t.editNode(pick(ids), { text: rnd() < 0.5 ? pick(LONGS) : pick(SHORTS) });
    assert.strictEqual(t.findConflicts().length, 0, 'edit ' + i);
  }
  const before = new Map(t.order.map((n) => [n.id, [n.x, n.y]]));
  const victim = t.order.filter((n) => n.parentId && !n.children.length)[0];
  t.deleteNode(victim.id);
  for (const n of t.order) assert.deepStrictEqual([n.x, n.y], before.get(n.id));
});

test('결정성 + JSON 왕복: 같은 입력 → 같은 좌표', () => {
  const run = () => { seed = 99; const t = mk(); for (let i = 0; i < 40; i++) t.addChild(pick(t.order).id, { text: rnd() < 0.5 ? pick(SHORTS) : pick(LONGS) }); return t; };
  const a = run(), b = run();
  assert.deepStrictEqual(a.toJSON(), b.toJSON());
  const c = PlantTree.fromJSON(JSON.parse(JSON.stringify(a.toJSON())), { measure, nodeMode: 'measured' });
  assert.deepStrictEqual(a.order.map((n) => [n.id, n.x, n.y, n.w]), c.order.map((n) => [n.id, n.x, n.y, n.w]));
});

test('fixed 모드는 NODE_WIDTH 고정 폭', () => {
  const t = new PlantTree({ nodeMode: 'fixed', measure });
  const a = t.addChild(t.roots[0], { text: '비' }).node;
  assert.strictEqual(a.w, MAXW);
});

console.log(passed + ' passed');
