/*
 * '위치 찾기' 문장 조합 (순수 함수; DOM / 서버 / tree 변경 없음).
 *  선택 문장 + 기존 알고리즘(Related.findDiverseRelated — 기준 / 가중치 / 중복 억제 그대로)이 고른 연관 문장 = 총 3~5개.
 *  새로 쓴 문장이 없으므로 newSentence 는 빈 문장으로 호출한다. 출력 순서는 선택 문장이 첫 번째, 나머지는 기존 orderSentencesForOutput(문장 간 연관성) 순서.
 *  삭제된 문장 / SEED / 빈 문장은 알고리즘이 이미 후보에서 제외한다. 같은 문장(text)은 한 결과에서 반복되지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreePlaceFind = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * @param o { Related, tree, selectedId, seeds, CFG }  (CFG = src/config.js)
   * @returns { ok:true, items:[{ id, text, name, role:'selected'|'related', rank? }], seedId, seedName }  |  { ok:false, reason:'no-selection'|'too-few', count? }
   */
  function composePlace(o) {
    const { Related, tree, selectedId, CFG } = o, plain = o.plain || ((t) => String(t).replace(/\|/g, ' ')), P = CFG.PLACE, sel = tree.nodes.get(selectedId);
    if (!sel || sel.deleted || !sel.parentId || !String(sel.text || '').trim()) return { ok: false, reason: 'no-selection' };
    const rel = Related.findDiverseRelated({ tree, selectedNodeId: selectedId, newSentence: '', count: P.RELATED_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: o.seeds,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, relation: CFG.RELATION, context: CFG.CONTEXT });
    const seen = new Set([String(sel.text).trim()]), picked = [];
    for (const r of rel) {
      const key = String(r.text).trim(), n = tree.nodes.get(r.id);
      if (seen.has(key) || !n || n.deleted) continue;   // 방어: 중복 / 삭제 문장
      seen.add(key); picked.push(r);
    }
    const related = picked.slice(0, P.MAX_TOTAL - 1);
    if (1 + related.length < P.MIN_TOTAL) return { ok: false, reason: 'too-few', count: 1 + related.length };
    const cand = [{ role: 'selected', id: selectedId, text: sel.text, name: sel.name || '' }]
      .concat(related.map((r, i) => ({ role: 'related ' + (i + 1), id: r.id, text: r.text, name: r.name || '' })));
    const ord = Related.orderSentencesForOutput({ sentences: cand, corpus: Related.corpusOf(tree), context: CFG.CONTEXT,
      mustPrecede: cand.slice(1).map((c) => ['selected', c.role]) });   // hard constraint: 선택 문장이 항상 첫 번째
    const seedId = tree.rootOf(selectedId), seedMeta = (o.seeds && o.seeds[seedId]) || {};
    return { ok: true, seedId, seedName: seedMeta.name || seedId,
      items: ord.sentences.map((c) => c.role === 'selected' ? { id: c.id, text: plain(c.text), name: c.name, role: 'selected' } : { id: c.id, text: plain(c.text), name: c.name, role: 'related', rank: +c.role.split(' ')[1] }) };   // 출력물에는 `|` 가 남지 않는다 (강제 줄바꿈 유지 여부는 이후 인쇄 디자인 단계에서)
  }

  /** 문장 items + 사진 map({ id: { url, caption } }) → 묶음 [{ id, role, text, photo: url|null, caption, missing: ['photo'|'caption'] }]. 대응은 문장 id 로만 한다 */
  function bundle(items, photos) {
    return items.map((it) => {
      const ph = (photos && Object.prototype.hasOwnProperty.call(photos, it.id) && photos[it.id]) || {}, photo = ph.url || null, missing = [];
      let caption = String(ph.caption || '').normalize('NFC').trim();
      if (/^알[\s_]*수[\s_]*없음$/.test(caption)) caption = '위치: 알 수 없음';
      if (!photo) missing.push('photo');
      if (!caption) missing.push('caption');
      return { id: it.id, role: it.role, rank: it.rank, text: it.text, photo, caption, missing };
    });
  }

  return { composePlace, bundle };
});
