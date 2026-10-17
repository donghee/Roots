// node test/intro-sentence.test.js — 가로선 위 첫 문장(intro) = SEED 의 첫 child 인 일반 sentence node (SEED 는 text 없는 root anchor)
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const Related = require('../src/related-sentences.js');
const CFG = require('../src/config.js');
const AdminData = require('../src/admin-data.js');
const fs = require('fs'), path = require('path');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const withIntro = Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: Seeds.introId(s.id), text: Seeds.INITIAL_INTRO_TEXT[s.id] || '' } }));   // app.js newTree 와 같은 입력
const mk = (opts) => new PlantTree(Object.assign({ nodeMode: 'measured', seeds: withIntro }, opts));
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('구조: root 5 + intro 5 = 10 node, intro 는 root 의 일반 child (depth 1), id 규칙 intro-<slug>', () => {
  const t = mk();
  assert.strictEqual(t.roots.length, 5); assert.strictEqual(t.nodes.size, 10);
  assert.deepStrictEqual(t.roots.map((id) => Seeds.introId(id)), ['intro-paulownia', 'intro-humulus', 'intro-ragweed', 'intro-solidago', 'intro-paspalum']);
  for (const r of t.roots) {
    const root = t.nodes.get(r), intro = t.nodes.get(Seeds.introId(r));
    assert.strictEqual(root.text, ''); assert.strictEqual(root.h, 0);
    assert.strictEqual(intro.parentId, r); assert.deepStrictEqual(root.children, [intro.id]);
    assert.strictEqual(t.rootOf(intro.id), r); assert.strictEqual(intro.level, 1); assert.strictEqual(intro.fontWeight, t.cfg.FONT_WEIGHT);
    assert.strictEqual(intro.y, root.top + t.cfg.LEVEL_STEP);
  }
  assert.strictEqual(t.nodes.get('intro-ragweed').text, '가을마다 피어나는 노란꽃에는 여전히 곤충이 찾아온다.');
  assert.strictEqual(t.nodes.get('intro-solidago').text, ''); assert.strictEqual(t.nodes.get('intro-paspalum').text, '');
  assert.strictEqual(t.findConflicts().length, 0);
});

test('seedSentence metadata 제거: SEEDS 에 문장 없음, 초기 text 는 INITIAL_INTRO_TEXT 한 곳, renderer 에 하드코딩 없음', () => {
  assert.ok(Seeds.SEEDS.every((s) => !('seedSentence' in s)));
  for (const f of ['src/app.js', 'src/layout.js', 'src/config.js', 'src/related-sentences.js', 'src/admin-data.js', 'src/admin.js'])
    for (const x of Object.values(Seeds.INITIAL_INTRO_TEXT).filter(Boolean)) assert.ok(!rd(f).includes(x), f + ' 에 intro 문장 하드코딩');
  assert.ok(!/seed-sentence|seedSentence/.test(rd('src/app.js') + rd('index.html')), '별도 SEED 문장 renderer 없음');
});

test('저장 / 불러오기: intro 도 일반 node 로 round-trip (id / text / parent 유지)', () => {
  const t = mk(), t2 = PlantTree.fromJSON(JSON.parse(JSON.stringify(t.toJSON())), { nodeMode: 'measured' });
  assert.strictEqual(t2.nodes.size, 10);
  for (const r of t2.roots) assert.strictEqual(t2.nodes.get(Seeds.introId(r)).text, t.nodes.get(Seeds.introId(r)).text);
});

test('participant: intro 아래에 일반 child 작성 (parentId = intro id), 이어서 다른 child 도 가능', () => {
  const t = mk(), r = t.addChild('intro-ragweed', { text: '꽃가루는 알레르기를 일으킨다.' });
  assert.ok(!r.unresolved); assert.strictEqual(r.node.parentId, 'intro-ragweed');
  assert.deepStrictEqual(t.nodes.get('intro-ragweed').children, [r.node.id]);
  assert.strictEqual(t.rootOf(r.node.id), 'seed-ragweed'); assert.strictEqual(t.findConflicts().length, 0);
});

