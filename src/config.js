/*
 * 모든 튜닝 상수는 이 파일 한 곳에만 둔다.
 * (좌표 단위는 모두 px, 레이아웃은 viewport와 무관하다.)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeConfig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  return Object.freeze({
    // ── 노드 박스 / 타이포그래피 (측정과 SVG 렌더링이 모두 이 값만 읽는다) ──
    NODE_WIDTH: 140,          // fixed 모드: 모든 노드의 고정 폭 / measured 모드: 최대 폭 (패딩 포함)
    NODE_MODE: 'fixed',       // 'fixed' | 'measured'  (브라우저에서는 ?nodeSize= 로 덮어씀)
    NODE_PAD: 4,              // 상하좌우 패딩
    // 문장 node(TREE 안의 text) 전용 font stack. 측정(canvas)과 렌더링(SVG)이 항상 같은 값을 읽는다. ?font=myungjo|sans 로 비교.
    NODE_FONT: 'myungjo',
    NODE_FONT_STACKS: {
      myungjo: 'Soonbatang, serif',   // 순바탕 (src/fonts.css 의 웹폰트). 키 이름 myungjo 는 저장 key 때문에 그대로 둔다. 로딩 실패 시 serif
      sans: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif',
    },
    FONT_FAMILY: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif',   // UI(패널/로고) 전용. 문장 node 는 NODE_FONT_STACKS
    FONT_SIZE: 13,
    FONT_WEIGHT: 500,         // 모든 노드 (SEED root 측정 포함) (순바탕 Medium — 400 face 가 없어 브라우저 자동 매칭에 기대지 않고 500 으로 명시)
    LINE_HEIGHT: 19,
    TEXT_ALIGN: 'center',     // 렌더링 전용 (줄은 레이아웃에서 이미 나뉘어 있다)
    SEED_TEXT: 'SEED',

    // ── 간격 규칙 ─────────────────────────────────────────────
    SIBLING_HORIZONTAL_GAP: 0, // 형제 사이 "추가" 가로 간격 (0 = 겹치지 않을 만큼만)
    BOX_CLEARANCE: 8,          // 박스끼리 최소 여백(스케치의 8px). 겹침 판정 기준
    LEVEL_STEP: 40,            // 부모 top ~ 자식 bottom 세로 간격의 단위
    LEVEL_CANDIDATES: [40, 80, 120], // 형제 배치에 쓰는 기본 세로 간격 후보
    SEED_SPACING: 160,         // (구) addSeed 에서 dx 를 주지 않았을 때 bounds 오른쪽 간격
    INITIAL_SEED_GAP: 500,     // 초기 SEED 들 사이 중심 간 거리(px). 초기 위치일 뿐 — 고정 column/lane 이 아니다         // SEED 여러 개일 때 트리 사이 간격
    MIN_RISE_RATIO: 0.25,      // 가지 기울기 하한: 세로 상승 >= 가로 이동 × 이 값 (멀수록 더 높이 올라가 가지가 한 줄로 겹치지 않음)
    MAX_LEVEL: 8,              // LEVEL_CANDIDATES 로 안 될 때 확장해서 쓸 수 있는 최대 레벨(×LEVEL_STEP)

    // ── 가지(곡선) ────────────────────────────────────────────
    BRANCH_CURVE_K: 0.55,      // 베지어 제어점 비율 (클수록 수직으로 오래 올라감)
    BRANCH_SAMPLES: 20,        // 충돌 검사용 곡선 샘플 수
    BRANCH_MARGIN: 2,          // 가지가 박스를 스치는 것을 허용하지 않는 여유

    // ── 배치 탐색 ─────────────────────────────────────────────
    X_GRID: 2,                 // 새 노드 후보 x 격자
    LEVEL_PENALTY: 20,         // 세로 레벨 1칸당 "이상적 위치에서 멀다" 페널티(px 환산)
    SIDE_BALANCE_PENALTY: 3,   // 이미 형제가 많은 쪽에 붙일 때 가산
    PUSH_CANDIDATES: 8,        // 밀어내기를 시뮬레이션해 볼 후보 위치 수
    MAX_PUSH_ITERATIONS: 120,  // 밀어내기 반복 상한
    MAX_PUSH_DISTANCE: 900,    // 한 번의 밀어내기에서 허용하는 최대 이동 거리(이를 넘는 해는 버림)

    // ── 재배치 비용 가중치 (큰 값일수록 우선순위 높음) ────────────
    // 겹침 없음은 비용이 아니라 hard constraint 이다.
    COST: {
      moved: 100,     // 이동한 기존 노드 수
      maxDisp: 3,     // 최대 이동 거리 (한 노드만 멀리 날아가는 해 억제)
      totalDisp: 0.5, // 전체 이동량
      newNode: 1,     // 새 노드가 이상적 슬롯에서 벗어난 정도
      growth: 0.1,    // 캔버스 확장량(폭+높이)
      flat: 25,       // 밀어낸 뒤 납작해진 가지 수 (soft 규칙)
    },

    // ── 새 insertion solver (2D displacement repair) ──────────────
    // 'repair': S1 = S0 + Δ 를 만족하는 최소 이동 feasible 해를 탐색 (기본). 못 찾으면 unresolved(원상 유지, atomic)
    // 'legacy': 기존 free → push → slab → far → globalRelayout (벤치/디버그 비교용으로만 남김)
    INSERT_SOLVER: 'repair',
    REPAIR: {
      T_GOOD: 148,              // 기존 노드 최대 이동이 이 값 이하이면 더 넓은 단계로 확장하지 않는다 (= 박스 한 칸 폭)
      CAP: 32,                  // 충돌 하나당 후보 수 상한
      MAX_UNIT_OPS: 4,          // 한 unit 을 한 탐색 경로에서 움직일 수 있는 횟수 (2 는 부족, 6 이상은 오히려 덜 풀림 — 실험)
      MAX_LEVEL_EXISTING: 16,   // 기존 노드가 repair 로 올라갈 수 있는 최대 level (새 노드는 MAX_LEVEL envelope)
      SHARES: [0.25, 0.5, 0.75],// 한 충돌을 두 unit 이 나눠 해결할 때의 분담 비율
      SHRINK_PASSES: 3,
      ENVELOPE_SCALE: 1,        // 새 노드 envelope 배율 (reach 와 최대 level 에 같이 적용). 비교 실험: 1 / 0.75 / 0.5
      RUN_SIZES: 'diverse',     // 형제 run 크기: 'diverse' (작은/중간/큰/전체) | 'basic' (2 와 전체)
      DIAGNOSE: false,          // unresolved 일 때 envelope 밖 배치 가능 여부 등 진단 정보를 결과에 첨부 (벤치용)
      ANCESTOR_DEPTH: 3,        // D 단계에서 시험하는 조상 unit 깊이 (E 는 stage 설정값)
      // 영향 범위 단계 (A 는 새 노드만: critical-position 스캔). beam/depth/budget 은 평가 횟수 기준(시간 아님)
      STAGES: {
        B: { beam: 6, depth: 12, budget: 300, picks: 1, kinds: ['node', 'share'] },
        C: { beam: 6, depth: 25, budget: 1000, picks: 1, kinds: ['node', 'share', 'translate'] },
        D: { beam: 8, depth: 30, budget: 2000, picks: 2, kinds: ['node', 'share', 'translate', 'run', 'ancestor'] },
        E: { beam: 16, depth: 50, budget: 12000, picks: 3, kinds: ['node', 'share', 'translate', 'run', 'ancestor'], all: true, ancestorDepth: 8, longShifts: true,
             prep: { units: 6, cap: 24, budget: 500, total: 6000, keep: 2, from: 'stuck' } },   // 1-step preparatory displacement (E 단계 전용)
      },
    },

    // ── 시각 표현 (렌더링 전용: 노드 좌표 / 충돌 / solver 에는 영향 없음) ──
    BRANCH_STROKE_WIDTH: 1.2,   // branch / trunk 선 굵기(px). 이전 1.6 → 1 → 0.8 → 0.4 → 0.6 → 1.6 → 1.2
    // 가지(문장 연결선)를 곧은 S 곡선 대신 자연스럽게 구불구불하게 그린다 (렌더 전용 — 좌표 / 충돌 판정은 원래 곡선 기준이라 영향 없음. 끝점은 항상 문장에 붙어 있다).
    // 가지마다 id 해시로 모양이 정해져 새로고침해도 같다. ENABLED: false 면 예전의 매끈한 곡선.
    BRANCH_WIGGLE: Object.freeze({
      ENABLED: true,
      AMP_PX: 7,          // 좌우로 흔들리는 최대 폭(px). 클수록 더 구불구불 (너무 크면 이웃 문장 글자에 닿을 수 있다)
      WAVELEN_PX: 70,     // 물결 한 번의 길이(px). 작을수록 물결이 잦다
      STEP_PX: 8,         // 곡선을 나누는 간격(px). 작을수록 부드럽다
    }),
    GROUND_STROKE_WIDTH: 1,     // 가로 기준선 굵기(px). 이전 1
    SEED_ICON_SIZE: 72,         // 씨앗 아이콘 높이(px) — 실제 render size (SVG 내부 여백이 있어 그림은 더 작게 보인다). 이전 36
    SEED_ICON_GAP: 36,          // 가로 기준선과 아이콘 꼭대기 사이 간격(px)
    TRUNK_ABOVE_GROUND: 16,     // 가로선과 그 위 SEED 문장 box 바닥(y=0) 사이 간격(px). 아이콘은 가로선 아래, 문장은 가로선 위. 이전 24

    DRAG_PAN_THRESHOLD: 4,      // 이 거리(px) 이상 움직이면 클릭이 아니라 드래그 이동으로 본다
    ANIMATION_DURATION: 1500,   // addChild 성장 애니메이션(ms). 0 이면 즉시 반영. 렌더링 전용 (S0→S1 보간만 하고 solver/좌표는 건드리지 않음)

    // ── ForestSolver (SEED 사이 간격 자동 확장, home-tree repair 가 unresolved 일 때만) ──
    FOREST: {
      ENABLED: true,
      MAX_SHIFT_SLOTS: 8,       // 한 번에 벌릴 수 있는 최대 이동량 = 이 값 × (NODE_WIDTH + BOX_CLEARANCE)
      RESOLUTION: 8,            // 최소 이동량을 이분 탐색할 때의 해상도(px)
      LADDER_SLOTS: [1 / 16, 1 / 8, 1 / 4, 3 / 8, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 4, 6],   // 이동량 사다리 (slot 배수). 이 값들을 작은 것부터 시험하고 마지막에 이분 탐색으로 줄인다
      DRY_RUN_MAX_STAGE: 'D',   // 복제본 시험에서 repair 가 올라갈 최대 단계 (E 는 비싸다). 실제 적용 후 재시도는 전 단계를 쓴다
    },

    // ── insertion 시간 상한 ──
    // 한 번의 addChild(home-tree repair + ForestSolver 전체)가 쓸 수 있는 총 시간. 넘기면 실패(원상 유지)로 끝낸다. 0 = 무제한.
    // 정확한 시간 보장이 아니라 수십 초 블로킹 방지가 목적이다.
    INSERTION_TIME_BUDGET_MS: 2500,

    // ── 사이트 이름: 브라우저 상단 로고와 출력물이 같은 값을 쓴다 ──
    SITE_TITLE: '침입의 글쓰기',                                   // 출력물(print / archive) 제목 (기록용)

    // ── 출력물 (모든 값은 임시: 실제 프린터 연결 뒤 출력물을 보며 조정한다) ──
    // 개념상 세 가지 폭을 분리한다:  preview 폭(PRINT.PAPER_WIDTH_MM, 화면 시뮬레이션용 논리 폭)
    //                               archive PNG 폭(ARCHIVE_IMAGE_WIDTH_PX, 기록용 raster)
    //                               future printer 폭(미정: 실제 printable width / native DPI 에 맞는 별도 print renderer 로 만든다)
    // 길이 단위는 mm — preview(CSS) 와 archive PNG(canvas) 가 같은 값을 읽어 같은 모양이 된다.
    PRINT: {
      PAPER_WIDTH_MM: 80,
      PADDING_X_MM: 7,
      PADDING_Y_MM: 3,              // 위(사진 위) 여백. 상단 제목은 없다 (printData.title 은 archive 기록용으로만 남는다)
      PADDING_BOTTOM_MM: 6 * 25.4 / 96,   // 맨 아래 문구 줄 아래 ~ 종이 끝 = 6px (CSS px, 96dpi: 1px = 25.4/96 mm). 다른 여백은 더하지 않는다
      IMAGE_WIDTH_MM: 50,           // 식물 사진 실제 인쇄 폭 (= 용지 폭의 50/80). 종횡비 유지, 가운데 정렬 → 좌우 여백 각 15mm
      BODY_SIZE_MM: 12 * 25.4 / 72,        // 본문 12pt (1pt = 25.4/72 mm)
      BODY_WEIGHT: 500,
      BODY_LINE_HEIGHT: 1.6,
      CAPTION_WEIGHT: 400,                // 사진 위 "식물 이름, 학명" (고딕 FONT_FAMILY, 출처와 같은 9pt, 사진 폭 안에서 가운데 정렬 / 줄바꿈)
      CAPTION_SIZE_MM: 9 * 25.4 / 72,
      CAPTION_LINE_HEIGHT: 1.5,
      CREDIT_SIZE_MM: 9 * 25.4 / 72,      // 사진 아래 출처 (고딕, 사진 폭 안에서 가운데 정렬 / 줄바꿈)
      GAP_IMAGE_CREDIT_MM: 2,             // 사진 ↔ 출처
      GAP_CAPTION_IMAGE_MM: 2.5,          // 캡션 ↔ 사진
      GAP_IMAGE_BODY_MM: 7 + 6 * 25.4 / 96 + 20 * 80 / 945,   // 사진 ↔ 첫 문장: 7mm + 6px(CSS) + 20px(PNG 945px 폭 기준) ≈ 10.3mm
      GAP_SENTENCE_MM: 3.2 + 6 * 25.4 / 96,      // 문장 ↔ 문장: 3.2mm + 6px
      GAP_BODY_ATTRIBUTION_MM: 100 * 80 / 945,       // 마지막 문장 ↔ 출처: 100px (archive PNG 945px 폭 기준 = 약 8.5mm)
      ATTRIBUTION_SIZE_MM: 9 * 25.4 / 72,  // 출처(= 작성자 이름 attributionText) 9pt, 고딕 (식물 설명 drawer 와 같은 FONT_FAMILY)
      ATTRIBUTION_WEIGHT: 400,   // 상단 식물명(CAPTION_WEIGHT)과 동일
      ATTRIBUTION_LINE_HEIGHT: 1.6,
      ATTRIBUTION_COLOR: '#000000',        // 흐리지 않게 검정 (opacity 없음)
      GAP_FOOTER_MM: 270 * 80 / 945,                 // 출처 ↔ 맨 아래 문구: 270px (archive PNG 945px 폭 기준 = 약 22.9mm)
      FOOTER_TEXT: '〈경계를 지우며 그리는 ‘틈’ 너머의 세계〉\n김화용X어라우드랩',   // 맨 아래 문구: 사진 설명과 같은 고딕(FONT_FAMILY), 위치 찾기 출력에서는 가운데 정렬
      FOOTER_SIZE_MM: 9 * 25.4 / 72,       // 9pt (사진 설명 CREDIT_SIZE_MM 과 동일)
      FOOTER_WEIGHT: 400,                  // 사진 설명(CAPTION_WEIGHT)과 동일
      FOOTER_LINE_HEIGHT: 1.5,             // 사진 설명(CAPTION_LINE_HEIGHT)과 동일
    },
    // ── '위치 찾기' (문장 선택 팝업): 선택 문장 + 알고리즘이 고른 연관 문장 → 문장 / 사진 / 사진 설명 묶음을 한 장에 출력 ──
    PLACE: {
      RELATED_COUNT: 4,             // 연관 문장 최대 수 (선택 문장 포함 최대 5). 선택 알고리즘(findDiverseRelated)의 기준 / 가중치는 그대로
      MIN_TOTAL: 3, MAX_TOTAL: 5,   // 선택 문장 포함 총 문장 수 (연관 문장이 모자라 MIN_TOTAL 미만이면 출력하지 않고 안내만 한다)
      MISSING_POLICY: 'print-anyway',   // 사진 / 설명이 등록되지 않은 문장이 있을 때: 'print-anyway' = 있는 것만 출력(누락은 화면 / 기록에 표시) · 'block' = 출력하지 않고 안내
      IMAGE_TIMEOUT_MS: 15000,      // 사진 하나를 불러오는 최대 시간. 못 불러오면 출력하지 않고 다시 시도하게 한다
      COOLDOWN_MS: 4000,            // 출력 성공 뒤 버튼을 다시 누를 수 있기까지 (중복 인쇄 방지)
    },
    PRINTER_IMAGE_WIDTH_PX: null,   // null = 프린터에도 archive PNG 를 그대로 보낸다. 숫자(px)를 주면 그 폭으로 따로 렌더링한 raster 를 프린터로 보낸다 (archive 는 그대로)
    // ── WebUSB 출력 (server.py --printer webusb): 브라우저가 nemonic Web SDK 로 직접 출력한다 (src/webusb-print.js) ──
    WEBUSB_PRINT: Object.freeze({
      MODEL: 'MIP-001',   // 권한이 있는 USB 프린터 중 이 이름을 먼저 고른다
      WIDTH_PX: 576,      // MIP-001 인쇄 폭(px). 출력용 canvas 를 이 폭으로 따로 렌더링한다 (archive PNG 는 그대로)
      DITHER: true,       // 사진이 들어가므로 SDK dither 사용. 글자만 출력하면 false 가 더 선명하다
      DOTS_PER_MM: 8,     // MIP-001 203dpi ≈ 8 dot/mm
      MARGIN_TOP_MM: 5,   // WebUSB 출력에만 종이 위 / 아래에 흰 여백을 더한다 (archive PNG 는 그대로)
      MARGIN_BOTTOM_MM: 5,
    }),
    // ── 씨앗 그림 / 공중 씨앗 (participant 화면). 값은 모두 시작점 — 화면을 보며 조정한다 ──
    FLOATING_SEED_ART: 'stone',        // 공중 씨앗 일러스트: 'stone' = assets/stone/stone1·2.svg / 'plant' = 기존 식물 씨앗 라인드로잉 (복원용)
    FLOATING_STONES: Object.freeze([   // crop = [x, y, w, h] (SVG viewBox 좌표, 돌 영역 + 여백 6). full = 원본 viewBox 크기. SVG 파일 자체는 수정하지 않는다
      Object.freeze({ href: 'assets/stone/stone1.svg', crop: Object.freeze([598, 1074, 482, 234]), full: Object.freeze([1683.78, 2381.1]) }),
      Object.freeze({ href: 'assets/stone/stone2.svg', crop: Object.freeze([609, 1065, 387, 308]), full: Object.freeze([1683.78, 2381.1]) }),
      Object.freeze({ href: 'assets/stone/stone3.svg', crop: Object.freeze([651, 1042, 383, 296]), full: Object.freeze([1683.78, 2381.1]) }),
      Object.freeze({ href: 'assets/stone/stone4.svg', crop: Object.freeze([707, 1019, 271, 342]), full: Object.freeze([1683.78, 2381.1]) }),
      Object.freeze({ href: 'assets/stone/stone5.svg', crop: Object.freeze([698, 1018, 289, 344]), full: Object.freeze([1683.78, 2381.1]) }),
    ]),
    GROUND_AT_TOP: true,                // true = 기준 가로선이 화면 맨 위(y=0)에 오고 그 위쪽(SEED 아이콘 영역)은 화면 밖. false = 이전 화면(가로선 위쪽 영역 표시). 좌표 / 데이터 / layout 은 그대로이고 표시 offset 만 바뀐다
    LOCK_BASELINE_VERTICAL_DRAG: true,  // true = 마우스 드래그로 화면을 움직일 때 세로는 고정(기준선이 위아래로 안 움직임), 좌우만 이동. false = 이전 동작(상하 이동도 허용). 휠 / 스크롤바 세로 스크롤은 그대로
    ENABLE_FLOATING_SEEDS: true,       // 공중 씨앗 (씨앗 라인드로잉 SVG 가 있는 SEED 만 나온다. Layout Lab 에는 표시하지 않는다)
    // 돌 씨앗 배치 (월드 좌표, 문장 구조가 바뀔 때만 계산 — src/floating-seeds.js)
    FLOATING_SEED_LAYOUT_VERSION: 4,   // 돌 배치 규칙 / 크기 / 범위를 바꿨을 때 올린다 (브라우저에 기억된 이전 배치를 버리고 새로 놓는다)
    FLOATING_SEED_SIZE: 96,            // 돌 씨앗 높이(px). 폭은 돌 그림 원본 비율. (가로선 아래 SEED 아이콘은 SEED_ICON_SIZE 그대로)
    FLOATING_SEED_BOTTOM_PAD: 0,       // 가장 아래 문장 바닥에서 이만큼 아래까지만 놓는다 (0 = 문장 바닥선이 한계). 더 줄이려면 음수, 늘리려면 양수
    FLOATING_SEED_MIN_ROTATION: -35, FLOATING_SEED_MAX_ROTATION: 35,        // 도
    FLOATING_SEED_PER_SENTENCE: 0.5,  // 돌 개수 = 문장 수 × 이 값 (아래 MIN / MAX 로 제한)
    FLOATING_SEED_MIN_COUNT: 18, FLOATING_SEED_MAX_COUNT: 120,
    FLOATING_SEED_MIN_Y: 140,          // 기준선에서 이 아래로만 놓는다 (SEED 아이콘 영역 제외)
    FLOATING_SEED_CLEARANCE: 8,        // 문장 text box 와 유지할 최소 간격(px). 연결선은 장애물이 아니라 점수만 깎는다
    FLOATING_SEED_STONE_GAP: 24,       // 돌끼리 최소 간격(px)
    FLOATING_SEED_GRID: 48,            // 후보 위치 격자 간격(px)
    FLOATING_SEED_REGION_PAD: 120,     // 문장 분포 범위 바깥으로 허용하는 여백(px)
    FLOATING_SEED_DENSITY_RADIUS: 320, // 이 반경 안의 문장 수로 '문장이 모인 곳' 을 판단
    FLOATING_SEED_MIN_NEIGHBORS: 2,    // 반경 안에 문장이 이보다 적으면 외딴 곳으로 보고 제외
    FLOATING_SEED_MAX_GAP: 170,        // 가장 가까운 문장 박스와의 거리가 이보다 멀면 외딴 곳 (px)
    FLOATING_SEED_SPREAD_DIST: 450,    // 다른 돌과 이 거리 이상이면 '충분히 흩어짐' (px)
    FLOATING_SEED_WEIGHTS: Object.freeze({ SPREAD: 1, DENSITY: 0.6, BRANCH: 0.9, JITTER: 0.25 }),
    FLOATING_SEED_INNER_RATIO: 0.6,    // 돌 중 이 비율은 문장 사이(안쪽)에 우선 배치한다 — 연결선과 겹쳐도 된다. 0 = 모두 바깥 위주, 1 = 모두 안쪽
    FLOATING_SEED_ENCLOSE_REACH: 330,  // 좌우 이 거리 안에 문장이 있으면 '문장 사이' 로 본다 (양쪽 모두 있을수록 안쪽)
    FLOATING_SEED_WEIGHTS_INNER: Object.freeze({ SPREAD: 0.2, DENSITY: 0.8, NEAR: 0.5, ENCLOSE: 2.5, BRANCH: 0, JITTER: 0.25 }),   // 안쪽 돌의 점수 가중치 (NEAR = 가까운 문장과의 근접, ENCLOSE = 좌우 양쪽에 문장이 있음)   // 점수 = SPREAD·거리 + DENSITY·밀도 − BRANCH·가려지는 연결선 + JITTER·불규칙
    PARTICIPANT_TEXT_MAX: 120,      // participant 가 새로 쓰는 문장의 최대 글자 수 (server.py MAX_PARTICIPANT_SENTENCE_LEN 과 같은 값). admin 은 제한 없음
    ARCHIVE_IMAGE_WIDTH_PX: 945,   // archive PNG 폭 (80mm ≈ 300dpi). 실제 프린터 DPI / printable width 가 아니다.

    // ── 출력 composition ──
    RELATED_OUTPUT_COUNT: 3,
    // near duplicate: selected / new / 이미 뽑힌 related 와 similarity(0..100) ≥ THRESHOLD 이면 adjusted 에서 PENALTY 를 뺀다.
    //   TEST_SENTENCES 의 서로 다른 문장 쌍 최대 similarity ≈ 40.5 → 95 이상은 마침표·조사만 다른 사실상 같은 문장뿐.
    //   PENALTY 100 은 relevance(대개 10..60) 보다 커서 다른 후보가 있으면 사실상 제외되지만, 후보가 없을 때는 남는다 (hard exclude 아님).
    NEAR_DUPLICATE_THRESHOLD: 95,
    NEAR_DUPLICATE_PENALTY: 100,
    RELATED_DIVERSITY_WEIGHT: 0.35,   // related 선택 시 adjusted = relevance − (이미 뽑힌 related 와의 최대 유사도 0..100) × 이 값. 0 이면 단순 top-N    // 최종 출력에 쓰는 관련 문장 수 (related 1..N → selected → new)

    // ── related 후보 선택: relation reranking (실험, 약하게) ──
    //   finalCandidateScore = semanticScore + sameTreeBonus + treeDistanceBonus + relationScore − redundancyPenalty
    //   1단계: semantic(+sameTree+distance) 상위 POOL_SIZE 개만 후보군. 2단계: 후보군 안에서 relationScore − redundancy(diversity/near-duplicate) 로 재정렬.
    //   relationScore 는 CONTEXT 의 신호(question / contrast / cause / consequence / expansion / perspectiveShift)를 selected · new 에 대해 재사용한다 (최종 ordering 보다 약하게).
    //   semantic gate: 후보의 semanticScore ≥ MIN_SEMANTIC, 그리고 anchor(selected / new) 와의 text similarity 가 CONTEXT.LINK_MIN_SIMILARITY 이상 (CONTEXT 규칙 재사용).
    //   반복은 relation 이 아니다: anchor 와의 similarity > CONTEXT.REDUNDANCY_THRESHOLD 이면 relation 0 (redundancy 는 기존 diversity / near-duplicate 가 처리).
    //   relationScore ≤ min(MAX_BONUS, semanticScore × MAX_SEMANTIC_RATIO) → semantic 을 절대 넘어서지 못한다. ENABLED false 면 기존 선택과 같다.
    RELATION: Object.freeze({ ENABLED: true, POOL_SIZE: 20, WEIGHT: 0.5, MAX_BONUS: 4, MAX_SEMANTIC_RATIO: 0.25, MIN_SEMANTIC: 10 }),

    // ── 출력 순서: context progression (실험) ──
    //   connectionScore(A→B) = semanticScore(0..100, 대칭) + contextProgressionScore(A→B, 방향성) − redundancyPenalty
    //   semantic 이 기본이고 context 는 방향만 조금 조정한다 (문장 쌍 similarity 중앙값 ≈ 2, p75 ≈ 13 기준으로 작은 값).
    //   bonus / weight 를 모두 0 으로 하면 기존 coherence 순서와 같다.
    CONTEXT: Object.freeze({
      QUESTION_BONUS: 3,          // A 가 질문 → B 가 응답(질문 아님). 반대(주장 → 질문)는 × QUESTION_RAISE_RATIO
      QUESTION_RAISE_RATIO: 0.5,
      CONTRAST_BONUS: 3,          // B 가 대조 marker 로 시작. B 에만 부정/반박 어미가 있으면 × CONTRAST_WEAK_RATIO
      CONTRAST_WEAK_RATIO: 0.5,
      CAUSE_BONUS: 2,             // B 가 원인/이유를 말함 (A 에는 cause marker 없음)
      CONSEQUENCE_BONUS: 2,       // B 가 결과 marker 를 가짐 (A 에는 없음)
      EXPANSION_BONUS: 3,         // similarity 가 중간 + 공유 단어 있음 + B 에 새 단어가 충분 + redundancy 없음
      PERSPECTIVE_SHIFT_BONUS: 2, // 공유 단어로 주제를 유지하면서 keyword group 이 다른 group 으로 이동
      REDUNDANCY_WEIGHT: 0.6,     // redundancyPenalty = max(0, similarity − REDUNDANCY_THRESHOLD) × 이 값
      REDUNDANCY_THRESHOLD: 45,
      LINK_MIN_SIMILARITY: 5,
      // 질문 → 응답: 의문사 / 공유 단어 하나만으로는 응답이 아니다. 질문의 핵심 content word 를 B 가 QUESTION_MIN_SHARED 개 이상 공유하거나,
      //   1개 이상 공유 + similarity ≥ QUESTION_MIN_SIMILARITY 일 때만 응답으로 본다 (의문사·조사·stopword 는 공유 단어로 세지 않는다)
      QUESTION_MIN_SHARED: 2,
      QUESTION_MIN_SIMILARITY: 10,
      // 단순 부정(negation marker: '않는다' 등)은 A 와 content word 를 NEGATION_MIN_SHARED 개 이상 공유할 때만(= 같은 내용을 부정할 때만) 약한 대조로 본다
      NEGATION_MIN_SHARED: 2,
      NON_CONTENT: Object.freeze(['아니', '않', '하다', '한다', '하는', '된다', '되는', '되기', '있을', '있는', '있다', '없다', '같다', '모두']),   // 공유 content word 로 세지 않는 기능어 (접두어 일치)     // 모든 context bonus 는 주제 연결(similarity ≥ 이 값)이 있을 때만 — marker 만으로 무관한 문장을 끌어오지 않는다
      EXPANSION_RANGE: Object.freeze([8, 15, 30, 45]),   // similarity 사다리꼴: 8 에서 0 → 15..30 에서 1 → 45 에서 0
      EXPANSION_MIN_NOVELTY: 0.4, // B 의 단어 중 A 에 없는 단어 비율

      // discourse marker (문자열 그대로 비교; 형태소 분석 없음)
      //   start: 문장 첫 어절, contains: 문장 어디든, end: 문장 끝(마침표 제외), exclude: 이 표현이 있으면 그 relation 은 감지하지 않음
      //   question.wh: 의문사. '어떤 식물의…' 처럼 평서문에도 쓰이므로 문장이 '다' 로 끝나지 않을 때만 질문으로 본다
      MARKERS: Object.freeze({
        question: Object.freeze({ start: [], contains: ['물을 수 있', '묻는다', '묻고 싶다'], end: ['까', '는가', '인가', '인가요', '?'], wh: ['왜', '어떻게', '누가', '무엇', '어떤'], whWords: ['왜', '어떻게', '누가', '누구', '무엇', '무슨', '어떤', '언제', '어디', '얼마'] }),   // whWords: 공유 단어로 세지 않는 의문사
        contrast: Object.freeze({ start: ['그러나', '하지만', '반면', '오히려', '그럼에도', '대신', '그런데'], contains: [], end: [] }),
        contrastWeak: Object.freeze({ start: [], contains: ['아니다', '아니라', '같지 않', '지 못한다', '어렵다', '는 없다', '필요는 없'], end: [], exclude: ['뿐 아니라', '뿐만 아니라', '만이 아니라', '만 아니라'] }),   // exclude: '~뿐/만 아니라' 는 반박이 아니라 확장
        negation: Object.freeze({ start: [], contains: ['않는다', '않다', '않았다'], end: [] }),   // 단순 부정: NEGATION_MIN_SHARED 조건을 만족할 때만 약한 대조
        // 재정의 / 확장: 'A 가 아니라 B 이기도 하다', 'A 가 아니라 B 도 / 또한' → contrast 가 아니다 (contrastWeak 를 끈다; expansion 은 원래 규칙대로)
        reframe: Object.freeze({ start: [], contains: [], end: [], patterns: ['아니라.*(이기도|기도 하|또한|역시)', '아니라\\s.*\\S도\\s'] }),
        cause: Object.freeze({ start: [], contains: ['때문', '원인', '이유', '므로'], end: [] }),
        consequence: Object.freeze({ start: ['따라서', '그래서', '그러므로', '결국'], contains: ['결과', '결국', '게 된다', '게 만든다'], end: [] }),
      }),

      // perspective group: TEST_SENTENCES 에서 자주 쓰는 개념만 (단어 시작 일치, 조사 제거 후)
      GROUPS: Object.freeze({
        NATURE: ['식물', '생물', '생태', '씨앗', '번식', '종'],
        HUMAN: ['인간', '사람', '우리', '사회', '세대'],
        MANAGEMENT: ['관리', '제거', '지정', '억제', '통제', '정책'],
        MOVEMENT: ['이동', '유입', '확산', '정착', '도착', '퍼지', '번지'],
        TIME: ['과거', '현재', '미래', '역사', '시간', '오래', '오늘'],
        SPACE: ['공간', '지역', '장소', '하천', '도로', '경계', '국경', '빈터', '지도'],
        NAMING: ['이름', '단어', '명칭', '범주', '분류', '부르'],
      }),
    }),

    // ── UI 문구 (임시: 추후 교체) ──
    UI_TEXT: Object.freeze({
      NO_SPACE: ['새로운 가지가 자랄 자리가 없습니다.', '다른 문장에서 이어가 주세요.'],
      OK: '확인',
      SAVE_PRINT_FAILED: ['출력 파일을 저장하지 못했습니다.'],
      SAVE_PRINT_OK: '출력 기록을 저장했습니다',
      NO_WRITE_PERMISSION: ['이 기기에서는 문장을 작성할 수 없습니다.'],   // 작성 token 이 없는 기기 (viewer): TREE 보기만 가능
      CONTENT_REJECTED: ['사용할 수 없는 표현이 포함되어 있습니다.', '문장을 다시 확인해 주세요.'],   // participant 새 문장 / 이름이 내용 필터(src/content-filter.js)에 걸림. 문구는 여기서만 바꾼다
      TEXT_TOO_LONG: ['문장은 120자까지 쓸 수 있습니다.'],   // participant 새 문장 최대 길이 (PARTICIPANT_TEXT_MAX) 초과
      TOKEN_INVALID: ['작성 권한을 확인하지 못했습니다.', '관리자에게 문의해 주세요.'],   // token 이 틀림 (401)
      PRINT_FAILED: ['출력하지 못했습니다.', '문장은 저장되었습니다.'],   // 자동 출력 실패 (TREE / 출력 기록은 그대로)
      SERVER_DOWN: '태양빛을 모으는 중... 새 문장 작성이 잠시 중단됩니다.',   // 서버 연결이 끊긴 동안 화면 상단에 표시
    }),

    // ── idle sway (participant / viewer 화면 전용 visual animation; layout 데이터는 바뀌지 않는다) ──
    //   입력이 IDLE_START_MS 동안 없으면 TREE 가 바람에 흔들리듯 아주 약하게 움직인다. 입력 / editor · drawer · popup 이 열려 있으면 멈추거나 시작하지 않는다.
    //   TREE 단위 skew: 맨 위 문장에서 TREE_MAX_PX(px) 정도 (각도는 TREE_MAX_DEG 이하) — 높이에 비례하므로 SEED 근처는 거의 고정. node 단위: 글씨 + node 가 아주 조금 더 (SEED 쪽 → 위쪽 으로 NODE_* 범위).
    //   duration / phase 는 id 해시 기반 deterministic 변화. 값은 모두 시작점이므로 화면을 보며 조정한다.
    SWAY: Object.freeze({
      ENABLED: true, IDLE_START_MS: 10000, RETURN_MS: 800,
      // 진폭 (확정): TREE_MAX_PX 6.0 / TREE_MAX_DEG 0.56 / NODE_PX [0.5, 1.9].  rotate(NODE_DEG)와 duration / phase 는 별도.
      //   TREE_MAX_DEG 는 TREE skew 각도의 상한이다 (낮은 TREE 는 PX 가 아니라 이 상한에 걸리므로 PX 와 같은 비율로 맞춘다).
      TREE_MAX_PX: 6.0, TREE_MAX_DEG: 0.56, TREE_DURATION_S: Object.freeze([5.6, 7.4]), TREE_PHASE_S: 2.4,
      NODE_PX: Object.freeze([0.5, 1.9]), NODE_DEG: Object.freeze([0.1, 0.35]), NODE_DURATION_S: Object.freeze([4.8, 6.8]), NODE_PHASE_S: 3,
    }),

    // ── 서버 연결 감시 (participant) ──
    CONNECTION: Object.freeze({ CHECK_INTERVAL_MS: 4000, CHECK_TIMEOUT_MS: 2500 }),   // 정상/장애 모두 이 간격으로 GET /api/tree 확인

    // ── 캔버스 ────────────────────────────────────────────────
    VIEW_SCALE: 1.2,   // 기준 화면 표시 배율 (participant / viewer 메인 화면만; Layout Lab 은 1). 좌표 / layout / 저장 데이터와 무관 — #world 의 CSS zoom 으로만 적용
    VIEW_SCALE_BASE_WIDTH: 1920,   // VIEW_SCALE 이 그대로 적용되는 CSS viewport 폭. 이보다 넓으면 scale = VIEW_SCALE × 폭 / 이 값 (1920→1.2, 2560→1.6, 3840→2.4), 좁으면 VIEW_SCALE 유지
    VIEW_ZOOM: Object.freeze({ STEP: 1.1, MIN: 0.7, MAX: 1.5 }),   // 사용자 zoom(+/−): finalScale = baseScale(폭 기준) × userZoom. 한 번에 ×1.1 / ÷1.1, userZoom 범위 0.7 ~ 1.5 (FHD 기준 최종 0.84 ~ 1.8). 저장하지 않는다 (새로고침 = 1)
    VIEW_SCALE_RESIZE_DEBOUNCE_MS: 200,   // 창 크기 / fullscreen 전환 후 scale 재계산까지의 debounce
    CANVAS_MARGIN: 80,
    ROOTS_TOP_MARGIN: 70,   // roots: 메인 화면에서 캔버스 맨 위 ~ SEED 아이콘 위쪽 여백(world px). 뿌리 배치를 위한 값 — 화면을 보며 조정
    CANVAS_BOTTOM_MARGIN: 9.3,   // 메인 화면: 가로선 아래 씨앗 아이콘 ~ 캔버스 바닥 사이 여백 = (이 값 + 8) × VIEW_SCALE(기준 1.2) ≈ 22.5 화면 px (이전 17 → 32.5 화면 px 보다 10px 적다).

    // ── UI ───────────────────────────────────────────────────
    SHOW_DELETED_TEXT: false,   // soft-deleted 문장 text 표시 (false = 숨김). collision 정책과 무관한 렌더 전용
    SHOW_DELETED_BRANCH: false, // soft-deleted 노드의 branch(연결선) 표시. false = 삭제된 문장의 연결선도 화면에서 제외한다 (데이터는 soft delete 로 보존, 렌더링에서만 숨긴다). collision 정책과 무관
    SHOW_DELETE_BUTTON: true, // 최종 결과에서는 false (추후 관리자 모드에서만 노출)
    STORAGE_KEY: 'plant-tree-v2',   // v2: SEED 4개(forest) 스키마. v1(SEED 1개) 데이터는 건드리지 않는다
  });
});
