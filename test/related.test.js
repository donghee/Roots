// node test/related.test.js — 관련 문장 선택기 (read-only). 짧은 테스트만.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const { findRelatedSentences, tokenize, SAME_TREE_BONUS } = require('../src/related-sentences.js');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 7).join('\n      ')); process.exitCode = 1; } }
const IDS = Seeds.SEEDS.map((s) => s.id);
const mk = () => new PlantTree({ nodeMode: 'measured', seeds: Seeds.SEEDS });
const add = (t, pid, text) => t.addChild(pid, { text }).node.id;
const run = (t, sel, nw, extra) => findRelatedSentences(Object.assign({ tree: t, selectedNodeId: sel, newSentence: nw, seeds: Seeds.byId }, extra));

test('tokenize: 조사/stopword 제거', () => {
  assert.deepStrictEqual(tokenize('식물은 국경을 알지 못한다.'), ['식물', '국경', '알지', '못한다']);
  assert.ok(!tokenize('그러나 우리는 그것을 침입이라고 부른다').includes('그러나'));
  assert.ok(tokenize('그러나 우리는 그것을 침입이라고 부른다').includes('침입'));
});

const t = mk();
const a = add(t, IDS[0], '식물은 국경을 알지 못한다');
const same = add(t, a, '국경을 넘는 씨앗은 침입이라고 불린다');
const sib = add(t, IDS[0], '국경 근처에 핀 꽃');
const far = add(t, IDS[1], '국경을 넘는 침입종과 침입의 역사');
const other = add(t, IDS[2], '바람이 분다');
const del = add(t, IDS[3], '국경 침입 침입 국경');
t.deleteNode ? t.deleteNode(del) : (t.nodes.get(del).deleted = true);
const before = JSON.stringify(t.toJSON());

test('selected / deleted / SEED 제외, 4 TREE 전체 검색', () => {
  const r = run(t, a, '그러나 우리는 그것을 침입이라고 부른다', { limit: 50 });
  const ids = r.map((x) => x.id);
  assert.ok(!ids.includes(a) && !ids.includes(del) && !ids.some((i) => IDS.includes(i)));
  assert.ok(r.some((x) => x.seedId === IDS[0]) && r.some((x) => x.seedId === IDS[1]), '여러 TREE 에서 후보가 나온다');
  assert.ok(r.every((x) => x.seedName && typeof x.semanticScore === 'number'));
});
test('같은 TREE bonus 작동 + 구조 거리 bonus', () => {
  const r = run(t, a, '국경', { limit: 50 });
  const s = r.find((x) => x.id === same);
  assert.strictEqual(s.sameTreeBonus, SAME_TREE_BONUS); assert.strictEqual(s.treeDistanceBonus, 4);   // child = 1 hop
  assert.strictEqual(r.find((x) => x.id === sib).treeDistanceBonus, 3);                                // sibling 아님: a 와 sib 는 SEED 의 두 자식 = 2 hop
  assert.strictEqual(r.find((x) => x.id === far).sameTreeBonus, 0);
});
test('다른 TREE 의 더 관련 있는 문장이 위로 올라올 수 있다', () => {
  const r = run(t, a, '침입 침입종 역사', { limit: 5 });
  assert.strictEqual(r[0].id, far, '다른 TREE 가 같은 TREE 보다 위');
  assert.ok(r[0].semanticScore > r.find((x) => x.id === same).semanticScore);
});
test('limit 5 (기본) / 의미 없는 문장은 제외 / tree 불변', () => {
  const big = mk(); const p = add(big, IDS[0], '씨앗'); for (let i = 0; i < 12; i++) add(big, IDS[i % 4], '씨앗 이야기 ' + i + ' 번째 씨앗');
  assert.strictEqual(run(big, p, '씨앗').length, 5);
  assert.ok(!run(t, a, '국경').some((x) => x.id === other));
  assert.strictEqual(JSON.stringify(t.toJSON()), before);
});
test('fixture: 100문장 (TREE별 25), 원문 그대로, text 만 node 에 저장, solver 없이 충돌 0', () => {
  const { buildFixture } = require('../src/test-fixture.js'); const { TEST_SENTENCES } = require('../src/test-sentences.js');
  const fx = buildFixture({ nodeMode: 'measured' });
  assert.strictEqual(fx.stats.total, 100); assert.deepStrictEqual(Object.values(fx.stats.perTree), [25, 25, 25, 25]);
  assert.strictEqual(fx.tree.findConflicts().length, 0); assert.strictEqual(fx.tree.findStructuralViolations().length, 0);
  for (const sid of IDS) assert.deepStrictEqual(fx.tree.toJSON().nodes.filter((n) => n.parentId && fx.tree.rootOf(n.id) === sid).sort((a, b) => a.seq - b.seq).map((n) => n.text), TEST_SENTENCES[sid].map((d) => d.text));
  assert.ok(fx.tree.toJSON().nodes.every((n) => !('theme' in n)));
});
const Rel = require('../src/related-sentences.js');
const T5 = ['국경을 넘는 식물의 이동', '식물의 이동 경로와 도로변', '도로변 풍경과 관리', '관리 비용과 제거 정책', '제거 정책의 노동'];
const items5 = () => T5.map((text, i) => ({ role: ['related 1', 'related 2', 'related 3', 'selected', 'new'][i], text }));
const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms(a.slice(0, i).concat(a.slice(i + 1))).map((p) => [x].concat(p))));