const tree = () => {
  const t = mk(), a = t.addChild('intro-humulus', { text: '몸을 치유하던 풀의 쓰임을 기억한다.' }).node.id;
  t.addChild('intro-ragweed', { text: '곤충은 노란꽃을 찾아온다.' }); t.addChild('intro-paulownia', { text: '낯선 풀이 해안가에서 자란다.' });
  const d = t.addChild(a, { text: '약이던 풀이 해로운 풀이라 불린다.' }).node.id;
  t.addChild(d, { text: '자연을 해치는 풀의 이름은 누가 정했을까.' }); t.addChild('intro-humulus', { text: '풀과 사람의 몸은 오래 이어져 있었다.' });
  return { t, a, d };
};
const find = (t, sel, nw, extra) => Related.findRelatedSentences(Object.assign({ tree: t, selectedNodeId: sel, newSentence: nw, seeds: Seeds.byId, limit: Infinity }, extra));

test('related: intro 가 candidate pool 에 포함 (SEED root 와 빈 intro 는 제외), 선택된 intro 자신은 제외', () => {
  const { t } = tree(), ids = find(t, 'intro-ragweed', '노란꽃에 곤충이 날아온다', { includeZero: true }).map((x) => x.id);
  assert.ok(ids.includes('intro-humulus') && ids.includes('intro-paulownia'));
  assert.ok(!ids.includes('intro-ragweed') && !ids.includes('intro-solidago') && !ids.includes('intro-paspalum') && !ids.some((i) => i.startsWith('seed-')));
});

test('related: intro 를 선택해도 query = selected intro + new sentence (일반 문장과 동일), sameTree / treeDistance 도 동일 규칙', () => {
  const { t, a } = tree();
  const onlyIntro = find(t, 'intro-humulus', '전혀 관계없는 말');   // intro text 만으로 매칭되는 후보가 있어야 한다 (new 와는 무관)
  assert.ok(onlyIntro.some((x) => x.id === a), 'intro 문장의 단어가 query 에 들어간다');
  const same = onlyIntro.find((x) => x.id === a);
  assert.strictEqual(same.treeDistance, 1); assert.strictEqual(same.sameTreeBonus, Related.SAME_TREE_BONUS); assert.strictEqual(same.treeDistanceBonus, Related.DISTANCE_BONUS[1]);
});

test('composition: intro 선택 → related 3 + selected(intro) 1 + new 1 = 5문장, intro 는 정확히 한 번', () => {
  const { t } = tree(), sel = t.nodes.get('intro-humulus'), nw = '풀의 쓰임이 바뀌었다';
  const rel = Related.findDiverseRelated({ tree: t, selectedNodeId: sel.id, newSentence: nw, count: 3, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
    nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, relation: CFG.RELATION, context: CFG.CONTEXT });
  const out = Related.composeOutput({ relatedSentences: rel, relatedCount: 3, corpus: Related.corpusOf(t), plant: Related.plantOf(t, sel.id, Seeds.byId),
    selectedSentence: { id: sel.id, text: sel.text, name: sel.name }, newSentence: { text: nw, name: '' }, context: CFG.CONTEXT });
  assert.strictEqual(out.sentences.length, 5); assert.strictEqual(out.sentences.filter((s) => s === sel.text).length, 1);
  assert.ok(out.sentences.includes(nw)); assert.ok(out.sentences.indexOf(sel.text) < out.sentences.indexOf(nw), 'selected 가 new 보다 앞');
  assert.strictEqual(out.plant.seedId, 'seed-humulus');
});

