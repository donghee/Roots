/*
 * world → screen 변환(camera) 계산. 렌더링 전용이며 layout / solver 와 무관하다.
 *
 * 보존하려는 값은 ox 가 아니라 screenX = worldX + ox - scrollLeft (세로는 아래 기준) 이다.
 *  - 첫 렌더에서만 SEED 가 화면 중앙에 오도록 anchor 를 잡는다.
 *  - 이후 ox 는 bounds 때문에 왼쪽 공간이 더 필요할 때만 늘어난다 (줄지 않는다). 늘어난 만큼 scrollLeft 를 보정하면 기존 node 의 screenX 는 그대로다.
 *  - 캔버스 폭/높이도 필요할 때만 늘어난다. 삭제/bounds 감소/resize 로 자동 축소·재중앙정렬하지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeViewport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * @param prev   이전 state ({ ox, need, height }) 또는 null(최초/초기화/불러오기)
   * @param bounds { minX, maxX, maxY } (world)
   * @param o      { viewW, M, below, seedX, scrollLeft }  (scrollLeft: 현재 가로 스크롤 — 왼쪽 확장 보정 후에도 clamp 되지 않을 만큼 폭을 확보하는 데 쓴다)
   * @returns { ox, width, height, state, dx, dy }  dx/dy = 이전 대비 ox/height 증가량 (스크롤 보정량)
   */
  function computeFrame(prev, bounds, o) {
    const { viewW, M, below, seedX, scrollLeft = 0 } = o, Mb = o.Mb == null ? M : o.Mb;   // Mb: 아래쪽 여백 (기본 M)
    // ox 는 정수로 올린다: scrollLeft 는 정수라서 소수 dx 를 보정하면 1px 미만 어긋남이 누적된다
    const ox = Math.ceil(prev ? Math.max(prev.ox, M - bounds.minX) : Math.max(M - bounds.minX, viewW / 2 - seedX));
    const dx = prev ? ox - prev.ox : 0;
    const need = prev ? Math.max(prev.need + dx, ox + bounds.maxX + M) : ox + bounds.maxX + M;   // 콘텐츠에 필요한 폭 (화면 폭과 무관, 줄지 않음)
    const hNeed = Math.ceil(bounds.maxY + M + Mb + below);
    const height = prev ? Math.max(prev.height, hNeed) : hNeed;
    const width = Math.max(Math.ceil(need), viewW, dx > 0 ? Math.ceil(scrollLeft + dx + viewW) : 0);   // 보정된 scrollLeft + 화면 폭 만큼은 항상 있어야 브라우저가 clamp 하지 않는다
    return { ox, width, height, state: { ox, need, height }, dx, dy: prev ? height - prev.height : 0 };
  }

  /** "SEED로 이동" 같은 명시적 framing 에서만 쓴다: worldX 를 화면 중앙에 두는 scrollLeft */
  function scrollToCenter(frame, worldX, viewW) {
    return Math.max(0, Math.min(frame.width - viewW, worldX + frame.ox - viewW / 2));
  }

  /** 화면 표시 배율: CSS viewport 폭 기준 (devicePixelRatio / 모니터 해상도는 보지 않는다 → OS scaling 과 중복 확대되지 않음). 기준 폭 이하에서는 base 유지, 그보다 크면 폭에 비례 */
  function responsiveScale(viewportW, base, baseW) {
    return Math.max(base, base * viewportW / baseW);
  }

  return { computeFrame, scrollToCenter, responsiveScale };
});