test('orderSentencesForOutput: 120 permutation 평가, 최고 sequenceScore 선택, 문장 한 번씩, 원문 유지', () => {
  const o = Rel.orderSentencesForOutput({ sentences: items5() });
  assert.strictEqual(o.permutations, 120);
  assert.deepStrictEqual(o.sentences.map((x) => x.text).sort(), T5.slice().sort());
  assert.ok(o.sentences.some((x) => x.role === 'selected') && o.sentences.some((x) => x.role === 'new'));
  // 독립 재계산: 모든 순서의 합 중 최댓값과 같아야 한다
  const idf = Rel.makeIdf(T5), sim = (a, b) => Rel.textSimilarity(a, b, idf);
  const best = Math.max(...perms(T5).map((p) => p.slice(1).reduce((sum, t, i) => sum + sim(p[i], t), 0)));
  assert.ok(Math.abs(o.score - best) < 0.02, `${o.score} vs ${best}`);
  assert.strictEqual(o.transitions.length, 4);
  assert.ok(Math.abs(o.transitions.reduce((a, t) => a + t.score, 0) - o.score) < 0.05);
  // 관련이 사슬처럼 이어진 입력(0-1-2-3-4)을 뒤섞어 넣어도 사슬 순서(또는 그 역순)가 나온다
  const shuffled = [2, 4, 0, 3, 1].map((i) => items5()[i]);
  const ord = Rel.orderSentencesForOutput({ sentences: shuffled }).sentences.map((x) => x.text);
  assert.ok(JSON.stringify(ord) === JSON.stringify(T5) || JSON.stringify(ord) === JSON.stringify(T5.slice().reverse()), ord.join(' | '));
});
test('orderSentencesForOutput: deterministic (반복 동일) / 동점이면 입력 순서', () => {
  const a = Rel.orderSentencesForOutput({ sentences: items5() }).sentences.map((x) => x.role), b = Rel.orderSentencesForOutput({ sentences: items5() }).sentences.map((x) => x.role);
  assert.deepStrictEqual(a, b);
  const none = ['가나다', '라마바', '사아자', '차카타', '파하갈'].map((text, i) => ({ role: 'r' + i, text }));   // 공유 단어 없음 → 전부 0점 동점
  assert.deepStrictEqual(Rel.orderSentencesForOutput({ sentences: none }).sentences.map((x) => x.role), ['r0', 'r1', 'r2', 'r3', 'r4']);
});
test('composeOutput: related 3 + selected + new 모두 포함 / 원문 / 작성자가 최종 문장 순서를 따름 / 이름 없는 문장 제외', () => {
  const rel = [['국경을 넘는 식물의 이동', '민지'], ['식물의 이동 경로와 도로변', ''], ['도로변 풍경과 관리', '수현'], ['무관한 네번째', '넷'], ['무관한 다섯째', '다섯']].map(([text, name], i) => ({ id: 'n' + i, text, name, seedName: 'S', score: 9 - i }));
  const c = Rel.composeOutput({ relatedSentences: rel, selectedSentence: { id: 'x', text: '관리 비용과 제거 정책', name: undefined }, newSentence: { text: '제거 정책의 노동', name: '지우' } });
  assert.deepStrictEqual(c.sentences.slice().sort(), ['국경을 넘는 식물의 이동', '식물의 이동 경로와 도로변', '도로변 풍경과 관리', '관리 비용과 제거 정책', '제거 정책의 노동'].sort());   // 4·5번째 related 는 쓰지 않는다
  assert.deepStrictEqual(c.debug.map((d) => d.role).sort(), ['new', 'related 1', 'related 2', 'related 3', 'selected']);
  const nameOf = { 'related 1': '민지', 'related 2': null, 'related 3': '수현', selected: null, new: '지우' };
  assert.deepStrictEqual(c.authors, c.debug.map((d) => nameOf[d.role]).filter(Boolean));       // 작성자 순서 = 최종 문장 순서
  assert.strictEqual(c.attributionText, c.authors.join(', ')); assert.strictEqual(c.text, c.sentences.join('\n\n'));
  assert.strictEqual(c.ordering.permutations, 120);
  for (const bad of ['민지', '지우', 'related', 'selected', 'score', '그리고', '그런데', '그래서', '그러나']) assert.ok(!c.text.includes(bad));
});
test('composeOutput: 같은 이름 중복 유지 / 공백·null 이름 제외 / 전부 없으면 attribution 없음', () => {
  const mkRel = (names) => names.map((name, i) => ({ id: 'n' + i, text: '관련 문장 ' + i, name }));
  const c = Rel.composeOutput({ relatedSentences: mkRel(['민지', '민지', '  ']), selectedSentence: { text: 's', name: null }, newSentence: { text: 'n', name: '수현' } });
  assert.deepStrictEqual(c.authors.slice().sort(), ['민지', '민지', '수현']);
  const none = Rel.composeOutput({ relatedSentences: mkRel(['', ' ', null]), selectedSentence: { text: 's' }, newSentence: { text: 'n', name: '' } });
  assert.deepStrictEqual(none.authors, []); assert.strictEqual(none.attributionText, ''); assert.strictEqual(none.sentences.length, 5);
});
test('실제 테스트 문장: composeOutput 의 related 3 은 findRelatedSentences 상위 3개 그대로', () => {
  const { buildFixture } = require('../src/test-fixture.js');
  const t = buildFixture({ nodeMode: 'measured' }).tree, NEW = '도로변과 하천은 씨앗이 이동하는 통로가 된다';
  const sel = [...t.nodes.values()].find((n) => n.text === '빈 공간은 새로운 종이 정착할 가능성을 만든다.');
  const rel = findRelatedSentences({ tree: t, selectedNodeId: sel.id, newSentence: NEW, limit: 3, seeds: Seeds.byId });
  const c = Rel.composeOutput({ relatedSentences: rel, corpus: Rel.corpusOf(t), selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: NEW } });
  assert.deepStrictEqual(c.sentences.slice().sort(), rel.map((r) => r.text).concat([sel.text, NEW]).sort());
});
test('식물 이미지: SEED 별 경로 연결 / drawer 이미지·placeholder·로딩 실패 fallback / 출력 대표 식물 = selected 의 home SEED', () => {
  const { createSeedDrawer } = require('../src/seed-drawer.js');
  const want = { 'seed-paulownia': './assets/plants/paulownia.png', 'seed-humulus': './assets/plants/humulus.png', 'seed-ragweed': './assets/plants/ragweed.png', 'seed-sicyos': './assets/plants/sicyos.png' };
  for (const [id, img] of Object.entries(want)) { assert.strictEqual(Seeds.byId[id].image, img); assert.ok(fs.existsSync(path.join(__dirname, '..', img)), img + ' 파일 없음'); }
  const el = () => ({ textContent: '', hidden: true, dataset: {}, src: '', alt: '', handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } });
  const els = { root: el(), title: el(), image: el(), imagePlaceholder: el(), description: el(), close: el() };
  const d = createSeedDrawer({ seeds: Object.assign({}, Seeds.byId, { 'seed-none': { id: 'seed-none', name: '없음', image: null, description: '' } }), els });
  d.open('seed-ragweed'); assert.strictEqual(els.image.src, want['seed-ragweed']); assert.strictEqual(els.image.hidden, false); assert.strictEqual(els.imagePlaceholder.hidden, true);
  d.open('seed-sicyos'); assert.strictEqual(els.image.src, want['seed-sicyos']);
  els.image.handlers.error(); assert.strictEqual(els.image.hidden, true); assert.strictEqual(els.imagePlaceholder.hidden, false); assert.strictEqual(els.imagePlaceholder.textContent, '이미지 준비 중');   // 로딩 실패
  d.open('seed-none'); assert.strictEqual(els.image.hidden, true); assert.strictEqual(els.imagePlaceholder.hidden, false);                                                                      // 이미지 없음
  d.open('seed-humulus'); assert.strictEqual(els.image.hidden, false); assert.strictEqual(els.imagePlaceholder.hidden, true);                                                                   // 다음 SEED 에서 복구
  // 출력 대표 식물: related 가 다른 TREE 여도 selected 의 home SEED
  const t = require('../src/test-fixture.js').buildFixture({ nodeMode: 'measured' }).tree, NEW = '도로변과 하천은 씨앗이 이동하는 통로가 된다';
  const sel = [...t.nodes.values()].find((n) => n.text === '빈 공간은 새로운 종이 정착할 가능성을 만든다.');   // 갯오동나무 TREE
  const rel = findRelatedSentences({ tree: t, selectedNodeId: sel.id, newSentence: NEW, limit: 3, seeds: Seeds.byId });
  assert.ok(rel.some((r) => r.seedId !== 'seed-paulownia'), '다른 TREE 의 related 가 섞여 있어야 하는 사례');
  const c = Rel.composeOutput({ relatedSentences: rel, plant: Rel.plantOf(t, sel.id, Seeds.byId), selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: NEW } });
  assert.deepStrictEqual(c.plant, { seedId: 'seed-paulownia', name: '갯오동나무', image: './assets/plants/paulownia.png' });
  assert.ok(!c.text.includes('assets') && !c.text.includes('.png'));
  assert.strictEqual(Rel.composeOutput({ relatedSentences: [], selectedSentence: { text: 'a' }, newSentence: { text: 'b' } }).plant, null);
});
// ── selected 는 항상 new 보다 앞 (hard constraint) ──
test('ordering hard constraint: selected index < new index / coherence 가 더 높아도 위반 순서는 선택되지 않음 / 인접 불필요 / related 위치 자유 / deterministic', () => {
  // new 가 related 1·2 와 아주 비슷하고 selected 는 무관 → 제약이 없으면 new 가 selected 앞에 오는 순서가 최고점
  const base = { relatedSentences: [{ id: 'a', text: '국경을 넘는 식물의 이동 경로' }, { id: 'b', text: '식물의 이동 경로와 국경 도로' }, { id: 'c', text: '바다 건너 씨앗 이동' }], corpus: [] };
  const sel = { id: 's', text: '완전히 무관한 문장입니다' }, nw = { text: '국경을 넘는 식물의 이동 경로와 도로' };
  const cand = (o) => [...o.relatedSentences.map((r, i) => ({ role: 'related ' + (i + 1), text: r.text })), { role: 'selected', text: sel.text }, { role: 'new', text: nw.text }];
  const free = Rel.orderSentencesForOutput({ sentences: cand(base), corpus: [] }).sentences.map((x) => x.role);
  assert.ok(free.indexOf('new') < free.indexOf('selected'), '제약 없는 최고점 순서는 new 가 앞: ' + free.join(','));
  const c = Rel.composeOutput(Object.assign({ selectedSentence: sel, newSentence: nw }, base));
  const roles = c.debug.map((d) => d.role);
  assert.ok(roles.indexOf('selected') < roles.indexOf('new'), roles.join(','));
  assert.strictEqual(c.ordering.permutations, 120); assert.strictEqual(c.ordering.validPermutations, 60);
  // 독립 재계산: selected<new 인 모든 순서 중 최고 점수와 같다
  const idf = Rel.makeIdf(c.sentences), texts = cand(base).map((x) => x.text);
  const score = (p) => p.slice(1).reduce((sum, t, i) => sum + Rel.textSimilarity(texts[p[i]], texts[t], idf), 0);
  const best = Math.max(...perms([0, 1, 2, 3, 4]).filter((p) => p.indexOf(3) < p.indexOf(4)).map(score));
  assert.ok(Math.abs(c.ordering.score - best) < 0.02, c.ordering.score + ' vs ' + best);
  assert.deepStrictEqual(roles, Rel.composeOutput(Object.assign({ selectedSentence: sel, newSentence: nw }, base)).debug.map((d) => d.role));   // deterministic
  assert.deepStrictEqual(c.sentences.slice().sort(), texts.slice().sort());                                                                          // 원문 그대로
});
test('ordering hard constraint: 실제 테스트 문장 여러 query 에서 항상 selected < new, selected 와 new 가 떨어져 있을 수 있고 related 위치가 다양', () => {
  const t = require('../src/test-fixture.js').buildFixture({ nodeMode: 'measured' }).tree, texts = [...t.nodes.values()].filter((n) => n.parentId).map((n) => n.text);
  const corpus = Rel.corpusOf(t); let apart = 0, relFirst = 0, relLast = 0;
  texts.forEach((selText, i) => {
    const sel = [...t.nodes.values()].find((n) => n.text === selText), NEWQ = texts[(i * 7 + 3) % texts.length];
    const rel = Rel.findDiverseRelated({ tree: t, selectedNodeId: sel.id, newSentence: NEWQ, count: 3, weight: 0.35, seeds: Seeds.byId });
    const c = Rel.composeOutput({ relatedSentences: rel, corpus, selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: NEWQ } });
    const roles = c.debug.map((d) => d.role), si = roles.indexOf('selected'), ni = roles.indexOf('new');
    assert.ok(si < ni, `${i}: ${roles.join(',')}`);
    if (ni - si > 1) apart++; if (roles[0].startsWith('related')) relFirst++; if (roles[4].startsWith('related')) relLast++;
  });
  assert.ok(apart > 0, 'selected 와 new 가 떨어져 있는 결과도 나와야 한다'); assert.ok(relFirst > 0 && relLast > 0);
});

