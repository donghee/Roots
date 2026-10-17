/*
 * SEED(식물) 메타데이터. UI/renderer 코드와 분리된 데이터다 — 실제 이미지와 설명은 나중에 이 파일만 바꾸면 된다.
 *  id          : 안정적인 SEED/TREE id (저장 데이터와 TREE 소속 판정의 기준)
 *  name        : 화면에 표시되는 SEED 이름 (renderer 에 하드코딩하지 않는다)
 *  image       : 이미지 경로(URL). null 이면 drawer 가 placeholder 를 보여 준다
 *  photoCaption: 출력물 사진 위에 찍는 "식물 이름, 학명" 일반 텍스트 한 줄 (링크 없음). 없으면 표기하지 않는다
 *  photoCredit : 출력물 사진 아래에 찍는 사진 출처 (식물 이름 제외). 없으면 표기하지 않는다
 *  seedSvg     : 씨앗 라인드로잉 SVG 경로(URL). 가로선 아래 SEED 아이콘 + 공중 씨앗에 쓰인다. null 이면 기존 generic 씨앗 아이콘을 쓰고 공중 씨앗은 나오지 않는다.
 *                SVG 파일을 바꾸면 그 식물의 모든 씨앗(가로선 아래 + 공중)이 같이 바뀐다 (경로는 이 값 한 곳)
 *  description : 설명. 지금은 placeholder
 * 배열 순서 = 초기 SEED 배치 순서 (왼쪽 → 오른쪽).
 * SEED 는 식물 identity / root anchor 일 뿐이다. 가로선 위 첫 문장은 SEED 의 첫 child 인 일반 sentence node(id = introId(seedId))이고, 원본 text 는 TREE 에만 있다.
 * INITIAL_INTRO_TEXT 는 TREE 를 처음 만들 때 한 번만 쓰는 초기값이다 (화면 / related / print 는 읽지 않는다).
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
      name: '갯오동나무 (가칭)',
      image: './assets/plants/paulownia.png', description: PLACEHOLDER_DESCRIPTION,
      photoCaption: '갯오동나무, Myoporum bontioides',
      photoCredit: '©세계유산본부, 2026.',
      seedSvg: './assets/seeds/paulownia.svg',
    },
    {
      id: 'seed-humulus',
      name: '환삼덩굴',
      image: './assets/plants/humulus.png', description: PLACEHOLDER_DESCRIPTION,
      photoCaption: '환삼덩굴, Humulus japonicus Siebold & Zucc.',
      photoCredit: '© Yoshikazu Takahira, 2007, Wikimedia Commons, CC BY-SA 3.0.',
      seedSvg: './assets/seeds/humulus.svg',
    },
    {
      id: 'seed-ragweed',
      name: '돼지풀',
      image: './assets/plants/ragweed.png', description: PLACEHOLDER_DESCRIPTION,
      photoCaption: '돼지풀, Ambrosia artemisiifolia L.',
      photoCredit: '©Robert Flogaus-Faust, 2008, Wikimedia Commons, CC BY 4.0.',
      seedSvg: './assets/seeds/ragweed.svg',
    },
    // 양미역취 / 털물참새피: 첫 문장은 admin 이 입력한다.
    {
      id: 'seed-solidago',
      name: '양미역취',
      image: './assets/plants/solidago.png', description: PLACEHOLDER_DESCRIPTION,
      photoCaption: '양미역취, Solidago altissima L.',
      photoCredit: '©DouglasGoldman, 2015, Wikimedia Commons, CC BY 4.0.',
      seedSvg: './assets/seeds/solidago.svg',
    },
    {
      id: 'seed-paspalum',
      name: '털물참새피',
      image: './assets/plants/paspalum.png', description: PLACEHOLDER_DESCRIPTION,
      photoCaption: '털물참새피, Paspalum distichum var. indutum Shinners',
      photoCredit: '©국립생물자원관 「한반도의 생물다양성」, species.nibr.go.kr',
      seedSvg: './assets/seeds/paspalum.svg',
    },
  ];
  // 첫 문장(intro) 초기 text. 미정('')이면 빈 intro node 로 만들어 두고 admin 이 채운다.
  const INITIAL_INTRO_TEXT = {
    'seed-paulownia': '2026년 5월, 제주의 해안가에서 낯선 나무가 발견되었다.',
    'seed-humulus': '사람의 몸을 치유하던 풀이 이제는 자연을 해치는 풀로 불린다.',
    'seed-ragweed': '가을마다 피어나는 노란꽃에는 여전히 곤충이 찾아온다.',
    'seed-solidago': '',
    'seed-paspalum': '',
  };
  const INTRO_PREFIX = 'intro-';
  const introId = (seedId) => INTRO_PREFIX + String(seedId).replace(/^seed-/, '');   // 'seed-ragweed' → 'intro-ragweed'
  const isIntroId = (id) => typeof id === 'string' && id.startsWith(INTRO_PREFIX);
  const byId = Object.freeze(Object.fromEntries(SEEDS.map((s) => [s.id, Object.freeze(Object.assign({}, s))])));

  return { SEEDS: SEEDS.map((s) => Object.freeze(Object.assign({}, s))), byId, PLACEHOLDER_DESCRIPTION, INITIAL_INTRO_TEXT, introId, isIntroId };
});
