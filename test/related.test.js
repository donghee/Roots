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
test('fixture: 75문장 (문장이 있는 TREE 3개 × 25; 양미역취 / 털물참새피는 SEED 만, 문장 fixture 는 별도 작업), 원문 그대로, text 만 node 에 저장, solver 없이 충돌 0', () => {
  const { buildFixture } = require('../src/test-fixture.js'); const { TEST_SENTENCES } = require('../src/test-sentences.js');
  const fx = buildFixture({ nodeMode: 'measured' });
  assert.strictEqual(fx.stats.total, 75); assert.deepStrictEqual(Object.values(fx.stats.perTree), [25, 25, 25]);
  assert.strictEqual(fx.tree.findConflicts().length, 0); assert.strictEqual(fx.tree.findStructuralViolations().length, 0);
  for (const sid of IDS) assert.deepStrictEqual(fx.tree.toJSON().nodes.filter((n) => n.parentId && fx.tree.rootOf(n.id) === sid).sort((a, b) => a.seq - b.seq).map((n) => n.text), (TEST_SENTENCES[sid] || []).map((d) => d.text));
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
  const want = { 'seed-paulownia': './assets/plants/paulownia.png', 'seed-humulus': './assets/plants/humulus.png', 'seed-ragweed': './assets/plants/ragweed.png' };
  assert.strictEqual(Seeds.byId['seed-solidago'].image, null); assert.strictEqual(Seeds.byId['seed-paspalum'].image, null);   // 이미지 미정 → drawer placeholder
  for (const [id, img] of Object.entries(want)) { assert.strictEqual(Seeds.byId[id].image, img); assert.ok(fs.existsSync(path.join(__dirname, '..', img)), img + ' 파일 없음'); }
  const el = () => ({ textContent: '', hidden: true, dataset: {}, src: '', alt: '', handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } });
  const els = { root: el(), title: el(), image: el(), imagePlaceholder: el(), description: el(), close: el() };
  const d = createSeedDrawer({ seeds: Object.assign({}, Seeds.byId, { 'seed-none': { id: 'seed-none', name: '없음', image: null, description: '' } }), els });
  d.open('seed-ragweed'); assert.strictEqual(els.image.src, want['seed-ragweed']); assert.strictEqual(els.image.hidden, false); assert.strictEqual(els.imagePlaceholder.hidden, true);
  d.open('seed-solidago'); assert.strictEqual(els.image.hidden, true); assert.strictEqual(els.imagePlaceholder.hidden, false);   // 이미지 없는 SEED
  els.image.handlers.error(); assert.strictEqual(els.image.hidden, true); assert.strictEqual(els.imagePlaceholder.hidden, false); assert.strictEqual(els.imagePlaceholder.textContent, '이미지 준비 중');   // 로딩 실패
  d.open('seed-none'); assert.strictEqual(els.image.hidden, true); assert.strictEqual(els.imagePlaceholder.hidden, false);                                                                      // 이미지 없음
  d.open('seed-humulus'); assert.strictEqual(els.image.hidden, false); assert.strictEqual(els.imagePlaceholder.hidden, true);                                                                   // 다음 SEED 에서 복구
  // 출력 대표 식물: related 가 다른 TREE 여도 selected 의 home SEED
  const t = require('../src/test-fixture.js').buildFixture({ nodeMode: 'measured' }).tree, NEW = '도로변과 하천은 씨앗이 이동하는 통로가 된다';
  const sel = [...t.nodes.values()].find((n) => n.text === '빈 공간은 새로운 종이 정착할 가능성을 만든다.');   // 갯오동나무 TREE
  const rel = findRelatedSentences({ tree: t, selectedNodeId: sel.id, newSentence: NEW, limit: 3, seeds: Seeds.byId });
  assert.ok(rel.some((r) => r.seedId !== 'seed-paulownia'), '다른 TREE 의 related 가 섞여 있어야 하는 사례');
  const c = Rel.composeOutput({ relatedSentences: rel, plant: Rel.plantOf(t, sel.id, Seeds.byId), selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: NEW } });
  assert.deepStrictEqual(c.plant, { seedId: 'seed-paulownia', name: '뿌리 내릴 수 없는 땅의 힘', image: './assets/plants/paulownia.png' });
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
// ── context progression (실험) ──
test('context: 방향성 marker bonus / redundancy penalty / weight 0 이면 기존 순서 / selected<new · 원문 · deterministic', () => {
  const CTX = require('../src/config.js').CONTEXT, idf = Rel.makeIdf([]);
  const conn = (a, b) => Rel.connectionScore(Rel.analyzeContext(a, CTX), Rel.analyzeContext(b, CTX), Rel.textSimilarity(a, b, idf), CTX);
  const A = '빠르게 자라는 능력은 장점이기도 하고 문제로 불리기도 한다.', B = '그러나 빠르게 자라는 능력을 곧 피해라고 단정할 수는 없다';
  assert.ok(conn(A, B).contrastBonus === CTX.CONTRAST_BONUS && conn(B, A).contrastBonus === 0, 'A → 그러나 B 방향에만 contrast');
  const Q = '관리의 성공을 단순히 개체 수 감소만으로 판단할 수 있을까.', R = '관리의 성공은 제거한 자리에 무엇이 자라는지로 판단한다';
  assert.ok(conn(Q, R).questionBonus > conn(R, Q).questionBonus, '질문 → 응답 방향이 더 높다');
  const C = '확산의 원인을 식물의 번식력만으로 설명하기는 어렵다.', D = '따라서 확산의 책임을 식물에게만 돌리기 어렵다';
  assert.ok(conn(C, D).consequenceBonus > 0 && conn(D, C).consequenceBonus === 0);
  assert.ok(conn(A, A).redundancyPenalty > 0 && conn(A, A).expansionBonus === 0, '같은 문장 반복에는 redundancy penalty');
  assert.strictEqual(conn('식물은 국경을 모른다', '바람이 분다').contextProgressionScore, 0, '주제 연결이 없으면 marker 만으로 bonus 없음');
  const zero = Object.assign({}, CTX); for (const k of Object.keys(zero)) if (/_BONUS$|_WEIGHT$/.test(k)) zero[k] = 0;
  const t = require('../src/test-fixture.js').buildFixture({ nodeMode: 'measured' }).tree, nodes = [...t.nodes.values()].filter((n) => n.parentId), corpus = Rel.corpusOf(t);
  let changed = 0;
  nodes.forEach((sel, i) => {
    const nn = nodes[(i * 13 + 5) % nodes.length]; if (nn === sel) return;
    nn.deleted = true;   // new 는 아직 tree 에 없는 문장처럼
    const rel = Rel.findDiverseRelated({ tree: t, selectedNodeId: sel.id, newSentence: nn.text, count: 3, weight: 0.35, seeds: Seeds.byId });
    const go = (context) => Rel.composeOutput({ relatedSentences: rel, corpus, selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: nn.text }, context });
    const base = go(undefined), off = go(zero), on = go(CTX), roles = (c) => c.debug.map((d) => d.role).join();
    nn.deleted = false;
    assert.strictEqual(roles(off), roles(base), 'weight 0 = 기존 순서'); assert.strictEqual(off.ordering.score, base.ordering.score);
    assert.ok(roles(on).indexOf('selected') < roles(on).indexOf('new'), roles(on));
    assert.deepStrictEqual(on.sentences.slice().sort(), base.sentences.slice().sort());   // 원문 그대로, 순서만
    assert.strictEqual(roles(on), roles(go(CTX)));                                       // deterministic
    assert.ok(on.ordering.transitions.every((x) => x.score === x.connectionScore && 'redundancyPenalty' in x && 'perspectiveShiftBonus' in x));
    assert.ok(!/semantic|Bonus|redundancy|connection/.test(on.text));
    if (roles(on) !== roles(base)) changed++;
  });
  assert.ok(changed > 0, 'context 를 켜면 일부 순서는 바뀐다');
});
// ── duplicate suppression ──
test('duplicate: selected / new / 이미 뽑힌 related 와 같은 text 제외 / near duplicate 강한 감점 / 일반 유사 문장은 선택 가능 / print 원문 그대로', () => {
  const CFG = require('../src/config.js'), Print = require('../src/print.js');
  const mk = (id, text, score) => ({ id, text, score, seedId: 'seed-ragweed' });
  const S = '침입이라는 단어는 식물보다 우리의 시선을 먼저 설명한다.', N = '빠른 확산은 그 자체로 피해를 의미하지 않는다.';
  const cands = [mk('s', S + ' ', 90), mk('n', ' ' + N, 80), mk('a', '생태계교란종이라는 명칭은 과학적 분류이면서 사회적 메시지이기도 하다.', 50), mk('a2', '생태계교란종이라는 명칭은 과학적 분류이면서 사회적 메시지이기도 하다.', 49),
    mk('a3', '생태계교란종이라는 명칭은 과학적 분류이면서 사회적 메시지이기도 하다', 48), mk('b', '문제종이라는 명칭은 과학적 분류이면서 사회적 판단이기도 하다', 47), mk('c', '바람이 불면 씨앗이 멀리 날아간다', 20)];
  const idf = Rel.makeIdf(cands.map((x) => x.text));
  const run = (c, extra) => Rel.selectDiverseRelated(Object.assign({ candidates: c || cands, count: 3, weight: 0, idf, selectedText: S, newText: N,
    nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY }, extra));
  const r = run();
  assert.deepStrictEqual(r.map((x) => x.id), ['a', 'b', 'c'], r.map((x) => x.id).join());   // s / n (trim 후 같음), a2 (exact), a3 (마침표만 다름 → near dup) 제외, b (sim>40 이지만 < 95) 는 선택
  assert.ok(Rel.textSimilarity(cands[2].text, cands[5].text, idf) > 40);
  const nd = run([cands[2], cands[4]], { count: 2 })[1];                                       // 후보가 near dup 뿐이면 남지만 강하게 감점
  assert.strictEqual(nd.id, 'a3'); assert.strictEqual(nd.diversity.nearDuplicatePenalty, CFG.NEAR_DUPLICATE_PENALTY); assert.strictEqual(nd.diversity.nearDuplicate.to, 'a');
  assert.strictEqual(nd.diversity.adjusted, 48 - CFG.NEAR_DUPLICATE_PENALTY);
  assert.strictEqual(run([mk('x', S.replace('.', ''), 60), cands[6]], { count: 1 })[0].id, 'c');   // selected 의 near dup 도 감점
  assert.deepStrictEqual(run().map((x) => x.text), r.map((x) => x.text));                       // deterministic
  // 실제 흐름: new 원본 node 가 tree 에 있어도 (테스트 harness) 자기복제가 related 로 들어오지 않는다
  const t = require('../src/test-fixture.js').buildFixture({ nodeMode: 'measured' }).tree, nodes = [...t.nodes.values()].filter((n) => n.parentId), corpus = Rel.corpusOf(t);
  nodes.forEach((sel, i) => {
    const NEWQ = nodes[(i * 7 + 3) % nodes.length].text;
    const go = () => { const rel = Rel.findDiverseRelated({ tree: t, selectedNodeId: sel.id, newSentence: NEWQ, count: 3, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY });
      return { rel, out: Rel.composeOutput({ relatedSentences: rel, corpus, selectedSentence: { id: sel.id, text: sel.text }, newSentence: { text: NEWQ }, context: CFG.CONTEXT }) }; };
    const { rel, out } = go(), texts = rel.map((x) => x.text.trim());
    assert.ok(!texts.includes(NEWQ.trim()) && !texts.includes(sel.text.trim()) && new Set(texts).size === texts.length, i + '');
    assert.strictEqual(out.debug.map((d) => d.role).join(), go().out.debug.map((d) => d.role).join());   // context ordering deterministic
    const pd = Print.buildPrintData(out, CFG.SITE_TITLE);
    assert.deepStrictEqual(pd.sentences.slice().sort(), rel.map((x) => x.text).concat([sel.text, NEWQ]).sort());   // 원문 그대로
  });
});
// ── relation reranking (후보 선택 단계, 약하게) ──
{
  const CFG = require('../src/config.js'), R = require('../src/related-sentences.js');
  const REL = CFG.RELATION, base = { count: 3, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId, nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, context: CFG.CONTEXT };
  const rt = mk(), A = add(rt, IDS[0], '외래 식물은 도시의 빈터에서 자란다');
  const neutral = add(rt, IDS[1], '빈터의 식물은 관리 대상이 된다'), contra = add(rt, IDS[1], '그러나 빈터의 식물은 관리 대상이 아니다');
  add(rt, IDS[2], '외래 식물의 씨앗은 바람을 타고 빈터로 온다'); add(rt, IDS[3], '관리 대상이 된 빈터의 식물은 결국 제거된다');
  const nearDup = add(rt, IDS[3], '빈터의 식물을 관리해야 할까');
  const NEWQ = '빈터의 식물을 관리해야 할까?', q = Object.assign({ tree: rt, selectedNodeId: A, newSentence: NEWQ }, base);

  test('relation: semantic 이 비슷한 후보 중 관계(대조/질문→응답)가 있는 문장이 위로 / relation 끄면 기존 순서', () => {
    const b = R.findDiverseRelated(Object.assign({}, q, { count: 5 })).map((x) => x.id), e = R.findDiverseRelated(Object.assign({}, q, { count: 5, relation: REL }));
    const ei = e.map((x) => x.id), c = e.find((x) => x.id === contra);
    assert.ok(b.indexOf(neutral) < b.indexOf(contra), '기존: 동점이면 id 순');
    assert.ok(ei.indexOf(contra) < ei.indexOf(neutral), '실험: 대조 문장이 위');
    assert.ok(c.relationSignals.includes('contrast') && c.relationSignals.includes('question') && c.relationFrom === 'new');
    assert.deepStrictEqual(R.findDiverseRelated(Object.assign({}, q, { relation: Object.assign({}, REL, { ENABLED: false }) })).map((x) => x.id), R.findDiverseRelated(q).map((x) => x.id));
  });

  test('relation: redundancy 는 relation 과 분리 — near duplicate 는 relation 0 + 강한 감점으로 선택되지 않음 / finalCandidateScore 구조', () => {
    const e = R.findDiverseRelated(Object.assign({}, q, { relation: REL }));
    assert.ok(!e.some((x) => x.id === nearDup));
    const all = R.findDiverseRelated(Object.assign({}, q, { relation: REL, count: 10 })), nd = all.find((x) => x.id === nearDup);
    assert.strictEqual(nd.relationScore, 0); assert.ok(nd.diversity.nearDuplicate && nd.diversity.redundancyPenalty >= CFG.NEAR_DUPLICATE_PENALTY);
    for (const x of all) assert.ok(Math.abs(x.diversity.finalCandidateScore - (x.semanticScore + x.sameTreeBonus + x.treeDistanceBonus + x.relationScore - x.diversity.redundancyPenalty)) < 0.02, 'final = sem + tree + relation − redundancy');
  });

  const { buildFixture } = require('../src/test-fixture.js'), ft = buildFixture({ nodeMode: 'measured' }).tree;
  const fsel = [...ft.nodes.values()].filter((n) => n.parentId).filter((_, i) => i % 5 === 0);
  const FNEW = ['왜 어떤 식물만 침입종이라고 불릴까?', '그래서 우리는 그 식물을 제거하기 시작했다.', '하지만 모든 외래 식물이 해로운 것은 아니다.', '이 풀은 도로를 따라 번졌다.'];
  test('relation: semantic 이 낮은 후보는 marker 만으로 올라오지 않음 (gate / 상한) — 실제 테스트 문장 80 query', () => {
    for (const s of fsel) for (const nw of FNEW) {
      const fq = Object.assign({ tree: ft, selectedNodeId: s.id, newSentence: nw }, base);
      const pool = R.findRelatedSentences({ tree: ft, selectedNodeId: s.id, newSentence: nw, limit: Infinity });
      const e = R.findDiverseRelated(Object.assign({}, fq, { relation: REL, count: REL.POOL_SIZE }));
      for (const x of e) {
        if (x.semanticScore < REL.MIN_SEMANTIC) assert.strictEqual(x.relationScore, 0, 'gate: ' + x.text);
        assert.ok(x.relationScore <= REL.MAX_BONUS + 1e-9 && x.relationScore <= x.semanticScore * REL.MAX_SEMANTIC_RATIO + 0.01, '상한');
      }
      const poolIds = new Set(pool.slice(0, REL.POOL_SIZE).map((x) => x.id));
      for (const x of R.findDiverseRelated(Object.assign({}, fq, { relation: REL }))) assert.ok(poolIds.has(x.id), '1단계 후보군 밖 문장은 선택되지 않음');
      const top0 = R.findDiverseRelated(Object.assign({}, fq, { relation: REL, weight: 0, count: 1 }))[0], bTop = pool[0];   // diversity 를 끄면 1위 변경은 relation 상한 안에서만
      assert.ok(top0.score >= bTop.score - REL.MAX_BONUS - 1e-9, 'relation 은 MAX_BONUS 이내의 차이만 뒤집는다');
    }
  });

  test('relation: 최종 ordering 은 그대로 — selected < new hard constraint / related 3 은 실험 선택 결과', () => {
    for (const s of fsel.slice(0, 8)) for (const nw of FNEW) {
      const rel = R.findDiverseRelated(Object.assign({ tree: ft, selectedNodeId: s.id, newSentence: nw }, base, { relation: REL }));
      const out = R.composeOutput({ relatedSentences: rel, relatedCount: 3, corpus: R.corpusOf(ft), selectedSentence: { id: s.id, text: s.text }, newSentence: { text: nw }, context: CFG.CONTEXT });
      const roles = out.debug.map((d) => d.role);
      assert.ok(roles.indexOf('selected') < roles.indexOf('new'));
      assert.deepStrictEqual(out.debug.filter((d) => d.role.startsWith('related')).map((d) => d.id).sort(), rel.map((x) => x.id).sort());
      assert.ok(out.debug.filter((d) => d.role.startsWith('related')).every((d) => typeof d.relationScore === 'number' && Array.isArray(d.relationSignals)), 'debug 에 relation 정보');
    }
  });
}

