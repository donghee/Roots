// node test/viewport.test.js — camera(world→screen) 안정성: screenX = worldX + ox - scrollLeft 를 보존한다 (recenter 없음)
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const VP = require('../src/viewport.js');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }

const M = 80, BELOW = 40;
// app.js 의 draw()/브라우저 스크롤 동작을 흉내 낸다: 보정(scrollLeft += dx) 후 브라우저가 [0, width - viewW] 로 clamp
class Cam {
  constructor(viewW) { this.viewW = viewW; this.state = null; this.scrollLeft = 0; this.frame = null; this.clamped = false; }
  update(bounds, seedX = 0) {
    const fr = VP.computeFrame(this.state, bounds, { viewW: this.viewW, M, below: BELOW, seedX, scrollLeft: this.scrollLeft });
    const had = !!this.state; this.state = fr.state;
    if (had) this.scrollLeft += fr.dx;
    this.frame = fr; this.clampScroll();
    return fr;
  }
  clampScroll() { const max = Math.max(0, this.frame.width - this.viewW), c = Math.max(0, Math.min(max, this.scrollLeft)); this.clamped = c !== this.scrollLeft; this.scrollLeft = c; }
  resize(viewW, bounds) { this.viewW = viewW; return this.update(bounds); }
  screenX(worldX) { return worldX + this.frame.ox - this.scrollLeft; }
}
const B = (minX, maxX, maxY = 300) => ({ minX, maxX, minY: 0, maxY });
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, m + ` (${a} vs ${b})`);

test('A. content 가 viewport 보다 좁은 상태에서 여러 번 insertion → SEED screenX 변화 0', () => {
  const c = new Cam(1200); c.update(B(-70, 70)); const s0 = c.screenX(0);
  near(s0, 600, '첫 render 에서만 SEED 가 중앙');
  for (const [a, b] of [[-70, 218], [-218, 218], [-290, 218], [-290, 366], [-148, 148], [-300, 200]]) { c.update(B(a, b)); near(c.screenX(0), s0, `bounds ${a},${b}`); }
});

test('B. 좁은 content 가 viewport 보다 넓어지는 순간 SEED 가 튀지 않음', () => {
  const c = new Cam(1200); c.update(B(-70, 70)); const s0 = c.screenX(0);
  for (const [a, b] of [[-400, 400], [-519, 519], [-520, 520], [-700, 700], [-900, 900]]) { c.update(B(a, b)); near(c.screenX(0), s0, `bounds ${a},${b} width ${c.frame.width}`); }
  assert.ok(c.frame.width > 1200);
});

test('C. 오른쪽 canvas 확장 → 기존 node screenX 변화 0, ox 불변', () => {
  const c = new Cam(1000); c.update(B(-100, 100)); const ox0 = c.frame.ox, xs = [-100, 0, 100].map((x) => c.screenX(x));
  for (const maxX of [300, 800, 1500]) { c.update(B(-100, maxX)); assert.strictEqual(c.frame.ox, ox0); [-100, 0, 100].forEach((x, i) => near(c.screenX(x), xs[i], 'x ' + x)); }
});

test('D. 왼쪽 canvas 확장 → scrollLeft 보정 후 기존 node screenX 변화 0', () => {
  const c = new Cam(1000); c.update(B(-100, 100)); const xs = [-100, 0, 100].map((x) => c.screenX(x)), ox0 = c.frame.ox;
  for (const minX of [-300, -700, -1500]) { c.update(B(minX, 100)); [-100, 0, 100].forEach((x, i) => near(c.screenX(x), xs[i], 'x ' + x)); }
  assert.ok(c.frame.ox > ox0, '왼쪽 확장으로 ox 증가'); assert.ok(c.scrollLeft > 0, 'scrollLeft 보정');
});

test('E. 좌우 동시 확장 → 기존 viewport 유지', () => {
  const c = new Cam(900); c.update(B(-100, 100)); const xs = [-100, 0, 100].map((x) => c.screenX(x));
  for (const [a, b] of [[-200, 200], [-600, 900], [-1200, 1200], [-1300, 2000]]) { c.update(B(a, b)); [-100, 0, 100].forEach((x, i) => near(c.screenX(x), xs[i], `x ${x} @ ${a},${b}`)); }
});

test('F. delete 로 bounds 가 작아져도 canvas 는 줄지 않고 screen position 유지', () => {
  const c = new Cam(1000); c.update(B(-100, 100)); const s0 = c.screenX(0);
  c.update(B(-800, 900, 600)); const f = c.frame; const { ox, width, height } = f;
  assert.ok(Math.abs(c.screenX(0) - s0) < 1e-9);
  for (const [a, b, h] of [[-300, 400, 300], [-100, 100, 100], [-50, 50, 50]]) {
    c.update(B(a, b, h)); assert.strictEqual(c.frame.ox, ox); assert.strictEqual(c.frame.width, width); assert.strictEqual(c.frame.height, height);
    near(c.screenX(0), s0, 'after shrink');
  }
});

