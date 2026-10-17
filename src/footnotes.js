/*
 * 식물 설명의 각주 표기 (plain text 문법 → 안전한 DOM). 저장되는 값은 항상 plain text 이고, 변환은 렌더 단계에서만 한다.
 *  - 줄이 "[숫자] 공백 내용" 으로 시작하면 각주 정의(definition) → 본문에서 빼서 하단 각주 목록으로 보낸다.  숫자는 1~99.
 *  - 본문 안의 [숫자] 는 각주 참조(reference) → 윗첨자 숫자 <sup class="fn-ref">.
 *  - 줄이 "참고. 내용" / "사진. 내용" 으로 시작하면 출처 정보(meta) 줄 → 각주 목록 아래에 같은 작은 글씨로 (번호 없이) 표시한다. 여러 줄 가능, 입력 순서 유지,
 *    표시 순서는 참고 → 사진. 본문 중간의 같은 단어는 특별 처리하지 않는다 (줄 시작에서만 인식).
 *  - 정의가 없는 참조는 그냥 윗첨자로, 참조되지 않은 정의는 그대로 목록에 남는다. 각주가 없는 설명은 이전과 똑같이 본문만 나온다.
 *  - DOM 은 createElement / createTextNode 로만 만든다 (innerHTML 없음 → 입력한 HTML / script 문자열은 글자 그대로 보인다).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeFootnotes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEF = /^\[([1-9]\d?)\][ \t]+(\S.*)$/, REF = /\[([1-9]\d?)\]/g, META_KINDS = ['참고', '사진'], META = /^(참고|사진)\.[ \t]+(\S.*)$/;

  /** text → { body, notes: [{ n, text }], meta: [{ kind, text }] }  (body: 정의 / meta 줄을 뺀 본문 — 빈 줄 / 줄바꿈은 그대로, 앞뒤 빈 줄만 제거. meta: 참고 → 사진 순, 같은 종류는 입력 순서) */
  function parse(text) {
    const body = [], notes = [], found = [];
    for (const raw of String(text || '').split('\n')) {
      const line = raw.replace(/\r$/, ''), m = DEF.exec(line), mm = m ? null : META.exec(line);
      if (m) notes.push({ n: m[1], text: m[2].trim() }); else if (mm) found.push({ kind: mm[1], text: mm[2].trim() }); else body.push(raw);
    }
    const meta = []; for (const k of META_KINDS) for (const f of found) if (f.kind === k) meta.push(f);
    return { body: body.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, ''), notes, meta };
  }

  /** 본문 문자열 → 자식 node 목록: 글자 text node + [n] → <sup class="fn-ref">n</sup> */
  function bodyNodes(doc, body) {
    const out = []; let last = 0, m; REF.lastIndex = 0;
    while ((m = REF.exec(body))) {
      if (m.index > last) out.push(doc.createTextNode(body.slice(last, m.index)));
      const sup = doc.createElement('sup'); sup.className = 'fn-ref'; sup.textContent = m[1]; out.push(sup);
      last = m.index + m[0].length;
    }
    if (last < body.length) out.push(doc.createTextNode(body.slice(last)));
    return out;
  }

  /**
   * 설명을 두 영역에 그린다: bodyEl(본문), notesEl(각주 목록 + 그 아래 참고 / 사진). 비어 있는 영역은 hidden.
   * @returns { body: boolean, notes: boolean } 보이는 영역
   */
  function render(doc, bodyEl, notesEl, text) {
    const { body, notes, meta } = parse(text);
    bodyEl.textContent = ''; for (const n of bodyNodes(doc, body)) bodyEl.appendChild(n);
    bodyEl.hidden = !body;
    if (notesEl) {
      notesEl.textContent = '';
      for (const f of notes) {
        const p = doc.createElement('p'), num = doc.createElement('sup');
        num.className = 'fn-num'; num.textContent = f.n; p.appendChild(num); p.appendChild(doc.createTextNode(' ' + f.text)); notesEl.appendChild(p);
      }
      let prevKind = null;
      meta.forEach((f, i) => {   // 참고. / 사진. — 각주와 같은 영역 / 같은 스타일, 번호(윗첨자) 없음. 라벨 column + 내용 column (CSS grid): 라벨은 종류의 첫 줄에만, 이어지는 줄은 라벨 칸을 비워 내용 시작 위치를 맞춘다
        const p = doc.createElement('p'), label = doc.createElement('span'), txt = doc.createElement('span');
        p.className = i === 0 && notes.length ? 'fn-meta fn-meta-first' : 'fn-meta';
        label.className = 'fn-meta-label'; txt.className = 'fn-meta-text'; if (f.kind !== prevKind) label.appendChild(doc.createTextNode(f.kind + '.')); txt.appendChild(doc.createTextNode(f.text));
        p.appendChild(label); p.appendChild(txt); notesEl.appendChild(p); prevKind = f.kind;
      });
      notesEl.hidden = !(notes.length || meta.length);
    }
    return { body: !!body, notes: notes.length > 0 || meta.length > 0 };
  }

  return { parse, bodyNodes, render };
});
