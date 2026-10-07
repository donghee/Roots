# DESIGN_BASELINE — 디자인 변경 전 solver 기준점

기준 커밋: `c4df8e5` (WIP: 2D displacement repair baseline) + 이 문서를 추가한 baseline 커밋.
이후 커밋은 디자인(스타일/렌더링) 변경만 한다. 아래 solver 동작과 지표가 바뀌면 디자인 변경의 영향으로 본다.

## 확인된 동작 (2026-10-07)
- 기본 solver = `repair` (`config.js` `INSERT_SOLVER: 'repair'`). legacy 는 `?solver=legacy` 로 명시 선택할 때만 쓴다.
- **새 child 추가** (`addChild`): S1 = S0 + Δ. 못 풀면 `unresolved`: 새 node 미저장(id/seq 카운터 복원), 기존 위치·dx·level 그대로, SEED 이동 없음, global relayout 없음.
  - 검증: 150회 무작위 삽입(fixed/measured) 중 unresolved 3건씩, atomic 위반 0 (toJSON 과 모든 좌표 동일 확인).
  - `test/layout.test.js` 14, `test/measured.test.js` 10, `test/repair.test.js` 15 모두 통과.
- localhost:8000 이 서빙하는 5개 파일(index.html, src/app.js, config.js, layout.js, repair.js)이 디스크(= 커밋)와 바이트 단위로 동일.

## 알려진 한계 (이 기준점에서는 의도적으로 그대로 둠)
- **`editNode`(기존 문장 편집)는 아직 legacy 방식**이다: push 로 안 풀리면 `_globalRelayout()` 을 호출한다 (`src/layout.js` ~843). 편집 시에는 atomic 이 아니다.
- legacy 경로 (`_choosePlacement` 끝의 `_globalRelayout`, `?solver=legacy`)는 남아 있다.
- 삽입이 누적되면 unresolved 비율이 오른다 (아래 150회 기준선).

## 설정 (config.js)
MAX_UNIT_OPS 4 · ENVELOPE_SCALE 1 · RUN_SIZES 'diverse' · SHRINK_PASSES 3 · T_GOOD 148 · CAP 32
E 단계: beam 16 / depth 50 / budget 12000 / picks 3 / longShifts / ancestorDepth 8 / prep(from 'stuck', units 6, total 6000)

## 지표 (저장된 결과 사용, 새로 돌리지 않음)
출처: `plant-tree-results/experiments/envelope-2.txt` scale 1 행 (최종 설정, 24 seeds × 60 insertions), bounds 는 `bench-full-2.txt`.

| 지표 | fixed | measured |
|---|---|---|
| unresolved | 9/1440 (0.6%) | 18/1440 (1.3%) |
| existing max-disp p50 / p95 / max (px) | 0 / 148 / 1034 | 0 / 132 / 528 |
| RMS displacement 평균 (px) | 8.3 | 5.9 |
| total displacement 평균 (px) | 133 | 94 |
| 새 node ideal 이탈 평균 / p95 (px) | 233 / 740 | 161 / 508 |
| branch length 증가 평균 | 301 | 217 |
| bounds 증가 평균 (w+h) | 52.4 | 41.5 |
| evals p50 / p95 | 1884 / 6977 | 554 / 5846 |
| ms p50 / p95 / max | 2 / 89 / 1642 | 1 / 65 / 1510 |

주: bounds 는 envelope-2.txt 의 "bounds Δ mean" 값. 전체 지표는 `envelope-2.txt` 와 동일(`bench-full-2.txt` 는 이전 설정이라 unresolved 9 / 19 로 약간 다름).

### 누적 150회 (구 설정: RUN_SIZES basic, prep 없음 — `accum-base.txt`)
unresolved fixed 137/1800 (7.6%), measured 99/1800 (5.5%); 120~150회 구간 17.8% / 12.8%.
같은 입력을 현재 설정으로 다시 풀면 fixed +9/137, measured +3/99 해결 (`var-*-runsPrepS.txt`).
현재 설정으로 150회 전체를 다시 돌린 결과는 없다 (`accum-final-*.txt` 는 중단되어 비어 있음).

### 재현 명령
`node test/repair-envelope.node.js --scales=1` · `node test/repair-accum.node.js --classify=30` (30~40분)
