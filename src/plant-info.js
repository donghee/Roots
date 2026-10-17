/*
 * 식물 설명 맨 앞의 "라벨: 값" 정보 줄 (학명 / 분류 / 생육형 / 주요 서식 환경 / 생태적 유형 …) → drawer 사진 아래 오른쪽 column.
 *  - 설명(description)은 계속 plain text 이다. 렌더 단계에서만 나눈다 (admin 은 항목이 바뀌어도 같은 방식으로 입력한다).
 *  - 규칙: 설명의 첫 덩어리(맨 앞 빈 줄 제외, 첫 빈 줄 전까지)가 전부 "라벨: 값" 줄이면 정보 줄로 보고 본문에서 뺀다. 라벨은 12자 이하 (문장 부호 없음).
 *    값이 문장 부호(. ! ?)로 끝나는 줄(= 일반 문장)이 섞여 있으면 아무것도 빼지 않는다 (기존 설명 그대로).
 *  - DOM 은 createElement / createTextNode 로만 만든다 (innerHTML 없음).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeInfo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LINE = /^([^\s:：.,?!。]{1,12}(?:[ \t][^\s:：.,?!。]{1,12}){0,3})[ \t]*[:：][ \t]*(.*)$/;

  const ISSENT = /[!?。]$|[^A-Za-z]\.$/;   // 문장 끝 부호. 학명 저자 약어("Ambrosia artemisiifolia L." 처럼 라틴 문자 + ".")는 문장이 아니다

  /** text → { info: [{ label, value }], rest: string } */
  function split(text) {
    const lines = String(text || '').split('\n').map((l) => l.replace(/\r$/, ''));
    let i = 0; while (i < lines.length && !lines[i].trim()) i++;
    const info = []; let j = i, blank = false;
    for (; j < lines.length && lines[j].trim(); j++) { const m = LINE.exec(lines[j].trim()); if (!m || ISSENT.test(m[2].trim())) return { info: [], rest: String(text || '') }; if (m[2].trim()) info.push({ label: m[1].trim(), value: m[2].trim() }); else blank = true; }   // 값이 비어 있는 "라벨:" 줄은 정보 덩어리에 속하지만 표시하지 않는다 (아직 입력 전)
    if (!info.length && !blank) return { info: [], rest: String(text || '') };
    return { info, rest: lines.slice(j).join('\n').replace(/^\s*\n/, '').replace(/^\s+/, '') };
  }

  /** el 에 항목을 그린다: <p class="info-row"><span class="info-label">학명:</span> <span class="info-value">…</span></p>. 비어 있으면 hidden. */
  function render(doc, el, info) {
    el.textContent = '';
    for (const it of info) {
      const p = doc.createElement('p'), l = doc.createElement('span'), v = doc.createElement('span');
      p.className = 'info-row'; l.className = 'info-label'; l.textContent = it.label + ':'; v.className = it.label === '학명' ? 'info-value info-sci' : 'info-value'; v.textContent = it.value;
      p.appendChild(l); p.appendChild(doc.createTextNode(' ')); p.appendChild(v); el.appendChild(p);
    }
    el.hidden = !info.length;
    return info.length > 0;
  }

  return { split, render };
});