test('admin: intro 수정 가능 (기존 editNode 경로), 삭제 불가, 수정 후 같은 text 를 related / corpus 가 본다, 빈 intro 는 작성 가능', () => {
  const repair = mk({ solver: 'repair' });
  assert.strictEqual(AdminData.deleteSentence(repair, 'intro-ragweed').reason, 'intro');
  assert.ok(AdminData.editSentence(repair, 'intro-ragweed', { text: '수정된 첫 문장', name: '' }).ok);
  assert.strictEqual(repair.nodes.get('intro-ragweed').text, '수정된 첫 문장'); assert.ok(Related.corpusOf(repair).includes('수정된 첫 문장'));
  assert.ok(AdminData.editSentence(repair, 'intro-solidago', { text: '양미역취 첫 문장', name: '' }).ok);
  assert.strictEqual(repair.nodes.get('intro-solidago').text, '양미역취 첫 문장');
  const rows = AdminData.sentenceRows(repair); assert.strictEqual(rows.filter((r) => r.intro).length, 5);
  assert.strictEqual(AdminData.summarize(rows, []).total, 0, '요약 문장 수는 participant 문장만');
  assert.strictEqual(AdminData.editSentence(repair, 'seed-ragweed', { text: 'x' }).reason, 'seed');
});

test('participant 화면(정적): SEED root 클릭은 작성 UI 를 열지 않고, 빈 intro 는 그리지 않으며, composeFor 에 root 예외 없음', () => {
  const app = rd('src/app.js');
  assert.ok(/g\.classList\.contains\('seed'\)\) return;/.test(app) && /isBlank/.test(app));
  assert.ok(!/sel\.parentId \? sel\.text/.test(app + rd('src/related-sentences.js')), 'selected 문장 예외 제거');
  assert.ok(/svg\.viewer \.node:not\(\.seed\) \{ pointer-events: none/.test(rd('index.html')), 'viewer 는 intro 클릭 없음');
});

test('intro 정책: reset 은 현재 text 유지 + 하위 문장만 삭제, 삭제 보호, 사라진 intro 만 복구 (기존 text 불변)', () => {
  const app = rd('src/app.js');
  assert.ok(/newTree\(prev\)|newTree = \(prev\)/.test(app) && /introTextOf/.test(app), 'newTree 는 현재 intro text 를 읽는다');
  assert.ok(/newTree\(A\.tree\)/.test(rd('src/layout-lab.js')), 'Lab 초기화는 현재 tree 를 넘긴다');
  const t = mk(); t.protect(Seeds.SEEDS.map((x) => Seeds.introId(x.id)));
  t.editNode('intro-ragweed', { text: '관리자가 쓴 첫 문장' }); t.addChild('intro-ragweed', { text: '하위 문장' });
  assert.strictEqual(t.deleteNode('intro-ragweed').reason, 'intro');
  assert.strictEqual(t.ensureIntro('seed-ragweed', 'intro-ragweed', '덮어쓰면 안 됨'), false);
  assert.strictEqual(t.nodes.get('intro-ragweed').text, '관리자가 쓴 첫 문장');
  const json = t.toJSON(); json.nodes = json.nodes.filter((d) => d.id !== 'intro-solidago');
  json.nodes.forEach((d) => { if (d.parentId === 'seed-solidago') d.parentId = null; });   // (children 은 fromJSON 이 parentId 로 다시 만든다)
  const r = PlantTree.fromJSON(json, { nodeMode: 'measured' }); r.nodes.get('seed-solidago').children = [];
  assert.strictEqual(r.ensureIntro('seed-solidago', 'intro-solidago', Seeds.INITIAL_INTRO_TEXT['solidago'] || ''), true);
  assert.ok(r.nodes.get('intro-solidago') && r.nodes.get('seed-solidago').children[0] === 'intro-solidago');
});

const TEXTS = { 'seed-ragweed': 'A', 'seed-humulus': 'B', 'seed-paulownia': 'C', 'seed-solidago': '', 'seed-paspalum': '' };
const introSeeds = () => Seeds.SEEDS.map((s) => Object.assign({}, s, { intro: { id: Seeds.introId(s.id), text: TEXTS[s.id] } }));
const checkIntros = (t, label) => {
  assert.strictEqual(t.roots.length, 5, label);
  for (const r of t.roots) {
    const intro = t.nodes.get(Seeds.introId(r));
    assert.ok(intro && !intro.deleted, label + ': ' + r + ' intro 존재');
    assert.strictEqual(intro.text, TEXTS[r], label + ': ' + r + ' text 유지');
    assert.deepStrictEqual(t.nodes.get(r).children, [intro.id], label + ': SEED 의 child 는 intro 하나뿐');
  }
};
const lab = rd('src/layout-lab.js');
const parentFor = (t, id) => { const n = t.nodes.get(id); return n && !n.parentId ? Seeds.introId(id) : id; };   // layout-lab.js 의 parentFor 와 같은 규칙

