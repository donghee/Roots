/*
 * SEED 정보 drawer 컨트롤러 (UI overlay). TREE world / canvas / scroll / solver 와 무관하다.
 * DOM 에는 textContent / hidden / dataset / classList 만 건드린다 (그래서 노드 테스트에서 가짜 요소로 검증할 수 있다).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeSeedDrawer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * @param o { seeds: {id:{id,name,image,description}}, els: { root, title, image, imagePlaceholder, description, close }, onToggle?(open), describe?(id) → 설명 text (없으면 seeds[id].description), renderDescription?(text, els) → 본문 / 각주 영역을 직접 그린다 (없으면 els.description.textContent) }
   *  설명은 textContent 로만 넣는다 (plain text, 줄바꿈은 CSS white-space: pre-wrap). 비어 있으면 설명 영역 자체를 숨긴다.
   */
  function createSeedDrawer(o) {
    const { seeds, els } = o;
    let currentId = null;
    const showPlaceholder = () => { els.image.hidden = true; els.imagePlaceholder.hidden = false; els.imagePlaceholder.textContent = '이미지 준비 중'; };
    function fill(id) {
      const s = seeds[id];
      els.title.textContent = String(s.name).replace(/\s+(\(.*\))$/, '\n$1');   // "갯오동나무 (가칭)" → 두 줄 (CSS white-space: pre-line). 데이터의 name 은 그대로
      const raw = String((o.describe ? o.describe(id) : s.description) || ''), text = raw.trim() ? raw : '';   // 공백뿐이면 설명 없음
      if (o.renderDescription) o.renderDescription(text, els);   // 각주 표기 등 (app 이 주입; 안전한 DOM 만 만든다)
      else { els.description.textContent = text; els.description.hidden = !text; }
      if (s.image) { els.image.src = s.image; els.image.hidden = false; els.imagePlaceholder.hidden = true; els.image.alt = s.name; }
      else showPlaceholder();
    }
    const api = {
      /** 같은 drawer 를 열거나(이미 열려 있으면 내용만 교체) 한다 */
      open(id) {
        if (!seeds[id]) return false;
        fill(id); currentId = id;
        els.root.hidden = false; els.root.dataset.open = 'true'; els.root.dataset.seed = id;
        if (o.onToggle) o.onToggle(true);
        return true;
      },
      close() {
        if (currentId === null) return;
        currentId = null; els.root.dataset.open = 'false'; delete els.root.dataset.seed;
        els.root.hidden = true;
        if (o.onToggle) o.onToggle(false);
      },
      /** 열려 있는 drawer 의 내용을 다시 채운다 (설명이 늦게 도착했을 때) */
      refresh() { if (currentId !== null) fill(currentId); },
      isOpen() { return currentId !== null; },
      current() { return currentId; },
    };
    // 이미지 로딩 실패 → 기존 placeholder (drawer 는 깨지지 않는다). 이미 다른 SEED 로 바뀐 뒤 늦게 온 error 는 무시한다.
    if (els.image.addEventListener) els.image.addEventListener('error', () => { if (currentId !== null && seeds[currentId] && seeds[currentId].image) showPlaceholder(); });
    if (els.close && els.close.addEventListener) els.close.addEventListener('click', () => api.close());
    return api;
  }

  return { createSeedDrawer };
});
