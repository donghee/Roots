// node test/floating-seeds.test.js — 돌 씨앗 배치 (월드 좌표 / 순수 계산): 겹침 없음, 외딴 곳 제외, 결정성, 이전 배치 유지, 선택 / 폴링 영향 없음 (정적)
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const CFG = require('../src/config.js'), Seeds = require('../src/seeds.js'), F = require('../src/floating-seeds.js');
const { buildFixture } = require('../src/test-fixture.js');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; } }
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const IDS = Seeds.SEEDS.map((s) => s.id), aspect = () => 1.6;
const tree = buildFixture({ nodeMode: 'measured' }).tree, geo = F.geometryOf(tree.order);
const run = (prev, g) => F.computeStones({ rects: (g || geo).rects, points: (g || geo).points, prev, cfg: CFG, seedIds: IDS, aspectOf: aspect });
const box = (s) => { const [hx, hy] = F.halfExtents(s.w, s.h, s.rot); return [s.x - hx, s.y - hy, s.x + hx, s.y + hy]; };
const meets = (a, b, m) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;

test('돌은 문장 박스 / 다른 돌과 겹치지 않고, 개수는 문장 수에 비례한다', () => {
  const st = run(null); assert.ok(st.length >= CFG.FLOATING_SEED_MIN_COUNT, 'count ' + st.length);
  assert.ok(st.length <= F.countFor(geo.rects.length, CFG));
  for (const s of st) { assert.ok(s.y >= CFG.FLOATING_SEED_MIN_Y); for (const r of geo.rects) assert.ok(!meets(box(s), r, 0), '문장과 겹침'); }
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) assert.ok(!meets(box(st[i]), box(st[j]), 0), '돌끼리 겹침');
});
test('외딴 곳이 아니다: 모든 돌은 가까운 문장 박스가 있다', () => {
  for (const s of run(null)) { let gap = Infinity; for (const r of geo.rects) gap = Math.min(gap, Math.hypot(Math.max(r[0] - s.x, 0, s.x - r[2]), Math.max(r[1] - s.y, 0, s.y - r[3]))); assert.ok(gap <= CFG.FLOATING_SEED_MAX_GAP + 1, 'gap ' + gap); }
});
test('같은 문장 배치 → 같은 돌 위치 (난수 없음), 이전 배치를 넘겨도 그대로', () => {
  const a = run(null), b = run(null); assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(run(a.map(({ id, x, y }) => ({ id, x, y }))), a, '이전 배치가 유효하면 그대로');
  assert.ok(!/Math\.random/.test(read('src/floating-seeds.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
});
test('문장이 바뀌면 겹치게 된 돌만 옮기고 나머지는 그대로 둔다', () => {
  const a = run(null), hit = a[0], g2 = { rects: geo.rects.concat([[hit.x - 10, hit.y - 10, hit.x + 10, hit.y + 10]]), points: geo.points };
  const b = run(a.map(({ id, x, y }) => ({ id, x, y })), g2), byId = new Map(b.map((s) => [s.id, s]));
  assert.ok(!byId.has(hit.id) || byId.get(hit.id).x !== hit.x || byId.get(hit.id).y !== hit.y, '겹친 돌은 이동');
  let same = 0; for (const s of a) if (s !== hit && byId.has(s.id) && byId.get(s.id).x === s.x && byId.get(s.id).y === s.y) same++;
  assert.ok(same >= a.length - 3, '나머지는 유지: ' + same + '/' + a.length);
  for (const s of b) for (const r of g2.rects) assert.ok(!meets(box(s), r, 0));
});
test('연결(정적): 월드 좌표 + 문장과 같은 X / Y 투영, 구조가 바뀔 때만 계산, scroll / zoom 재계산 없음, 클릭 / hover 없음', () => {
  const app = read('src/app.js'), html = read('index.html');
  assert.ok(/Floating\.computeStones/.test(app) && /sig === stonesSig\) return/.test(app) && /const cx = X\(p\.x\), cy = Y\(p\.y\)/.test(app));
  assert.ok(!/viewport\.addEventListener\('scroll', \(\) => updateFloating/.test(app) && !/visibleChunks|pickNearest|placeChunk/.test(app));
  assert.ok(/#floating-seeds \{[^}]*pointer-events: none/.test(html) && /\.floating-seed \{ pointer-events: none/.test(html) && !/seed-hover|:hover \.seed-scale/.test(html + app));
  assert.ok(/<div id="world">[^]*<svg id="tree"[^]*<svg id="floating-seeds"/.test(html), '같은 #world(zoom) 안');
});
console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
