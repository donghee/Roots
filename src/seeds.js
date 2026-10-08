/*
 * SEED(식물) 메타데이터. UI/renderer 코드와 분리된 데이터다 — 실제 이미지와 설명은 나중에 이 파일만 바꾸면 된다.
 *  id          : 안정적인 SEED/TREE id (저장 데이터와 TREE 소속 판정의 기준)
 *  name        : 화면에 표시되는 SEED 이름 (renderer 에 하드코딩하지 않는다)
 *  image       : 이미지 경로(URL). null 이면 drawer 가 placeholder 를 보여 준다
 *  description : 설명. 지금은 placeholder
 * 배열 순서 = 초기 SEED 배치 순서 (왼쪽 → 오른쪽).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeSeeds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PLACEHOLDER_DESCRIPTION = '설명 준비 중입니다.';
  const SEEDS = [
    { id: 'seed-paulownia', name: '갯오동나무', image: './assets/plants/paulownia.png', description: PLACEHOLDER_DESCRIPTION },
    { id: 'seed-humulus', name: '환삼덩굴', image: './assets/plants/humulus.png', description: PLACEHOLDER_DESCRIPTION },
    { id: 'seed-ragweed', name: '돼지풀', image: './assets/plants/ragweed.png', description: PLACEHOLDER_DESCRIPTION },
    { id: 'seed-sicyos', name: '가시박', image: './assets/plants/sicyos.png', description: PLACEHOLDER_DESCRIPTION },
  ];
  const byId = Object.freeze(Object.fromEntries(SEEDS.map((s) => [s.id, Object.freeze(Object.assign({}, s))])));

  return { SEEDS: SEEDS.map((s) => Object.freeze(Object.assign({}, s))), byId, PLACEHOLDER_DESCRIPTION };
});
