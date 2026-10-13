/*
 * SEED 아이콘 (assets/reference/seed-reference.png 를 따라 그린 path). 한 곳에서만 정의한다:
 *  - app.js 가 이 path 를 SEED 마다 인라인으로 그린다 (색은 CSS: .seed-icon / .target).
 *  - assets/icons/seed.svg 는 같은 path 의 단독 파일이다 (test/seed-icon.test.js 가 둘이 같은지 확인).
 * 좌표계: 0..WIDTH × 0..HEIGHT (SVG 화면 좌표, 위가 0). 둥근 모서리의 뾰족한 끝은 왼쪽 위, 둥근 몸통은 오른쪽 아래를 향한다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeSeedIcon = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return Object.freeze({
    WIDTH: 115.72,
    HEIGHT: 100,
    PATH: 'M0.83,2.59C1.95,1.61 2.79,0.83 4.31,0.49L33.45,0C52.87,0 72.78,1.48 89.45,12.31C111.24,26.46 125.15,58.75 107.8,81.64C103.68,87.08 98.2,91.74 92.09,94.78C82.45,99.58 72.32,100 61.76,98.94C31.41,94.42 12.85,63.22 6.74,35.86C5.14,28.7 -1.78,7.9 0.83,2.59Z',
  });
});
