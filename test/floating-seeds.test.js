// node test/floating-seeds.test.js — 공중 씨앗 (순수 계산) + 씨앗 그림 / hover / click 연결 (정적 검사). 브라우저 없이 짧게.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const CFG = require('../src/config.js'), Seeds = require('../src/seeds.js'), F = require('../src/floating-seeds.js');
const { PlantTree } = require('../src/layout.js');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const IDS = Seeds.SEEDS.map((s) => s.id), none = { rects: [] }, aspect = () => 1;

// 앱에는 고정 intro 가 없다. 이 테스트들은 'SEED 아래 첫 문장 1개'를 쓰는 solver fixture 로만 쓴다 (PlantTree 의 seeds[].intro 옵션).
const introId = (seedId) => 'intro-' + String(seedId).replace(/^seed-/, '');
test('같은 chunk 는 다시 계산해도 위치 / 크기 / 회전 / opacity / seedId 가 같다 (Math.random 없음)', () => {
  const a = F.placeChunk(3, CFG, IDS, aspect, none), b = F.placeChunk(3, CFG, IDS, aspect, none);
  assert.deepStrictEqual(a, b); assert.ok(a.length > 0);
  assert.deepStrictEqual(F.placeChunk(-2, CFG, IDS, aspect, none), F.placeChunk(-2, CFG, IDS, aspect, none));
  assert.notDeepStrictEqual(a.map((p) => p.x), F.placeChunk(4, CFG, IDS, aspect, none).map((p) => p.x));   // chunk 마다 다르다
  assert.ok(!/Math\.random/.test(read('src/floating-seeds.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
});

test('보이는 chunk 만: 범위 + buffer 의 chunk index, world 가 넓어져도 기존 chunk 결과는 그대로', () => {
  const c = F.visibleChunks(0, 1500, Object.assign({}, CFG, { FLOATING_SEED_BUFFER_PX: 0, FLOATING_SEED_CHUNK_WIDTH: 1200 })); assert.deepStrictEqual(c, [0, 1]);
  const far = F.visibleChunks(100000, 101000, CFG); assert.ok(far.length <= 6 && far[0] > 80);   // 멀리 이동해도 element 수는 일정
  const before = F.placeChunk(1, CFG, IDS, aspect, none); F.placeChunk(50, CFG, IDS, aspect, none);
  assert.deepStrictEqual(F.placeChunk(1, CFG, IDS, aspect, none), before);
});

test('배치: 가로선 위 범위 (MIN_Y~MAX_Y), 크기 = 가로선 아래 SEED 와 같음(SEED_ICON_SIZE), 회전 범위, 5개 seedId 만 참조, 규칙적이지 않음', () => {
  const all = []; for (let c = 0; c < 20; c++) all.push(...F.placeChunk(c, CFG, IDS, aspect, none));
  assert.ok(all.length >= 90);
  for (const p of all) {
    assert.ok(IDS.includes(p.seedId)); assert.ok(p.y >= CFG.FLOATING_SEED_MIN_Y && p.y <= CFG.FLOATING_SEED_MAX_Y);
    assert.strictEqual(p.h, CFG.SEED_ICON_SIZE); assert.strictEqual(p.w, CFG.SEED_ICON_SIZE * aspect()); assert.ok(p.rot >= CFG.FLOATING_SEED_MIN_ROTATION && p.rot <= CFG.FLOATING_SEED_MAX_ROTATION);
    assert.ok(!('opacity' in p), '씨앗 opacity 없음 (문장 글씨와 같은 불투명)');
  }
  assert.ok(new Set(all.map((p) => Math.round(p.y / 10))).size > 15 && new Set(all.map((p) => p.seedId)).size === IDS.length);
  assert.deepStrictEqual(F.placeChunk(0, CFG, [], aspect, none), []);   // 씨앗 그림이 있는 SEED 가 없으면 아무것도 없다
});

test('5종 모두 정확히 2개씩 (chunk 마다가 아니라 보이는 범위 전체): 어느 위치 / 넓이에서도 총 10개, 같은 입력이면 같은 결과', () => {
  const per = CFG.FLOATING_SEED_PER_KIND; assert.strictEqual(per, 2);
  const at = (center, half) => { const all = []; for (const c of F.visibleChunks(center - half, center + half, CFG)) all.push(...F.placeChunk(c, CFG, IDS, aspect, none)); return F.pickNearest(all, IDS, center, per); };
  for (const [center, half] of [[0, 1350], [750, 1350], [4321, 1350], [-9000, 1350], [123456, 2000], [800, 4000]]) {   // 화면이 넓어져 chunk 가 몇 개 겹쳐도 식물당 2개
    const picked = at(center, half), by = {}; for (const p of picked) by[p.seedId] = (by[p.seedId] || 0) + 1;
    assert.deepStrictEqual(Object.keys(by).sort(), IDS.slice().sort()); for (const id of IDS) assert.strictEqual(by[id], 2, center + ' ' + id + ' ' + by[id]);
    assert.strictEqual(picked.length, 10); assert.deepStrictEqual(picked, at(center, half));
    assert.ok(picked.every((p) => Math.abs(p.x - center) <= half), '보이는 범위 안');
  }
  assert.ok(F.placeChunk(2, CFG, IDS, aspect, none).every((p, i, a) => a.filter((q) => q.seedId === p.seedId).length === 1), 'chunk 당 종류마다 후보 1개');
  const bounded = F.placeChunk(0, CFG, IDS, aspect, none, { minX: 100, maxX: 400 }); assert.ok(bounded.every((p) => p.x - p.w / 2 >= 100 && p.x + p.w / 2 <= 400), 'world 밖에는 놓지 않는다');
});

test('TREE 를 피한다: 문장 text box 와 겹치는 후보는 버리고, 전부 겹치면 생략 (TREE 는 읽기만)', () => {
  const t = new PlantTree({ nodeMode: 'fixed', solver: 'repair', seeds: Seeds.SEEDS }); let id = t.roots[0];
  for (let i = 0; i < 6; i++) { const r = t.addChild(id, { text: '문장 ' + i }); id = r.node.id; }
  const before = JSON.stringify(t.toJSON()); t.recompute();
  const ob = F.buildObstacles(t.order), cfg = Object.assign({}, CFG, { FLOATING_SEED_MAX_PLACEMENT_ATTEMPTS: 30 });
  let n = 0;
  for (let c = -3; c < 4; c++) for (const p of F.placeChunk(c, cfg, IDS, aspect, ob)) { n++; assert.ok(!F.collides(p.x, p.y, p.w, p.h, ob, CFG.FLOATING_SEED_CLEARANCE, p.rot), '겹침 ' + p.key); }
  assert.ok(n > 0); assert.strictEqual(JSON.stringify(t.toJSON()), before, 'TREE 변경 없음');
  const wall = { rects: [[-1e6, -1e6, 1e6, 1e6]] }; assert.deepStrictEqual(F.placeChunk(0, CFG, IDS, aspect, wall), []);   // 계속 실패하면 생략
});

test('TREE 가 자라도 이미 놓인 씨앗은 옮겨 다니지 않는다 (겹치게 된 것만 사라진다)', () => {
  const ob0 = none, ob1 = { rects: [[0, 300, 400, 420]] };
  const a = F.placeChunk(0, CFG, IDS, aspect, ob0), b = F.placeChunk(0, CFG, IDS, aspect, ob1);
  for (const p of b) { const q = a.find((x) => x.key === p.key); if (q && q.x === p.x) assert.strictEqual(q.y, p.y); }
});

test('seedSvg metadata: 5개 SEED 모두 assets/seeds 의 실제 SVG (viewBox 있음, 파일 경로는 seeds.js 한 곳)', () => {
  const want = { 'seed-ragweed': 'ragweed', 'seed-humulus': 'humulus', 'seed-paulownia': 'paulownia', 'seed-solidago': 'solidago', 'seed-paspalum': 'paspalum' };
  assert.deepStrictEqual(Object.keys(want).sort(), IDS.slice().sort());
  for (const [id, slug] of Object.entries(want)) {
    assert.strictEqual(Seeds.byId[id].seedSvg, './assets/seeds/' + slug + '.svg');
    const svg = read('assets/seeds/' + slug + '.svg'); assert.ok(/<svg[^>]*viewBox="[\d.\s-]+"/.test(svg), slug + ' viewBox');
  }
  for (const f of ['src/app.js', 'src/floating-seeds.js', 'index.html']) assert.ok(!/assets\/seeds\//.test(read(f)), f + ' 에 SVG 경로 하드코딩 없음');
});

test('hint 제거 + 첫 문장(intro) = 일반 문장 interaction (click → 작성), 씨앗 그림 = drawer (정적 검사)', () => {
  const html = read('index.html'), app = read('src/app.js'), cfgSrc = read('src/config.js');
  assert.ok(!/seed-hint|hint-label|SEED_HINT|updateSeedHint|씨앗을 클릭해 보세요/.test(html + app + cfgSrc), 'hint 완전 제거');
  const click = app.match(/svg\.addEventListener\('click', async \(e\) => \{[\s\S]*?\n  \}\);/)[0];
  assert.ok(/seed-icon-wrap[\s\S]*drawer\.open\(sg\.dataset\.id\)[\s\S]*return;[\s\S]*openEditor\(g\.dataset\.id\)/.test(click), '씨앗 그림 → drawer 후 return / 그 밖(seedSentence 포함) → openEditor');
  assert.ok(!/!n\.parentId\) \{ drawer/.test(click), 'seedSentence click 에서 drawer 제거');
  assert.ok(/seed-icon-wrap/.test(app) && !/seed-sentence-g/.test(app));
  assert.ok(/svg\.viewer \.node:not\(\.seed\) \{ pointer-events: none/.test(html), 'viewer 는 첫 문장 클릭 없음');
  assert.ok(/canInteract\) return;[\s\S]*ensureCanWrite/.test(click));
});

test('연결(정적): seedSvg 필드 / 가로선 아래 씨앗 hover scale 1.3 (색 변화 없음) / drawer 공통 / 공중 씨앗 click / 저장 영향 없음', () => {
  assert.ok(Seeds.SEEDS.every((s) => 'seedSvg' in s) && Seeds.SEEDS.length === 5);
  assert.strictEqual(CFG.SEED_HOVER_SCALE, 1.3); assert.strictEqual(CFG.SEED_ICON_SIZE, 72); assert.ok(!('FLOATING_SEED_OPACITY_MIN' in CFG) && !('FLOATING_SEED_DENSITY' in CFG)); assert.ok(CFG.SEED_HOVER_TRANSITION_MS >= 160 && CFG.SEED_HOVER_TRANSITION_MS <= 220);
  for (const k of ['ENABLE_FLOATING_SEEDS', 'FLOATING_SEED_CHUNK_WIDTH', 'FLOATING_SEED_PER_KIND', 'FLOATING_SEED_MIN_ROTATION', 'FLOATING_SEED_MAX_ROTATION', 'FLOATING_SEED_BUFFER_PX', 'FLOATING_SEED_MAX_PLACEMENT_ATTEMPTS']) assert.ok(k in CFG, k);
  const html = read('index.html'), app = read('src/app.js');
  const hover = html.match(/\.seed-icon-wrap:hover \{([^}]*)\}/)[1]; assert.ok(/transform: scale\(var\(--seed-hover-scale/.test(hover) && !/fill|stroke|color|opacity|filter|shadow/.test(hover));
  assert.ok(!/opacity/.test(html.match(/\.floating-seed:hover[^}]*\}/)[0]) && /\.floating-seed:hover \.seed-scale \{ transform: scale\(var\(--seed-hover-scale/.test(html) && !/opacity=/.test(app.match(/class="floating-seed"[^\n]*/)[0]));
  assert.ok(/\.seed-icon-wrap \{[^}]*transform-origin: center/.test(html) && /#floating-seeds \{[^}]*pointer-events: none/.test(html) && /\.floating-seed \{ pointer-events: auto/.test(html));
  assert.ok(!/pointerover|mouseover|mouseenter|pointerenter/.test(app), 'hover 로 drawer 를 열지 않는다 (click 만)');
  assert.ok(/drawer\.open\(sg\.dataset\.id\)/.test(app) && /floatSvg\.addEventListener\('click'[\s\S]*drawer\.open\(el\.dataset\.seed\)/.test(app));   // 같은 drawer 하나
  const click = app.match(/floatSvg\.addEventListener\('click'[^\n]*\n/)[0]; assert.ok(!/openEditor|targetId|render\(|addChild|save\(/.test(click), '공중 씨앗 click 은 drawer 만');
  assert.ok(/ENABLE_FLOATING_SEEDS && !labMode/.test(app), 'Layout Lab 에는 없음');
  const fl = read('src/floating-seeds.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); assert.ok(!/localStorage|fetch\(|require\(/.test(fl), '저장 / 서버 / layout 의존 없음');
  assert.ok(!/floating/i.test(read('server.py')), 'server 무관');
});

test('가지는 장애물이 아니다 / 씨앗은 문장 사이(TREE 안쪽)에도 남는다 / 위쪽으로 몰리지 않는다', () => {
  const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: introId(s.id), text: '첫 문장입니다 ' + s.name } })) });
  for (let i = 0; i < 12; i++) for (const r of t.roots) { const ids = [...t.nodes.keys()].filter((k) => t.rootOf(k) === r && k !== r); t.addChild(ids[(i * 7) % ids.length], { text: '문장 ' + i + ' ' + r }); }
  t.recompute(); const ob = F.buildObstacles(t.order);
  assert.strictEqual(ob.rects.length, t.order.filter((n) => !n.deleted && n.w > 0).length, 'root anchor 제외 문장 box 만'); assert.ok(!('pts' in ob), '가지 표본점 없음');
  const maxY = Math.max(...t.order.map((n) => n.y + n.h)), minX = Math.min(...ob.rects.map((b) => b[0])), maxX = Math.max(...ob.rects.map((b) => b[2]));
  const all = []; for (let c = Math.floor(minX / 750); c <= Math.floor(maxX / 750); c++) all.push(...F.placeChunk(c, CFG, IDS, aspect, ob));
  const inside = all.filter((p) => p.x > minX && p.x < maxX && p.y < maxY);
  assert.ok(inside.length >= 5, 'TREE 영역 안에도 씨앗이 남는다 (' + inside.length + ')');
  const ys = all.map((p) => p.y), lo = CFG.FLOATING_SEED_MIN_Y, hi = CFG.FLOATING_SEED_MAX_Y, third = (hi - lo) / 3, cnt = [0, 1, 2].map((i) => ys.filter((y) => y >= lo + i * third && y <= lo + (i + 1) * third + 1e-9).length);
  assert.ok(cnt.every((n) => n >= all.length * 0.2), '아래 / 중간 / 위에 고르게 ' + cnt);
  for (const p of all) assert.ok(!F.collides(p.x, p.y, p.w, p.h, ob, CFG.FLOATING_SEED_CLEARANCE, p.rot), '문장 text 와 겹침 없음');
  const ob2 = { rects: ob.rects.concat([[100, 200, 360, 260]]) }, a = F.placeChunk(0, CFG, IDS, aspect, ob), b = F.placeChunk(0, CFG, IDS, aspect, ob2);   // 문장 하나 추가
  const same = b.filter((p) => { const q = a.find((x) => x.key === p.key); return q && q.x === p.x && q.y === p.y; }).length;
  assert.ok(same >= a.length - 2, '문장 하나 추가 → 대부분 그대로 (' + same + '/' + a.length + ')');
  const branchOnly = F.collides(0, 100, 50, 50, { rects: [[1000, 1000, 1100, 1100]] }, CFG.FLOATING_SEED_CLEARANCE, 0); assert.strictEqual(branchOnly, false);
});

test('고정 씨앗 장애물: 새 문장이 씨앗 bbox 를 피한다 / 씨앗 위치는 TREE 와 무관 / 기존 TREE 대규모 이동 없음 / 가지는 통과 가능 / 저장 안 됨', () => {
  const mk = () => new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: introId(s.id), text: '첫 문장입니다 ' + s.name } })) });
  const a = mk(), root = a.nodes.get(a.roots[2]), cx = root.x;
  // 씨앗 위치 = (chunk, 종류) 만의 함수 → 문장이 늘어도 같다 (장애물 인자 없음)
  const before = F.placeChunk(0, CFG, IDS, aspect, none), after = (a.addChild('intro-ragweed', { text: '문장' }), F.placeChunk(0, CFG, IDS, aspect, none));
  assert.deepStrictEqual(before, after);
  const seeds = [[cx - 60, 70], [cx + 20, 150], [cx + 110, 110], [cx - 130, 200]].map(([x, y]) => ({ x, y, w: CFG.SEED_ICON_SIZE, h: CFG.SEED_ICON_SIZE }));   // 문장이 자라는 자리에 걸친 씨앗 4개
  const b = mk(); b.setFixedObstacles(seeds);
  assert.strictEqual(b.fixedBoxes.length, 4); assert.ok(!JSON.stringify(b.toJSON()).includes('fixed'), 'TREE JSON 에 씨앗 없음'); assert.strictEqual(b.nodes.size, 10);
  const parents = ['intro-ragweed']; const moved = [];
  for (let i = 0; i < 10; i++) {
    const pos = new Map(b.order.map((n) => [n.id, [n.x, n.y]])), r = b.addChild(parents[i % parents.length], { text: '씨앗 사이로 자라는 문장 ' + i });
    assert.ok(!r.unresolved, 'unresolved ' + i); parents.push(r.node.id);
    for (const [id, p] of pos) { const n = b.nodes.get(id); moved.push(Math.hypot(n.x - p[0], n.y - p[1])); }
    for (const sb of b.fixedBoxes) { assert.ok(sb.x === seeds[+sb.id.split(':')[1]].x, '씨앗은 움직이지 않는다'); assert.ok(!b.fixedConflictsFor(r.node).some((c) => c.b === sb), r.node.id + ' 가 씨앗과 겹침'); }
    assert.strictEqual(b.findConflicts().length, 0);
  }
  const big = moved.filter((d) => d > 2 * (CFG.NODE_WIDTH + CFG.BOX_CLEARANCE)).length;
  assert.ok(big <= 2, '기존 노드의 큰 이동은 드물다 (' + big + '/' + moved.length + ')');
  // 가지 통과 허용: 가지 표본점이 씨앗 box 안에 있어도 충돌이 아니다
  const sb0 = b.fixedBoxes[0], inside = b.order.filter((n) => n.samples && n.samples.some((p) => p.x > sb0.x - sb0.w / 2 && p.x < sb0.x + sb0.w / 2 && p.y > sb0.y && p.y < sb0.top));
  console.log('      (씨앗 box 를 지나는 가지 ' + inside.length + '개 — 허용)');
  const plain = mk(); assert.strictEqual(plain.fixedBoxes.length, 0);
});

