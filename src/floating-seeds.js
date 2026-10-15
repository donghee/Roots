/*
 * 공중 씨앗 (floating seeds): TREE 빈 공간에 떠 있는 씨앗 라인드로잉. 각 씨앗은 기존 SEED 하나(seedId)를 가리키는 시각 / 클릭 요소일 뿐이다
 * (새 root / TREE node 아님 — TREE JSON · DB · localStorage · solver 와 무관, 저장하지 않는다).
 *  - world 좌표(data x, data y(위쪽 +))를 쓴다. x 를 chunk(폭 CHUNK_WIDTH) 로 나눠 보이는 chunk + buffer 의 후보만 만들고, 그중 식물마다 정확히 PER_KIND 개만 보여 준다.
 *  - 위치 / 크기 / 회전 / 어느 SEED 인지는 (chunk, slot) 의 deterministic random 으로만 정해진다 → 다시 그려도, 새로고침해도 같다.
 *  - 씨앗은 문장 text box 와만 겹치지 않는다 (가지와는 겹쳐도 된다). 겹치는 후보는 버리고 다음 후보를 시도, 모두 실패하면 그 씨앗은 생략한다 (TREE 는 절대 밀리지 않는다).
 *    첫 후보는 (chunk, 종류) 만으로 정해지므로 TREE 가 자라도, 새 문장 box 와 직접 겹치는 씨앗만 다른 후보로 옮겨 간다.
 *  - 크기 = SEED_ICON_SIZE (가로선 아래 씨앗과 같음). 높이(y)는 종류마다 다른 띠를 써서 위 / 중간 / 아래에 고르게 흩어진다.
 * 이 파일은 순수 계산만 한다 (DOM 없음). 그리는 쪽은 src/app.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeFloatingSeeds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 정수 3개 → 32bit hash (결정적) */
  function hash32(a, b, c) {
    let h = 2166136261 ^ (a | 0);
    for (const v of [b | 0, c | 0, 0x9e3779b9]) { h = Math.imul(h ^ v, 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; }
    return h >>> 0;
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** world x 범위 [minX, maxX] 를 덮는 chunk index 들 (buffer 포함) */
  function visibleChunks(minX, maxX, cfg) {
    const W = cfg.FLOATING_SEED_CHUNK_WIDTH, b = cfg.FLOATING_SEED_BUFFER_PX, out = [];
    for (let c = Math.floor((minX - b) / W); c <= Math.floor((maxX + b) / W); c++) out.push(c);
    return out;
  }

  /**
   * chunk 하나의 씨앗 후보 (TREE 와 무관, 전부 deterministic): 씨앗 종류(seedId)마다 chunk 당 후보 1개.
   * 종류마다 chunk 안의 다른 띠를 쓰고(순서는 chunk 마다 deterministic 하게 섞임) 겹치면 chunk 전체에서 다음 후보를 시도한다.
   * 화면에 몇 개가 보일지는 chunk 가 아니라 아래 pickNearest 가 정한다 (식물마다 정확히 N개).
   * 각 slot = { key, seedId, size, rot, candidates:[{x,y}…] }
   */
  function slotsOf(chunk, cfg, seedIds) {
    const W = cfg.FLOATING_SEED_CHUNK_WIDTH, K = seedIds.length;
    const order = seedIds.map((id, ki) => ki).sort((a, b) => hash32(chunk, a, 13) - hash32(chunk, b, 13) || a - b), band = new Map(order.map((ki, rank) => [ki, rank]));
    const yorder = seedIds.map((id, ki) => ki).sort((a, b) => hash32(chunk, a, 17) - hash32(chunk, b, 17) || a - b), ybands = new Map(yorder.map((ki, rank) => [ki, rank]));
    return seedIds.map((seedId, ki) => {
      const r = mulberry32(hash32(chunk, ki, 7)), lerp = (a, b) => a + (b - a) * r();
      const size = cfg.SEED_ICON_SIZE, rot = lerp(cfg.FLOATING_SEED_MIN_ROTATION, cfg.FLOATING_SEED_MAX_ROTATION), y0 = cfg.FLOATING_SEED_MIN_Y, yH = cfg.FLOATING_SEED_MAX_Y - y0;
      const candidates = [{ x: chunk * W + ((band.get(ki) + 0.15 + 0.7 * r()) / K) * W, y: y0 + ((ybands.get(ki) + 0.1 + 0.8 * r()) / K) * yH }];   // 첫 후보: x 띠와 y 띠를 서로 다르게 섞어 위쪽으로 쏠리지 않는다
      for (let k = 1; k < cfg.FLOATING_SEED_MAX_PLACEMENT_ATTEMPTS; k++) candidates.push({ x: chunk * W + r() * W, y: lerp(y0, y0 + yH) });   // 후보 개수는 항상 같다 (호출 순서 고정)
      return { key: chunk + ':' + ki, seedId, size, rot, candidates };
    });
  }

  /** TREE 의 장애물: 문장 text box 만 (intro 포함, 크기 0 인 SEED root / 삭제된 문장 제외). 가지는 장애물이 아니다 — 씨앗은 가지 사이에 떠 있어도 된다. order = tree.order (node: x(가운데), y(바닥), w, h, deleted) */
  function buildObstacles(order) {
    const rects = [];
    for (const n of order) if (!n.deleted && n.w > 0 && n.h > 0) rects.push([n.x - n.w / 2, n.y, n.x + n.w / 2, n.y + n.h]);
    return { rects };
  }

  /** 회전한 씨앗(w x h, rot 도) 의 axis-aligned 반폭 / 반높이 */
  function halfExtents(w, h, rot) {
    const a = ((rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    return [(w * c + h * s) / 2, (w * s + h * c) / 2];
  }

  /** 씨앗(중심 x, y, 크기 w x h, 회전 rot) 이 문장 text box 와 겹치는가 (clearance 만큼 여유) */
  function collides(x, y, w, h, obstacles, clearance, rot) {
    const [hx, hy] = halfExtents(w, h, rot), x0 = x - hx - clearance, x1 = x + hx + clearance, y0 = y - hy - clearance, y1 = y + hy + clearance;
    for (const b of obstacles.rects) if (b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0) return true;
    return false;
  }

  /**
   * chunk 의 씨앗을 확정한다: 종류마다 후보를 순서대로 시도해 처음으로 TREE 를 피하는 위치에 놓고, 전부 겹치면 그 종류는 이 chunk 에서 생략.
   * @param aspectOf (seedId) → 가로/세로 비율     @param bounds { minX, maxX } (선택) 이 world x 범위 안에만 놓는다
   * @returns [{ key, seedId, x, y, w, h, rot }]  (x, y = 씨앗 중심, data 좌표)
   */
  function placeChunk(chunk, cfg, seedIds, aspectOf, obstacles, bounds) {
    const placed = [];
    for (const s of slotsOf(chunk, cfg, seedIds)) {
      const h = s.size, w = s.size * (aspectOf(s.seedId) || 1);
      const c = s.candidates.find((p) => (!bounds || (p.x - w / 2 >= bounds.minX && p.x + w / 2 <= bounds.maxX)) && !collides(p.x, p.y, w, h, obstacles, cfg.FLOATING_SEED_CLEARANCE, s.rot)
        && !placed.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < (Math.hypot(w, h) + Math.hypot(o.w, o.h)) / 2));   // 서로도 겹치지 않게
      if (c) placed.push({ key: s.key, seedId: s.seedId, x: c.x, y: c.y, w, h, rot: s.rot });
    }
    return placed;
  }

  /**
   * 지금 보이는 범위(+ buffer)의 chunk 들에서 식물마다 화면 중심 centerX 에 가까운 순으로 정확히 count 개만 고른다 (chunk 마다가 아니다).
   * 씨앗 위치 자체는 chunk 의 deterministic 결과 그대로이고, 보이는 범위가 달라질 때 어느 것을 보여 줄지만 바뀐다.
   * @param placedAll placeChunk 결과들을 이어 붙인 배열
   */
  function pickNearest(placedAll, seedIds, centerX, count) {
    const out = [];
    for (const id of seedIds) out.push(...placedAll.filter((p) => p.seedId === id).sort((a, b) => Math.abs(a.x - centerX) - Math.abs(b.x - centerX) || a.x - b.x).slice(0, count));
    return out;
  }

  return { hash32, mulberry32, visibleChunks, slotsOf, buildObstacles, collides, halfExtents, placeChunk, pickNearest };
});
