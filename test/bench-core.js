// fixed vs measured 비교 벤치마크 (node / 브라우저 공용).
// node: node test/bench.node.js      (근사 폭 측정)
// 브라우저: test/bench.html           (canvas 실측 폭)  — headless Chrome 으로도 실행 가능
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeBench = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TEXTS = {
    veryShort: ['봄', '씨', '비', 'ok', '달', 'a', '꽃', '잎'],
    nearMax: ['가나다라마바사아자차', '하늘이 맑은 아침입니다', 'Hello there my friend', '가나다라 마바사아 자차', 'abcdefghijklmnopqrstuv'],
    koMulti: [
      '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.',
      '그 씨앗은 비를 기다리며 조용히 흙 속에서 자라나기 시작했어요.',
      '누군가 이 문장을 읽고 다음 문장을 이어 쓴다. 문장은 가지가 되고 가지는 숲이 된다.',
    ],
    enLong: [
      'The quick brown fox jumps over the lazy dog while the sun slowly sets behind the hill.',
      'A seed does not know what kind of tree it will become until it has grown.',
      'Every sentence leans on the one before it and reaches toward the next.',
    ],
    mixedKoEn: ['React로 만든 plant tree 실험 노드입니다', 'SEED에서 자라는 sentence tree', '오늘의 weather는 맑음 그리고 sunny day', 'AI와 함께 쓰는 한 줄 일기 daily log'],
  };
  TEXTS.mixSibling = [].concat(TEXTS.veryShort, TEXTS.koMulti, TEXTS.veryShort, TEXTS.enLong);
  TEXTS.all = [].concat(TEXTS.veryShort, TEXTS.nearMax, TEXTS.koMulti, TEXTS.enLong, TEXTS.mixedKoEn);

  const SCENARIOS = [
    { id: 'very-short x12', kind: 'sib', n: 12, pool: 'veryShort' },
    { id: 'near-140 x12', kind: 'sib', n: 12, pool: 'nearMax' },
    { id: 'ko-multiline x12', kind: 'sib', n: 12, pool: 'koMulti' },
    { id: 'en-long x12', kind: 'sib', n: 12, pool: 'enLong' },
    { id: 'ko/en mixed x12', kind: 'sib', n: 12, pool: 'mixedKoEn' },
    { id: 'short+long sibs x12', kind: 'sib', n: 12, pool: 'mixSibling', alternate: true },
    { id: 'sibling 20', kind: 'sib', n: 20, pool: 'all' },
    { id: 'sibling 50', kind: 'sib', n: 50, pool: 'all' },
    { id: 'sibling 100', kind: 'sib', n: 100, pool: 'all' },
    { id: 'random tree 150', kind: 'rand', n: 150, pool: 'all' },
  ];

  function makeRng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function runScenario(PlantTree, sc, mode, opts) {
    const rnd = makeRng(777);
    const pool = TEXTS[sc.pool];
    const t = new PlantTree(Object.assign({ nodeMode: mode }, opts));
    const root = t.roots[0];
    const strat = {};
    let moved = 0, total = 0, maxDisp = 0, pushes = 0, slab = 0, far = 0, relayout = 0, unresolved = 0, worstMs = 0;
    const t0 = Date.now();
    for (let i = 0; i < sc.n; i++) {
      const text = sc.alternate ? (i % 2 ? pool[(i * 3) % pool.length] : pool[i % 8]) : pool[Math.floor(rnd() * pool.length)];
      let pid = root;
      if (sc.kind === 'rand') {
        const ids = t.order.map((x) => x.id), inner = t.order.filter((x) => x.children.length).map((x) => x.id);
        pid = inner.length && rnd() < 0.6 ? inner[Math.floor(rnd() * inner.length)] : ids[Math.floor(rnd() * ids.length)];
      }
      const a0 = Date.now();
      const r = t.addChild(pid, { text, name: '' });
      worstMs = Math.max(worstMs, Date.now() - a0);
      const k = r.strategy; strat[k] = (strat[k] || 0) + 1;
      if (k.startsWith('push')) pushes++; else if (k.startsWith('slab')) slab++;
      else if (k === 'fallback-far') far++; else if (k === 'relayout') relayout++; else if (k === 'unresolved') unresolved++;
      moved += r.moved; total += r.totalDisp; maxDisp = Math.max(maxDisp, r.maxDisp);
    }
    t.recompute();
    const cs = t.findConflicts();
    const b = t.bounds();
    const ws = t.order.map((n) => n.w);
    return {
      scenario: sc.id, mode, nodes: t.order.length,
      overlap: cs.filter((c) => c.type === 'box').length, crossing: cs.filter((c) => c.type === 'branch').length,
      boundsW: Math.round(b.maxX - b.minX), boundsH: Math.round(b.maxY),
      maxLevel: Math.max(...t.order.map((n) => n.level)),
      maxDisp, avgDispPerMoved: moved ? Math.round(total / moved) : 0, movedPerAdd: +(moved / sc.n).toFixed(2),
      push: pushes, slab, far, relayout, unresolved, flat: t.findFlat().length,
      avgW: Math.round(ws.reduce((a, c) => a + c, 0) / ws.length), minW: Math.min(...ws), maxW: Math.max(...ws),
      worstMs, totalMs: Date.now() - t0, strat,
    };
  }

  function runAll(PlantTree, opts, filter) {
    const rows = [];
    for (const sc of SCENARIOS) {
      if (filter && !filter(sc)) continue;
      for (const mode of ['fixed', 'measured']) rows.push(runScenario(PlantTree, sc, mode, opts));
    }
    return rows;
  }

  function table(rows) {
    const cols = ['scenario', 'mode', 'nodes', 'overlap', 'crossing', 'boundsW', 'boundsH', 'maxLevel', 'maxDisp', 'avgDispPerMoved', 'movedPerAdd', 'push', 'slab', 'far', 'relayout', 'unresolved', 'flat', 'avgW', 'worstMs'];
    const line = (r) => cols.map((c, i) => String(r[c]).padEnd(i === 0 ? 21 : c === 'mode' ? 10 : 12)).join('');
    return [line(Object.fromEntries(cols.map((c) => [c, c]))), ...rows.map(line)].join('\n');
  }

  return { TEXTS, SCENARIOS, runScenario, runAll, table };
});
