// node test/relation-snapshot.node.js <out.json> — 1200 query 의 related 선택 / 최종 순서 / signal 스냅샷 (규칙 변경 전후 비교용)
'use strict';
const fs = require('fs'), CFG = require('../src/config.js'), R = require('../src/related-sentences.js'), Seeds = require('../src/seeds.js');
const { buildFixture } = require('../src/test-fixture.js'), tree = buildFixture({ nodeMode: 'measured' }).tree;
const NEW = ['왜 어떤 식물만 침입종이라고 불릴까?', '사람이 옮긴 씨앗은 누구의 책임인가?', '이 풀은 도로를 따라 번졌다.', '그래서 우리는 그 식물을 제거하기 시작했다.',
  '하지만 모든 외래 식물이 해로운 것은 아니다.', '이름이 바뀌면 그 식물을 대하는 태도도 바뀐다.', '빈터는 누구의 땅도 아니라서 식물이 먼저 차지한다.',
  '오래 살아온 식물도 처음에는 낯선 존재였다.', '관리는 결국 경계를 다시 긋는 일이다.', '바람이 씨앗을 옮기는 것은 막을 수 없다.',
  '하천을 따라 퍼진 덩굴이 다른 풀을 덮었다.', '우리가 식물을 분류하는 방식은 우리 자신을 보여 준다.'];
const corpus = R.corpusOf(tree), out = [];
for (const s of [...tree.nodes.values()].filter((n) => n.parentId && !n.deleted)) for (const nw of NEW) {
  const rel = R.findDiverseRelated({ tree, selectedNodeId: s.id, newSentence: nw, count: 3, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
    nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, relation: CFG.RELATION, context: CFG.CONTEXT });
  const comp = R.composeOutput({ relatedSentences: rel, relatedCount: 3, corpus, selectedSentence: { id: s.id, text: s.text }, newSentence: { text: nw }, context: CFG.CONTEXT });
  // 고정 related 집합(아래 비교용)으로 ordering 만 다시: 규칙 변경이 ordering 자체를 얼마나 흔드는지 따로 본다
  out.push({ sel: s.text, nw, rel: rel.map((x) => ({ id: x.id, text: x.text, sem: x.semanticScore, relScore: x.relationScore, sig: x.relationSignals, from: x.relationFrom })),
    order: comp.debug.map((d) => d.id || d.role), transitions: comp.ordering.transitions.map((t) => ({ from: t.from, to: t.to, q: t.questionBonus, c: t.contrastBonus })) });
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log('saved', out.length);
