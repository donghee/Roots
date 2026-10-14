/*
 * SEED(식물) 메타데이터. UI/renderer 코드와 분리된 데이터다 — 실제 이미지와 설명은 나중에 이 파일만 바꾸면 된다.
 *  id          : 안정적인 SEED/TREE id (저장 데이터와 TREE 소속 판정의 기준)
 *  name        : 화면에 표시되는 SEED 이름 (renderer 에 하드코딩하지 않는다)
 *  seedSentence: TREE 화면에 SEED 로 표시되는 문장. 화면 / 줄바꿈·측정 / 박스 크기 / branch / 충돌 계산이 모두 이 값을 읽는다 — 문장을 바꿀 때는 여기만 고친다
 *  image       : 이미지 경로(URL). null 이면 drawer 가 placeholder 를 보여 준다
 *  seedSvg     : 씨앗 라인드로잉 SVG 경로(URL). 가로선 아래 SEED 아이콘 + 공중 씨앗에 쓰인다. null 이면 기존 generic 씨앗 아이콘을 쓰고 공중 씨앗은 나오지 않는다.
 *                SVG 파일을 바꾸면 그 식물의 모든 씨앗(가로선 아래 + 공중)이 같이 바뀐다 (경로는 이 값 한 곳)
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
    {
      id: 'seed-paulownia',
      name: '갯오동나무', seedSentence: '2026년 5월, 제주의 해안가에서 낯선 나무가 발견되었다.',
      image: './assets/plants/paulownia.png', description: PLACEHOLDER_DESCRIPTION,
      seedSvg: './assets/seeds/paulownia.svg',
    },
    {
      id: 'seed-humulus',
      name: '환삼덩굴', seedSentence: '사람의 몸을 치유하던 풀이 이제는 자연을 해치는 풀로 불린다.',
      image: './assets/plants/humulus.png', description: PLACEHOLDER_DESCRIPTION,
      seedSvg: './assets/seeds/humulus.svg',
    },
    {
      id: 'seed-ragweed',
      name: '돼지풀', seedSentence: '가을마다 피어나는 노란꽃에는 여전히 곤충이 찾아온다.',
      image: './assets/plants/ragweed.png', description: PLACEHOLDER_DESCRIPTION,
      seedSvg: './assets/seeds/ragweed.svg',
    },
    // 양미역취 / 털물참새피: seedSentence 와 이미지는 아직 미정 — 확정되면 이 두 항목의 seedSentence / image 값만 채운다 (화면 / 측정 / layout 은 자동 반영).
    //   seedSentence '' → layout 이 name 을 SEED 문장 대신 쓴다 (src/layout.js seedText).  image null → drawer 가 '이미지 준비 중' placeholder 를 보여 준다.
    {
      id: 'seed-solidago',
      name: '양미역취', seedSentence: '',
      image: null, description: PLACEHOLDER_DESCRIPTION,
      seedSvg: './assets/seeds/solidago.svg',
    },
    {
      id: 'seed-paspalum',
      name: '털물참새피', seedSentence: '',
      image: null, description: PLACEHOLDER_DESCRIPTION,
      seedSvg: './assets/seeds/paspalum.svg',
    },
  ];
  const byId = Object.freeze(Object.fromEntries(SEEDS.map((s) => [s.id, Object.freeze(Object.assign({}, s))])));

  return { SEEDS: SEEDS.map((s) => Object.freeze(Object.assign({}, s))), byId, PLACEHOLDER_DESCRIPTION };
});
