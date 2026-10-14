// node test/seed-sentence.test.js — SEED 를 문장으로 표시: seedSentence 한 곳(src/seeds.js)이 text / 측정 / box / layout 에 반영되는지
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const fs = require('fs'), path = require('path');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const mk = (seeds) => new PlantTree({ nodeMode: 'measured', seeds });

test('5개 SEED 모두 seedSentence 가 root text 로 쓰인다 (미정이면 name) (name 은 그대로 보존)', () => {
  const t = mk(Seeds.SEEDS);
  assert.deepStrictEqual(t.roots.map((id) => t.nodes.get(id).text), Seeds.SEEDS.map((s) => s.seedSentence || s.name));
  assert.deepStrictEqual(t.roots.map((id) => t.nodes.get(id).name), Seeds.SEEDS.map((s) => s.name));
  assert.ok(!Seeds.SEEDS.some((s) => s.id === 'seed-sicyos'), '가시박 제거');
  for (const id of ['seed-solidago', 'seed-paspalum']) assert.strictEqual(Seeds.byId[id].seedSentence, '', id + ': seedSentence 미정');
});

test('SEED 는 여전히 root: 편집 불가, 관리자 삭제(repair) 불가, 아래에 child 추가 가능', () => {
  const t = mk(Seeds.SEEDS);
  for (const id of t.roots) {
    assert.strictEqual(t.nodes.get(id).parentId, null);
    assert.ok(!t.addChild(id, { text: '새 문장' }).unresolved);
    assert.ok(t.rootOf(t.nodes.get(id).children[0]) === id);
  }
  const r = t.roots[0], res = t.editNode(r, { text: '바꿈' });
  assert.ok(res && res.reason === 'seed' && t.nodes.get(r).text === Seeds.SEEDS[0].seedSentence, 'SEED 편집 거절');
  assert.strictEqual(new PlantTree({ nodeMode: 'measured', seeds: Seeds.SEEDS, solver: 'repair' }).deleteNode(r).reason, 'seed');
});

test('SEED 문장은 일반 문장과 같은 줄바꿈 / 측정으로 box 크기가 정해진다', () => {
  const t = mk(Seeds.SEEDS), root = t.nodes.get(t.roots[0]);
  assert.ok(root.lines.length >= 2 && root.h === 2 * t.cfg.NODE_PAD + root.lines.length * t.cfg.LINE_HEIGHT);
  assert.ok(root.w <= t.cfg.NODE_WIDTH);
  assert.strictEqual(root.fontWeight, t.cfg.SEED_FONT_WEIGHT);
});

test('seedSentence 만 바꾸면 text / box / child 위치가 다른 코드 수정 없이 따라온다', () => {
  const short = Seeds.SEEDS.map((s) => Object.assign({}, s, { seedSentence: '짧다.' }));
  const a = mk(Seeds.SEEDS), b = mk(short);
  const ra = a.nodes.get(a.roots[0]), rb = b.nodes.get(b.roots[0]);
  assert.strictEqual(rb.text, '짧다.'); assert.ok(rb.h < ra.h && rb.w < ra.w);
  a.addChild(a.roots[0], { text: 'x' }); b.addChild(b.roots[0], { text: 'x' });
  const ca = a.nodes.get(ra.children[0]), cb = b.nodes.get(rb.children[0]);
  assert.ok(ca.y > cb.y, 'child 는 root box 위(top)부터 쌓인다 → box 가 클수록 child 가 높다');
  assert.strictEqual(ca.y, ra.top + ca.level * a.cfg.LEVEL_STEP);
  assert.strictEqual(a.findConflicts().length, 0);
});

test('저장된 TREE 를 불러온 뒤 applySeedTexts 로 바뀐 seedSentence 가 반영된다 (anchor x / y 와 child dx / level 은 그대로)', () => {
  const old = Seeds.SEEDS.map((s) => Object.assign({}, s, { seedSentence: '옛날 문장' }));
  const t = mk(old); t.addChild(t.roots[1], { text: '자식' });
  const json = JSON.parse(JSON.stringify(t.toJSON()));
  const t2 = PlantTree.fromJSON(json, { nodeMode: 'measured' });
  assert.strictEqual(t2.nodes.get(t2.roots[0]).text, '옛날 문장');
  const anchors = t2.roots.map((id) => [t2.nodes.get(id).x, t2.nodes.get(id).y]), kid = t2.nodes.get(t2.nodes.get(t2.roots[1]).children[0]);
  assert.strictEqual(t2.applySeedTexts(Seeds.SEEDS), true);
  assert.deepStrictEqual(t2.roots.map((id) => t2.nodes.get(id).text), Seeds.SEEDS.map((s) => s.seedSentence || s.name));
  assert.deepStrictEqual(t2.roots.map((id) => [t2.nodes.get(id).x, t2.nodes.get(id).y]), anchors);
  assert.strictEqual(kid.y, t2.nodes.get(t2.roots[1]).top + kid.level * t2.cfg.LEVEL_STEP);
  assert.strictEqual(t2.applySeedTexts(Seeds.SEEDS), false);
  assert.strictEqual(t2.findConflicts().length, 0);
});

test('print / archive 가 쓰는 metadata (name, image) 는 그대로', () => {
  for (const s of Seeds.SEEDS) assert.ok(s.name && (s.image === null || /^\.\/assets\/plants\/.+\.png$/.test(s.image)));   // 양미역취 / 털물참새피 이미지는 아직 없음 (null)
  assert.strictEqual(Seeds.byId['seed-paulownia'].name, '갯오동나무');
});

test('문장 문자열은 seeds.js 에만 있다 (renderer / layout / config 에 하드코딩 없음)', () => {
  for (const f of ['app.js', 'layout.js', 'config.js', 'forest.js', 'repair.js', 'related-sentences.js'])
    for (const s of Seeds.SEEDS.filter((x) => x.seedSentence)) assert.ok(!fs.readFileSync(path.join(__dirname, '../src', f), 'utf8').includes(s.seedSentence), f + ' 에 SEED 문장 하드코딩');
});

test('participant 화면: SEED 아이콘(검정) + 가로선 위 문장, 식물 이름 label 없음, 문장 / 아이콘이 하나의 SEED 영역', () => {
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(/seedIcon\(n\.id, S\)/.test(app) && /src\/seed-icon\.js/.test(html), 'seed icon 렌더 / script');
  assert.ok(/\.seed-icon \{ fill: var\(--ui-ink\)/.test(html) && /\.node\.seed:hover text\.t/.test(html), '아이콘 검정 + SEED hover/선택 색 변화 없음');
  assert.ok(!/seed-name|SEED_DISPLAY/.test(app + html), '식물 이름 label 없음');
  assert.ok(/class="t seed-sentence"/.test(app) && /rootChildClear/.test(app) === false);
});

console.log(passed + ' passed');