// ── 관계 판정 정확도 (후보 선택 / 최종 ordering 공통 connectionScore) ──
{
  const CFG = require('../src/config.js'), R = require('../src/related-sentences.js'), C = CFG.CONTEXT;
  const conn = (a, b, sim) => R.connectionScore(R.analyzeContext(a, C), R.analyzeContext(b, C), sim, C);
  test('질문→응답: 의문사(누구/무엇…)나 약한 공유만으로는 응답 bonus 없음 / 핵심 content word 를 다루면 계속 인식', () => {
    assert.strictEqual(conn('사람이 옮긴 씨앗은 누구의 책임인가?', '피해를 준다는 판단에는 누구의 피해인지가 빠져 있을 수 있다.', 30).questionBonus, 0, "'누구' 일치는 근거가 아니다 (similarity 가 높아도)");
    assert.strictEqual(conn('왜 어떤 식물만 침입종이라고 불릴까?', '어떤 방법도 쉽지 않다.', 12).questionBonus, 0, '의문사만 공유');
    assert.strictEqual(conn('관리의 성공은 무엇으로 판단할까?', '성공이라는 단어는 무겁다.', 6).questionBonus, 0, 'content 1개 + similarity 낮음');
    assert.strictEqual(conn('사람이 옮긴 씨앗은 누구의 책임인가?', '씨앗을 옮긴 사람에게 책임이 있다.', 20).questionBonus, C.QUESTION_BONUS, '핵심 단어 여러 개 공유 = 응답');
    assert.strictEqual(conn('인간이 만든 환경에서 번성한 식물에게 책임을 물을 수 있을까.', '생태계 변화의 책임을 한 종에게만 돌리는 것은 쉬운 설명이다.', 12).questionBonus, C.QUESTION_BONUS, '핵심 단어 1개 + similarity 충분');
  });
  test("contrast: 'A 가 아니라 B 이기도 하다' / '뿐 아니라' / 같은 내용이 아닌 단순 부정은 contrast 아님", () => {
    for (const b of ['하천은 물만 흐르는 공간이 아니라 씨앗이 이동하는 길이기도 하다.', '철도와 도로는 사람뿐 아니라 식물의 이동 속도도 바꾸었다.', '그것은 씨앗만이 아니라 흙도 옮긴다.']) {
      assert.strictEqual(R.analyzeContext(b, C).contrastWeak, false, b);
      assert.strictEqual(conn('씨앗은 물을 따라 이동한다.', b, 20).contrastBonus, 0, b);
    }
    assert.strictEqual(conn('사람이 옮긴 씨앗은 누구의 책임인가?', '국경은 사람이 만들지만 식물의 이동은 그 선을 따르지 않는다.', 15).contrastBonus, 0, '앞 문장과 다른 내용의 단순 부정');
  });
  test('contrast: 명확한 대조는 계속 인식 (대조 접속어 / A 가 아니라 B 다 / 같은 내용의 부정)', () => {
    assert.strictEqual(conn('외래 식물은 해롭다.', '그러나 모든 외래 식물이 해로운 것은 아니다.', 30).contrastBonus, C.CONTRAST_BONUS);
    assert.ok(conn('외래종은 침입자다.', '외래종은 침입자가 아니라 이주자다.', 30).contrastBonus > 0);
    assert.ok(conn('식물은 국경을 따라 이동한다.', '식물은 국경을 따라 이동하지 않는다.', 30).contrastBonus > 0, '같은 내용(content 2개 이상 공유)의 부정');
  });
}

console.log(`\n${passed} passed`);
