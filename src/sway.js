/*
 * idle sway (visual only). 사용자가 아무것도 하지 않으면 TREE 가 바람에 흔들리는 것처럼 아주 약하게 움직인다.
 *  - layout 좌표 / solver / 저장 데이터는 건드리지 않는다. 움직임은 렌더된 SVG 에 CSS transform(animation) 으로만 얹힌다 (src/app.js draw()).
 *  - 구조: TREE(SEED 하나) 단위 <g class="sway-tree"> 가 땅(ground) 기준으로 skewX 한다 → 가지와 글씨가 같은 변환 안에 있어 항상 붙어서 움직이고,
 *    높이에 비례해 이동량이 커지므로 SEED 근처는 거의 고정, 위쪽 문장일수록 더 흔들린다. 그 위에 node 단위 <g class="sway-node"> 가 아주 작은 translate / rotate 를 더한다.
 *  - 변화(phase / duration / 진폭)는 id 해시 기반의 deterministic 값이다 (난수 없음, layout 에 영향 없음).
 *  - createIdleSway(): 입력이 idleMs 동안 없을 때만 시작하는 상태 기계. 입력(activity)이 있으면 즉시 멈춘다. DOM / timer 는 주입받아 node 에서 테스트할 수 있다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeSway = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 문자열 → [0, 1) (FNV-1a). 같은 id 는 항상 같은 값. */
  function hash01(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h >>> 0) / 4294967296;
  }
  const lerp = (a, b, t) => a + (b - a) * t, clamp01 = (v) => Math.max(0, Math.min(1, v)), r2 = (v) => Math.round(v * 100) / 100;

  /** TREE 하나의 흔들림: 땅 기준 skewX. heightPx = 그 TREE 의 가장 높은 문장의 땅 위 높이. 맨 위에서 이동량이 TREE_MAX_PX 가 되도록 각도를 정하되 TREE_MAX_DEG 를 넘지 않는다. */
  function treeParams(rootId, heightPx, cfg) {
    const deg = Math.min(cfg.TREE_MAX_DEG, (Math.atan(cfg.TREE_MAX_PX / Math.max(heightPx, 1)) * 180) / Math.PI);
    return { skewDeg: r2(deg * lerp(0.8, 1, hash01(rootId + ':a'))), durationS: r2(lerp(cfg.TREE_DURATION_S[0], cfg.TREE_DURATION_S[1], hash01(rootId + ':d'))), delayS: r2(hash01(rootId + ':p') * cfg.TREE_PHASE_S) };
  }
  /** node 하나의 추가 흔들림. heightRatio = 그 TREE 안에서의 상대 높이 0..1 (SEED 쪽 0, 위쪽 1). */
  function nodeParams(nodeId, heightRatio, cfg) {
    const f = clamp01(heightRatio);
    return { px: r2(lerp(cfg.NODE_PX[0], cfg.NODE_PX[1], f) * lerp(0.7, 1, hash01(nodeId + ':a'))), deg: r2(lerp(cfg.NODE_DEG[0], cfg.NODE_DEG[1], f) * lerp(0.7, 1, hash01(nodeId + ':r'))),
      durationS: r2(lerp(cfg.NODE_DURATION_S[0], cfg.NODE_DURATION_S[1], hash01(nodeId + ':d'))), delayS: r2(hash01(nodeId + ':p') * cfg.NODE_PHASE_S) };
  }
  /** 렌더에 쓰는 inline style 문자열 (CSS 변수) */
  const treeStyle = (p, originY) => `transform-origin:0px ${originY}px;--sk:${p.skewDeg}deg;--td:${p.durationS}s;--tp:${p.delayS}s`;
  const nodeStyle = (p) => `--nx:${p.px}px;--nr:${p.deg}deg;--nd:${p.durationS}s;--np:${p.delayS}s`;

  /**
   * idle 상태 기계.
   * @param o { idleMs, isBlocked()→bool (editor / drawer / popup 이 열려 있음), reducedMotion()→bool, onStart(), onStop(), now()→ms, setTimer(fn, ms)→id, clearTimer(id) }
   *  - 시작: 마지막 입력 후 idleMs 가 지나고, 막는 상태(isBlocked / reducedMotion)가 아닐 때. 막혀 있으면 idleMs 뒤에 다시 확인한다.
   *  - activity(): 입력이 있었다 → 돌고 있으면 즉시 onStop, 마지막 입력 시각 갱신 (timer 는 다시 만들지 않고 만료 시 남은 시간을 계산한다 — pointermove 마다 부담이 없다).
   */
  function createIdleSway(o) {
    let active = false, last = o.now(), timer = null, disposed = false;
    const schedule = (ms) => { timer = o.setTimer(check, ms); };
    function check() {
      timer = null;
      if (disposed || active) return;
      const idle = o.now() - last;
      if (idle < o.idleMs) { schedule(o.idleMs - idle); return; }
      if (o.isBlocked() || o.reducedMotion()) { schedule(o.idleMs); return; }
      active = true; o.onStart();
    }
    function activity() {
      last = o.now();
      if (active) { active = false; o.onStop(); }
      if (!timer && !disposed) schedule(o.idleMs);
    }
    function start() { last = o.now(); if (!timer) schedule(o.idleMs); }
    function dispose() { disposed = true; if (timer) o.clearTimer(timer); timer = null; if (active) { active = false; o.onStop(); } }
    return { start, activity, dispose, isActive: () => active };
  }

  return { hash01, treeParams, nodeParams, treeStyle, nodeStyle, createIdleSway };
});
