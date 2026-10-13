// node test/relation-eval.node.js [--cases] — relation reranking 비교 평가 (기존 vs 실험). 테스트가 아니라 리포트.
'use strict';
const CFG0 = require('../src/config.js'), CFG = Object.assign({}, CFG0, { RELATION: Object.assign({}, CFG0.RELATION, process.env.REL ? JSON.parse(process.env.REL) : {}) }), R = require('../src/related-sentences.js'), Seeds = require('../src/seeds.js');
const { buildFixture } = require('../src/test-fixture.js');
const fx = buildFixture({ nodeMode: 'measured' }), tree = fx.tree;
// 새 문장(고정): 질문 / 원인 / 결과 / 대조 / 평서 혼합. 테스트 문장과 겹치지 않게 직접 쓴 문장
const NEW = [
  '왜 어떤 식물만 침입종이라고 불릴까?', '사람이 옮긴 씨앗은 누구의 책임인가?', '이 풀은 도로를 따라 번졌다.', '그래서 우리는 그 식물을 제거하기 시작했다.',
  '하지만 모든 외래 식물이 해로운 것은 아니다.', '이름이 바뀌면 그 식물을 대하는 태도도 바뀐다.', '빈터는 누구의 땅도 아니라서 식물이 먼저 차지한다.',
  '오래 살아온 식물도 처음에는 낯선 존재였다.', '관리는 결국 경계를 다시 긋는 일이다.', '바람이 씨앗을 옮기는 것은 막을 수 없다.',
  '하천을 따라 퍼진 덩굴이 다른 풀을 덮었다.', '우리가 식물을 분류하는 방식은 우리 자신을 보여 준다.',
];
const sels = [...tree.nodes.values()].filter((n) => n.parentId && !n.deleted);
const idf = R.makeIdf(R.corpusOf(tree));
const base = (s, nw, relation) => R.findDiverseRelated({ tree, selectedNodeId: s.id, newSentence: nw, count: CFG.RELATED_OUTPUT_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
  nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, relation, context: CFG.CONTEXT });
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pairSim = (rs) => { const v = []; for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) v.push(R.textSimilarity(rs[i].text, rs[j].text, idf)); return avg(v); };
const anchorSim = (rs, s, nw) => avg(rs.map((r) => Math.max(R.textSimilarity(r.text, s.text, idf), R.textSimilarity(r.text, nw, idf))));
let q = 0, changedSet = 0, changedTop = 0, newIn = [], outOf = [], semB = [], semE = [], redB = [], redE = [], ancB = [], ancE = [], relPicked = 0, relPickedB = 0, cases = [], t0 = Date.now();
const relOf = (r, s, nw) => R.findDiverseRelated ? null : null;
for (const s of sels) for (const nw of NEW) {
  q++;
  const b = base(s, nw, undefined), e = base(s, nw, CFG.RELATION);
  semB.push(avg(b.map((x) => x.semanticScore))); semE.push(avg(e.map((x) => x.semanticScore)));
  redB.push(pairSim(b)); redE.push(pairSim(e)); ancB.push(anchorSim(b, s, nw)); ancE.push(anchorSim(e, s, nw));
  relPicked += e.filter((x) => x.relationScore > 0).length;
  const bi = b.map((x) => x.id), ei = e.map((x) => x.id);
  if (bi[0] !== ei[0]) changedTop++;
  const added = e.filter((x) => !bi.includes(x.id)), removed = b.filter((x) => !ei.includes(x.id));
  if (added.length) { changedSet++; for (const a of added) newIn.push(a.semanticScore); for (const r of removed) outOf.push(r.semanticScore); cases.push({ s, nw, b, e, added, removed }); }
}
const ms = Date.now() - t0, f = (v) => v.toFixed(2);
console.log(`queries ${q} (selected ${sels.length} × new ${NEW.length}), ${(ms / q / 2).toFixed(2)}ms/query`);
console.log(`related 집합이 바뀐 query ${changedSet} (${f(100 * changedSet / q)}%) · 1위 변경 ${changedTop} (${f(100 * changedTop / q)}%)  [참고용]`);
console.log(`평균 semanticScore (related 3)  기존 ${f(avg(semB))} → 실험 ${f(avg(semE))}`);
console.log(`바뀐 자리: 들어온 후보 semantic 평균 ${f(avg(newIn))} / 빠진 후보 ${f(avg(outOf))} / 들어온 후보 중 최소 ${f(Math.min(...newIn))}`);
console.log(`related 3 끼리 평균 similarity (반복)  기존 ${f(avg(redB))} → 실험 ${f(avg(redE))}`);
console.log(`related ↔ selected/new 최대 similarity 평균  기존 ${f(avg(ancB))} → 실험 ${f(avg(ancE))}`);
console.log(`relationScore > 0 인 related 비율 (실험) ${f(100 * relPicked / (q * 3))}%`);
const sig = {}; for (const c of cases) for (const a of c.added) for (const g of a.relationSignals || []) sig[g] = (sig[g] || 0) + 1; console.log('들어온 후보의 signal 분포', sig);
if (process.argv.includes('--cases')) {
  const pick = process.argv.includes('--all') ? cases : cases.filter((_, i) => i % Math.max(1, Math.floor(cases.length / 40)) === 0);
  for (const c of pick) {
    console.log('\n──', c.s.text, '  ⇢  ', c.nw);
    const show = (x) => `${x.text}  [sem ${x.semanticScore} +tree ${x.sameTreeBonus + x.treeDistanceBonus} +rel ${x.relationScore || 0}${x.relationSignals && x.relationSignals.length ? ' ' + x.relationSignals.join('/') + '←' + x.relationFrom : ''} −red ${x.diversity.redundancyPenalty != null ? x.diversity.redundancyPenalty : x.diversity.penalty} = ${x.diversity.adjusted}]`;
    console.log('  기존:'); c.b.forEach((x) => console.log('    ' + (c.removed.includes(x) ? '−' : ' ') + show(x)));
    console.log('  실험:'); c.e.forEach((x) => console.log('    ' + (c.added.includes(x) ? '+' : ' ') + show(x)));
  }
}
if (process.argv.includes('--risk')) {
  let worse = 0, pairs = 0, lowRel = [], cascade = 0;
  for (const c of cases) {
    const aS = c.added.map((x) => x.semanticScore).sort((a, b) => a - b), rS = c.removed.map((x) => x.semanticScore).sort((a, b) => a - b);
    aS.forEach((v, i) => { pairs++; if (v < rS[i] - 3) worse++; });
    for (const a of c.added) { if (!a.relationScore) cascade++; if (a.relationScore >= 2 && a.semanticScore < 10) lowRel.push(`${a.semanticScore} +${a.relationScore} ${a.relationSignals.join('/')}  「${a.text}」  sel「${c.s.text}」 new「${c.nw}」`); }
  }
  console.log(`\n교체 ${pairs}건 중 들어온 후보 semantic 이 빠진 후보보다 3 이상 낮은 경우 ${worse}건 / relation 0 인데 들어온 경우(diversity 연쇄) ${cascade}건`);
  console.log(`semantic < 10 인데 relation ≥ 2 로 들어온 후보 ${lowRel.length}건:`); lowRel.slice(0, 12).forEach((l) => console.log('  ' + l));
}
if (process.argv.includes('--worse')) {
  for (const c of cases) {
    const aS = c.added.map((x) => x.semanticScore).sort((a, b) => a - b), rS = c.removed.map((x) => x.semanticScore).sort((a, b) => a - b);
    if (!aS.some((v, i) => v < rS[i] - 3)) continue;
    console.log('\n──', c.s.text, ' ⇢ ', c.nw);
    for (const r of c.removed) console.log(`   − ${r.text} [sem ${r.semanticScore} tree ${r.sameTreeBonus + r.treeDistanceBonus}]`);
    for (const a of c.added) console.log(`   + ${a.text} [sem ${a.semanticScore} tree ${a.sameTreeBonus + a.treeDistanceBonus} rel ${a.relationScore} ${a.relationSignals.join('/')}←${a.relationFrom}]`);
  }
}
