/*
 * 2D displacement repair — 새 문장이 들어올 때 기존 배열을 다시 만들지 않고
 *   S1 = S0 + Δ   (Δ = unit 별 {Δdx, Δlevel})
 * 를 만족하는, 기존 노드 이동이 최소인 feasible 배치를 찾는다. DOM 비의존.
 *
 *  - SEED(root) 는 Δ 에 절대 들어갈 수 없다 (anchor).
 *  - hard: 박스 겹침 0, 가지-박스 관통 0, 모든 level ≥ 1 (child 는 항상 parent 보다 위), 새 노드는 envelope 안.
 *  - MIN_RISE_RATIO 는 soft(마지막 비교 항목)로만 쓴다.
 *  - 비용(사전식): 기존 노드 max → RMS(Σd²) → 총 이동 → 새 노드 ideal 이탈 → 가지 길이 증가 → bounds 증가 → 납작한 가지 수.
 *    이동 노드 수는 비용에도 성공 기준에도 없다.
 *  - 영향 범위 단계: A 새 노드만 / B 직접 충돌 unit / C 충돌 연결 영역 / D 형제 run·조상 / E 전부(SEED 제외).
 *    모든 단계가 S0 에서 시작하고 Δ 만 더한다. 전체 재배치는 없다.
 *  - 중단 기준: 평가 횟수 카운터(결정적) + insertion 전체 deadline(tree._deadline, 시계). deadline 을 넘기면 TIMEOUT 을 던져 solve 가 원상 복구하고 timedOut 으로 끝낸다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeRepair = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const r1 = Math.round;
  const q2 = (v) => Math.round(v * 100) / 100;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const cmpVec = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  const has = (arr, k) => arr.indexOf(k) >= 0;
  const TIMEOUT = { timeBudget: true };   // deadline 초과 신호 (Error 가 아닌 sentinel: stack 비용 없음)

  class Session {
    /**
     * tree 는 "새 노드가 이상적 슬롯(dx=0, level=1)에 놓이고 recompute 된" 상태여야 한다.
     * ctx: { node, parent, S0:Map(id→[x,y]) (새 노드 추가 전), baseB, branchSum0 }
     */
    constructor(tree, ctx, overrides) {
      this.t = tree; this.cfg = tree.cfg;
      const rc = tree.cfg.REPAIR, ov = overrides || {};
      const stages = {};
      for (const k of Object.keys(rc.STAGES)) stages[k] = Object.assign({}, rc.STAGES[k], (ov.STAGES || {})[k] || {});
      this.rc = Object.assign({}, rc, ov, { STAGES: stages });
      this.node = ctx.node; this.parent = ctx.parent; this.newId = ctx.node ? ctx.node.id : null;
      this.S0 = ctx.S0; this.baseB = ctx.baseB; this.branch0 = ctx.branchSum0;
      this.bounds0 = (ctx.baseB.maxX - ctx.baseB.minX) + ctx.baseB.maxY;
      this.rootIds = new Set(tree.roots);
      tree.recompute();
      this.seedOverlap0 = new Set(); if (tree.fixedBoxes.length) for (const n of tree.order) if (n.parentId && !n.deleted && n !== this.node && tree.fixedConflictsFor(n).length) this.seedOverlap0.add(n.id);   // 씨앗을 모르고 놓인 기존 문장 (허용: 건드리지 않는다)
      this.base = new Map(); for (const n of tree.nodes.values()) this.base.set(n.id, [n.dx, n.level]);
      this.rootPos = new Map(); for (const id of this.rootIds) { const r = tree.nodes.get(id); this.rootPos.set(id, [r.x, r.y]); }
      this.ideal = this.node ? [this.node.x, this.node.y] : null;
      this.applied = new Set();
      this.sub = new Map();
      const walk = (id) => { const n = tree.nodes.get(id); const arr = [id]; for (const c of n.children) for (const x of walk(c)) arr.push(x); this.sub.set(id, arr); return arr; };
      for (const r of tree.roots) walk(r);
      // TREE 소속: 새 node 가 속한 TREE(home) 의 노드만 움직인다. 다른 TREE 는 움직일 수 없는 obstacle 이다 (forest-level 이동은 이번 solver 의 범위 밖).
      this.rootOf = new Map(); for (const r of tree.roots) for (const id of this.sub.get(r)) this.rootOf.set(id, r);
      this.homeRoot = this.node ? this.rootOf.get(this.newId) : (ctx.homeRoot || null);   // node 없는 solve(문장 수정 reflow)는 ctx.homeRoot 의 TREE 안에서만 움직인다
      this.subSet = new Map(); // 지연 생성
      this.evals = 0;
      // 새 노드 envelope (현재 config 의 normal/local 범위): level 1..MAX_LEVEL, |dx| ≤ reach
      if (this.node) {
        const c = this.cfg;
        const sibs = this.parent.children.filter((id) => id !== this.newId).map((id) => tree.nodes.get(id));
        const slotW = Math.max(this.node.w, ...sibs.map((s) => s.w));
        this.slot = slotW + c.BOX_CLEARANCE + c.SIBLING_HORIZONTAL_GAP;
        const sc = this.rc.ENVELOPE_SCALE || 1;                      // 1 = 현재 normal envelope (실험: 0.75, 0.5)
        this.reach = Math.ceil((sibs.length + 2) / 2) * this.slot * sc;
        this.maxLvNew = Math.max(1, Math.round(c.MAX_LEVEL * sc));
        this.unscaledReach = Math.ceil((sibs.length + 2) / 2) * this.slot;
      }
      this.stage = null; this.allowed = new Set();
    }

    // ── 상태 적용 / 지표 ─────────────────────────────────────
    apply(delta) {
      const t = this.t;
      for (const id of this.applied) { const b = this.base.get(id), n = t.nodes.get(id); n.dx = b[0]; n.level = b[1]; }
      this.applied.clear();
      for (const [id, d] of delta) { const b = this.base.get(id), n = t.nodes.get(id); n.dx = b[0] + d[0]; n.level = b[1] + d[1]; this.applied.add(id); }
      t.recompute();
    }

    metrics() {
      const t = this.t; let max = 0, sq = 0, sum = 0, newDev = 0, branch = 0;
      for (const n of t.order) {
        if (n.id === this.newId) newDev = Math.hypot(n.x - this.ideal[0], n.y - this.ideal[1]);
        else { const o = this.S0.get(n.id); if (o) { const d = Math.hypot(n.x - o[0], n.y - o[1]); if (d > max) max = d; sq += d * d; sum += d; } }
        if (n.parentId) { const p = t.nodes.get(n.parentId); branch += Math.hypot(n.x - p.x, n.y - p.top); }
      }
      const b = t.bounds();
      return { max, sq, sum, newDev, branch, bounds: (b.maxX - b.minX) + b.maxY, flat: t.findFlat().length };
    }

    vec(m) { return [r1(m.max), q2(m.sq), q2(m.sum), q2(m.newDev), q2(m.branch - this.branch0), q2(m.bounds - this.bounds0), m.flat]; }

    // ── 충돌(증분) ───────────────────────────────────────────
    conflictsFor(dirty) {
      const t = this.t, C = this.cfg.BOX_CLEARANCE, out = [], order = t.solid;     // 삭제된 node(box/branch)는 obstacle 이 아니다
      for (const id of dirty) {
        const d = t.nodes.get(id);
        if (d.deleted) continue;
        for (const o of order) {
          if (o === d) continue;
          if (!(dirty.has(o.id) && o.seq < d.seq)) {                  // dirty-dirty 쌍은 한 번만
            const span = (d.w + o.w) / 2 + t._boxGap(d, o), ddx = Math.abs(d.x - o.x);
            if (ddx < span && d.y < o.top + C && o.y < d.top + C) out.push({ type: 'box', a: d, b: o, need: span - ddx });
          }
          if (d.samples && o.id !== d.parentId && !o.fixed) { const h = t._branchHits(d, o); if (h) out.push({ type: 'branch', c: d, b: o, minX: h.minX, maxX: h.maxX }); }
          if (!dirty.has(o.id) && o.samples && o.parentId !== d.id) { const h = t._branchHits(o, d); if (h) out.push({ type: 'branch', c: o, b: d, minX: h.minX, maxX: h.maxX }); }
        }
      }
      if (t.fixedBoxes.length) for (const id of dirty) { const d = t.nodes.get(id); if (this.seedBad(d)) out.push(...t.fixedConflictsFor(d)); }   // 새 node + 이동해서 새로 씨앗과 겹치게 된 기존 node
      return out;
    }

    /** 씨앗과 겹치면 안 되는 node: 새 node, 그리고 원래 겹치지 않았는데 repair 이동으로 새로 겹치게 된 기존 node (원래 겹치던 문장은 그대로 둔다) */
    seedBad(n) { return !!n.parentId && !n.deleted && (n === this.node || !this.seedOverlap0.has(n.id)) && this.t.fixedConflictsFor(n).length > 0; }
    seedConflicts() { const t = this.t, out = []; if (t.fixedBoxes.length) for (const n of t.order) if (this.seedBad(n)) out.push(...t.fixedConflictsFor(n)); return out; }

    /** insertion 전체 deadline(tree._deadline, 절대 ms) 초과 시 TIMEOUT 을 던진다. repair/ForestSolver 가 같은 deadline 을 공유한다. */
    tick() { const d = this.t._deadline; if (d && now() >= d) throw TIMEOUT; }

    evalState(delta, ops, parent, dirty) {
      this.tick(); this.apply(delta); this.evals++;
      let conflicts;
      if (!parent) conflicts = this.t.findConflicts().concat(this.seedConflicts());
      else {
        const keep = parent.conflicts.filter((c) => (c.type === 'box' ? !(dirty.has(c.a.id) || dirty.has(c.b.id)) : !(dirty.has(c.c.id) || dirty.has(c.b.id))));
        conflicts = keep.concat(this.conflictsFor(dirty));
      }
      for (const c of conflicts) { if (c.type === 'box') { this.mark(c.a.id); this.mark(c.b.id); } else { this.mark(c.c.id); this.mark(c.b.id); } }
      return { delta, ops, conflicts, m: this.metrics() };
    }

    mark(id) {                     // 충돌에 등장한 노드는 이후 단계에서 movable 후보가 된다 (충돌 연결 영역)
      if (this.rootIds.has(id) || this.t.nodes.get(id) === undefined || this.stage.all || this.allowed.has(id)) return;   // 고정 장애물(공중 씨앗)은 움직일 수 없다
      this.allowed.add(id);
      if (has(this.stage.kinds, 'ancestor')) {                        // D+: 조상과 형제도 후보
        const t = this.t; let a = t.nodes.get(id), k = 0;
        const depth = this.stage.ancestorDepth || this.rc.ANCESTOR_DEPTH;
        while (a.parentId && k < depth) { a = t.nodes.get(a.parentId); if (this.rootIds.has(a.id)) break; this.allowed.add(a.id); k++; }
        const n = t.nodes.get(id); if (n.parentId) for (const s of t.nodes.get(n.parentId).children) this.allowed.add(s);
      }
    }

    inSub(rootId, id) { let s = this.subSet.get(rootId); if (!s) { s = new Set(this.sub.get(rootId)); this.subSet.set(rootId, s); } return s.has(id); }
    unitOk(id) { return !this.rootIds.has(id) && this.t.nodes.has(id) && !this.t.nodes.get(id).deleted && this.inHome(id) && (this.stage.all || this.allowed.has(id)); }
    inHome(id) { return this.homeRoot === null || this.rootOf.get(id) === this.homeRoot; }

    // ── 후보 생성 ────────────────────────────────────────────
    levelDeltas(u, o) {
      const C = this.cfg.BOX_CLEARANCE, step = this.cfg.LEVEL_STEP, set = [1, -1];
      if (u.y >= o.y) { const up = Math.ceil((o.top + C - u.y) / step); if (up > 1) set.push(up); }
      else { const dn = Math.ceil((u.top + C - o.y) / step); if (dn > 1) set.push(-dn); }
      return set;
    }
    /** critical shift 값과, 이웃 한 칸을 더 건너뛰는 긴 이동 후보들 */
    amounts(d) {
      if (!this.stage.longShifts) return [d];
      const slot = this.cfg.NODE_WIDTH + this.cfg.BOX_CLEARANCE;
      return [d, d + slot, 2 * d].filter((v, i, a) => a.indexOf(v) === i);
    }
    dirTo(u, o) { if (u.x !== o.x) return Math.sign(u.x - o.x); if (u.id === this.newId) return 1; if (o.id === this.newId) return -1; return u.seq < o.seq ? -1 : 1; }

    runs(u, sd, amount, o, push) {
      if (!has(this.stage.kinds, 'run') || !u.parentId) return;
      const t = this.t, kids = t.nodes.get(u.parentId).children.map((id) => t.nodes.get(id)).filter((m) => !m.deleted).sort((a, b) => a.dx - b.dx || a.seq - b.seq);
      const i = kids.indexOf(u);
      const outward = sd > 0 ? kids.slice(i) : kids.slice(0, i + 1).reverse();
      const L = outward.length;
      const sizes = this.rc.RUN_SIZES === 'basic' ? [2, L] : [2, 3, Math.ceil(L / 2), Math.ceil(L * 0.75), L];   // 작은 / 중간 / 조금 더 큰 / 전체
      for (const size of [...new Set(sizes)].filter((z) => z >= 2 && z <= L).sort((a, b) => a - b)) {
        const run = outward.slice(0, size);
        if (run.some((m) => !this.unitOk(m.id) || this.inSub(m.id, o.id))) continue;
        push('run', run.map((m) => [m.id, sd * amount, 0]));                 // run 내부 간격은 그대로, 같은 Δ 로 평행이동
      }
    }
    ancestors(u, sd, amount, o, push) {
      if (!has(this.stage.kinds, 'ancestor')) return;
      const t = this.t, depth = this.stage.ancestorDepth || this.rc.ANCESTOR_DEPTH;
      let a = u;
      for (let k = 0; k < depth && a.parentId; k++) {
        a = t.nodes.get(a.parentId);
        if (this.rootIds.has(a.id) || !this.unitOk(a.id) || this.inSub(a.id, o.id)) break;
        push('ancestor', [[a.id, sd * amount, 0]]);
      }
    }

    genBox(cf, push) {
      const a = cf.a, b = cf.b, d = Math.max(1, Math.ceil(cf.need)), tie = a.x === b.x;
      const sA = this.dirTo(a, b), sB = -sA;
      const units = [[a, b, sA], [b, a, sB]];
      if (b.id === this.newId) units.reverse();
      for (const [u, o, sd] of units) {
        if (!this.unitOk(u.id)) continue;
        for (const am of this.amounts(d)) { push('shift', [[u.id, sd * am, 0]]); if (tie) push('shift', [[u.id, -sd * am, 0]]); }
        for (const dl of this.levelDeltas(u, o)) { push('lvl', [[u.id, 0, dl]]); push('shift+lvl', [[u.id, sd * d, dl]]); }
        this.runs(u, sd, d, o, push); this.ancestors(u, sd, d, o, push);
      }
      if (this.unitOk(a.id) && this.unitOk(b.id)) {
        for (const al of this.rc.SHARES) {
          const ca = Math.ceil(al * d), cb = d - ca;
          if (ca >= 1 && cb >= 1) push('share', [[a.id, sA * ca, 0], [b.id, sB * cb, 0]]);
        }
      }
    }

    genBranch(cf, push) {
      const t = this.t, n = cf.c, b = cf.b, bm = this.cfg.BRANCH_MARGIN, mid = (cf.minX + cf.maxX) / 2, sd = mid < b.x ? -1 : 1;
      const p = t.nodes.get(n.parentId);
      const a1 = t._branchClearShift(n, b, sd, false);
      const amtB = Math.max(1, -sd > 0 ? Math.ceil(cf.maxX + bm - (b.x - b.w / 2)) + 1 : Math.ceil(b.x + b.w / 2 - (cf.minX - bm)) + 1);
      if (this.unitOk(n.id)) {
        if (a1 !== null) for (const am of this.amounts(a1)) push('shift', [[n.id, sd * am, 0]]);
        for (const dl of [1, -1]) { push('lvl', [[n.id, 0, dl]]); if (a1 !== null) push('shift+lvl', [[n.id, sd * a1, dl]]); }
        if (a1 !== null) this.runs(n, sd, a1, b, push);
      }
      let a2 = null;
      if (p && !this.rootIds.has(p.id)) a2 = t._branchClearShift(n, b, sd, true);
      if (a2 !== null && has(this.stage.kinds, 'translate') && this.unitOk(p.id) && !this.inSub(p.id, b.id)) push('translate', [[p.id, sd * a2, 0]]);
      if (a2 !== null) this.ancestors(p, sd, a2, b, push);
      if (this.unitOk(b.id)) {
        for (const am of this.amounts(amtB)) push('shift', [[b.id, -sd * am, 0]]);
        for (const dl of [1, -1]) { push('lvl', [[b.id, 0, dl]]); push('shift+lvl', [[b.id, -sd * amtB, dl]]); }
        this.runs(b, -sd, amtB, n, push); this.ancestors(b, -sd, amtB, n, push);
      }
      if (a1 !== null && this.unitOk(n.id) && this.unitOk(b.id)) push('share', [[n.id, sd * Math.ceil(a1 / 2), 0], [b.id, -sd * Math.ceil(amtB / 2), 0]]);
    }

    pickConflicts(state, k) {
      const nid = this.newId, t = this.t;
      const ids = (c) => (c.type === 'box' ? [c.a, c.b] : [c.c, c.b]);
      const key = (c) => { const [x, y] = ids(c); return [(x.id === nid || y.id === nid) ? 0 : 1, c.type === 'box' ? 0 : 1, Math.min(x.seq, y.seq), Math.max(x.seq, y.seq)]; };
      return state.conflicts.map((c) => ({ c, k: key(c) })).sort((u, v) => cmpVec(u.k, v.k)).slice(0, k).map((u) => u.c);
    }

    /** op 를 delta 에 더해 검증한다. 유효하지 않으면 null */
    child(state, op, st) {
      const delta = new Map(state.delta), ops = new Map(state.ops), dirty = new Set();
      for (const [id, ddx, dlv] of op.entries) {
        const cur = delta.get(id) || [0, 0];
        const nx = [cur[0] + ddx, cur[1] + dlv];
        if (nx[0] === 0 && nx[1] === 0) delta.delete(id); else delta.set(id, nx);
        ops.set(id, (ops.get(id) || 0) + 1);
        if (ops.get(id) > this.rc.MAX_UNIT_OPS) return null;
        const b = this.base.get(id), lv = b[1] + nx[1];
        if (lv < 1) return null;                                       // child 는 항상 parent 보다 위
        if (id === this.newId) { if (lv > this.maxLvNew || Math.abs(b[0] + nx[0]) > this.reach) return null; }
        else if (lv > this.rc.MAX_LEVEL_EXISTING) return null;
        for (const x of this.sub.get(id)) dirty.add(x);
      }
      return { delta, ops, dirty };
    }

    keyOf(delta) {
      const t = this.t;
      return [...delta.entries()].sort((a, b) => t.nodes.get(a[0]).seq - t.nodes.get(b[0]).seq).map(([id, d]) => id + ':' + d[0] + ',' + d[1]).join('|');
    }

    rank(a, b) {
      return a.conflicts.length - b.conflicts.length || r1(a.m.max) - r1(b.m.max) || a.m.sq - b.m.sq || a.m.sum - b.m.sum || a.m.newDev - b.m.newDev;
    }

    // ── Stage A: 새 노드만 — critical-position 스캔 ───────────────
    placementConflict(dx, lv) {
      const t = this.t, n = this.node, p = this.parent;
      n.dx = dx; n.level = lv; t._placeGeom(n, p);
      for (const b of t.solid) if (b !== n && t._boxesOverlap(n, b)) return true;
      if (t.fixedBoxes.length && t.fixedConflictsFor(n).length) return true;   // 씨앗과 겹치는 후보만 버린다 (탐색은 계속)
      t._sampleBranch(n);
      for (const b of t.solid) {
        if (b === n) continue;
        if (b.id !== n.parentId && !b.fixed && t._branchHits(n, b)) return true;
        if (b.samples && b.parentId !== n.id && t._branchHits(b, n)) return true;
      }
      return false;
    }

    stageA() {
      const t = this.t, c = this.cfg, n = this.node, p = this.parent, step = c.LEVEL_STEP;
      this.stage = { kinds: ['node'], all: false };
      this.apply(new Map());
      const xs = new Set([0]);
      for (let x = -this.reach; x <= this.reach; x += c.X_GRID) xs.add(x);
      for (const b of t.solid) {                                     // 이웃 박스에 정확히 닿는 위치(critical)
        if (b === n || b.id === p.id) continue;
        const w = (b.w + n.w) / 2 + t._boxGap(n, b);
        for (const sg of [-1, 1]) { const dx = b.x + sg * w - p.x; if (Math.abs(dx) <= this.reach) xs.add(Math.round(dx * 100) / 100); }
      }
      const cands = [];
      for (let lv = 1; lv <= this.maxLvNew; lv++) for (const dx of xs) cands.push({ dx, lv, dev: Math.hypot(dx, step * (lv - 1)) });
      cands.sort((a, b) => a.dev - b.dev || Math.abs(a.dx) - Math.abs(b.dx) || b.dx - a.dx || a.lv - b.lv);
      for (const cd of cands) {
        this.tick(); this.evals++;
        if (!this.placementConflict(cd.dx, cd.lv)) {
          n.dx = 0; n.level = 1;
          const delta = new Map(); if (cd.dx !== 0 || cd.lv !== 1) delta.set(this.newId, [cd.dx, cd.lv - 1]);
          const st = this.evalState(delta, new Map(), null, null);
          return st.conflicts.length ? null : st;
        }
      }
      n.dx = 0; n.level = 1; t.recompute();
      return null;
    }

    // ── Stage B~E: conflict-driven beam ──────────────────────────
    initAllowed(name, st) {
      this.allowed = new Set();
      if (name === 'B' || name === 'C' || name === 'D') {
        if (this.newId) this.allowed.add(this.newId);
        for (const c of this.initial.conflicts) {
          const x = c.type === 'box' ? [c.a, c.b] : [c.c, c.b];
          if (!this.newId || x.some((q) => q.id === this.newId)) for (const q of x) if (!this.rootIds.has(q.id)) this.allowed.add(q.id);
        }
        if (name === 'D') for (const id of [...this.allowed]) { this.stage = st; this.allowed.delete(id); this.mark(id); }
      }
    }

    search(name) {
      const st = Object.assign({}, this.rc.STAGES[name]); this.stage = st;
      if (!this.initial) { this.stage = { kinds: ['node'], all: false, ancestorDepth: 0 }; this.initial = this.evalState(new Map(), new Map(), null, null); this.stage = st; }
      this.initAllowed(name, st);
      this.info = { budgetOut: false, minConf: this.initial.conflicts.length, ended: '', prepTried: 0, prepFound: 0, best: null };
      const res = this.beam([this.initial], st, st.budget, '');
      if (res) return res;
      if (st.prep) { const p = this.prepSearch(st); if (p) { p.via = 'prep'; return p; } }      // prep 은 자체 예산(total)을 가진다
      return null;
    }

    /** conflict-driven beam. start 는 시작 상태들, seedKey 는 이미 방문한 시작 상태의 키 */
    beam(start, st, budget, seedKey) {
      const startEvals = this.evals;
      let beam = start; const seen = new Set([seedKey]);
      for (let depth = 0; depth < st.depth; depth++) {
        const children = [];
        let out = false;
        for (const s of beam) {
          this.apply(s.delta);
          const ops = [], keys = new Set();
          const push = (tag, entries) => { const k = tag + entries.map((e) => e.join(',')).join(';'); if (!keys.has(k)) { keys.add(k); ops.push({ tag, entries }); } };
          for (const cf of this.pickConflicts(s, st.picks)) { if (cf.type === 'box') this.genBox(cf, push); else this.genBranch(cf, push); }
          let used = 0;
          for (const op of ops) {
            if (used >= this.rc.CAP * st.picks) break;
            if (this.evals - startEvals >= budget) { out = true; break; }
            const ch = this.child(s, op);
            if (!ch) continue;
            const key = this.keyOf(ch.delta);
            if (seen.has(key)) continue;
            seen.add(key); used++;
            children.push(this.evalState(ch.delta, ch.ops, s, ch.dirty));
          }
          if (out) break;
        }
        for (const c of children) {
          if (c.conflicts.length < this.info.minConf) this.info.minConf = c.conflicts.length;
          if (!this.info.best || this.rank(c, this.info.best) < 0) this.info.best = c;        // 막힌 지점 후보: 충돌이 가장 적은 상태
        }
        const feas = children.filter((c) => !c.conflicts.length);
        if (feas.length) { feas.sort((a, b) => cmpVec(this.vec(a.m), this.vec(b.m))); return this.polish(feas[0]); }
        if (out) { this.info.budgetOut = true; this.info.ended = 'budget'; return null; }
        if (!children.length) { this.info.ended = 'empty'; return null; }
        children.sort((a, b) => this.rank(a, b));
        beam = children.slice(0, st.beam);
      }
      this.info.ended = 'depth';
      return null;
    }

    /**
     * E 단계 전용 1-step preparatory displacement: 충돌에 직접 참여하지 않은 인접 unit 을
     * 먼저 작은 양만 좌/우(충돌 중심에서 바깥쪽)/위/아래로 옮겨 여유를 만든 뒤, 같은 collision repair 를 다시 실행한다.
     * 충돌 주변의 소수 unit 과 소수 후보로만 제한한다(units × 6 후보, cap, 후보당/전체 평가 예산). 전체 재배열은 없다.
     */
    prepSearch(st) {
      const pc = Object.assign({ units: 6, cap: 24, budget: 500, total: 6000, keep: 2, from: 'stuck' }, st.prep === true ? {} : st.prep);
      const t = this.t, init = pc.from === 'initial' ? this.initial : (this.info.best || this.initial);   // stuck: 탐색이 가장 멀리 간(충돌 최소) 상태에서 시작
      this.apply(init.delta);
      const cfs = this.pickConflicts(init, 2);
      if (!cfs.length) return null;
      const P = new Set(); let cx = 0, cy = 0, k = 0;
      for (const c of cfs) for (const q of (c.type === 'box' ? [c.a, c.b] : [c.c, c.b])) { P.add(q.id); cx += q.x; cy += q.y; k++; }
      cx /= k; cy /= k;
      const need = cfs[0].type === 'box' ? Math.ceil(cfs[0].need) : 64;
      const exclude = new Set();                                    // 직접 충돌한 unit, 그 서브트리, 조상은 제외 (그건 일반 repair 의 몫)
      for (const id of P) { if (!t.nodes.has(id)) continue; for (const x of this.sub.get(id)) exclude.add(x); let a = t.nodes.get(id); while (a.parentId) { a = t.nodes.get(a.parentId); exclude.add(a.id); } }
      const slot = this.cfg.NODE_WIDTH + this.cfg.BOX_CLEARANCE;
      const units = t.solid.filter((q) => !exclude.has(q.id) && !this.rootIds.has(q.id) && this.inHome(q.id) && Math.abs(q.x - cx) <= 1.6 * slot && Math.abs(q.y - cy) <= 160)
        .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy) || a.seq - b.seq).slice(0, pc.units);
      const cands = [];
      for (const q of units) {
        const sd = Math.sign(q.x - cx) || 1, a1 = Math.max(8, Math.ceil(need / 2)), a2 = Math.max(a1, need);
        for (const entries of [[[q.id, sd * a1, 0]], [[q.id, sd * a2, 0]], [[q.id, 0, 1]], [[q.id, 0, -1]], [[q.id, sd * a1, 1]], [[q.id, sd * a1, -1]]]) cands.push(entries);
      }
      const startEvals = this.evals, found = [];
      for (const entries of cands.slice(0, pc.cap)) {
        if (this.evals - startEvals >= pc.total) { this.info.budgetOut = true; break; }
        const ch = this.child(init, { tag: 'prep', entries });
        if (!ch) continue;
        this.info.prepTried++;
        const s0 = this.evalState(ch.delta, ch.ops, init, ch.dirty);
        const res = s0.conflicts.length ? this.beam([s0], st, pc.budget, this.keyOf(s0.delta)) : this.polish(s0);
        if (res) { found.push(res); this.info.prepFound++; if (found.length >= pc.keep) break; }
      }
      if (!found.length) return null;
      found.sort((a, b) => cmpVec(this.vec(a.m), this.vec(b.m)));
      return found[0];
    }

    /** 진단용: 현재 envelope 밖(level 1..16, 넓은 가로 범위)에 기존 노드를 안 움직이고 새 노드를 둘 자리가 있는가 */
    extendedPlacement() {
      this.apply(new Map());
      const R = (this.unscaledReach || this.reach) * 3 + 200;
      for (let lv = 1; lv <= 16; lv++) for (let dx = -R; dx <= R; dx += 2) {
        this.evals += 0;
        if (!this.placementConflict(dx, lv)) { this.node.dx = 0; this.node.level = 1; this.t.recompute(); return { dx, lv, insideEnvelope: lv <= this.maxLvNew && Math.abs(dx) <= this.reach }; }
      }
      this.node.dx = 0; this.node.level = 1; this.t.recompute();
      return null;
    }

    // ── 이동 분산: shrink + balance ───────────────────────────────
    trial(cur, delta, ops, ids) {
      const dirty = new Set(); for (const id of ids) for (const x of this.sub.get(id)) dirty.add(x);
      return this.evalState(delta, ops, cur, dirty);
    }
    legalLevel(id, dlv) { const lv = this.base.get(id)[1] + dlv; return lv >= 1 && (id === this.newId ? lv <= this.maxLvNew : lv <= this.rc.MAX_LEVEL_EXISTING); }
    legalNew(id, ddx) { return id !== this.newId || Math.abs(this.base.get(id)[0] + ddx) <= this.reach; }

    polish(state) {
      let cur = state, curVec = this.vec(cur.m);
      const t = this.t;
      const mag = (d) => Math.abs(d[0]) + this.cfg.LEVEL_STEP * Math.abs(d[1]);
      for (let pass = 0; pass < this.rc.SHRINK_PASSES; pass++) {
        let changed = false;
        const ids = [...cur.delta.keys()].sort((a, b) => mag(cur.delta.get(b)) - mag(cur.delta.get(a)) || t.nodes.get(a).seq - t.nodes.get(b).seq);
        for (const id of ids) {
          const d = cur.delta.get(id); if (!d) continue;
          const opts = [[0, 0]];
          if (d[1] !== 0 && d[0] !== 0) { opts.push([d[0], 0]); opts.push([0, d[1]]); }
          opts.push([Math.round(d[0] * 0.5), d[1]], [Math.round(d[0] * 0.75), d[1]], [Math.round(d[0] * 0.25), d[1]]);
          const seenO = new Set();
          for (const [nx, nl] of opts) {
            const k = nx + ',' + nl; if (seenO.has(k) || (nx === d[0] && nl === d[1])) continue; seenO.add(k);
            if (!this.legalLevel(id, nl) || !this.legalNew(id, nx)) continue;
            const delta = new Map(cur.delta); if (nx === 0 && nl === 0) delta.delete(id); else delta.set(id, [nx, nl]);
            const tr = this.trial(cur, delta, cur.ops, [id]);
            if (tr.conflicts.length) continue;
            const v = this.vec(tr.m);
            if (cmpVec(v, curVec) < 0) { cur = tr; curVec = v; changed = true; break; }
          }
        }
        // balance: 반대 방향으로 움직인 두 unit 의 이동량을 같게 맞춰 본다
        const mv = [...cur.delta.entries()].filter(([, d]) => d[0] !== 0).sort((a, b) => Math.abs(b[1][0]) - Math.abs(a[1][0]) || t.nodes.get(a[0]).seq - t.nodes.get(b[0]).seq).slice(0, 6);
        for (let i = 0; i < mv.length; i++) for (let j = i + 1; j < mv.length; j++) {
          const [ia, da] = mv[i], [ib, db] = mv[j];
          if (Math.sign(da[0]) === Math.sign(db[0]) || !cur.delta.has(ia) || !cur.delta.has(ib)) continue;
          const tot = Math.abs(da[0]) + Math.abs(db[0]), ca = Math.ceil(tot / 2), cb = tot - ca;
          const na = Math.sign(da[0]) * (Math.abs(da[0]) >= Math.abs(db[0]) ? ca : cb), nb = Math.sign(db[0]) * (Math.abs(da[0]) >= Math.abs(db[0]) ? cb : ca);
          if (na === da[0] && nb === db[0]) continue;
          if (!this.legalNew(ia, na) || !this.legalNew(ib, nb)) continue;
          const delta = new Map(cur.delta); delta.set(ia, [na, da[1]]); delta.set(ib, [nb, db[1]]);
          const tr = this.trial(cur, delta, cur.ops, [ia, ib]);
          if (tr.conflicts.length) continue;
          const v = this.vec(tr.m);
          if (cmpVec(v, curVec) < 0) { cur = tr; curVec = v; changed = true; }
        }
        if (!changed) break;
      }
      return cur;
    }

    // ── 최종 검증 (오라클) ─────────────────────────────────────
    verify(state) {
      const t = this.t;
      this.apply(state.delta);
      if (t.findConflicts().length || this.seedConflicts().length) return false;
      if (t.findStructuralViolations().length) return false;
      for (const [id, pos] of this.rootPos) { const r = t.nodes.get(id); if (r.x !== pos[0] || r.y !== pos[1]) return false; }
      return true;
    }
  }

  /**
   * @returns {{ok:boolean, delta?:Map, stage?:string, evals:number, ms:number, session:Session, stagesTried:string[]}}
   *   ok 이면 tree 는 최종 Δ 가 적용된 상태로 남는다. ok 가 아니면 tree 는 기준 상태(새 노드 ideal 위치)로 되돌려진다.
   */
  function solve(tree, ctx, overrides) {
    const t0 = now();
    const S = new Session(tree, ctx, overrides);
    try { return solveStages(tree, ctx, S, t0); }
    catch (e) {
      if (e !== TIMEOUT) throw e;
      S.apply(new Map());   // 기준 상태로 복구 (호출자가 새 노드 제거 + 카운터 복원)
      return { ok: false, timedOut: true, evals: S.evals, ms: now() - t0, session: S, stagesTried: [], stagesInfo: {} };
    }
  }

  function solveStages(tree, ctx, S, t0) {
    const T_GOOD = S.rc.T_GOOD || (tree.cfg.NODE_WIDTH + tree.cfg.BOX_CLEARANCE);
    const tried = [];
    const infos = {};
    const finish = (st, stage) => ({ ok: true, delta: st.delta, stage, via: st.via || null, evals: S.evals, ms: now() - t0, session: S, stagesTried: tried, stagesInfo: infos, m: st.m });
    let best = null;
    if (ctx.node) {
      tried.push('A');
      const a = S.stageA();
      if (a && S.verify(a)) return finish(a, 'A');
    }
    const order = ['B', 'C', 'D', 'E'], lastStage = S.rc.MAX_STAGE ? order.indexOf(S.rc.MAX_STAGE) + 1 : order.length;   // MAX_STAGE: ForestSolver 의 dry-run 에서만 쓰는 상한 (기본은 E 까지)
    for (const name of order.slice(0, lastStage)) {
      tried.push(name);
      const st = S.search(name);
      infos[name] = Object.assign({}, S.info);
      if (st && S.verify(st)) {
        const cand = { st, stage: name };
        if (!best || cmpVec(S.vec(st.m), S.vec(best.st.m)) < 0) best = cand;
        if (st.m.max <= T_GOOD) break;
      }
    }
    if (best) { S.verify(best.st); return finish(best.st, best.stage); }
    S.apply(new Map());
    return { ok: false, evals: S.evals, ms: now() - t0, session: S, stagesTried: tried, stagesInfo: infos };
  }

  return { solve, Session, TIMEOUT };
});
