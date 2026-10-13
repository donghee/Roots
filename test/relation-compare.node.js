// node test/relation-compare.node.js before.json after.json — 규칙 변경 전후 비교 (relation-snapshot.node.js 결과)
'use strict';
const fs = require('fs'), CFG = require('../src/config.js'), R = require('../src/related-sentences.js');
const { buildFixture } = require('../src/test-fixture.js'), tree = buildFixture({ nodeMode: 'measured' }).tree, corpus = R.corpusOf(tree);
const B = JSON.parse(fs.readFileSync(process.argv[2])), A = JSON.parse(fs.readFileSync(process.argv[3]));
const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1), f = (v) => v.toFixed(2);
const count = (S, sig) => S.reduce((n, q) => n + q.rel.filter((r) => (r.sig || []).includes(sig)).length, 0);
const tcount = (S, k) => S.reduce((n, q) => n + q.transitions.filter((t) => t[k] > 0).length, 0);
let changed = 0, semB = [], semA = [], inS = [], outS = [], worse = [], lost = { question: [], contrast: [] };
B.forEach((b, i) => {
  const a = A[i]; semB.push(avg(b.rel.map((r) => r.sem))); semA.push(avg(a.rel.map((r) => r.sem)));
  const bi = b.rel.map((r) => r.id), ai = a.rel.map((r) => r.id);
  const added = a.rel.filter((r) => !bi.includes(r.id)), removed = b.rel.filter((r) => !ai.includes(r.id));
  if (added.length) { changed++; added.forEach((r) => inS.push(r.sem)); removed.forEach((r) => outS.push(r.sem));
    const as = added.map((r) => r.sem).sort((x, y) => x - y), rs = removed.map((r) => r.sem).sort((x, y) => x - y);
    if (as.some((v, k) => v < rs[k] - 3)) worse.push({ b, a, added, removed }); }
  for (const r of b.rel) { const r2 = a.rel.find((x) => x.id === r.id); for (const s of ['question', 'contrast']) if ((r.sig || []).includes(s) && (!r2 || !(r2.sig || []).includes(s))) lost[s].push({ q: b, r, kept: !!r2 }); }
});
console.log(`related 집합이 바뀐 query ${changed} / 1200`);
console.log(`related 평균 semantic  변경 전 ${f(avg(semB))} → 후 ${f(avg(semA))}  · 바뀐 자리 들어온 ${f(avg(inS))} / 빠진 ${f(avg(outS))}`);
console.log(`related 의 signal 수  question ${count(B, 'question')} → ${count(A, 'question')}  · contrast ${count(B, 'contrast')} → ${count(A, 'contrast')}  · expansion ${count(B, 'expansion')} → ${count(A, 'expansion')}`);
console.log(`최종 ordering transition 의 bonus 수  question ${tcount(B, 'q')} → ${tcount(A, 'q')}  · contrast ${tcount(B, 'c')} → ${tcount(A, 'c')}`);
console.log(`semantic 이 3 이상 낮은 후보로 교체된 query ${worse.length}`);
// ordering 안정성: 변경 전의 related 집합을 그대로 두고 순서만 새 규칙으로
let sameOrder = 0, selNew = 0;
B.forEach((b) => {
  const s = [...tree.nodes.values()].find((n) => n.text === b.sel);
  const rel = b.rel.map((r) => ({ id: r.id, text: r.text }));
  const comp = R.composeOutput({ relatedSentences: rel, relatedCount: 3, corpus, selectedSentence: { id: s.id, text: s.text }, newSentence: { text: b.nw }, context: CFG.CONTEXT });
  const order = comp.debug.map((d) => d.id || d.role), roles = comp.debug.map((d) => d.role);
  if (JSON.stringify(order) === JSON.stringify(b.order)) sameOrder++;
  if (roles.indexOf('selected') < roles.indexOf('new')) selNew++;
});
console.log(`같은 related 집합에서 최종 순서가 그대로인 query ${sameOrder} / 1200 · selected<new ${selNew} / 1200`);
const show = (l, n) => l.slice(0, n).forEach((x) => console.log(`   「${x.r.text}」 sem ${x.r.sem} ${x.r.sig.join('/')}  ⇐ sel「${x.q.sel}」 new「${x.q.nw}」${x.kept ? '' : '  (선택에서 빠짐)'}`));
console.log(`\nquestion signal 이 사라진 related ${lost.question.length}건 (샘플):`); show(lost.question.filter((_, i) => i % 6 === 0), 12);
console.log(`\ncontrast signal 이 사라진 related ${lost.contrast.length}건 (샘플):`); show(lost.contrast.filter((_, i) => i % 4 === 0), 12);
console.log('\nsemantic 이 낮아진 교체:'); worse.forEach((w) => console.log(`  sel「${w.b.sel}」 new「${w.b.nw}」\n    − ${w.removed.map((r) => r.text + ' ' + r.sem).join(' | ')}\n    + ${w.added.map((r) => r.text + ' ' + r.sem + ' ' + r.sig.join('/')).join(' | ')}`));
