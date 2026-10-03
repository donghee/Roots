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
    // ── 노드 박스 ─────────────────────────────────────────────
    NODE_WIDTH: 140,          // 고정 폭 (패딩 포함)
    NODE_PAD: 4,              // 상하좌우 패딩
    FONT_SIZE: 13,
    LINE_HEIGHT: 17,
    NAME_FONT_SIZE: 10,
    NAME_LINE_HEIGHT: 13,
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

    // ── 캔버스 ────────────────────────────────────────────────
    CANVAS_MARGIN: 80,

    // ── UI ───────────────────────────────────────────────────
    SHOW_DELETE_BUTTON: true, // 최종 결과에서는 false (추후 관리자 모드에서만 노출)
    STORAGE_KEY: 'plant-tree-v1',
  });
});