test('씨앗이 첫 후보 자리에 있어도 no-space 가 아니라 주변 빈 자리에 배치 / 기존 문장이 씨앗과 겹쳐 있어도 막히지 않음 / (정말 공간이 없는 경우는 기존 repair / budget 테스트가 계속 검증)', () => {
  const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: introId(s.id), text: '첫 문장 ' + s.name } })) });
  const intro = t.nodes.get('intro-ragweed'); t.recompute();
  const first = t.addChild('intro-ragweed', { text: '기존 문장' }).node;   // 씨앗을 알기 전에 놓인 문장
  const S = CFG.SEED_ICON_SIZE;
  const seedAt = (n) => ({ x: n.x, y: n.y, w: S, h: S });
  t.setFixedObstacles([seedAt({ x: intro.x, y: intro.top + CFG.LEVEL_STEP })].concat([seedAt(first)]));   // 새 child 의 이상적 자리(첫 후보) + 이미 있는 문장 위
  const pos0 = new Map(t.order.map((n) => [n.id, [n.x, n.y]]));
  assert.ok(t.fixedConflictsFor(first).length > 0, '기존 문장이 씨앗과 겹쳐 있다');
  for (let i = 0; i < 4; i++) {
    const r = t.addChild('intro-ragweed', { text: '씨앗 옆에 쓰는 문장 ' + i });
    assert.ok(!r.unresolved, 'no-space 아님 ' + i); assert.strictEqual(t.fixedConflictsFor(r.node).length, 0, '새 문장은 씨앗과 겹치지 않음');
    assert.strictEqual(t.findConflicts().length, 0);
  }
  const moved = [...pos0].filter(([id, p]) => { const n = t.nodes.get(id); return Math.hypot(n.x - p[0], n.y - p[1]) > 1; }).length;
  assert.ok(moved <= 2, '기존 TREE 는 씨앗 때문에 repair 되지 않는다 (' + moved + ')');
  assert.ok(!JSON.stringify(t.toJSON()).includes('fixed'));
});

