/*
 * 알림 popup 컨트롤러 ("공간이 없습니다" 등). viewport 위 fixed overlay 이므로 TREE canvas / scroll / solver / drawer layout 에 영향이 없다.
 * DOM 에는 textContent / hidden / dataset 만 건드린다 (노드 테스트에서 가짜 요소로 검증할 수 있다). 문구는 config UI_TEXT.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeNotice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** @param o { els: { root, message, ok }, okText?: string } */
  function createNotice(o) {
    const { els } = o;
    let opened = false;
    const api = {
      /** lines: string | string[] */
      show(lines) {
        els.message.textContent = [].concat(lines).join('\n');
        if (o.okText && els.ok) els.ok.textContent = o.okText;
        opened = true; els.root.hidden = false; els.root.dataset.open = 'true';
        if (els.ok && els.ok.focus) els.ok.focus({ preventScroll: true });   // focus 가 viewport scroll 을 바꾸지 않게
      },
      close() { if (!opened) return; opened = false; els.root.dataset.open = 'false'; els.root.hidden = true; },
      isOpen() { return opened; },
    };
    if (els.ok && els.ok.addEventListener) els.ok.addEventListener('click', () => api.close());
    return api;
  }

  return { createNotice };
});
