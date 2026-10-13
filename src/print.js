/*
 * 출력물 data 구조 (순수 함수; DOM / canvas / 서버와 무관).
 *
 *   composeOutput() 결과(out) →
 *     printData   : 실제 출력 / 아카이브에 쓰는 것만 { title, plant, sentences, text, authors, attributionText }
 *     debugData   : 개발용 { roles, scores, ordering, transitions }  — 인쇄물 / PNG 에 들어가지 않는다
 *     archiveRecord : PNG 옆에 저장하는 metadata JSON (개발용 fixture metadata 인 theme 등은 넣지 않는다)
 *
 *   savePrintArchive() : 서버(POST /api/save-print)에 PNG + JSON 을 보낸다. 절대 throw 하지 않고 { ok, ... } 로 돌려준다.
 *     tree / composition 데이터를 건드리지 않으므로 저장 실패가 TREE state 에 영향을 주지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreePrint = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 실제 출력에 들어가는 데이터만 */
  function buildPrintData(out, title) {
    return { title, plant: out.plant || null, sentences: out.sentences.slice(), text: out.text, authors: out.authors.slice(), attributionText: out.attributionText };
  }

  /** 개발용 정보 (인쇄 / PNG 제외) */
  function buildDebugData(out) {
    return { roles: out.debug.map((d) => d.role), scores: out.debug.map((d) => (d.score != null ? d.score : null)), ordering: out.ordering, transitions: out.ordering.transitions };
  }

  const roleOf = (r) => { const m = /^related (\d+)$/.exec(r); return m ? { role: 'related', rank: +m[1] } : { role: r }; };

  /**
   * 아카이브 metadata. 존재하는 값만 쓴다 (새 문장은 아직 node 가 아니므로 id 없음 → null, 이름 없는 문장의 participant → null).
   * 서버가 저장 시 files: { png, json } 을 덧붙인다.
   */
  function buildArchiveRecord(o) {
    const { out, title, createdAt } = o, p = out.plant || {};
    return {
      version: 1,
      createdAt: createdAt || new Date().toISOString(),
      title,
      seedId: p.seedId || null, seedName: p.name || null, image: p.image || null,
      paperWidthMm: o.paperWidthMm, archiveImageWidthPx: o.archiveImageWidthPx,
      sentences: out.sentences.map((text, i) => {
        const d = out.debug[i], r = roleOf(d.role);
        const item = { id: d.id || null, text, role: r.role };
        if (r.rank) item.rank = r.rank;
        if (d.seedName) item.treeName = d.seedName;
        item.participant = out.participants[i];
        return item;
      }),
      authors: out.authors.slice(), attributionText: out.attributionText,
      orderingScore: out.ordering.score,
    };
  }

  /**
   * @param o { fetchImpl, pngBase64, metadata, url?, print?: true, printPngBase64? }
   *   print:true 이면 서버가 archive 저장 성공 뒤 같은 PNG 를 프린터로 보낸다 (서버에 --printer 가 있을 때만). printPngBase64 가 있으면 archive 대신 그 raster 를 출력한다.
   * @returns Promise<{ ok:true, base, png, json, print?: { status:'printed'|'failed'|'disabled', error? } } | { ok:false, error }>  (throw 하지 않는다)
   */
  async function savePrintArchive(o) {
    try {
      const res = await o.fetchImpl(o.url || '/api/save-print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ png: o.pngBase64, metadata: o.metadata }, o.print ? { print: true } : {}, o.print && o.printPngBase64 ? { printPng: o.printPngBase64 } : {})) });
      const body = await res.json();
      if (!res.ok || !body || body.ok !== true) return { ok: false, error: (body && body.error) || 'HTTP ' + res.status };
      return { ok: true, base: body.base, png: body.png, json: body.json, print: body.print };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  return { buildPrintData, buildDebugData, buildArchiveRecord, savePrintArchive };
});
