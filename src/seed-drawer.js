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
   * @param o { seeds: {id:{id,name,image,description}}, els: { root, title, image, imagePlaceholder, description, close }, onToggle?(open) }
   */
  function createSeedDrawer(o) {
    const { seeds, els } = o;
    let currentId = null;
    const showPlaceholder = () => { els.image.hidden = true; els.imagePlaceholder.hidden = false; els.imagePlaceholder.textContent = '이미지 준비 중'; };
    function fill(id) {
      const s = seeds[id];
      els.title.textContent = s.name;
      els.description.textContent = s.description || '';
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