test('최종 검증: 여러 위치 / forest fallback 에서도 새 문장은 어느 씨앗과도 겹치지 않고, 이동한 기존 문장이 새로 겹치지 않으며, 씨앗 / TREE JSON 은 그대로', () => {
  const mkT = () => new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: introId(s.id), text: '첫 문장 ' + s.name } })) });
  const t = mkT(); t.recompute();
  const all = []; for (let c = -3; c <= 12; c++) all.push(...F.placeChunk(c, CFG, IDS, () => 0.8, none));
  const boxes = all.map((p) => { const [hx, hy] = F.halfExtents(p.w, p.h, p.rot); return { x: p.x, y: p.y - hy, w: 2 * hx, h: 2 * hy }; });
  t.setFixedObstacles(boxes); const snap = JSON.stringify(t.fixedBoxes);
  const overlap = (n) => t.fixedConflictsFor(n).length > 0;
  const parents = t.roots.map((r) => introId(r)); let forest = 0, added = 0, before0;
  for (let i = 0; i < 60; i++) {
    const was = new Set(t.order.filter((n) => n.parentId && overlap(n)).map((n) => n.id));
    const pid = i % 3 === 0 ? parents[i % parents.length] : t.order.filter((n) => n.parentId && !n.deleted && n.text)[(i * 7) % t.order.filter((n) => n.parentId && !n.deleted && n.text).length].id;
    const r = t.addChild(pid, { text: '여러 위치에 추가하는 문장 ' + i }); if (r.unresolved) continue;
    added++; if (r.forest && r.forest.tried) forest++;
    assert.ok(!overlap(r.node), '새 문장 ' + r.node.id + ' 이 씨앗과 겹침 (i=' + i + ')');
    const now = t.order.filter((n) => n.parentId && overlap(n)).map((n) => n.id);
    assert.deepStrictEqual(now.filter((id) => !was.has(id)), [], '이동한 기존 문장이 새로 씨앗과 겹침 (i=' + i + ')');
    assert.strictEqual(t.findConflicts().length, 0);
  }
  assert.ok(added >= 40, '대부분 정상 배치 (' + added + '/60)'); console.log('      (추가 ' + added + ', forest fallback 시도 ' + forest + ')');
  assert.strictEqual(JSON.stringify(t.fixedBoxes), snap, '씨앗 위치 그대로'); assert.ok(!JSON.stringify(t.toJSON()).includes('fixed'));
  const fs_ = read('src/forest.js'); assert.ok(/seedOverlap0[\s\S]*fixedConflictsFor\(n\)\.length\)\) return false/.test(fs_), 'forest 그룹 이동도 새 겹침을 만들면 후보가 아니다');
});

test('고정 씨앗 장애물 정적 연결: app 은 새 문장 직전에 화면의 씨앗만 전달, 위치는 장애물 없이 계산, hover / click 그대로', () => {
  const app = read('src/app.js');
  assert.ok(/tree\.setFixedObstacles\(seedObstacles\(\)\);[^\n]*\n\s*const r = tree\.addChild\(editing/.test(app));
  assert.ok(/placeChunk\(c, CFG, ids, \(id\) => fArt\(id\)\.aspect, NO_TREE\)/.test(app) && !/buildObstacles/.test(app));
  assert.strictEqual(CFG.SEED_HOVER_SCALE, 1.3); assert.strictEqual(CFG.FLOATING_SEED_PER_KIND, 2); assert.ok(/drawer\.open\(el\.dataset\.seed\)/.test(app));
  assert.ok(CFG.FLOATING_SEED_OBSTACLE_MARGIN + CFG.BOX_CLEARANCE <= 8);
});

console.log('\n' + passed + ' passed');
