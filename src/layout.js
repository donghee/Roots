/*
 * Plant tree layout engine (DOM 비의존 — node 에서도 테스트 가능).
 *
 * 좌표계: x 는 오른쪽 +, y 는 "위쪽 +" (SEED 바닥 y = 0).
 *
 * 저장되는 데이터(= 안정적인 좌표)
 *   node.dx    부모 중심 x 대비 가로 오프셋 (SEED 는 절대 x)
 *   node.level 부모 top ~ 자식 bottom 세로 간격 = level * LEVEL_STEP
 * 나머지(x, y, top, 가지 곡선)는 전부 여기서 파생된다. 그래서
 *   - 서브트리를 옮기는 것 = 루트 노드의 dx 하나를 바꾸는 것
 *   - viewport 크기와 레이아웃은 무관
 *
 * 노드 추가 알고리즘 (addChild)
 *   0) 형제가 leaf 1개뿐이면 → 좌우 대칭 한 쌍으로 재배치 (스케치 2번째 단계)
 *   1) 부모 주변의 "로컬 슬롯"(x 격자 × 세로 레벨 40/80/120)을 이상적 위치와 가까운 순으로 훑어
 *      겹침 없는 자리가 있으면 그대로 사용 (이동 0)
 *   2) 없으면 로컬 슬롯에 새 노드를 올려놓고, 충돌하는 주변 서브트리를 한 방향으로
 *      연쇄적으로 밀어낸다 (right / left / split × node / branch 단위). 이동 수·최대 이동·
 *      총 이동·캔버스 확장을 가중합 비용으로 비교해 최선을 고른다.
 *   3) 그래도 안 되면 먼 빈 공간(fallback). 노드 압축(간격 줄이기)은 어디에도 없다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'), require('./repair.js'), require('./forest.js'));
  else root.PlantTreeLayout = factory(root.PlantTreeConfig, root.PlantTreeRepair, root.PlantTreeForest);
})(typeof self !== 'undefined' ? self : this, function (CONFIG, Repair, Forest) {
  'use strict';

  // ── 텍스트 줄바꿈 ───────────────────────────────────────────
  function makeApproxMeasure(cfg) {
    return function (s, weight) {
      let w = 0;
      for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? cfg.FONT_SIZE : cfg.FONT_SIZE * 0.55;
      return weight >= 600 ? w * 1.06 : w;
    };
  }

  function wrapText(text, maxWidth, measure) {
    const lines = [];
    for (const para of String(text).split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(''); continue; }
      let cur = '';
      for (const word of words) {
        const trial = cur ? cur + ' ' + word : word;
        if (measure(trial) <= maxWidth) { cur = trial; continue; }
        if (cur) { lines.push(cur); cur = ''; }
        if (measure(word) <= maxWidth) { cur = word; continue; }
        for (const ch of word) { // 한 단어가 너무 길면 글자 단위로 끊는다
          if (!cur || measure(cur + ch) <= maxWidth) cur += ch;
          else { lines.push(cur); cur = ch; }
        }
      }
      if (cur) lines.push(cur);
    }
    return lines.length ? lines : [''];
  }

  // ── 강제 줄바꿈: 문장 안의 `|` 는 줄바꿈 표시이고 `\|` 는 글자 '|' 이다. 측정 · 자동 줄바꿈 · SVG · 검색 · 출력이 모두 이 규칙 하나를 쓴다. DB 에는 입력한 그대로(`|` 포함) 저장한다 ──
  /** text → 강제 줄바꿈으로 나뉜 줄 조각들 (빈 조각 제외, `\|` 는 글자 '|'). 조각이 없으면 [''] */
  function splitForced(text) {
    const parts = [''];
    const s = String(text == null ? '' : text);
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\' && s[i + 1] === '|') { parts[parts.length - 1] += '|'; i++; }
      else if (ch === '|') parts.push('');
      else parts[parts.length - 1] += ch;
    }
    const out = parts.filter((x) => x.trim() !== '');
    return out.length ? out : [''];
  }
  /** `|` 줄바꿈을 공백으로 풀어 한 줄로 만든 글 (검색 · 선택 팝업 · 출력 · 관련 문장용; `|` 기호는 남지 않는다) */
  function plainText(text) { return splitForced(text).map((x) => x.trim()).filter(Boolean).join(' '); }
  /** 강제 줄바꿈 + 각 줄 안의 자동 줄바꿈 */
  function breakLines(text, maxWidth, measure) {
    const lines = [];
    for (const seg of splitForced(text)) for (const ln of wrapText(seg, maxWidth, measure)) lines.push(ln);
    return lines.length ? lines : [''];
  }

  function fitText(text, maxWidth, measure) {
    if (measure(text) <= maxWidth) return text;
    const chars = Array.from(text);
    while (chars.length > 1 && measure(chars.join('') + '…') > maxWidth) chars.pop();
    return chars.join('') + '…';
  }

  // ── 트리 ────────────────────────────────────────────────────

  class PlantTree {
    constructor(opts = {}) {
      const over = opts.config || {};
      this.cfg = Object.assign({}, CONFIG, over);
      this.cfg.COST = Object.assign({}, CONFIG.COST, over.COST || {});
      this.cfg.REPAIR = Object.assign({}, CONFIG.REPAIR, over.REPAIR || {});
      this.cfg.FOREST = Object.assign({}, CONFIG.FOREST, over.FOREST || {});
      // 단계 설정은 필드 단위로 병합한다 (STAGES.E = { prep: false } 처럼 일부만 덮어써도 나머지는 유지)
      this.cfg.REPAIR.STAGES = {};
      for (const k of Object.keys(CONFIG.REPAIR.STAGES)) this.cfg.REPAIR.STAGES[k] = Object.assign({}, CONFIG.REPAIR.STAGES[k], ((over.REPAIR || {}).STAGES || {})[k] || {});
      // 'repair' = 2D displacement repair(기본, atomic) / 'legacy' = 기존 free→push→slab→far→globalRelayout (비교용)
      this.solver = opts.solver || PlantTree.defaultSolver || this.cfg.INSERT_SOLVER;
      this.measure = opts.measure || makeApproxMeasure(this.cfg);
      this.nodeMode = opts.nodeMode || this.cfg.NODE_MODE;
      this.nodes = new Map();
      this.roots = [];
      this.order = [];
      this.solid = [];
      this.fixedBoxes = [];            // 공중 씨앗 bbox (placement exclusion). TREE node 가 아니다 — 저장 / order / bounds / solid 에 들어가지 않고, 새 node 의 최종 위치 검사에만 쓰인다
      this._nextId = 1;
      this._nextSeq = 1;
      if (opts.seeds) this._createSeeds(opts.seeds);                 // 명시적 SEED 목록 (id/name): 하나의 canvas 에 나란히, TREE 마다 하나
      else if (opts.seed !== false) this.addSeed();
    }

    // ── 노드 생성/텍스트 ──────────────────────────────────────
    _newNode(parentId, data) {
      const node = {
        id: 'n' + this._nextId++, parentId, children: [],
        text: data.text || '', name: data.name || '', deleted: data.deleted === true, locked: data.locked === true,
        authorType: data.authorType === 'admin' || data.authorType === 'participant' ? data.authorType : undefined,   // 서버가 정한다 (client 가 만든 node 는 저장 후 서버 값이 들어온다)
        dx: 0, level: 1, seq: this._nextSeq++,
        lines: [], w: 0, h: 0,
        x: 0, y: 0, top: 0, samples: null, bbox: null,
      };
      this._layoutText(node);
      this.nodes.set(node.id, node);
      return node;
    }

    /**
     * 줄바꿈 + 박스 크기. 이 줄들이 그대로 SVG 에 그려진다(브라우저가 다시 줄바꿈하지 않음).
     *  fixed    : w = NODE_WIDTH
     *  measured : w = min(NODE_WIDTH, 가장 긴 줄의 실측 폭 + 2×PAD)   (NODE_WIDTH 는 최대 폭)
     * 이름(name)은 화면에 표시하지 않으므로 박스 크기에 반영하지 않는다(데이터로만 보존).
     */
    _layoutText(node) {
      const c = this.cfg;
      const weight = c.FONT_WEIGHT;
      const m = (s) => this.measure(s, weight);
      if (node.parentId === null && !node.text) { node.lines = []; node.fontWeight = weight; node.w = 0; node.h = 0; return; }   // 문장 없는 SEED root = 크기 0 anchor
      const inner = c.NODE_WIDTH - 2 * c.NODE_PAD;
      node.lines = breakLines(node.text, inner, m);
      node.fontWeight = weight;
      if (this.nodeMode === 'measured') {
        let tw = 0;
        for (const ln of node.lines) tw = Math.max(tw, m(ln));
        node.w = Math.min(c.NODE_WIDTH, Math.ceil(tw) + 2 * c.NODE_PAD);
      } else node.w = c.NODE_WIDTH;
      node.h = 2 * c.NODE_PAD + node.lines.length * c.LINE_HEIGHT;
    }

    /**
     * SEED(= TREE root) 추가. data: { id?, name?, text?, dx? }  (text 가 '' 면 문장 없는 anchor — 첫 문장은 별도의 일반 child node)
     *  - id 를 주면 그 id 를 그대로 쓴다 (안정적인 SEED id). 일반 node id 카운터는 소비하지 않는다.
     *  - dx 를 주면 그 world x 에 놓는다. 없으면 기존처럼 현재 bounds 오른쪽에 SEED_SPACING 만큼 띄운다.
     * SEED 의 world 위치는 insertion 중에는 고정이지만(solver 의 hard constraint), 값 자체는 평범한 dx 라서 나중에 forest-level 이동도 가능하다.
     */
    addSeed(data = {}) {
      this.recompute();
      if (data.id && this.nodes.has(data.id)) throw new Error('duplicate seed id ' + data.id);
      const savedId = this._nextId;
      const n = this._newNode(null, { text: data.text !== undefined ? data.text : data.name || this.cfg.SEED_TEXT, name: data.name || '' });
      if (data.id) { this.nodes.delete(n.id); this._nextId = savedId; n.id = data.id; this.nodes.set(n.id, n); }
      if (data.dx !== undefined) n.dx = data.dx;
      else if (this.roots.length) n.dx = this.bounds().maxX + this.cfg.SEED_SPACING + n.w / 2;
      this.roots.push(n.id);
      this.recompute();
      return n;
    }

    /** 초기 배치: 같은 ground line 위에 INITIAL_SEED_GAP(중심 간 거리) 간격으로 나란히. 고정 column/lane 이 아니라 "초기 위치"일 뿐이다.
     *  s.intro = { id, text } 가 있으면 root 는 문장 없는 anchor 가 되고, 그 아래 첫 문장이 일반 child node(depth 1, dx 0, level 1)로 만들어진다 (solver 없이 초기 배치). */
    _createSeeds(list) {
      const n = list.length, gap = this.cfg.INITIAL_SEED_GAP;
      list.forEach((s, i) => {
        const root = this.addSeed({ id: s.id, name: s.name, text: s.intro || s.anchor ? '' : s.name,   // anchor: 문장 없는 크기 0 SEED (첫 문장은 관리자가 직접 child 로 단다)
          dx: Math.round((i - (n - 1) / 2) * gap) });
        if (!s.intro) return;
        const savedId = this._nextId, c = this._newNode(root.id, { text: s.intro.text || '' });
        this.nodes.delete(c.id); this._nextId = savedId; c.id = s.intro.id; this.nodes.set(c.id, c);
        root.children.push(c.id);
        this.recompute();
      });
    }

    /** 삭제 불가 node id 등록 (intro). deleteNode 가 거절한다. */
    protect(ids) { this.protectedIds = new Set([...(this.protectedIds || []), ...ids]); }

    /** intro node 가 없을 때만 만든다 (복구). 이미 있으면 text 를 포함해 아무것도 바꾸지 않는다. soft-deleted 면 되살리기만 한다. → 바뀌었으면 true */
    ensureIntro(rootId, introId, fallbackText) {
      const root = this.nodes.get(rootId);
      if (!root) return false;
      const ex = this.nodes.get(introId);
      if (ex) { if (!ex.deleted) return false; ex.deleted = false; this.recompute(); return true; }
      const savedId = this._nextId, c = this._newNode(rootId, { text: fallbackText || '' });
      this.nodes.delete(c.id); this._nextId = savedId; c.id = introId; this.nodes.set(c.id, c);
      root.children.unshift(c.id);
      this.recompute();
      return true;
    }

    /**
     * 공중 씨앗 bbox 설정 (placement exclusion). list = [{ x(가운데), y(바닥), w, h }] (data 좌표). 저장되지 않으며 TREE node 가 아니다.
     * 새 node 의 최종 위치만 이 box 를 피한다 (기존 node 는 씨앗 때문에 repair 대상이 되지 않는다). 씨앗은 움직이지 않고, 가지는 통과할 수 있다. 후보가 겹치면 그 후보만 버리고 solver 가 계속 탐색한다.
     */
    setFixedObstacles(list) {
      this.fixedBoxes = (list || []).map((b, i) => ({ id: 'fixed:' + i, fixed: true, parentId: null, children: [], seq: Infinity, deleted: false,
        x: b.x, y: b.y, w: b.w, h: b.h, top: b.y + b.h, samples: null, bbox: null, lines: [] }));
    }

    /** 새 node n 이 씨앗 bbox 와 겹치는 box 충돌 목록 (findConflicts 와 같은 형식, b = 씨앗). */
    fixedConflictsFor(n) {
      const out = [], C = this.cfg.BOX_CLEARANCE;
      for (const b of this.fixedBoxes) {
        const ddx = Math.abs(n.x - b.x), span = (n.w + b.w) / 2 + C;
        if (ddx < span && n.y < b.top + C && b.y < n.top + C) out.push({ type: 'box', a: n, b, need: span - ddx });
      }
      return out;
    }

    /** 노드가 속한 TREE 의 root(SEED) id */
    rootOf(id) {
      let n = this.nodes.get(id);
      while (n && n.parentId) n = this.nodes.get(n.parentId);
      return n ? n.id : null;
    }

    // ── 파생 좌표 ─────────────────────────────────────────────
    _placeGeom(n, parent) {
      if (!parent) { n.x = n.dx; n.y = 0; }
      else { n.x = parent.x + n.dx; n.y = parent.top + n.level * this.cfg.LEVEL_STEP; }
      n.top = n.y + n.h;
    }

    recompute() {
      const order = (this.order = []);
      const walk = (n, p) => {
        this._placeGeom(n, p);
        order.push(n);
        for (const cid of n.children) walk(this.nodes.get(cid), n);
      };
      for (const rid of this.roots) walk(this.nodes.get(rid), null);
      for (const n of order) this._sampleBranch(n);
      this.solid = order.filter((n) => !n.deleted);   // collision obstacle 집합: soft-deleted node 의 box/branch 는 제외 (order 는 렌더용 전체)
    }

    /** 부모 top 중앙(공유 branch origin) → 자식 bottom 중앙. 모든 형제가 같은 origin 에서 갈라진다. */
    branchBezier(n) {
      const p = this.nodes.get(n.parentId);
      const x0 = p.x, y0 = p.top, x1 = n.x, y1 = n.y;
      const dy = y1 - y0, k = this.cfg.BRANCH_CURVE_K;
      return [[x0, y0], [x0, y0 + dy * k], [x1, y1 - dy * k], [x1, y1]];
    }

    _sampleBranch(n) {
      if (n.parentId === null) { n.samples = null; n.bbox = null; return; }
      const [p0, p1, p2, p3] = this.branchBezier(n);
      const S = this.cfg.BRANCH_SAMPLES;
      const pts = [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 1; i < S; i++) {
        const t = i / S, u = 1 - t;
        const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        const x = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
        const y = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
        pts.push({ x, y });
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      n.samples = pts;
      n.bbox = { minX, maxX, minY, maxY };
    }

    bounds() {
      if (!this.order.length) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
      let minX = Infinity, maxX = -Infinity, maxY = 0;
      for (const n of this.order) {
        if (n.x - n.w / 2 < minX) minX = n.x - n.w / 2;
        if (n.x + n.w / 2 > maxX) maxX = n.x + n.w / 2;
        if (n.top > maxY) maxY = n.top;
      }
      return { minX, maxX, minY: 0, maxY };
    }

    // ── 충돌 검사 (hard constraint) ───────────────────────────
    _boxGap(a, b) {
      const c = this.cfg;
      return a.parentId !== null && a.parentId === b.parentId ? c.BOX_CLEARANCE + c.SIBLING_HORIZONTAL_GAP : c.BOX_CLEARANCE;
    }

    _boxesOverlap(a, b) {
      const C = this.cfg.BOX_CLEARANCE;
      const gap = this._boxGap(a, b);
      return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && a.y < b.top + C && b.y < a.top + C;
    }

    /** n 의 가지(곡선)가 박스 b 를 관통하면 {minX,maxX} (관통한 샘플 x 범위), 아니면 null */
    _branchHits(n, b) {
      const m = this.cfg.BRANCH_MARGIN;
      const bb = n.bbox;
      const l = b.x - b.w / 2 - m, r = b.x + b.w / 2 + m, lo = b.y - m, hi = b.top + m;
      if (bb.maxX < l || bb.minX > r || bb.maxY < lo || bb.minY > hi) return null;
      let minX = Infinity, maxX = -Infinity;
      for (const s of n.samples) {
        if (s.x > l && s.x < r && s.y > lo && s.y < hi) { if (s.x < minX) minX = s.x; if (s.x > maxX) maxX = s.x; }
      }
      return minX === Infinity ? null : { minX, maxX };
    }

    /**
     * 모든 위반 목록.
     *  - box:    두 박스가 (여백 포함) 겹침
     *  - branch: 어떤 가지가 부모/자식이 아닌 다른 박스를 관통 (부모-자식 관계가 읽히지 않음)
     */
    findConflicts() {
      const out = [], C = this.cfg.BOX_CLEARANCE, o = this.solid;
      for (let i = 0; i < o.length; i++) {
        for (let j = i + 1; j < o.length; j++) {
          const a = o[i], b = o[j];
          const gap = this._boxGap(a, b);
          const ddx = Math.abs(a.x - b.x), span = (a.w + b.w) / 2 + gap;
          if (ddx < span && a.y < b.top + C && b.y < a.top + C) out.push({ type: 'box', a, b, need: span - ddx });
        }
      }
      for (const n of o) {
        if (!n.samples) continue;
        for (const b of o) {
          if (b === n || b.id === n.parentId || b.fixed) continue;
          const hit = this._branchHits(n, b);
          if (hit) out.push({ type: 'branch', c: n, b, minX: hit.minX, maxX: hit.maxX });
        }
      }
      return out;
    }

    /**
     * n 의 가지가 (움직일 수 없는) 박스 b 를 관통하지 않게 하려면 n 을 sd 방향으로 최소 얼마나 옮겨야 하는가.
     * 가지 곡선은 부모 top 중앙에서 거의 수직으로 올라가므로, 박스 높이에서 곡선이 지나는 x 는 가지 끝 x 보다 훨씬 안쪽이다.
     * 그래서 "끝 x 가 박스 가장자리를 넘으면 된다"는 추정은 틀리고(계속 관통), 실제 곡선을 샘플링해서 구해야 한다.
     *  translate=false : 가지 끝만 이동(부모 고정)   translate=true : 가지 전체 평행이동(부모도 같이 이동)
     * MAX_PUSH_DISTANCE 안에서 불가능하면 null (예: 레벨이 높을수록 수직 구간이 길어져 어떤 dx 로도 못 피하는 경우).
     */
    _branchClearShift(n, b, sd, translate) {
      const c = this.cfg, m = c.BRANCH_MARGIN, S = c.BRANCH_SAMPLES, k = c.BRANCH_CURVE_K;
      const p = this.nodes.get(n.parentId);
      const l = b.x - b.w / 2 - m, r = b.x + b.w / 2 + m, lo = b.y - m, hi = b.top + m;
      const y0 = p.top, y1 = n.y, dy = y1 - y0;
      const ts = [], ys = [], wEnd = [];
      for (let i = 1; i < S; i++) {
        const t = i / S, u = 1 - t;
        const y = u * u * u * y0 + 3 * u * u * t * (y0 + dy * k) + 3 * u * t * t * (y1 - dy * k) + t * t * t * y1;
        if (y <= lo || y >= hi) continue;              // 박스 높이 밖의 샘플은 관통 판정에 무관
        ts.push(u * u * u + 3 * u * u * t);            // 시작 x 의 가중치
        wEnd.push(3 * u * t * t + t * t * t);          // 끝 x 의 가중치
      }
      if (!ts.length) return 1;
      for (let a = 1; a <= c.MAX_PUSH_DISTANCE; a += 2) {
        const x0 = p.x + (translate ? sd * a : 0), x1 = n.x + sd * a;
        let hit = false;
        for (let i = 0; i < ts.length; i++) {
          const x = ts[i] * x0 + wEnd[i] * x1;
          if (x > l && x < r) { hit = true; break; }
        }
        if (!hit) return a;
      }
      return null;
    }

    /** 가지가 너무 납작한가 (세로 상승 < 가로 이동 × MIN_RISE_RATIO) */
    _isFlat(n) {
      return n.parentId !== null && n.level * this.cfg.LEVEL_STEP < Math.abs(n.dx) * this.cfg.MIN_RISE_RATIO - 1e-9;
    }

    /** soft 규칙 위반 목록(납작한 가지). 밀어내기로 생길 수 있으며 hard 충돌은 아니다. */
    findFlat() { return this.solid.filter((n) => this._isFlat(n)); }

    /**
     * 납작해진 가지의 세로 레벨을 충돌이 안 생기는 범위에서 한 칸씩 올려 완화한다.
     * (실패하면 원복하므로 hard 제약은 절대 깨지지 않는다.)
     */
    _relaxFlat() {
      const cap = this.cfg.MAX_LEVEL * 3;
      for (let pass = 0; pass < 6; pass++) {
        let changed = false;
        for (const n of this.findFlat()) {
          while (this._isFlat(n) && n.level < cap) {
            n.level += 1; this.recompute();
            if (this.findConflicts().length) { n.level -= 1; this.recompute(); break; }
            changed = true;
          }
        }
        if (!changed) break;
      }
    }

    /** 방금 움직인 노드 하나에 대한 증분 검사 (후보 스캔용, O(N)). */
    _placementConflict(n) {
      const parent = this.nodes.get(n.parentId);
      if (this._isFlat(n)) return true;
      this._placeGeom(n, parent);
      for (const b of this.solid) {
        if (b !== n && this._boxesOverlap(n, b)) return true;
      }
      if (this.fixedBoxes.length && this.fixedConflictsFor(n).length) return true;
      this._sampleBranch(n);
      for (const b of this.solid) {
        if (b === n) continue;
        if (b.id !== n.parentId && !b.fixed && this._branchHits(n, b)) return true;
        if (b.samples && b.parentId !== n.id && this._branchHits(b, n)) return true;
      }
      return false;
    }

    // ── 상태 저장/복원 ────────────────────────────────────────
    _saveState() {
      const s = new Map();
      for (const n of this.nodes.values()) s.set(n.id, [n.dx, n.level]);
      return s;
    }
    _restoreState(s) {
      for (const [id, v] of s) { const n = this.nodes.get(id); if (n) { n.dx = v[0]; n.level = v[1]; } }
    }
    _snapshot() {
      const m = new Map();
      for (const n of this.order) m.set(n.id, [n.x, n.y]);
      return m;
    }

    // ── 밀어내기 ──────────────────────────────────────────────
    _isAncestorOrSelf(a, d) {
      for (let n = d; n; n = n.parentId ? this.nodes.get(n.parentId) : null) if (n === a) return true;
      return false;
    }

    /**
     * m 을 밀어낼 때 실제로 이동시킬 "단위 루트".
     *  mode 'node'   : m 의 서브트리
     *  mode 'branch' : pivot 과의 분기점 바로 아래 형제 서브트리 전체
     * pivot 이나 pivot 의 조상은 움직일 수 없으므로 null.
     */
    _unitRoot(m, pivot, mode) {
      if (this._isAncestorOrSelf(m, pivot)) return null;
      let u = m;
      if (mode === 'branch') {
        while (u.parentId) {
          const p = this.nodes.get(u.parentId);
          if (this._isAncestorOrSelf(p, pivot)) break;
          u = p;
        }
      }
      return u;
    }

    /**
     * pivot(새 노드/편집된 노드)은 고정한 채, 충돌을 풀기 위해 "밀리는 묶음"을 만든다.
     *  - 묶음은 서브트리 단위이며 오른쪽(+1) / 왼쪽(-1) 두 개까지 가능하다.
     *  - 같은 묶음은 같은 거리만큼 평행이동(rigid)하므로 묶음 내부 기하는 그대로 유지된다.
     *  - 충돌이 남으면 충돌 상대를 묶음에 합류시킨다 (묶음은 단조 증가 → 반드시 끝난다).
     *  pivot 의 조상을 움직여야만 풀리면 실패(false).
     */
    _resolve(pivot, mode) {
      const C = this.cfg.BOX_CLEARANCE, bm = this.cfg.BRANCH_MARGIN;
      const base = this._saveState();
      const side = new Map();            // id → +1 | -1
      const extra = new Map();           // id → 이 노드만 바깥쪽으로 더 미는 거리
      const bumps = new Map();           // id → 세로 레벨을 올린 횟수
      const delta = { '1': 0, '-1': 0 }; // 방향별 이동량
      let bad = false;

      const apply = () => {
        this._restoreState(base);
        for (const [id, sd] of side) {
          const n = this.nodes.get(id);
          if (!n.parentId || !side.has(n.parentId)) n.dx += sd * delta[sd];
          if (extra.has(id)) n.dx += sd * extra.get(id);
        }
        this.recompute();
      };
      // m 의 단위를 sd 쪽 묶음에 합류. 새로 합류했으면 'new', 이미 있으면 'old', 불가능하면 null
      const join = (m, sd) => {
        const u = this._unitRoot(m, pivot, mode);
        if (!u) return null;
        if (side.get(m.id) === sd) return 'old';
        let fresh = false;
        const walk = (x) => {
          const cur = side.get(x.id);
          if (cur !== undefined && cur !== sd) bad = true;
          if (cur === undefined) { side.set(x.id, sd); fresh = true; }
          for (const cid of x.children) walk(this.nodes.get(cid));
        };
        walk(u);
        if (this.nodes.get(u.parentId) && side.has(u.parentId) && side.get(u.parentId) !== sd) bad = true;
        return fresh ? 'new' : 'old';
      };

      for (let it = 0; it < this.cfg.MAX_PUSH_ITERATIONS; it++) {
        apply();
        const cs = this.findConflicts();
        if (!cs.length) return true;
        const newMax = { '1': 0, '-1': 0 }, inc = { '1': 0, '-1': 0 };
        const extraInc = new Map();
        const snap = new Map(side); // 충돌 목록은 이 시점의 좌표 기준이므로 멤버십도 이 시점 것을 쓴다
        let progressed = false;
        const want = (m, sd, amount) => {      // m 을 sd 방향으로 amount 만큼 밀어야 함
          const r = join(m, sd);
          if (!r) return false;
          if (r === 'new') { progressed = true; if (amount > newMax[sd]) newMax[sd] = amount; }
          else if (snap.has(m.id) && amount > inc[sd]) inc[sd] = amount; // 이번 반복에서 막 합류한 노드는 이미 반영됨
          return true;
        };
        const sgn = (v, alt) => Math.sign(v) || Math.sign(alt) || 1;
        const movable = (m) => !this._isAncestorOrSelf(m, pivot);
        // 가지 관통을 풀기 위해 박스 b 를 sd 방향으로 밀어야 하는 거리
        const clearAmt = (b, sd, c) => Math.max(1, sd > 0
          ? Math.ceil(c.maxX + bm - (b.x - b.w / 2)) + 1
          : Math.ceil(b.x + b.w / 2 - (c.minX - bm)) + 1);
        const raise = (sd, amount) => { if (amount > inc[sd]) inc[sd] = amount; progressed = true; };
        // 가지가 박스를 스치면 먼저 그 노드를 한 레벨 올려 본다(가지가 박스 위로 지나가게). 몇 번 해도 안 되면 spread.
        const bump = (n) => {
          const v = base.get(n.id);
          if (!n.parentId || (bumps.get(n.id) || 0) >= 3) return false;
          bumps.set(n.id, (bumps.get(n.id) || 0) + 1);
          v[1] += 1; progressed = true;
          return true;
        };
        // 묶음 안에서도 간격이 모자라면(부모가 고정돼 가지가 늘어난 형제 등) 그 노드만 바깥쪽으로 더 민다
        const spread = (n, amount) => {
          const sd = snap.get(n.id);
          if (sd === undefined) return false;
          extraInc.set(n.id, Math.max(extraInc.get(n.id) || 0, Math.max(4, Math.ceil(amount))));
          progressed = true;
          return true;
        };

        for (const c of cs) {
          if (c.type === 'box') {
            const A = c.a, B = c.b, need = Math.ceil(c.need);
            const sA = snap.get(A.id), sB = snap.get(B.id);
            if (sA !== undefined && sB !== undefined) { // 묶음 안에서 겹침 → pivot 에서 먼 쪽을 바깥으로 더 민다
              const far = Math.abs(A.x - pivot.x) >= Math.abs(B.x - pivot.x) ? A : B;
              if (sA === sB || far === A ? !spread(A, need) && !spread(B, need) : !spread(B, need) && !spread(A, need)) return false;
              continue;
            }
            let mover, ref;
            if (sA !== undefined || sB !== undefined) {
              const inS = sA !== undefined ? A : B, other = inS === A ? B : A, sd = snap.get(inS.id);
              if (!movable(other)) { raise(sd, need); continue; } // 밀린 묶음이 pivot 쪽으로 아직 덜 비켰다 → 더 민다
              mover = other; ref = inS;
            } else {
              const mA = movable(A), mB = movable(B);
              if (!mA && !mB) return false;
              if (mA && !mB) { mover = A; ref = B; } else if (mB && !mA) { mover = B; ref = A; }
              else if (A === pivot || B === pivot) { mover = A === pivot ? B : A; ref = pivot; }
              else { // 둘 다 움직일 수 있으면 pivot 에서 더 먼 쪽을 바깥으로
                const dA = Math.abs(A.x - pivot.x), dB = Math.abs(B.x - pivot.x);
                mover = dA >= dB ? A : B; ref = mover === A ? B : A;
              }
            }
            const sd = snap.has(ref.id) ? snap.get(ref.id) : sgn(mover.x - ref.x, mover.x - pivot.x);
            if (!want(mover, sd, need)) return false;
          } else {
            const n = c.c, b = c.b, mid = (c.minX + c.maxX) / 2;
            const sn = snap.get(n.id), sb = snap.get(b.id);
            if (sn !== undefined && sb !== undefined) {
              // 부모는 그대로인데 가지 끝만 밀린 경우 → 부모 쪽도 같이 밀 수 있으면 밀고, 아니면 가지 끝(n)을 더 바깥으로
              const p = n.parentId ? this.nodes.get(n.parentId) : null;
              if (p && !snap.has(p.id) && movable(p)) { if (!want(p, sn, 0)) return false; progressed = true; }
              else {
                const x0 = p ? p.x : n.x, X = Math.abs(n.x - x0), rel = sn > 0 ? c.maxX - x0 : x0 - c.minX;
                const edge = sn > 0 ? b.x + b.w / 2 + bm : x0 - (b.x - b.w / 2 - bm);
                const e = Math.min(rel > 1 && X > 1 ? X * (edge / rel - 1) + 1 : 24, 2 * (b.w + C));
                if (!bump(n) && !spread(n, e)) return false;
              }
              continue;
            }
            if (sb !== undefined) {                       // 밀린 박스가 안 밀린 가지에 걸림
              if (movable(n)) { if (!want(n, sb, 0)) return false; } else raise(sb, clearAmt(b, sb, c));
              continue;
            }
            if (sn !== undefined) {                       // 늘어난 가지가 안 밀린 박스를 관통
              const s2 = sgn(b.x - mid, b.x - n.x);
              if (movable(b)) { if (!want(b, s2, clearAmt(b, s2, c))) return false; }
              else raise(sn, Math.max(4, Math.ceil(sn * (b.x + sn * (b.w / 2 + C) - n.x))));
              continue;
            }
            // 둘 다 안 밀림: pivot 관련 충돌이거나 편집으로 생긴 기존 충돌
            if (b === pivot || !movable(b)) {
              const sd = sgn(n.x - b.x, 1);
              const target = b.x + sd * (b.w / 2 + C);
              if (!want(n, sd, Math.max(4, Math.ceil(sd * (target - n.x))))) return false;
            } else {
              const sd = sgn(b.x - mid, b.x - pivot.x);
              if (!want(b, sd, clearAmt(b, sd, c))) return false;
            }
          }
        }
        for (const [id, e] of extraInc) extra.set(id, (extra.get(id) || 0) + e);
        for (const sd of [1, -1]) {
          const next = Math.max(delta[sd] + inc[sd], newMax[sd]);
          if (next > delta[sd]) { delta[sd] = next; progressed = true; }
        }
        if (bad || !progressed) return false;
        const limit = this.cfg.MAX_PUSH_DISTANCE;
        if (delta['1'] > limit || delta['-1'] > limit) return false;
        for (const e of extra.values()) if (e > limit) return false;
      }
      return false;
    }

    // ── 비용 ──────────────────────────────────────────────────
    _evaluate(ctx, pen) {
      const w = this.cfg.COST;
      let moved = 0, max = 0, total = 0;
      for (const [id, [bx, by]] of ctx.base) {
        const n = this.nodes.get(id);
        if (!n) continue;
        const d = Math.hypot(n.x - bx, n.y - by);
        if (d > 0.5) { moved++; total += d; if (d > max) max = d; }
      }
      const b = this.bounds(), B = ctx.baseB;
      const growth = Math.max(0, (b.maxX - b.minX) - (B.maxX - B.minX)) + Math.max(0, b.maxY - B.maxY);
      const flat = this.findFlat().length;
      const cost = w.moved * moved + w.maxDisp * max + w.totalDisp * total + w.newNode * pen + w.growth * growth + w.flat * flat;
      return { cost, moved, maxDisp: max, totalDisp: total, growth, flat };
    }

    _growthIf(n, B) {
      const minX = Math.min(B.minX, n.x - n.w / 2), maxX = Math.max(B.maxX, n.x + n.w / 2), maxY = Math.max(B.maxY, n.top);
      return (maxX - minX) - (B.maxX - B.minX) + (maxY - B.maxY);
    }

    /** 현재 상태에서 시작해 두 가지 이동 단위(node / branch)를 시뮬레이션하고 최선을 돌려준다. */
    _bestResolution(pivot, ctx, pen) {
      const start = this._saveState();
      let best = null;
      for (const mode of ['node', 'branch']) {
        this._restoreState(start);
        if (!this._resolve(pivot, mode)) continue;
        const ev = this._evaluate(ctx, pen);
        if (!best || ev.cost < best.cost) best = Object.assign(ev, { state: this._saveState(), strategy: mode });
      }
      this._restoreState(start);
      this.recompute(); // 시뮬레이션 중 어긋난 파생 좌표를 되돌린다
      return best;
    }

    /**
     * 최후의 로컬 해법: 새 노드 위치에서 트리를 좌우로 "벌려" 틈을 삽입한다.
     * pivot 보다 왼쪽(중심 기준)에 있는 모든 노드는 -dL, 오른쪽은 +dR 만큼 평행이동한다.
     * 같은 쪽끼리는 상대 위치가 그대로고 서로 반대쪽끼리는 멀어지기만 하므로 박스 겹침이 새로 생기지 않는다.
     * 많은 노드가 움직이지만 먼 곳으로 도망가는 것보다 낫다. (비용이 크므로 다른 해가 없을 때만 쓴다.)
     */
    _slab(node, parent, xo, lv, ctx, pen, unitMode) {
      const c = this.cfg, W = c.NODE_WIDTH, C = c.BOX_CLEARANCE;
      const chain = new Set();
      for (let a = parent; a; a = a.parentId ? this.nodes.get(a.parentId) : null) chain.add(a.id);
      const start = this._saveState();
      node.dx = xo; node.level = lv; this.recompute();
      const xp = node.x;
      let dL = 0, dR = 0;
      for (const b of this.order) {
        if (b === node || !(b.y < node.top + C && node.y < b.top + C)) continue;
        const need = (b.w + node.w) / 2 + this._boxGap(b, node) - Math.abs(b.x - xp);
        if (need > 0) { if (b.x < xp) dL = Math.max(dL, need); else dR = Math.max(dR, need); }
      }
      const orig = this.order.map((n) => [n, n.x]);
      let best = null;
      for (let extra = 0; extra <= 6 * (W + C) / 2 && !best; extra += (W + C) / 2) {
        this._restoreState(start);
        const sh = new Map();
        for (const [n, x] of orig) {
          const byX = x < xp ? -(dL + extra) : dR + extra;
          // unitMode: 분기 줄기(chain)에 매달린 형제 서브트리는 통째로 한쪽으로 보낸다 (가지가 쪽을 가로질러 늘어나는 것을 막음)
          sh.set(n.id, n === node ? 0 : unitMode && n.parentId && !chain.has(n.id) && !chain.has(n.parentId) ? sh.get(n.parentId) : byX);
        }
        for (const [n] of orig) {
          const sp = n.parentId ? sh.get(n.parentId) : 0;
          if (n === node) n.dx = xo - sp; else n.dx += sh.get(n.id) - sp;
        }
        this.recompute();
        if (this._isFlat(node)) continue;
        if (!this.findConflicts().length) {
          const ev = this._evaluate(ctx, pen);
          best = Object.assign(ev, { state: this._saveState(), strategy: unitMode ? 'slab/unit' : 'slab' });
        }
      }
      this._restoreState(start);
      this.recompute();
      return best;
    }

    /**
     * 반드시 겹침 없는 해를 주는 최후의 수단: 서브트리 폭(extent) 기준의 전체 재배치.
     * 형제는 현재 x 순서를 유지한 채 각자 서브트리 폭만큼의 슬롯을 받고, 부모는 자식들 위쪽 중앙에 놓인다.
     * 한 부모의 자식은 모두 같은 레벨(가지 기울기 규칙을 만족하는 최소값)에 두므로 가지가 다른 박스를 지나지 않는다.
     * 압축은 하지 않는다 — 폭/높이는 필요한 만큼 커진다.
     */
    _globalRelayout() {
      const c = this.cfg, C = c.BOX_CLEARANCE, G = c.SIBLING_HORIZONTAL_GAP;
      this.recompute();
      const xs = new Map(this.order.map((n) => [n.id, n.x]));
      const ext = new Map();
      const layout = (n) => {
        const kids = n.children.map((id) => this.nodes.get(id)).sort((a, b) => xs.get(a.id) - xs.get(b.id));
        kids.forEach(layout);
        let lo = -n.w / 2, hi = n.w / 2;
        if (kids.length) {
          const pos = [];
          let cursor = 0;
          for (const k of kids) { const e = ext.get(k.id); const x = cursor - e.lo; pos.push(x); cursor = x + e.hi + C + G; }
          const px = kids.length === 1 ? pos[0] : Math.round((pos[0] + pos[pos.length - 1]) / 2);
          let maxDx = 0;
          kids.forEach((k, i) => {
            k.dx = pos[i] - px; maxDx = Math.max(maxDx, Math.abs(k.dx));
            const e = ext.get(k.id); lo = Math.min(lo, k.dx + e.lo); hi = Math.max(hi, k.dx + e.hi);
          });
          const lvl = Math.max(1, Math.ceil(maxDx * c.MIN_RISE_RATIO / c.LEVEL_STEP - 1e-9));
          kids.forEach((k) => { k.level = lvl; });
        }
        ext.set(n.id, { lo, hi });
      };
      const roots = this.roots.map((id) => this.nodes.get(id));
      roots.forEach(layout);
      let cursor = null;
      roots.forEach((r, i) => {
        const e = ext.get(r.id);
        if (i === 0) { cursor = r.dx + e.hi + c.SEED_SPACING; return; }
        r.dx = cursor - e.lo; cursor = r.dx + e.hi + c.SEED_SPACING;
      });
      this.recompute();
    }

    // ── 노드 추가 ─────────────────────────────────────────────
    _penalty(xo, lv, leftN, rightN) {
      const c = this.cfg;
      return Math.abs(xo) + c.LEVEL_PENALTY * (lv - 1) +
        (xo > 0 ? c.SIDE_BALANCE_PENALTY * rightN : xo < 0 ? c.SIDE_BALANCE_PENALTY * leftN : 0);
    }

    _choosePlacement(node, parent, ctx) {
      const c = this.cfg, W = c.NODE_WIDTH, w = c.COST;
      const sibs = parent.children.filter((id) => id !== node.id).map((id) => this.nodes.get(id));
      // 격자 간격의 기준 폭: fixed 모드에서는 항상 NODE_WIDTH, measured 모드에서는 새 노드와 형제 중 가장 넓은 박스
      const slotW = Math.max(node.w, ...sibs.map((s) => s.w));
      const slot = slotW + c.BOX_CLEARANCE + c.SIBLING_HORIZONTAL_GAP, half = slot / 2;

      // 0) leaf 형제 1개 → 좌우 대칭 한 쌍
      if (sibs.length === 1 && sibs[0].children.length === 0) {
        const saved = this._saveState();
        const pairHalf = (sibs[0].w + node.w) / 4 + (c.BOX_CLEARANCE + c.SIBLING_HORIZONTAL_GAP) / 2; // fixed: 기존 half 와 동일
        sibs[0].dx = -pairHalf; sibs[0].level = 1;
        node.dx = pairHalf; node.level = 1;
        this.recompute();
        if (!this.findConflicts().length) return { strategy: 'pair', pen: pairHalf };
        this._restoreState(saved);
        this.recompute();
      }

      // 1) 로컬 슬롯 후보
      // 기본 후보(40/80/120)를 먼저, 부족하면 MAX_LEVEL 까지 확장. 비용(LEVEL_PENALTY)이 낮은 레벨을 자연히 선호한다.
      const baseLevels = c.LEVEL_CANDIDATES.map((g) => Math.max(1, Math.round(g / c.LEVEL_STEP)));
      const levels = baseLevels.slice();
      for (let lv = Math.max(...baseLevels) + 1; lv <= c.MAX_LEVEL; lv++) levels.push(lv);
      const reach = Math.ceil((sibs.length + 2) / 2) * slot;
      const leftN = sibs.filter((s) => s.dx < 0).length, rightN = sibs.filter((s) => s.dx > 0).length;
      const xs = new Set();
      for (let x = -reach; x <= reach; x += c.X_GRID) xs.add(x);
      const hn = Math.ceil(reach / half);
      for (let m = -hn; m <= hn; m++) xs.add(m * half);
      const cands = [];
      for (const lv of levels) {
        for (const xo of xs) {
          if (lv * c.LEVEL_STEP < Math.abs(xo) * c.MIN_RISE_RATIO - 1e-9) continue; // 너무 납작한 가지
          const r = xo / half;
          cands.push({ xo, lv, pen: this._penalty(xo, lv, leftN, rightN), onHalf: Math.abs(r - Math.round(r)) < 1e-9 });
        }
      }
      cands.sort((a, b) => a.pen - b.pen || b.xo - a.xo || a.lv - b.lv);

      let bestFree = null;
      const blocked = [];
      for (const cd of cands) {
        if (bestFree && w.newNode * cd.pen >= bestFree.cost) break;
        node.dx = cd.xo; node.level = cd.lv;
        if (!this._placementConflict(node)) {
          const cost = w.newNode * cd.pen + w.growth * Math.max(0, this._growthIf(node, ctx.baseB));
          if (!bestFree || cost < bestFree.cost) bestFree = Object.assign({ cost }, cd);
        } else if (cd.onHalf && blocked.length < c.PUSH_CANDIDATES) blocked.push(cd);
      }

      // 2) 로컬 공간 만들기 (밀어내기)
      let bestPush = null;
      if (!bestFree || bestFree.cost > w.moved) {
        for (const cd of blocked) {
          node.dx = cd.xo; node.level = cd.lv;
          const res = this._bestResolution(node, ctx, cd.pen);
          if (res && (!bestPush || res.cost < bestPush.cost)) bestPush = Object.assign(res, { pen: cd.pen });
        }
      }
      if (bestPush && (!bestFree || bestPush.cost < bestFree.cost)) {
        this._restoreState(bestPush.state);
        return { strategy: 'push:' + bestPush.strategy, pen: bestPush.pen };
      }
      if (bestFree) {
        node.dx = bestFree.xo; node.level = bestFree.lv;
        return { strategy: 'free', pen: bestFree.pen };
      }

      // 2.5) 틈 삽입 (좌우로 벌리기)
      let bestSlab = null;
      for (const cd of (blocked.length ? blocked : cands.slice(0, c.PUSH_CANDIDATES))) {
        for (const unitMode of [false, true]) {
          const res = this._slab(node, parent, cd.xo, cd.lv, ctx, cd.pen, unitMode);
          if (res && (!bestSlab || res.cost < bestSlab.cost)) bestSlab = Object.assign(res, { pen: cd.pen });
        }
      }
      if (bestSlab) { this._restoreState(bestSlab.state); return { strategy: bestSlab.strategy, pen: bestSlab.pen }; }

      // 3) fallback: 먼 빈 공간
      const B = ctx.baseB;
      const lo = Math.floor((B.minX - parent.x - W) / half) * half, hi = Math.ceil((B.maxX - parent.x + W) / half) * half;
      const far = [];
      for (let xo = lo; xo <= hi; xo += half) far.push(xo);
      far.sort((a, b) => Math.abs(a) - Math.abs(b));
      for (let lv = levels[levels.length - 1] + 1; lv <= 16; lv++) {
        for (const xo of far) {
          node.dx = xo; node.level = lv;
          if (!this._placementConflict(node)) return { strategy: 'fallback-far', pen: Math.abs(xo) + c.LEVEL_PENALTY * (lv - 1) };
        }
      }
      this._globalRelayout();
      return { strategy: this.findConflicts().length ? 'unresolved' : 'relayout', pen: 0 };
    }

    _report(ctx, node, strategy, pen) {
      this._relaxFlat();
      this.recompute();
      const ev = this._evaluate(ctx, pen || 0);
      const movedIds = [];
      for (const [id, [bx, by]] of ctx.base) {
        const n = this.nodes.get(id);
        if (n && Math.hypot(n.x - bx, n.y - by) > 0.5) movedIds.push(id);
      }
      return {
        nodeId: node ? node.id : null, strategy, moved: ev.moved, movedIds,
        maxDisp: Math.round(ev.maxDisp), totalDisp: Math.round(ev.totalDisp), growth: Math.round(ev.growth),
        conflicts: this.findConflicts().length,
      };
    }

    /** 모든 가지 길이의 합 (insertion 지표용) */
    _branchSum() {
      let s = 0;
      for (const n of this.order) if (n.parentId) { const p = this.nodes.get(n.parentId); s += Math.hypot(n.x - p.x, n.y - p.top); }
      return s;
    }

    /** 구조 hard 제약: 모든 edge 에서 child.y > parent.y (child 는 항상 parent 보다 위), level ≥ 1 */
    findStructuralViolations() {
      const out = [];
      for (const n of this.order) {
        if (!n.parentId) continue;
        const p = this.nodes.get(n.parentId);
        if (!(n.y > p.y)) out.push({ type: 'child-not-above', n, p });
        if (n.level < 1) out.push({ type: 'level<1', n, p });
      }
      return out;
    }

    /**
     * 새 insertion solver: S1 = S0 + Δ. 실패하면 S0 그대로(atomic)이며 { unresolved: true, node: null } 을 돌려준다.
     * SEED 는 어떤 경우에도 움직이지 않는다. 전체 재배치는 없다.
     */
    _addChildRepair(parent, data, solveOverrides) {
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const ctx = { base: this._snapshot(), baseB: this.bounds() };
      const branchSum0 = this._branchSum();
      const counters = [this._nextId, this._nextSeq];
      const node = this._newNode(parent.id, data);
      parent.children.push(node.id);
      node.dx = 0; node.level = 1;
      this.recompute();
      const res = Repair.solve(this, { node, parent, S0: ctx.base, baseB: ctx.baseB, branchSum0 }, solveOverrides);
      if (!res.ok) {
        const diag = this.cfg.REPAIR.DIAGNOSE ? { stagesInfo: res.stagesInfo, extended: res.session.extendedPlacement() } : undefined;
        // atomic rollback: 새 노드 제거, id/seq 카운터 복원, 기존 dx/level 은 solver 가 건드리지 않았다
        parent.children.pop(); this.nodes.delete(node.id);
        this._nextId = counters[0]; this._nextSeq = counters[1];
        this.recompute();
        return { nodeId: null, node: null, unresolved: true, timedOut: !!res.timedOut, reason: res.timedOut ? 'time-budget' : undefined, strategy: 'unresolved', stage: null, stagesTried: res.stagesTried, evals: res.evals, ms: res.ms,
          moved: 0, movedIds: [], maxDisp: 0, totalDisp: 0, growth: 0, conflicts: this.findConflicts().length, diag };
      }
      this.recompute();
      const ev = this._evaluate(ctx, 0);
      const movedIds = [];
      for (const [id, [bx, by]] of ctx.base) { const n = this.nodes.get(id); if (n && Math.hypot(n.x - bx, n.y - by) > 0.5) movedIds.push(id); }
      return { nodeId: node.id, node, unresolved: false, strategy: 'repair:' + res.stage, stage: res.stage, via: res.via, stagesTried: res.stagesTried, evals: res.evals, ms: res.ms,
        moved: ev.moved, movedIds, maxDisp: Math.round(ev.maxDisp), totalDisp: Math.round(ev.totalDisp), growth: Math.round(ev.growth),
        conflicts: this.findConflicts().length };
    }

    /**
     * insertion = home-tree repair → (unresolved 일 때만) ForestSolver 로 이웃 TREE 그룹을 수평 이동 → 같은 insertion 재시도.
     * 전체가 atomic: 재시도까지 실패하면 SEED/TREE 위치를 원래대로 되돌린다 (SEED 간격만 벌어진 상태가 남지 않는다).
     */
    _addChildForest(parent, data) {
      const first = this._addChildRepair(parent, data);
      if (!first.unresolved || first.timedOut || this.roots.length < 2 || !this.cfg.FOREST.ENABLED || parent.deleted) return first;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.recompute();
      const before = this._snapshot(), width0 = (() => { const b = this.bounds(); return b.maxX - b.minX; })();
      const plan = Forest.plan(this, parent, data);
      if (plan && plan.timedOut) { first.timedOut = true; first.reason = 'time-budget'; return first; }
      if (!plan || plan.none) { first.forest = { tried: !!plan, success: false, tested: plan ? plan.tested : 0, ms: plan ? plan.ms : 0 }; return first; }
      Forest.applyShifts(this, plan.shifts, +1);
      const res = this._addChildRepair(parent, data);
      if (res.unresolved) {                              // 실패(시간 초과 포함): 모든 TREE 위치 원복 (atomic)
        Forest.applyShifts(this, plan.shifts, -1);
        if (res.timedOut) { first.timedOut = true; first.reason = 'time-budget'; }
        first.forest = { tried: true, success: false, tested: plan.tested, ms: plan.ms, option: plan.option, D: plan.D };
        return first;
      }
      const moved = []; let maxD = 0, totD = 0;
      for (const [id, [bx, by]] of before) { const n = this.nodes.get(id); if (!n) continue; const d = Math.hypot(n.x - bx, n.y - by); if (d > 0.5) { moved.push(id); totD += d; if (d > maxD) maxD = d; } }
      const seeds = {}; for (const [id, d] of plan.shifts) seeds[id] = d;
      const b = this.bounds();
      res.movedIds = moved; res.moved = moved.length; res.maxDisp = Math.round(maxD); res.totalDisp = Math.round(totD);   // forest 이동 포함(S0 = 이 insertion 직전)
      res.forest = { tried: true, success: true, home: this.rootOf(parent.id), option: plan.option, D: plan.D, shifts: seeds, tested: plan.tested,
        maxShift: plan.D, totalShift: [...plan.shifts.values()].reduce((a, d) => a + Math.abs(d), 0), widthGrowth: Math.round((b.maxX - b.minX) - width0),
        ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 };
      return res;
    }

    /**
     * opts.timeBudgetMs: insertion 전체 시간 상한(기본 cfg.INSERTION_TIME_BUDGET_MS, 0 이면 무제한). repair 와 ForestSolver 가 하나의 deadline 을 공유한다.
     * 초과하면 unresolved + timedOut 으로 끝나며 tree 는 호출 직전 상태 그대로다.
     */
    addChild(parentId, data, opts) {
      const budget = opts && opts.timeBudgetMs != null ? opts.timeBudgetMs : this.cfg.INSERTION_TIME_BUDGET_MS;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this._deadline = budget > 0 && this.solver === 'repair' ? t0 + budget : 0;
      try { return this._addChild(parentId, data); } finally { this._deadline = 0; }
    }

    _addChild(parentId, data) {
      const parent = this.nodes.get(parentId);
      if (!parent) throw new Error('unknown parent ' + parentId);
      if (parent.deleted) return { nodeId: null, node: null, unresolved: true, reason: 'deleted-parent', strategy: 'unresolved', moved: 0, movedIds: [], maxDisp: 0, totalDisp: 0, growth: 0, conflicts: 0 };
      this.recompute();
      if (this.solver === 'repair') return this._addChildForest(parent, data);
      const ctx = { base: this._snapshot(), baseB: this.bounds() };
      const node = this._newNode(parentId, data);
      parent.children.push(node.id);
      node.dx = 0; node.level = 1;
      this.recompute();
      const res = this._choosePlacement(node, parent, ctx);
      const report = this._report(ctx, node, res.strategy, res.pen);
      return Object.assign(report, { node });
    }

    /** opts.reflow: 고정 수정이 충돌로 실패하면 repair 솔버로 영향받는 문장(수정한 문장 포함)만 최소 이동해 다시 시도한다. 그래도 안 되면 전부 rollback. */
    editNode(id, data, opts) {
      const n = this.nodes.get(id);
      if (!n) throw new Error('unknown node ' + id);
      if (this.solver === 'repair') {
        const r = this._editFrozen(n, data);
        if (!r.editConflict || !(opts && opts.reflow) || (r.reason !== 'collision' && r.reason !== 'height-changed')) return r;
        return this._editReflow(n, data, r.reason);
      }
      this.recompute();
      const ctx = { base: this._snapshot(), baseB: this.bounds() };
      if (data.text !== undefined) n.text = data.text;
      if (data.name !== undefined) n.name = data.name;
      this._layoutText(n);
      this.recompute();
      let strategy = 'none';
      if (this.findConflicts().length) {
        // 편집된 노드 자신은 고정하는 것이 이상적이지만, 그래도 안 풀리면 조상 쪽을 pivot 으로 삼아 편집 노드도 움직일 수 있게 한다.
        const start = this._saveState();
        let best = null;
        const pivots = [];
        for (let a = n; a && pivots.length < 4; a = a.parentId ? this.nodes.get(a.parentId) : null) pivots.push(a);
        for (const pv of pivots) {
          this._restoreState(start); this.recompute();
          const res = this._bestResolution(pv, ctx, 0);
          if (res && (!best || res.cost < best.cost)) best = Object.assign(res, { pivot: pv });
          if (best && pv === n) break;
        }
        this._restoreState(best ? best.state : start);
        this.recompute();
        strategy = best ? 'push:' + best.strategy + (best.pivot === n ? '' : '(ancestor)') : 'unresolved';
        if (!best) { this._globalRelayout(); strategy = this.findConflicts().length ? 'unresolved' : 'relayout'; }
      }
      return Object.assign(this._report(ctx, null, strategy, 0), { node: n });
    }

    activeChildren(n) { return n.children.map((cid) => this.nodes.get(cid)).filter((c) => !c.deleted); }

    /**
     * 관리자 수정 (repair 모드): geometry frozen. 노드 위치(dx/level)는 그대로 두고 text 만 바꾼다.
     * 새 box 가 현재 위치에서 hard constraint 를 어기거나, child record(deleted 포함)가 있는데 h 가 바뀌면(자식/흔적 y 가 움직임) 전체를 rollback 하고
     * { unresolved: true, editConflict: true, reason } 을 돌려준다. solver / push / globalRelayout 은 실행하지 않는다.
     */
    _editFrozen(n, data) {
      const FIELDS = ['text', 'name', 'lines', 'w', 'h', 'fontWeight', 'top'];
      const fail = (reason) => Object.assign(this._frozenResult(n, true), { reason });
      if (n.deleted) return fail('deleted');
      if (n.parentId === null) return fail('seed');          // SEED(이름)는 문장 편집 대상이 아니다
      this.recompute();
      const keyOf = (c) => c.type === 'box' ? 'b:' + [c.a.id, c.b.id].sort().join('|') : 'r:' + c.c.id + '|' + c.b.id;
      const before = new Set(this.findConflicts().map(keyOf));   // 수정 전부터 있던 충돌(있다면)은 이번 수정의 책임이 아니다
      const saved = {}; for (const k of FIELDS) saved[k] = n[k];
      const rollback = (reason) => { for (const k of FIELDS) n[k] = saved[k]; this.recompute(); return fail(reason); };
      if (data.text !== undefined) n.text = data.text;
      if (data.name !== undefined) n.name = data.name;
      this._layoutText(n);
      // 줄 수가 바뀌어 h 가 달라지면 하위 문장(삭제된 문장의 흔적 포함)의 y 가 함께 움직인다. 막지 않고, 움직인 뒤에 새 충돌(박스 겹침 / 가지 관통)이 생기는지 검사한다.
      // 새 충돌이 하나라도 있으면 전부 rollback 한다 (기존 문장 / 연결 / 위치는 그대로).
      this.recompute();
      for (const c of this.findConflicts()) if (!before.has(keyOf(c))) return rollback(n.h !== saved.h && n.children.length ? 'height-changed' : 'collision');
      return this._frozenResult(n, false);
    }

    /**
     * 수정 reflow: 새 text 를 적용한 상태에서 충돌에 걸린 문장(수정한 문장 · 이웃 · 하위)만 2D displacement repair 로 최소 이동한다 (새 node 없는 solve).
     * SEED 는 움직이지 않고 같은 TREE 안에서만 움직인다. 실패(시간 초과 포함)하면 text 와 좌표 전부 rollback.
     */
    _editReflow(n, data, frozenReason) {
      const FIELDS = ['text', 'name', 'lines', 'w', 'h', 'fontWeight', 'top'];
      this.recompute();
      const S0 = this._snapshot(), baseB = this.bounds(), branchSum0 = this._branchSum(), homeRoot = this.rootOf(n.id);
      const saved = {}; for (const k of FIELDS) saved[k] = n[k];
      if (data.text !== undefined) n.text = data.text;
      if (data.name !== undefined) n.name = data.name;
      this._layoutText(n);
      this.recompute();
      const budget = this.cfg.INSERTION_TIME_BUDGET_MS;
      this._deadline = budget > 0 ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) + budget : 0;
      let res;
      try { res = Repair.solve(this, { node: null, parent: null, S0, baseB, branchSum0, homeRoot }); } finally { this._deadline = 0; }
      if (!res.ok) {
        for (const k of FIELDS) n[k] = saved[k];
        this.recompute();
        return Object.assign(this._frozenResult(n, true), { reason: res.timedOut ? 'time-budget' : 'reflow-failed', frozenReason });
      }
      this.recompute();
      const movedIds = [];
      for (const [id, [bx, by]] of S0) { const m = this.nodes.get(id); if (m && id !== n.id && Math.hypot(m.x - bx, m.y - by) > 0.5) movedIds.push(id); }
      return Object.assign(this._frozenResult(n, false), { strategy: 'edit:reflow:' + res.stage, stage: res.stage, reflowed: true, moved: movedIds.length, movedIds });
    }

    _frozenResult(n, conflict) {
      return { nodeId: n.id, node: n, unresolved: conflict, editConflict: conflict, strategy: conflict ? 'edit-conflict' : 'edit:frozen', stage: null,
        moved: 0, movedIds: [], maxDisp: 0, totalDisp: 0, growth: 0, conflicts: this.findConflicts().length };
    }

    /** 서브트리 삭제. 남은 노드는 움직이지 않는다 (압축 없음). SEED 가 하나뿐이면 삭제 불가. */
    deleteNode(id) {
      const n = this.nodes.get(id);
      if (!n) return null;
      if (this.protectedIds && this.protectedIds.has(id)) return { ok: false, reason: 'intro', removed: [] };   // (구) 삭제 불가 id 등록 — 지금은 쓰지 않는다 (잠금: n.locked)
      if (n.locked && !n.deleted) return { ok: false, reason: 'locked', removed: [] };   // 잠긴 문장은 삭제할 수 없다 (잠금 해제 후 삭제)
      if (this.solver === 'repair') {
        // 관리자 삭제: soft delete. SEED / active child 가 있는 node / 이미 삭제된 node 는 거절. 좌표는 건드리지 않는다(solver 없음).
        if (n.deleted) return { ok: false, reason: 'already-deleted', removed: [] };
        if (n.parentId === null) return { ok: false, reason: 'seed', removed: [] };
        if (this.activeChildren(n).length) return { ok: false, reason: 'has-children', removed: [] };
        n.deleted = true;
        this.recompute();
        return { ok: true, removed: [id], softDeleted: true, conflicts: this.findConflicts().length };
      }
      if (n.parentId === null && this.roots.length <= 1) return null;
      const removed = [];
      const collect = (x) => { removed.push(x.id); for (const cid of x.children) collect(this.nodes.get(cid)); };
      collect(n);
      if (n.parentId === null) this.roots = this.roots.filter((r) => r !== id);
      else { const p = this.nodes.get(n.parentId); p.children = p.children.filter((c) => c !== id); }
      for (const rid of removed) this.nodes.delete(rid);
      this.recompute();
      return { removed, conflicts: this.findConflicts().length };
    }

    // ── 직렬화 ────────────────────────────────────────────────
    toJSON() {
      this.recompute();
      return {
        version: 1, nextId: this._nextId, nextSeq: this._nextSeq, roots: this.roots.slice(),
        nodes: this.order.map((n) => { const o = { id: n.id, parentId: n.parentId, text: n.text, name: n.name, dx: n.dx, level: n.level, seq: n.seq, deleted: n.deleted, locked: n.locked === true }; if (n.authorType) o.authorType = n.authorType; return o; }),
      };
    }

    static fromJSON(json, opts = {}) {
      const t = new PlantTree(Object.assign({}, opts, { seed: false, seeds: undefined }));
      t._nextId = json.nextId; t._nextSeq = json.nextSeq;
      for (const d of json.nodes) {
        const n = t._newNode(d.parentId, d);
        t.nodes.delete(n.id); n.id = d.id; n.dx = d.dx; n.level = d.level; n.seq = d.seq; n.deleted = d.deleted === true; n.locked = d.locked === true;
        n.authorType = d.authorType === 'admin' || d.authorType === 'participant' ? d.authorType : undefined;
        t.nodes.set(n.id, n);
        if (d.parentId) t.nodes.get(d.parentId).children.push(n.id);
      }
      t._nextId = json.nextId; t._nextSeq = json.nextSeq;
      t.roots = json.roots.slice();
      t.recompute();
      return t;
    }
  }

  PlantTree.defaultSolver = null; // 테스트/벤치에서 기본 solver 를 바꿀 때 사용 ('legacy' | 'repair')

  return { PlantTree, wrapText, fitText, makeApproxMeasure, splitForced, plainText, breakLines };
});
