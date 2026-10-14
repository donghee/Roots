// node test/floating-seeds.test.js — 공중 씨앗 (순수 계산) + 씨앗 그림 / hover / click 연결 (정적 검사). 브라우저 없이 짧게.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const CFG = require('../src/config.js'), Seeds = require('../src/seeds.js'), F = require('../src/floating-seeds.js');
const { PlantTree } = require('../src/layout.js');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const IDS = Seeds.SEEDS.map((s) => s.id), none = { rects: [], pts: [] }, aspect = () => 1;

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

test('배치: 가로선 위 범위 (MIN_Y~MAX_Y), 크기 / 회전 범위, 5개 seedId 만 참조, 규칙적이지 않음', () => {
  const all = []; for (let c = 0; c < 20; c++) all.push(...F.placeChunk(c, CFG, IDS, aspect, none));
  assert.ok(all.length >= 90);
  for (const p of all) {
    assert.ok(IDS.includes(p.seedId)); assert.ok(p.y >= CFG.FLOATING_SEED_MIN_Y && p.y <= CFG.FLOATING_SEED_MAX_Y);
    assert.ok(p.h >= CFG.FLOATING_SEED_MIN_SIZE && p.h <= CFG.FLOATING_SEED_MAX_SIZE); assert.ok(p.rot >= CFG.FLOATING_SEED_MIN_ROTATION && p.rot <= CFG.FLOATING_SEED_MAX_ROTATION);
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

test('TREE 를 피한다: 문장 box / 가지와 겹치는 후보는 버리고, 전부 겹치면 생략 (TREE 는 읽기만)', () => {
  const t = new PlantTree({ nodeMode: 'fixed', solver: 'repair', seeds: Seeds.SEEDS }); let id = t.roots[0];
  for (let i = 0; i < 6; i++) { const r = t.addChild(id, { text: '문장 ' + i }); id = r.node.id; }
  const before = JSON.stringify(t.toJSON()); t.recompute();
  const ob = F.buildObstacles(t.order, t.nodes), cfg = Object.assign({}, CFG, { FLOATING_SEED_MAX_PLACEMENT_ATTEMPTS: 30 });
  let n = 0;
  for (let c = -3; c < 4; c++) for (const p of F.placeChunk(c, cfg, IDS, aspect, ob)) { n++; assert.ok(!F.collides(p.x, p.y, p.w, p.h, ob, CFG.FLOATING_SEED_CLEARANCE), '겹침 ' + p.key); }
  assert.ok(n > 0); assert.strictEqual(JSON.stringify(t.toJSON()), before, 'TREE 변경 없음');
  const wall = { rects: [[-1e6, -1e6, 1e6, 1e6]], pts: [] }; assert.deepStrictEqual(F.placeChunk(0, CFG, IDS, aspect, wall), []);   // 계속 실패하면 생략
});

test('TREE 가 자라도 이미 놓인 씨앗은 옮겨 다니지 않는다 (겹치게 된 것만 사라진다)', () => {
  const ob0 = none, ob1 = { rects: [[0, 300, 400, 420]], pts: [] };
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

test('hint 제거 + seedSentence = 일반 문장 interaction (click → 작성), 씨앗 그림 = drawer (정적 검사)', () => {
  const html = read('index.html'), app = read('src/app.js'), cfgSrc = read('src/config.js');
  assert.ok(!/seed-hint|hint-label|SEED_HINT|updateSeedHint|씨앗을 클릭해 보세요/.test(html + app + cfgSrc), 'hint 완전 제거');
  const click = app.match(/svg\.addEventListener\('click', async \(e\) => \{[\s\S]*?\n  \}\);/)[0];
  assert.ok(/seed-icon-wrap[\s\S]*drawer\.open\(sg\.dataset\.id\)[\s\S]*return;[\s\S]*openEditor\(g\.dataset\.id\)/.test(click), '씨앗 그림 → drawer 후 return / 그 밖(seedSentence 포함) → openEditor');
  assert.ok(!/!n\.parentId\) \{ drawer/.test(click), 'seedSentence click 에서 drawer 제거');
  assert.ok(/class="seed-sentence-g"><rect class="hit/.test(app) && /seed-icon-wrap/.test(app));
  assert.ok(/svg\.viewer \.node:not\(\.seed\), svg\.viewer \.node\.seed \.seed-sentence-g \{ pointer-events: none/.test(html), 'viewer 는 seedSentence 클릭 없음');
  assert.ok(/canInteract\) return;[\s\S]*ensureCanWrite/.test(click));
});

test('연결(정적): seedSvg 필드 / 가로선 아래 씨앗 hover scale 1.3 (색 변화 없음) / drawer 공통 / 공중 씨앗 click / 저장 영향 없음', () => {
  assert.ok(Seeds.SEEDS.every((s) => 'seedSvg' in s) && Seeds.SEEDS.length === 5);
  assert.strictEqual(CFG.SEED_HOVER_SCALE, 1.3); assert.strictEqual(CFG.SEED_ICON_SIZE, 72); assert.ok(!('FLOATING_SEED_OPACITY_MIN' in CFG) && !('FLOATING_SEED_DENSITY' in CFG)); assert.ok(CFG.SEED_HOVER_TRANSITION_MS >= 160 && CFG.SEED_HOVER_TRANSITION_MS <= 220);
  for (const k of ['ENABLE_FLOATING_SEEDS', 'FLOATING_SEED_CHUNK_WIDTH', 'FLOATING_SEED_PER_KIND', 'FLOATING_SEED_MIN_SIZE', 'FLOATING_SEED_MAX_SIZE', 'FLOATING_SEED_MIN_ROTATION', 'FLOATING_SEED_MAX_ROTATION', 'FLOATING_SEED_BUFFER_PX', 'FLOATING_SEED_MAX_PLACEMENT_ATTEMPTS']) assert.ok(k in CFG, k);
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

console.log('\n' + passed + ' passed');
