/*
 * 돌 씨앗 (floating seeds) 배치: 월드(data) 좌표에서 "어디에 놓을지"만 계산하는 순수 함수 (DOM 없음). 그리는 쪽은 src/app.js.
 *  - 좌표계: 문장 / 연결선과 같은 data 좌표 (x = 가운데, y = 문장 윗변, 아래쪽이 +). 화면 이동 / 확대·축소 / 창 크기와 무관하다 — 문장 구조가 바뀔 때만 다시 계산한다.
 *  - 위치 기준: 실제 문장 박스(rects) 와 연결선 샘플(points) 의 분포. 문장이 모여 있는 빈 공간 우선, 문장과 너무 먼 외딴 곳은 제외.
 *      hard: 문장 박스와 안 겹침 · 돌끼리 안 겹침 · 주변에 문장이 충분히 있음(고립 금지)
 *      soft: 다른 돌에서 멀수록(전체에 고르게 흩어짐) · 문장 밀도가 높을수록 · 연결선을 덜 가릴수록 · (id 해시) 약간의 불규칙
 *      돌 일부(INNER_RATIO)는 '문장 사이' 선호: 밀도 / 문장과의 근접을 크게, 연결선 겹침은 감점하지 않는다 → 문장 사이에도 놓이고 나머지는 바깥으로 퍼진다
 *  - 안정성: 같은 입력 → 같은 결과 (난수 없음, id / 격자 hash 만 사용). 이전 배치(prev)가 있으면 아직 유효한 돌은 그대로 두고,
 *    문장과 겹치거나 고립된 돌만 옮기며, 개수가 모자라면 새 돌만 추가한다. 문장 / 연결선은 절대 움직이지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeFloatingSeeds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 정수 3개 → [0, 1) (결정적) */
  function hash01(a, b, c) {
    let h = 2166136261 ^ (a | 0);
    for (const v of [b | 0, c | 0, 0x9e3779b9]) { h = Math.imul(h ^ v, 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; }
    return (h >>> 0) / 4294967296;
  }

  /** 회전한 씨앗(w x h, rot 도) 의 axis-aligned 반폭 / 반높이 */
  function halfExtents(w, h, rot) {
    const a = ((rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    return [(w * c + h * s) / 2, (w * s + h * c) / 2];
  }

  /** TREE 에서 배치에 필요한 것만: 살아 있는 문장 박스(rects) 와 연결선 샘플(points). 가지는 장애물이 아니다 (점수만 깎는다). node: x(가운데), y, w, h, deleted, samples */
  function geometryOf(order) {
    const rects = [], points = [];
    for (const n of order) {
      if (n.deleted || !(n.w > 0) || !(n.h > 0)) continue;
      rects.push([n.x - n.w / 2, n.y, n.x + n.w / 2, n.y + n.h]);
      if (n.samples) for (const p of n.samples) points.push([p.x, p.y]);
    }
    return { rects, points };
  }

  /** 문장 구조의 지문: 같으면 돌을 다시 계산하지 않는다 (선택 / 폴링 / 스크롤로는 바뀌지 않는다) */
  function signatureOf(rects) {
    let h = 2166136261;
    for (const r of rects) for (const v of r) { h = Math.imul(h ^ Math.round(v * 10), 16777619); h ^= h >>> 13; }
    return rects.length + ':' + (h >>> 0).toString(36);
  }

  /** 돌 개수: 문장 수에 비례 (전체 구조에 흩어지도록) */
  const countFor = (nRects, cfg) => Math.max(cfg.FLOATING_SEED_MIN_COUNT, Math.min(cfg.FLOATING_SEED_MAX_COUNT, Math.round(nRects * cfg.FLOATING_SEED_PER_SENTENCE)));

  /** 점 / 박스용 간단한 격자 색인 */
  function makeGrid(cell) {
    const map = new Map(), key = (i, j) => i + ',' + j;
    return {
      cell,
      add(item, x0, y0, x1, y1) { for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) { const k = key(i, j); (map.get(k) || map.set(k, []).get(k)).push(item); } },
      query(x0, y0, x1, y1, fn) { const seen = new Set(); for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) { const a = map.get(key(i, j)); if (a) for (const it of a) if (!seen.has(it)) { seen.add(it); fn(it); } } },
    };
  }

  /**
   * @param o { rects, points, prev: [{id,x,y}] | null, cfg, seedIds: [id…] (종류 순환), aspectOf(seedId) → 가로/세로 }
   * @returns [{ id, seedId, x, y, w, h, rot }]  (x, y = 돌 중심, data 좌표)
   */
  function computeStones(o) {
    const { rects, points, cfg, seedIds, aspectOf } = o, prev = o.prev || [];
    if (!rects.length || !seedIds.length) return [];
    const target = countFor(rects.length, cfg), CL = cfg.FLOATING_SEED_CLEARANCE, GAP = cfg.FLOATING_SEED_STONE_GAP;
    const dims = (id) => { const seedId = seedIds[id % seedIds.length], h = cfg.FLOATING_SEED_SIZE, w = h * (aspectOf(seedId) || 1), rot = cfg.FLOATING_SEED_MIN_ROTATION + (cfg.FLOATING_SEED_MAX_ROTATION - cfg.FLOATING_SEED_MIN_ROTATION) * hash01(id, 5, 11), [hx, hy] = halfExtents(w, h, rot); return { seedId, w, h, rot, hx, hy }; };

    const rg = makeGrid(120); rects.forEach((r) => rg.add(r, r[0], r[1], r[2], r[3]));
    const pg = makeGrid(60); points.forEach((p) => pg.add(p, p[0], p[1], p[0], p[1]));
    const hitsBox = (x, y, hx, hy) => { let hit = false; rg.query(x - hx - CL, y - hy - CL, x + hx + CL, y + hy + CL, (r) => { if (!hit && r[0] < x + hx + CL && r[2] > x - hx - CL && r[1] < y + hy + CL && r[3] > y - hy - CL) hit = true; }); return hit; };
    /** 주변 문장 수(density) 와 가장 가까운 문장 박스까지의 거리 */
    const surroundings = (x, y) => {
      const R = cfg.FLOATING_SEED_DENSITY_RADIUS; let n = 0, gap = Infinity;
      let left = Infinity, right = Infinity;   // 같은 높이대(±E)에서 좌 / 우로 가장 가까운 문장까지의 거리 — 문장 '사이'(양쪽에 문장이 있는 곳) 판단
      const E = cfg.FLOATING_SEED_ENCLOSE_REACH;
      rg.query(x - E, y - E, x + E, y + E, (r) => {
        if (r[1] - E > y || r[3] + E < y) return;
        if (r[2] <= x) left = Math.min(left, x - r[2]); else if (r[0] >= x) right = Math.min(right, r[0] - x);
      });
      rg.query(x - R, y - R, x + R, y + R, (r) => {
        const dx = Math.max(r[0] - x, 0, x - r[2]), dy = Math.max(r[1] - y, 0, y - r[3]), d = Math.hypot(dx, dy);
        if (d < gap) gap = d;
        if (Math.hypot((r[0] + r[2]) / 2 - x, (r[1] + r[3]) / 2 - y) <= R) n++;
      });
      return { n, gap, enclosed: (left <= E ? 0.5 : 0) + (right <= E ? 0.5 : 0) };
    };
    const isolated = (s, slack) => s.n < cfg.FLOATING_SEED_MIN_NEIGHBORS || s.gap > cfg.FLOATING_SEED_MAX_GAP * slack;
    const overlapsStone = (a, b) => Math.abs(a.x - b.x) < a.hx + b.hx + GAP && Math.abs(a.y - b.y) < a.hy + b.hy + GAP;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const r of rects) { minX = Math.min(minX, r[0]); maxX = Math.max(maxX, r[2]); minY = Math.min(minY, r[1]); maxY = Math.max(maxY, r[3]); }
    const yLimit = maxY + cfg.FLOATING_SEED_BOTTOM_PAD;   // 가장 아래 문장 바닥 + 이 여백보다 아래에는 놓지 않는다 (이전 배치도 이 범위를 벗어나면 다시 놓는다)

    // 1) 이전 돌 중 아직 유효한 것은 그대로 둔다 (문장과 겹치거나 고립됐거나 다른 돌과 겹치면 버린다)
    const kept = [];
    for (const p of prev.slice().sort((a, b) => a.id - b.id)) {
      if (kept.length >= target || kept.some((k) => k.id === p.id)) continue;
      const d = dims(p.id), s = Object.assign({ id: p.id, x: p.x, y: p.y }, d);
      if (s.y > yLimit || hitsBox(s.x, s.y, d.hx, d.hy) || isolated(surroundings(s.x, s.y), 1.5) || kept.some((k) => overlapsStone(s, k))) continue;   // 유지 판정은 고립 기준을 조금 느슨하게 (깜빡이지 않게)
      kept.push(s);
    }
    if (kept.length >= target) return kept.map(finish);

    // 2) 후보 격자: 문장 분포 범위 안, 고립되지 않은 곳만 (돌 크기와 무관한 값은 미리 계산)
    const step = cfg.FLOATING_SEED_GRID, pad = cfg.FLOATING_SEED_REGION_PAD, y0 = Math.max(cfg.FLOATING_SEED_MIN_Y, minY), cands = [], rr = cfg.FLOATING_SEED_SIZE * 0.75;
    for (let gx = Math.floor((minX - pad) / step); gx <= Math.ceil((maxX + pad) / step); gx++) for (let gy = Math.floor(y0 / step); gy <= Math.ceil(yLimit / step); gy++) {
      const x = (gx + 0.5 + (hash01(gx, gy, 1) - 0.5) * 0.8) * step, y = (gy + 0.5 + (hash01(gx, gy, 2) - 0.5) * 0.8) * step;
      if (y < y0 || y > yLimit) continue;
      const s = surroundings(x, y); if (isolated(s, 1)) continue;
      let hits = 0; pg.query(x - rr, y - rr, x + rr, y + rr, (p) => { if (Math.abs(p[0] - x) < rr && Math.abs(p[1] - y) < rr) hits++; });
      cands.push({ x, y, enclosed: s.enclosed, near: 1 - Math.min(s.gap, cfg.FLOATING_SEED_MAX_GAP) / cfg.FLOATING_SEED_MAX_GAP, density: Math.min(s.n, 8) / 8, branch: Math.min(hits, 12) / 12, jit: hash01(gx, gy, 3) });
    }

    // 3) 모자란 만큼 새 돌: 빈 id 부터, 점수가 가장 높은 후보를 하나씩 (다른 돌에서 멀수록 고르게 퍼진다)
    const SP = cfg.FLOATING_SEED_SPREAD_DIST, isInner = (id) => hash01(id, 9, 21) < cfg.FLOATING_SEED_INNER_RATIO;   // 일부 돌은 '문장 사이' 선호 (연결선과 겹쳐도 된다), 나머지는 바깥으로 고르게
    const used = new Set(kept.map((k) => k.id)); let nextId = 0;
    while (kept.length < target) {
      while (used.has(nextId)) nextId++;
      const d = dims(nextId), W = isInner(nextId) ? cfg.FLOATING_SEED_WEIGHTS_INNER : cfg.FLOATING_SEED_WEIGHTS; let best = null, bestScore = -Infinity;
      for (const c of cands) {
        const s = Object.assign({ id: nextId, x: c.x, y: c.y }, d);
        if (hitsBox(c.x, c.y, d.hx, d.hy)) continue;
        let dm = SP, bad = false;
        for (const k of kept) { if (overlapsStone(s, k)) { bad = true; break; } const dd = Math.hypot(k.x - c.x, k.y - c.y); if (dd < dm) dm = dd; }
        if (bad) continue;
        const score = W.SPREAD * (dm / SP) + W.DENSITY * c.density + (W.NEAR || 0) * c.near + (W.ENCLOSE || 0) * c.enclosed - W.BRANCH * c.branch + W.JITTER * c.jit;
        if (score > bestScore || (score === bestScore && best && (c.y < best.y || (c.y === best.y && c.x < best.x)))) { best = s; bestScore = score; }
      }
      if (!best) break;   // 더 놓을 빈 공간이 없다 (돌 수가 줄어도 문장은 그대로)
      kept.push(best); used.add(nextId);
    }
    return kept.sort((a, b) => a.id - b.id).map(finish);
  }
  const finish = (s) => ({ id: s.id, seedId: s.seedId, x: s.x, y: s.y, w: s.w, h: s.h, rot: s.rot });

  return { hash01, halfExtents, geometryOf, signatureOf, countFor, computeStones };
});
