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
    FONT_FAMILY: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif',
    FONT_SIZE: 13,
    FONT_WEIGHT: 400,         // 일반 노드
    SEED_FONT_WEIGHT: 700,    // SEED(루트) — 폭 측정도 이 굵기로 한다
    LINE_HEIGHT: 17,
    TEXT_ALIGN: 'center',     // 렌더링 전용 (줄은 레이아웃에서 이미 나뉘어 있다)
    SEED_TEXT: 'SEED',

    // ── 간격 규칙 ─────────────────────────────────────────────
    SIBLING_HORIZONTAL_GAP: 0, // 형제 사이 "추가" 가로 간격 (0 = 겹치지 않을 만큼만)
    BOX_CLEARANCE: 8,          // 박스끼리 최소 여백(스케치의 8px). 겹침 판정 기준
    LEVEL_STEP: 40,            // 부모 top ~ 자식 bottom 세로 간격의 단위
    LEVEL_CANDIDATES: [40, 80, 120], // 형제 배치에 쓰는 기본 세로 간격 후보
    SEED_SPACING: 160,         // SEED 여러 개일 때 트리 사이 간격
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

    // ── 캔버스 ────────────────────────────────────────────────
    CANVAS_MARGIN: 80,

    // ── UI ───────────────────────────────────────────────────
    SHOW_DELETED_TEXT: false,   // soft-deleted 문장 text 표시 (false = 숨김). collision 정책과 무관한 렌더 전용
    SHOW_DELETED_BRANCH: true,  // soft-deleted 노드의 branch 표시 (나중에 false 로 바꿔 흔적을 숨길 수 있다). collision 정책과 무관
    SHOW_DELETE_BUTTON: true, // 최종 결과에서는 false (추후 관리자 모드에서만 노출)
    STORAGE_KEY: 'plant-tree-v1',
  });
});
