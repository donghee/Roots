# Plant Tree — Layout Lab

SEED에서 위로 자라는 식물형 문장 트리. 노드를 추가할 때 **간격을 압축하지 않고**, 주변을 밀어내거나 캔버스를 키워 공간을 만든다.

## 실행

```bash
# 빌드 없음. index.html 을 그대로 열면 된다 (file:// 가능)
open index.html            # 또는 python3 -m http.server 후 접속

node test/layout.test.js   # 레이아웃 엔진 테스트 (DOM 불필요)
```

## 노드 크기 모드 (실험)

`index.html?nodeSize=fixed` (기존: 모든 박스 140px) / `?nodeSize=measured` (기본: 실측 폭 ≤ 140px).
타이포그래피(폰트/굵기/크기/줄간격/패딩)는 `config.js` 가 유일한 원본이며 canvas 측정과 SVG 렌더링이 같은 값을 쓴다.
박스는 화면에 그리지 않고(투명 hit area), 이름은 표시하지 않는다(데이터로만 보존). 디버그 체크박스로 측정 박스를 볼 수 있다.
`node test/measured.test.js`, `node test/bench.node.js`, `test/bench.html`(실측 폭) 참고.

## Insertion solver (2D displacement repair, 기본)

새 문장은 기존 배열을 다시 만들지 않고 `S1 = S0 + Δ` 로 들어간다 (`src/repair.js`, 설정은 `config.js` 의 `REPAIR`).
- SEED 는 절대 움직이지 않는다. hard: 박스 겹침 0, 가지-박스 관통 0, 모든 child 는 parent 보다 위(level ≥ 1), 새 노드는 normal envelope(level 1..`MAX_LEVEL`, |dx| ≤ reach) 안.
  `MIN_RISE_RATIO` 는 soft(마지막 비교 항목)이다.
- 비용(사전식): 기존 노드 max 이동 → RMS(Σd²) → 총 이동 → 새 노드 ideal 이탈 → 가지 길이 증가 → bounds 증가 → 납작한 가지 수. 이동 노드 수는 비용에 없다.
- 단계: A 새 노드만(critical-position 스캔) → B 직접 충돌 unit → C 충돌 연결 영역 → D 형제 run·조상 → E SEED 외 전부. 모든 단계가 conflict-driven beam 탐색이며 후보는 좌/우/level ±1/이동+level/이동 분담/형제 run/조상 이동.
- 못 찾으면 `unresolved` — S0 그대로, 노드·id 카운터·Δ 없음(atomic). 전체 재배치로 넘어가지 않는다.
- `solver: 'legacy'` (또는 `?solver=legacy`)는 기존 free→push→slab→far→globalRelayout 경로로, 벤치/디버그 비교용으로만 남아 있다 (SEED 가 slab 에서 움직일 수 있음).
- 탐색 옵션(`REPAIR`): `MAX_UNIT_OPS: 4`(고정 — 2→4 에서 큰 개선, 6 이상은 이득 없음), `RUN_SIZES`(형제 run: 작은/중간/큰/전체), `STAGES.E.prep`(E 단계 1-step preparatory displacement),
  `ENVELOPE_SCALE`(새 노드 envelope 배율, 비교 실험용 기본 1), `DIAGNOSE`(unresolved 진단). 단계 설정은 필드 단위로 병합된다.
- 알려진 한계: 삽입이 누적될수록 unresolved 비율이 오른다(60회까지 1~2%, 120~150회 구간 13~18%). **문장 편집(`editNode`)은 아직 legacy 경로이므로 편집 시 전역 재배치(`_globalRelayout`)가 다시 일어날 수 있다** (addChild solver 가 안정된 뒤 같은 Δ repair 로 통일 예정).

```bash
node test/repair.test.js                 # 새 solver 불변식 (SEED 불변, atomic, 구조 제약, 결정성 …)
SOLVER=legacy node test/layout.test.js   # legacy 전용 가정까지 포함한 기존 테스트
node test/repair-accum.node.js --classify=30   # 12×150 누적: 구간별 unresolved/latency + 원인 분류
node test/repair-envelope.node.js        # 새 노드 envelope 1 / 0.75 / 0.5 비교
node test/repair-bench.node.js           # 일반 24×60 + 문제 상태 재시험, repair vs legacy (옵션: --quick --mode=fixed --config='{...}')
```

## 구조