test('Layout Lab: 빈 intro(양미역취 / 털물참새피)도 node 가 존재하고, add 경로(SEED 자식 / 중간 / 랜덤)가 모두 intro 5개를 유지한다', () => {
  assert.ok(/const parentFor/.test(lab) && /const requireIntros/.test(lab), 'Lab 이 공통 helper 를 쓴다');
  assert.ok((lab.match(/requireIntros\(\)/g) || []).length >= 3, 'addMany / seed-child / random 이 add 직전에 ensure');
  const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: introSeeds() }); t.protect(Seeds.SEEDS.map((x) => Seeds.introId(x.id)));
  assert.strictEqual(t.nodes.size, 10); checkIntros(t, '초기');
  const add = (pid, i) => t.addChild(parentFor(t, pid), { text: '추가 ' + i, name: '' });
  for (const r of t.roots) add(r, 0);
  for (let i = 0; i < 40; i++) { const ids = t.solid.map((x) => x.id); add(ids[(i * 7) % ids.length], i); }
  for (const r of t.roots) { assert.strictEqual(t.nodes.get(r).children.length, 1, 'root 에 직접 달린 문장 없음: ' + r); assert.strictEqual(t.nodes.get(Seeds.introId(r)).text, TEXTS[r]); }
  const j = PlantTree.fromJSON(JSON.parse(JSON.stringify(t.toJSON())), { nodeMode: 'measured', solver: 'repair' });
  assert.strictEqual(j.nodes.get('intro-solidago').text, ''); assert.strictEqual(j.nodes.get('intro-paspalum').text, '');
});

test('Layout Lab: 테스트 문장 문장 fixture (SEED 3개 × 25) = 처음부터 5 root + 5 intro 위에 배치 (intro text 유지, 충돌 없음)', () => {
  const { buildFixture } = require('../src/test-fixture.js');
  const fx = buildFixture({ nodeMode: 'measured', intros: true, introTexts: TEXTS });
  const t = fx.tree;
  assert.strictEqual(fx.stats.total, 75, 'intro 는 문장 수에 넣지 않는다'); assert.strictEqual(fx.stats.conflicts, 0); assert.strictEqual(fx.stats.structural, 0);
  for (const r of t.roots) { const intro = t.nodes.get(Seeds.introId(r)); assert.ok(intro, r); assert.strictEqual(intro.text, TEXTS[r]); assert.strictEqual(intro.parentId, r); assert.strictEqual(t.nodes.get(r).children.length, 1); }
  assert.strictEqual(t.roots.length, 5);
  assert.ok(t.addChild('intro-solidago', { text: '양미역취 첫 문장 아래', name: '' }).node);
  assert.strictEqual(buildFixture({ nodeMode: 'measured' }).tree.nodes.get('intro-ragweed'), undefined, '기본값(intros 없음)은 기존 fixture 그대로');
});

test('Layout Lab: 초기화 = 현재(admin 입력) text 유지 + 5 root + 5 intro 만 (빈 text 포함)', () => {
  const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: introSeeds() });
  t.addChild('intro-ragweed', { text: '하위' });
  const introTextOf = (prev, id) => { const n = prev && prev.nodes.get(Seeds.introId(id)); return n ? n.text : (Seeds.INITIAL_INTRO_TEXT[id] || ''); };   // app.js 와 같은 규칙
  const r = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((x) => Object.assign({}, x, { intro: { id: Seeds.introId(x.id), text: introTextOf(t, x.id) } })) });
  assert.strictEqual(r.nodes.size, 10); checkIntros(r, '초기화');
});

console.log(passed + ' passed');