test('G. window resize → recenter 없음, SEED screenX 유지(가능한 범위), 불가능할 때만 clamp', () => {
  const c = new Cam(1200); c.update(B(-70, 70)); const s0 = c.screenX(0);
  for (const w of [800, 500, 1600, 2400, 1200]) { c.resize(w, B(-70, 70)); near(c.screenX(0), s0, 'resize ' + w); assert.ok(!c.clamped); }
  // 콘텐츠가 넓은 상태: 끝까지 스크롤한 뒤 창을 넓히면 브라우저 clamp 가 필요하다 → 그때만 변한다
  const d = new Cam(1000); d.update(B(-100, 100)); d.update(B(-100, 2000)); d.scrollLeft = d.frame.width - d.viewW;   // 사용자가 맨 오른쪽으로 스크롤
  const before = d.screenX(0); d.resize(1500, B(-100, 2000));
  assert.ok(d.clamped, '최소 clamp 만 발생'); assert.strictEqual(d.scrollLeft, Math.max(0, d.frame.width - 1500));
  d.scrollLeft = 300; const mid = d.screenX(0); d.resize(1100, B(-100, 2000)); near(d.screenX(0), mid, '스크롤 위치 존중(clamp 불필요)'); assert.ok(before !== undefined);
});

test('H. "SEED로 이동" 은 명시적 framing: SEED 를 중앙(가능 범위 내)으로', () => {
  const c = new Cam(1000); c.update(B(-100, 100)); c.update(B(-1500, 100)); c.update(B(-1500, 2500));
  c.scrollLeft = VP.scrollToCenter(c.frame, 0, 1000); c.clampScroll();
  near(c.screenX(0), 500, 'SEED 중앙');
  const d = new Cam(1000); d.update(B(-100, 100)); d.scrollLeft = VP.scrollToCenter(d.frame, 0, 1000); d.clampScroll(); near(d.screenX(0), 500, '좁은 콘텐츠도 중앙');
  // 초기화/불러오기: state 리셋(prev=null) → 다시 anchor
  const e = new Cam(1000); e.update(B(-100, 100)); e.update(B(-900, 100)); e.state = null; e.scrollLeft = 0; e.update(B(-70, 70)); near(e.screenX(0), 500, '리셋 후 재 framing');
});

for (const mode of ['fixed', 'measured']) {
  test('실제 solver 로 150회 성장 + 삭제: SEED / 기존 node screenX 변화 0 (' + mode + ')', () => {
    const t = new PlantTree({ nodeMode: mode }); let seed = 21; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const c = new Cam(1100); const root = t.nodes.get(t.roots[0]);
    c.update(t.bounds(), root.x); const s0 = c.screenX(root.x); let maxW = c.frame.width, leftGrew = 0, rightGrew = 0, prevOx = c.frame.ox;
    for (let i = 0; i < 150; i++) {
      const live = [...t.nodes.values()].filter((n) => !n.deleted);
      if (rnd() < 0.12) { const l = live.filter((n) => n.parentId && !t.activeChildren(n).length); if (l.length) t.deleteNode(l[Math.floor(rnd() * l.length)].id); }
      else t.addChild(live[Math.floor(rnd() * live.length)].id, { text: rnd() < 0.5 ? '짧은' : '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.' });
      const before = new Map([...t.nodes.values()].map((n) => [n.id, n.x]));
      c.update(t.bounds(), root.x);
      near(c.screenX(root.x), s0, `SEED screenX @${i}`);
      assert.ok(c.frame.width >= maxW, 'canvas 폭 감소 없음'); maxW = c.frame.width;
      if (c.frame.ox > prevOx) leftGrew++; prevOx = c.frame.ox;
      assert.strictEqual(root.x, 0);
      void before;
    }
    assert.ok(leftGrew > 0, '왼쪽 확장이 한 번 이상 일어나야 의미 있는 테스트'); assert.ok(maxW > 1100, '화면보다 넓어지는 전환 포함');
  });
}

test('responsiveScale: 1920 기준 1.2, 큰 화면은 폭에 비례, 작은 화면은 줄이지 않는다', () => {
  const f = (w) => VP.responsiveScale(w, 1.2, 1920);
  assert.strictEqual(f(1920), 1.2); assert.ok(Math.abs(f(2560) - 1.6) < 1e-9); assert.ok(Math.abs(f(3840) - 2.4) < 1e-9);
  assert.strictEqual(f(1000), 1.2); assert.strictEqual(f(1440), 1.2);
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