// ── related 선택 diversity ──
test('diversity: 첫 related 는 최고 relevance / 비슷한 문장은 penalty 로 내려감 / weight 0 이면 top-N / TREE 강제 없음 / deterministic / 후보 부족', () => {
  const mk = (id, text, score, seedId) => ({ id, text, score, seedId: seedId || 'seed-ragweed' });
  const A = mk('a', '생태계교란종이라는 명칭은 과학적 분류이면서 사회적 메시지이기도 하다', 50), B = mk('b', '문제종이라는 명칭은 과학적 분류이면서 사회적 판단이기도 하다', 48), C = mk('c', '바람이 불면 씨앗이 멀리 날아간다', 30), D = mk('d', '강변과 빈터에 새로운 식물이 자리 잡는다', 29);
  const idf = Rel.makeIdf([A, B, C, D].map((x) => x.text));
  const sim = Rel.textSimilarity(A.text, B.text, idf); assert.ok(sim > 40, 'A·B 는 서로 비슷해야 하는 사례: ' + sim);
  const run = (w, cands, n) => Rel.selectDiverseRelated({ candidates: cands || [A, B, C, D], count: n == null ? 3 : n, weight: w, idf });
  const plain = run(0).map((x) => x.id), div = run(0.35);
  assert.deepStrictEqual(plain, ['a', 'b', 'c']);                                                    // weight 0 = 기존 top-N
  assert.strictEqual(div[0].id, 'a'); assert.strictEqual(div[0].diversity.penalty, 0); assert.strictEqual(div[0].diversity.adjusted, 50);   // 첫 번째는 기존 최고 relevance
  assert.deepStrictEqual(div.map((x) => x.id), ['a', 'c', 'd']);                                     // B 는 relevance 가 높아도 A 와 비슷해서 밀린다
  const bDiv = run(0.35, [A, B], 2)[1].diversity;                                                    // B 의 penalty = A 와의 similarity × weight
  assert.ok(Math.abs(bDiv.penalty - sim * 0.35) < 0.02 && bDiv.similarTo === 'a' && Math.abs(bDiv.adjusted - (48 - sim * 0.35)) < 0.02);
  assert.ok(div.every((x) => x.seedId === 'seed-ragweed'));                                          // 같은 TREE 여도 허용 (TREE diversity 강제 없음)
  assert.deepStrictEqual(run(0.35).map((x) => x.id), div.map((x) => x.id));                          // deterministic
  assert.deepStrictEqual(run(0.35, [A, B]).map((x) => x.id), ['a', 'b']);                            // 후보가 count 미만이면 가능한 만큼만
  assert.deepStrictEqual(run(0.35, []), []);
  assert.deepStrictEqual(div.map((x) => x.score), [50, 30, 29]);                                     // 기존 relevance score 필드는 바뀌지 않는다
});
console.log(`\n${passed} passed`);