| 파일 | 역할 |
|---|---|
| `src/config.js` | **모든 상수** (여기만 고치면 됨) |
| `src/layout.js` | 레이아웃 엔진(legacy 경로 포함). DOM 비의존, node 에서도 실행/테스트 가능 |
| `src/repair.js` | 새 insertion solver: 최소 이동 2D displacement repair (S1 = S0 + Δ) |
| `src/app.js` | SVG 렌더링, 편집 모달, 테스트 시나리오 버튼 |
| `test/layout.test.js` | 엔진 테스트 (겹침 0, 40px 배수, 삭제 시 이동 없음, 결정성 …) |

저장되는 좌표는 노드마다 `dx`(부모 대비 가로 오프셋)와 `level`(부모 top ~ 자식 bottom = `level × 40px`) 뿐이다.
`x/y/가지 곡선`은 전부 여기서 파생되므로 **viewport 와 무관**하고, 서브트리를 옮기는 것은 루트의 `dx` 하나를 바꾸는 일이다.
SEED 는 `roots[]` 배열이라 여러 개로 확장할 수 있다 (`tree.addSeed()` 가 이미 동작, UI 만 아직 없음).

## 배치 규칙 (구현된 것)

1. 자식 1개 → 부모 바로 위(40px).
2. 형제가 leaf 1개뿐일 때 두 번째 자식 → 좌우 대칭 한 쌍(스케치 2번째 단계).
3. 그 외 → 부모 주변 **로컬 슬롯**(x 격자 × 세로 40/80/120px, 부족하면 최대 `MAX_LEVEL` 까지)을
   이상적 위치와 가까운 순으로 훑어 겹침 없는 첫 자리를 사용. 형제가 서로 다른 높이를 쓰므로 옆으로만 퍼지지 않는다.
4. 자리가 없으면 **밀어내기**: 새 노드를 로컬 슬롯에 두고, 충돌하는 주변 서브트리를 같은 거리만큼 평행이동(좌/우 묶음)하며
   충돌 상대를 묶음에 합류시킨다(`node` 단위 / `branch` 단위 두 가지). 후보들을 비용으로 비교한다.
   `비용 = 이동 노드 수×100 + 최대 이동×3 + 총 이동×0.5 + 새 노드 이탈 + 캔버스 확장×0.1 + 납작한 가지×25` (`COST`)
5. 그래도 안 되면 **틈 삽입(slab)** → 먼 빈 공간 → **전역 재배치**(서브트리 폭 기준, 항상 성공). 어디에서도 노드를 압축하지 않는다.
6. **hard 제약**: 박스 겹침 없음(여백 8px), 가지가 다른 박스를 관통하지 않음. 매 동작 후 `findConflicts()` 가 0 이어야 한다.
7. **soft 규칙**: 가지 기울기(`세로 상승 ≥ 가로 이동 × 0.25`). 멀리 있는 형제일수록 높이 올라가 가지가 한 줄로 겹치지 않는다.
8. 삭제는 서브트리만 제거하고 나머지는 움직이지 않는다(압축 없음).

가지는 부모 top 중앙(공유 origin)에서 시작하는 3차 베지어 곡선이다. 곡선의 미세 튜닝은 `BRANCH_CURVE_K` 한 값뿐이다(Step 5).

## 테스트 UI

왼쪽 패널: SEED/선택 노드에 +1~+4, 중간 노드 / 빽빽한 곳 추가, 공간 부족 데모, 방금 추가한 노드 삭제, 랜덤 +10/40/100,
문장 길이(짧게/섞기/길게), 마지막 동작의 전략·이동 노드 수·최대/총 이동·캔버스 확장·겹침 검사.
이동한 노드는 주황, 새 노드는 초록으로 표시된다.

삭제 버튼은 현재 테스트용으로 켜져 있다. 최종본에서는 `config.js` 의 `SHOW_DELETE_BUTTON: false` 로 끈다(관리자 모드 때 다시 노출).

## 알려진 한계

- 같은 노드에 수십 개를 연속으로 붙이는 극단적 상황에서는 노드가 많이 이동하거나 전역 재배치가 일어나 화면이 한 번에 크게 바뀐다
  (겹침은 항상 0). 이동 거리 상한은 `MAX_PUSH_DISTANCE`.
- 전역 재배치 이후의 트리는 한 번 넓어지면 줄어들지 않는다(압축 금지 원칙).
- 애니메이션, 곡선 미감, 관리자 모드는 Step 5 로 남겨 두었다.
