(function () {
  'use strict';
  const CFG = window.PlantTreeConfig;
  const { PlantTree } = window.PlantTreeLayout, Viewport = window.PlantTreeViewport, Seeds = window.PlantTreeSeeds, SeedDrawer = window.PlantTreeSeedDrawer;
  const $ = (s) => document.querySelector(s);
  const svg = $('#tree'), viewport = $('#viewport'), dlg = $('#editor');

  // ── 노드 크기 모드: ?nodeSize=fixed | measured (기본 measured) ──
  const qp = new URLSearchParams(location.search).get('nodeSize');
  const NODE_MODE = qp === 'fixed' || qp === 'measured' ? qp : 'measured';
  const qs = new URLSearchParams(location.search).get('solver');
  const SOLVER = qs === 'legacy' || qs === 'repair' ? qs : CFG.INSERT_SOLVER;   // legacy 는 benchmark/debug 비교용
  // 문장 node 글꼴: ?font=myungjo | sans (비교용). 측정(canvas)과 렌더링(SVG)이 같은 stack 을 쓴다.
  const qf = new URLSearchParams(location.search).get('font');
  const NODE_FONT = CFG.NODE_FONT_STACKS[qf] ? qf : CFG.NODE_FONT, NODE_FONT_FAMILY = CFG.NODE_FONT_STACKS[NODE_FONT];
  const STORAGE_KEY = CFG.STORAGE_KEY + ':' + NODE_MODE + (SOLVER === 'legacy' ? ':legacy' : '') + (NODE_FONT === 'sans' ? '' : ':' + NODE_FONT); // 좌표가 다르므로 저장소를 분리 (기존 sans 트리 키는 그대로)
  { const other = NODE_MODE === 'fixed' ? 'measured' : 'fixed', a = $('#mode-link'), fo = NODE_FONT === 'sans' ? 'myungjo' : 'sans', q = (m, s, f) => `?nodeSize=${m}&solver=${s}&font=${f}`;
    a.href = q(other, SOLVER, NODE_FONT); a.textContent = `현재: ${NODE_MODE} → ${other} 모드로 전환`;
    const o2 = SOLVER === 'legacy' ? 'repair' : 'legacy', b = $('#solver-link');
    b.href = q(NODE_MODE, o2, NODE_FONT); b.textContent = `solver: ${SOLVER} → ${o2} (비교용)`;
    const c = $('#font-link'); c.href = q(NODE_MODE, SOLVER, fo); c.textContent = `문장 글꼴: ${NODE_FONT} → ${fo} (비교용)`; }

  // ── 타이포그래피: config.js 가 유일한 원본. 측정(canvas)과 렌더링(SVG)이 같은 값을 쓴다 ──
  document.documentElement.style.setProperty('--font', CFG.FONT_FAMILY);
  $('#logo').textContent = CFG.SITE_TITLE;   // 브라우저 상단 로고 = 출력물 제목 (같은 config 값)
  svg.style.fontFamily = NODE_FONT_FAMILY;   // 문장 node 글꼴 (UI/로고는 --font)
  svg.style.fontSize = CFG.FONT_SIZE + 'px';

  document.documentElement.style.setProperty('--drawer-w', CFG.SEED_DRAWER_WIDTH + 'px');
  svg.style.setProperty('--branch-w', CFG.BRANCH_STROKE_WIDTH);
  svg.style.setProperty('--ground-w', CFG.GROUND_STROKE_WIDTH);

  const ctx = document.createElement('canvas').getContext('2d');
  const widthCache = new Map();
  const measure = (s, weight) => {
    const wt = weight || CFG.FONT_WEIGHT, key = wt + '|' + s;
    let w = widthCache.get(key);
    if (w === undefined) {
      ctx.font = `${wt} ${CFG.FONT_SIZE}px ${NODE_FONT_FAMILY}`;   // 렌더링(svg.style.fontFamily)과 같은 stack
      w = ctx.measureText(s).width;
      widthCache.set(key, w);
    }
    return w;
  };
  const newTree = () => new PlantTree({ measure, nodeMode: NODE_MODE, solver: SOLVER, seeds: Seeds.SEEDS });   // SEED 4개 (id/name 은 src/seeds.js)

  // ── 상태 ──────────────────────────────────────────────────────
  let tree = newTree();   // 서버/localStorage 에서 불러오기 전까지의 임시 값 (boot() 가 교체한다)
  let targetId = tree.roots[0];
  let lastReport = null, movedIds = new Set(), freshIds = new Set(), lastAdded = [];
  let prevCanvas = null, frameState = null;   // frameState: camera(ox/폭/높이) — 초기화/불러오기에서만 null 로 리셋(= 다시 framing)

  // ── 저장 layer: 서버(SQLite) 우선, localStorage fallback (src/tree-repository.js). 비기본 변형(?nodeSize/solver/font)은 localStorage 만 쓴다 ──
  const isDefaultVariant = NODE_MODE === 'measured' && SOLVER === CFG.INSERT_SOLVER && NODE_FONT === CFG.NODE_FONT;
  const repo = window.PlantTreeRepository.createRepository({ storage: localStorage, storageKey: STORAGE_KEY, serverEnabled: isDefaultVariant, strictOffline: true });   // strictOffline: 서버가 확인한 TREE 만 localStorage(cache)에 쓴다
  let booted = false, conflictPending = false;
  const parseTree = (json) => { try { return json ? PlantTree.fromJSON(json, { measure, nodeMode: NODE_MODE, solver: SOLVER }) : null; } catch (e) { return null; } };
  function save() {
    if (!booted) return;
    repo.save(tree.toJSON()).then((st) => { if (st === 'conflict') onVersionConflict(); else if (st === 'offline') { unsavedLocal = true; setOffline(true); } });
  }
  /** 다른 화면(admin 등)이 먼저 저장했다. stale 상태는 서버를 덮어쓰지 않고, 최신 TREE 로 다시 불러온다. 입력창이 열려 있으면 닫힌 뒤에 한다. */
  function onVersionConflict() {
    if (dlg.open || drawer.isOpen()) { conflictPending = true; silentReload = false; return; }
    reloadFromServer();
  }
  async function reloadFromServer(silent) {
    conflictPending = false;
    const latest = parseTree(await repo.resync());
    if (!latest) return;
    cancelAnim(); tree = latest; targetId = tree.roots[0]; lastAdded = []; prevCanvas = null;
    movedIds = new Set(); freshIds = new Set(); lastReport = null;
    render();
    if (!silent) notice.show('다른 화면에서 TREE 가 먼저 변경되어 최신 상태를 불러왔습니다.');
  }
  dlg.addEventListener('close', () => { if (conflictPending) reloadFromServer(silentReload); });

  // ── 서버 연결 감시 / 장애 시 read-only (participant). 서버 모드(기본 변형)에서만 동작한다 ──
  //  장애 판단: GET /api/tree 가 연결 실패 / timeout / 5xx·비정상 응답, 또는 저장 PUT 이 같은 사유로 실패.
  //  장애 중: 마지막 TREE 읽기 / scroll / SEED drawer 는 그대로, 새 문장 작성·저장·삭제만 차단 (입력창이 열려 있으면 내용 유지 + 저장 버튼만 비활성).
  let offline = false, unsavedLocal = false, silentReload = false;
  const statusEl = $('#server-status'); { const t = document.createElement('span'); t.className = 'server-status-text'; t.textContent = CFG.UI_TEXT.SERVER_DOWN; statusEl.appendChild(t); }   // 내부 text 만 CSS animation 으로 이동
  function applyConnectionUI() {
    statusEl.hidden = !offline;
    $('#ed-save').disabled = offline;
    const n = tree.nodes.get(editing);
    $('#ed-delete').disabled = offline || !(n && n.parentId);
  }
  function setOffline(v) { if (offline === v) return; offline = v; applyConnectionUI(); }
  /** 문장 작성을 시작/저장하기 직전의 연결 확인. 실패하면 false (장애 상태로 전환). */
  async function ensureOnline() {
    if (!isDefaultVariant) return true;
    if (offline) return false;
    const c = await repo.check(CFG.CONNECTION.CHECK_TIMEOUT_MS);
    if (!c.online) { setOffline(true); return false; }
    return true;
  }
  /** 복구: 서버 최신 TREE 를 state replace 로 반영(reload 없음)하고 status 를 숨긴다. version 이 같고 미저장 변경도 없으면 TREE 는 건드리지 않는다. */
  async function recover(serverVersion) {
    if (repo.version !== serverVersion || unsavedLocal) {
      if (dlg.open) { conflictPending = true; silentReload = true; }   // 입력 중이면 TREE 를 바꾸지 않는다: 저장 시 기존 409 규칙이 적용되고, 창이 닫힌 뒤 최신 TREE 로 갱신
      else { await reloadFromServer(true); if (repo.version !== serverVersion) return; }
      unsavedLocal = false;
    }
    setOffline(false);
  }
  async function monitor() {
    try {
      const c = await repo.check(CFG.CONNECTION.CHECK_TIMEOUT_MS);
      if (c.online) { if (offline) await recover(c.version); } else setOffline(true);
    } catch (e) { /* 다음 tick 에서 재시도 */ }
    setTimeout(monitor, CFG.CONNECTION.CHECK_INTERVAL_MS);
  }

  // ── SEED 별도 렌더 경로 ───────────────────────────────────────
  // 일반 문장 노드와 완전히 분리되어 있다. 아이콘을 바꾸려면 seedIcon() 만 교체하면 된다.
  // 좌표는 아이콘 "아래 중앙"이 (0,0), 위쪽이 -y (SVG 화면 좌표). size = 아이콘 높이.
  // 아이콘 path 는 src/seed-icon.js (assets/icons/seed.svg 와 같은 도형). S = 아이콘 높이, 폭은 비율대로. 아래 중앙이 (0,0).
  const SeedIcon = window.PlantTreeSeedIcon, seedIconW = (S) => (S * SeedIcon.WIDTH) / SeedIcon.HEIGHT;
  const seedIcon = (S) => `<path class="seed-icon" transform="translate(${-seedIconW(S) / 2},${-S}) scale(${S / SeedIcon.HEIGHT})" d="${SeedIcon.PATH}"/>`;
  const seedHasIcon = () => CFG.SEED_DISPLAY !== 'text';
  const seedHasText = () => CFG.SEED_DISPLAY !== 'icon';
  /** SEED 시각 기하 (data y, 위쪽이 +): 공통 분기점 → 가로선 → 아이콘. 모든 SEED 는 y=0 이다. */
  function seedGeom(root) {
    const fork = root.y + CFG.BRANCH_ORIGIN_OFFSET, ground = fork - CFG.TRUNK_ABOVE_GROUND;
    const iconTop = ground - CFG.SEED_ICON_GAP, iconBottom = seedHasIcon() ? iconTop - CFG.SEED_ICON_SIZE : iconTop;
    const labelBottom = seedHasText() ? iconBottom - CFG.SEED_LABEL_GAP - CFG.LINE_HEIGHT : iconBottom;
    return { fork, ground, iconTop, iconBottom, bottom: labelBottom };
  }
  function seedSvg(n, g, X, Y, cls) {
    const S = CFG.SEED_ICON_SIZE, bottomY = Y(g.iconBottom);
    let s = `<g class="${cls}" data-id="${n.id}" transform="translate(${X(n.x)},${bottomY})">`;
    const hitW = Math.max(seedHasIcon() ? seedIconW(S) : 0, seedHasText() ? n.w : 0), hitH = Y(g.bottom) - Y(g.iconTop) + 0;
    s += `<rect class="hit" x="${-hitW / 2}" y="${Y(g.iconTop) - bottomY}" width="${hitW}" height="${hitH}"/>`;
    if (seedHasIcon()) s += seedIcon(S);
    if (seedHasText()) s += `<text class="t seed-name" font-weight="${n.fontWeight}" x="0" y="${CFG.SEED_LABEL_GAP + CFG.LINE_HEIGHT / 2}">${esc(n.lines.join(' '))}</text>`;
    return s + '</g>';
  }
  /**
   * SEED 의 direct child 가지는 "공통 분기점(fork)" 에서 시작하는 곡선으로 그린다 (표현 전용, 충돌 판정용 곡선은 그대로).
   * 그린 곡선이 (충돌 판정에 쓰이는 곡선과 달라서) 보이는 어떤 박스를 관통하게 되면 false —
   * 이 경우 원래(충돌 판정과 같은) 곡선에 fork 에서 올라오는 수직 구간만 덧붙이는 방식으로 되돌린다 → 화면상 새 관통이 생기지 않는다.
   * 항상 "최종(S1) 좌표" 로 판정하므로 애니메이션 중에도 결과가 바뀌지 않는다.
   */
  function rootChildClear(n, root, geo) {
    const k = CFG.BRANCH_CURVE_K, x0 = root.x, y0 = geo.fork, dy = n.y - y0;
    const p = [[x0, y0], [x0, y0 + dy * k], [n.x, n.y - dy * k], [n.x, n.y]];
    const S = CFG.BRANCH_SAMPLES, pts = []; let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < S; i++) {
      const t = i / S, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      const x = a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], y = a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1];
      pts.push({ x, y }); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const fake = { bbox: { minX, maxX, minY, maxY }, samples: pts };
    return !tree.solid.some((b) => b !== n && b.id !== n.parentId && tree._branchHits(fake, b));
  }

  // ── 성장 애니메이션 (렌더링 전용) ──────────────────────────────
  // solver 가 이미 계산한 S0 → S1 만 보간한다. tree(도메인)는 addChild 직후부터 항상 최종(S1) 상태이고, 저장도 즉시 된다.
  // 새 layout 계산 / 좌표 변경 / 충돌 판정 변경 없음. 움직이지 않은 node 는 from == final 이라 전혀 움직이지 않는다.
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let anim = null;   // { t0, dur, from: Map(id → [x,y] S0), news: Set(id), clear: Map(id → bool), raf }
  const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  /** 3차 베지어 [p0..p3] 의 [0,g] 구간(de Casteljau). 끝점 = 곡선 위 t=g 지점 */
  function bezierPrefix(p, g) {
    const a = lerp2(p[0], p[1], g), b = lerp2(p[1], p[2], g), c = lerp2(p[2], p[3], g), d = lerp2(a, b, g), e = lerp2(b, c, g), f = lerp2(d, e, g);
    return [p[0], a, d, f];
  }
  const bezierOf = (s, e) => { const dy = e[1] - s[1], k = CFG.BRANCH_CURVE_K; return [s, [s[0], s[1] + dy * k], [e[0], e[1] - dy * k], e]; };
  function snapshotPositions() { tree.recompute(); return new Map(tree.order.map((n) => [n.id, [n.x, n.y]])); }
  function cancelAnim() { if (anim && anim.raf) cancelAnimationFrame(anim.raf); anim = null; }
  function startAnim(from, news) {
    const dur = CFG.ANIMATION_DURATION;
    if (!(dur > 0) || reduceMotion()) { render(); return; }
    anim = { t0: performance.now(), dur, from, news: new Set(news), clear: new Map(), raf: 0 };
    drawFrame(true);
    const step = () => {
      if (!anim) return;
      if (performance.now() - anim.t0 >= anim.dur) { cancelAnim(); render(); return; }   // 마지막은 정적(최종) 렌더 = 애니메이션 없을 때와 동일
      drawFrame(false); anim.raf = requestAnimationFrame(step);
    };
    anim.raf = requestAnimationFrame(step);
  }
  function drawFrame(withPanel) { draw(withPanel); }

  // ── 렌더링 ────────────────────────────────────────────────────
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render() { if (anim) { draw(false); return; } draw(true); }   // 애니메이션 중 다시 그리기 요청(선택 변경/resize)은 현재 프레임을 유지

  function draw(withPanel) {
    if (!anim) tree.recompute();
    const M = CFG.CANVAS_MARGIN, dbg = $('#dbg').checked;
    const b = tree.bounds();
    const geo = seedGeom(tree.nodes.get(tree.roots[0]));
    const below = Math.max(0, -geo.bottom) + 8;      // data y=0 아래(가로선/SEED 아이콘 영역)에 필요한 여백
    // camera: bounds 중심 recenter 없음. ox/width/height 는 필요할 때만 늘어난다 (src/viewport.js). 가로선 폭 = max(콘텐츠 폭, 화면 폭)
    const fr = Viewport.computeFrame(frameState, b, { viewW: viewport.clientWidth, M, below, seedX: meanRootX(), scrollLeft: viewport.scrollLeft });   // seedX 는 첫 framing(최초/초기화/불러오기)에서만 쓰인다: 모든 SEED 의 평균 x
    frameState = fr.state;
    const { ox, width, height } = fr;
    const X = (x) => x + ox, Y = (y) => height - M - below - y;    // data x → screen x, data y(up) → screen y(down)

    // 맨 뒤: 기준선 아래 dot 영역(순수 decoration, SVG pattern) → 기준선 → trunk/branch → SEED → 문장 text (그리는 순서 = z-order)
    // pattern 의 원점은 SEED x / 기준선 y 에 고정해서, 캔버스 크기가 바뀌어도 dot 이 TREE 에 대해 흔들리지 않는다.
    const gy = Y(geo.ground), dgx = CFG.GROUND_DOT_GAP_X, dgy = CFG.GROUND_DOT_GAP_Y;
    let out = `<defs><pattern id="groundDots" patternUnits="userSpaceOnUse" x="${X(tree.nodes.get(tree.roots[0]).x)}" y="${gy}" width="${dgx}" height="${dgy}">` +
      `<circle class="dot" cx="${dgx / 2}" cy="${dgy / 2}" r="${CFG.GROUND_DOT_RADIUS}" fill-opacity="${CFG.GROUND_DOT_OPACITY}"/></pattern></defs>` +
      `<rect id="groundArea" x="0" y="${gy + 0.5}" width="${width}" height="${Math.max(0, height - gy - 0.5)}" fill="url(#groundDots)"/>` +
      `<line id="ground" x1="0" x2="${width}" y1="${gy + 0.5}" y2="${gy + 0.5}"/>`;
    for (const rid of tree.roots) {                  // SEED → 단일 중앙 trunk → 공통 분기점
      const r = tree.nodes.get(rid), rg = seedGeom(r);
      out += `<line class="branch trunk" x1="${X(r.x)}" x2="${X(r.x)}" y1="${Y(rg.iconTop)}" y2="${Y(rg.fork)}"/>`;
    }
    // 현재 프레임의 node 위치 P(id) 와 branch 를 같이 계산한다 (parent 가 항상 먼저 나온다).
    //  - 기존 node: S0 → S1 보간 (이동 없으면 정지)   - 새 node: branch 곡선(최종 위치까지)의 성장 끝점을 따라 올라온다
    //  - branch 는 항상 "parent 의 현재 branch origin → child 의 현재 위치" 이므로 node 와 떨어지지 않는다
    const e = anim ? easeInOut(Math.min(1, (performance.now() - anim.t0) / anim.dur)) : 1;
    const P = new Map(), fresh = (id) => anim && anim.news.has(id);
    for (const n of tree.order) {
      if (!n.parentId) { P.set(n.id, [n.x, n.y]); continue; }
      const par = tree.nodes.get(n.parentId), pp = P.get(par.id), isRoot = !par.parentId;
      const fin = [n.x, n.y];
      let origin, bezStart, stub = false;
      if (isRoot) {
        const g0 = seedGeom(par); origin = [par.x, g0.fork];
        let clear = anim ? anim.clear.get(n.id) : undefined;
        if (clear === undefined) { clear = rootChildClear(n, par, g0); if (anim) anim.clear.set(n.id, clear); }
        stub = !clear; bezStart = clear ? origin : [par.x, par.top];
      } else bezStart = origin = [pp[0], pp[1] + par.h];
      let cur = fin, g = 1;
      if (fresh(n.id)) g = e;
      else if (anim && anim.from.has(n.id)) cur = lerp2(anim.from.get(n.id), fin, e);
      const full = bezierOf(bezStart, fresh(n.id) ? fin : cur);
      const seg = g < 1 ? bezierPrefix(full, g) : full;
      P.set(n.id, fresh(n.id) ? seg[3] : cur);
      if (n.deleted && !CFG.SHOW_DELETED_BRANCH) continue;
      const q = seg.map(([x, y]) => `${X(x)},${Y(y)}`);
      out += `<path class="branch${n.deleted ? ' deleted' : ''}" data-for="${n.id}" d="M${stub ? `${X(origin[0])},${Y(origin[1])} L` : ''}${q[0]} C${q[1]} ${q[2]} ${q[3]}"/>`;
    }
    const hl = $('#hl').checked;
    for (const n of tree.order) {
      if (n.deleted) continue;   // soft-deleted: text 는 렌더하지 않고(클릭/편집 불가), branch 는 위에서 SHOW_DELETED_BRANCH 로 따로 제어
      const cls = ['node', n.parentId ? '' : 'seed', n.id === targetId ? 'target' : '',
        hl && movedIds.has(n.id) ? 'moved' : '', hl && freshIds.has(n.id) ? 'fresh' : ''].filter(Boolean).join(' ');
      if (!n.parentId) { out += seedSvg(n, seedGeom(n), X, Y, cls); continue; }   // SEED 는 문장 노드와 다른 경로로 렌더
      // 박스(border/fill)는 그리지 않는다. 투명한 hit area 만 실측 박스 크기로 둔다. 이름(name)은 표시하지 않는다.
      const pos = P.get(n.id), op = fresh(n.id) ? Math.max(0, Math.min(1, (e - 0.25) / 0.75)) : 1;   // 새 문장: 가지가 자라는 동안 서서히 나타남
      let g = `<g class="${cls}" data-id="${n.id}"${op < 1 ? ` opacity="${op.toFixed(3)}"` : ''} transform="translate(${X(pos[0] - n.w / 2)},${Y(pos[1] + n.h)})">` +
        `<rect class="hit${dbg ? ' dbg' : ''}" width="${n.w}" height="${n.h}"/>`;
      n.lines.forEach((ln, i) => {
        g += `<text class="t" font-weight="${n.fontWeight}" x="${n.w / 2}" y="${CFG.NODE_PAD + CFG.LINE_HEIGHT * (i + 0.5)}">${esc(ln)}</text>`;
      });
      out += g + '</g>';
    }
    svg.setAttribute('width', width); svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.innerHTML = out;

    // 트리가 커져도 보던 위치(아래/SEED 기준)가 흔들리지 않도록 스크롤 보정
    if (prevCanvas) {   // 왼쪽/위쪽 확장 때문에 ox/height 가 늘어난 만큼만 보정 → screenX = worldX + ox - scrollLeft 불변
      viewport.scrollLeft += fr.dx;
      viewport.scrollTop += fr.dy;
    }
    prevCanvas = { ox, height, X, Y, frame: fr };
    if (withPanel) renderPanel(width, height);
    updateSeedHint();
  }

  // ── SEED 안내 문구 (UI overlay: #stage 위에 고정, SEED / TREE layout 과 무관) ──
  // 판단과 위치 모두 실제 화면 좌표(getBoundingClientRect)로 한다: 어느 SEED 아이콘이든 #viewport 안에 (일부라도) 보이면 하나만 표시하고,
  // Y 는 보이는 SEED 아이콘의 화면상 세로 중심에 맞춘다 (모든 SEED 는 같은 높이). 스크롤 / resize / 다시 그릴 때마다 갱신한다.
  const seedHint = $('#seed-hint');
  { const label = document.createElement('span'); label.className = 'hint-label'; label.textContent = CFG.UI_TEXT.SEED_HINT_LABEL;   // "hint." 만 굵게, 나머지는 보통 굵기
    seedHint.append(label, ' ' + CFG.UI_TEXT.SEED_HINT); }
  function updateSeedHint() {
    const vr = viewport.getBoundingClientRect(), sr = $('#stage').getBoundingClientRect();
    const visible = [...svg.querySelectorAll('.node.seed .seed-icon')].map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.right > vr.left && r.left < vr.right && r.bottom > vr.top && r.top < vr.bottom);
    seedHint.hidden = visible.length === 0;
    if (visible.length) seedHint.style.top = ((visible[0].top + visible[0].bottom) / 2 - sr.top) + 'px';
  }
  viewport.addEventListener('scroll', updateSeedHint, { passive: true });

  function renderPanel(width, height) {
    const t = tree.nodes.get(targetId);
    $('#rel-selected').textContent = t && t.parentId ? t.text : '(문장을 선택하세요)';
    $('#target-info').textContent = t ? '선택: ' + (t.text.length > 28 ? t.text.slice(0, 28) + '…' : t.text) : '선택 없음';
    const conflicts = tree.findConflicts().length;
    const r = lastReport;
    const lines = [];
    if (r) {
      lines.push(`전략        ${r.strategy}${r.stage ? ` (단계 ${r.stage}, 평가 ${r.evals}회, ${Math.round(r.ms)}ms)` : ''}`);
      if (r.unresolvedCount) lines.push(`⚠ unresolved ${r.unresolvedCount}건 — 배치 변경 없음(atomic)`);
      lines.push(`이동 노드   ${r.moved}개`);
      lines.push(`최대/총 이동 ${r.maxDisp}px / ${r.totalDisp}px`);
      lines.push(`캔버스 확장 ${r.growth}px`);
      const fl = (Array.isArray(r.forest) ? r.forest : (r.forest ? [r.forest] : [])).filter((f) => f.success);   // ForestSolver: unresolved 였던 insertion 에서만 실행된다
      if (fl.length) {
        const mx = Math.max(...fl.map((f) => f.maxShift)), tot = fl.reduce((a, f) => a + f.totalShift, 0);
        lines.push(`숲 repair ${fl.length}회 (최대 ${mx}px / 합계 ${tot}px, 폭 +${fl.reduce((a, f) => a + f.widthGrowth, 0)}px)`);
        const last = fl[fl.length - 1]; lines.push(`  마지막: ${last.option} ${Object.entries(last.shifts).map(([k, v]) => k.replace('seed-', '') + ' ' + (v > 0 ? '+' : '') + v).join(', ')}`);
      }
      if (r.batch) lines.push(`(배치 ${r.batch}회 합계)`);
    } else lines.push('아직 동작 없음');
    lines.push('');
    lines.push(`모드 ${NODE_MODE} · solver ${SOLVER}`);
    lines.push(`노드 ${tree.nodes.size}개 · 캔버스 ${width}×${height}`);
    lines.push(`겹침/가지관통 ${conflicts === 0 ? '<span class="ok">0 ✓</span>' : '<span class="bad">' + conflicts + ' ✗</span>'}`);
    $('#stats').innerHTML = lines.map((l) => (l.startsWith('겹침') ? l : esc(l).replace(/&lt;/g, '<'))).join('\n');
  }

  // ── 우상단 서버 indicator (placeholder) ───────────────────────────
  // 지금은 정적인 선형 sun. 나중에 renderServerIndicator({ usage: 0..1 }) 처럼 값을 넘겨 모양/채움을 바꾼다. (서버 API 연결 없음)
  function renderServerIndicator({ usage = null } = {}) {
    const C = 20, r = 7, r0 = 11.5, r1 = 17, sw = CFG.SERVER_ICON_STROKE;
    let rays = '';
    for (let k = 0; k < 8; k++) {
      const a = (Math.PI / 4) * k, c = Math.cos(a), s = Math.sin(a);
      rays += `<line x1="${(C + r0 * c).toFixed(2)}" y1="${(C + r0 * s).toFixed(2)}" x2="${(C + r1 * c).toFixed(2)}" y2="${(C + r1 * s).toFixed(2)}"/>`;
    }
    const fill = usage == null ? 'none' : 'currentColor', fo = usage == null ? 0 : Math.max(0, Math.min(1, usage));   // usage 가 있으면 원을 그 비율만큼 채움 (예시)
    $('#server-indicator').innerHTML = `<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round">` +
      `<circle cx="${C}" cy="${C}" r="${r}" fill="${fill}" fill-opacity="${fo}"/>${rays}</svg>`;
    $('#server-indicator').dataset.usage = usage == null ? '' : String(usage);
  }
  renderServerIndicator({ usage: null });

  window.addEventListener('resize', () => { render(); updateSeedHint(); });   // 가로선 폭 = 보이는 화면 폭

  /** 명시적인 사용자 동작(“SEED로 이동”)에서만 호출한다. 자동 호출 금지. */
  function scrollToSeed(seedId) {
    const s = tree.nodes.get(seedId || tree.roots[0]);
    if (!s || !prevCanvas) return;
    viewport.scrollLeft = Viewport.scrollToCenter(prevCanvas.frame, s.x, viewport.clientWidth);
    viewport.scrollTop = viewport.scrollHeight;
  }
  /** 최초 로드 / 초기화 / 불러오기에서 한 번만: 모든 SEED 의 중심을 화면 중앙에 둔다 (이후 insertion/resize/drawer 에서는 호출하지 않는다) */
  function frameInitial() {
    if (!prevCanvas) return;
    viewport.scrollLeft = Viewport.scrollToCenter(prevCanvas.frame, meanRootX(), viewport.clientWidth);
    viewport.scrollTop = viewport.scrollHeight;
  }
  function meanRootX() { return tree.roots.reduce((a, id) => a + tree.nodes.get(id).x, 0) / tree.roots.length; }

  // ── 동작 후 공통 처리 ─────────────────────────────────────────
  /** from: addChild 직전의 S0 좌표(Map). 주어지고 새 node 가 있을 때만 성장 애니메이션을 재생한다 (delete/edit/reset 등은 즉시 반영) */
  function commit(report, fresh, from, grown) {
    cancelAnim();
    lastReport = report;
    movedIds = new Set(report ? report.movedIds : []);
    freshIds = new Set(fresh || []);
    save();
    const g = grown || fresh;
    if (from && g && g.length) startAnim(from, g); else render();
  }

  // ── 문장 생성기 (테스트용) ────────────────────────────────────
  const SHORT = ['안녕', '비가 온다', '씨앗', '햇빛', '바람', '달빛', '뿌리', '새싹', '이슬', '봄'];
  const LONG = [
    '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.',
    '그 씨앗은 비를 기다리며 조용히 흙 속에서 자라나기 시작했어요.',
    'The quick brown fox jumps over the lazy dog while the sun slowly sets.',
    '긴문장은자동줄바꿈이되어야하고띄어쓰기가없어도글자단위로끊어져야합니다',
    '누군가 이 문장을 읽고 다음 문장을 이어 쓴다. 문장은 가지가 되고 가지는 숲이 된다.',
  ];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const lenMode = () => document.querySelector('input[name=len]:checked').value;
  function sample() {
    const m = lenMode();
    return m === 'short' ? pick(SHORT) : m === 'long' ? pick(LONG) : Math.random() < 0.5 ? pick(SHORT) : pick(LONG);
  }

  /** n개 연속 추가하고 결과를 합산한다. */
  function addMany(parentId, n) {
    const agg = { strategy: '', moved: 0, maxDisp: 0, totalDisp: 0, growth: 0, movedIds: [], batch: n };
    const ids = [];
    const strategies = [];
    cancelAnim(); const from = snapshotPositions();
    for (let i = 0; i < n; i++) {
      if (!tree.nodes.has(parentId)) break;
      const r = tree.addChild(parentId, { text: sample(), name: '' });
      if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; strategies.push('unresolved'); break; }   // atomic: 변경 없음
      ids.push(r.node.id); lastAdded.push(r.node.id);
      strategies.push(r.strategy);
      agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp);
      if (r.forest && r.forest.success) (agg.forest = agg.forest || []).push(r.forest);
      agg.totalDisp += r.totalDisp; agg.growth += r.growth; agg.stage = r.stage; agg.evals = (agg.evals || 0) + (r.evals || 0); agg.ms = (agg.ms || 0) + (r.ms || 0);
      r.movedIds.forEach((id) => { if (!agg.movedIds.includes(id)) agg.movedIds.push(id); });
    }
    agg.strategy = [...new Set(strategies)].join(', ');
    if (n === 1) agg.batch = 0;
    commit(agg, ids, from);
  }

  function pickMiddleNode() {
    const inner = tree.solid.filter((n) => n.parentId && n.children.length);
    return inner.length ? pick(inner) : pick(tree.solid.filter((n) => n.parentId)) || tree.solid[0];
  }
  function pickTightNode() {
    const slot = CFG.NODE_WIDTH + CFG.BOX_CLEARANCE; // 근접도 판정용 대략 값
    let best = [], score = -1;
    for (const n of tree.solid) {
      let c = 0;
      for (const o of tree.solid) if (o !== n && Math.abs(o.x - n.x) < 2.2 * slot && o.y >= n.y - 20 && o.y < n.top + 200) c++;
      if (c > score) { score = c; best = [n]; } else if (c === score) best.push(n);
    }
    return pick(best);
  }

  function demoDense() {
    tree = newTree();
    lastAdded = [];
    const seedId = tree.roots[0];
    const mk = (pid, text) => tree.addChild(pid, { text, name: '' }).node;
    const l1 = ['잎', '비가 온다', '바람'].map((t) => mk(seedId, t));
    const l2 = [];
    for (const p of l1) for (const t of ['이슬', '새싹 하나가 올라온다']) l2.push(mk(p.id, t));
    for (const p of l2) mk(p.id, '봄');
    const mid = l2[2];
    targetId = mid.id;
    lastReport = null;
    commit(null, []);
    return mid;
  }

  // ── 편집 모달 ────────────────────────────────────────────────
  let editing = null;
  function openEditor(id) {
    const n = tree.nodes.get(id); if (!n) return;
    editing = id; targetId = id; render();
    $('#ed-title').textContent = n.parentId ? '문장' : 'SEED';
    $('#ed-ctx').textContent = n.text;
    dlg.querySelector('input[name=mode][value=add]').checked = true;
    $('#ed-text').value = ''; $('#ed-name').value = '';
    $('#ed-delete').hidden = !CFG.SHOW_DELETE_BUTTON;
    $('#ed-delete').disabled = !n.parentId;
    $('#ed-delete').title = $('#ed-delete').disabled ? 'SEED 는 삭제할 수 없습니다' : '';
    applyConnectionUI();
    dlg.showModal(); $('#ed-text').focus();
  }
  dlg.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => {
    const n = tree.nodes.get(editing); if (!n) return;
    const edit = r.value === 'edit' && r.checked;
    if (!r.checked) return;
    $('#ed-text').value = edit ? n.text : ''; $('#ed-name').value = edit ? n.name : '';
  }));
  // ── 출력 미리보기 popup (개발/검토용) ──
  //  · 미리보기를 열어도 아무것도 저장하지 않는다. [PNG + 기록 저장] 을 눌러야 exports/prints/ 에 PNG + JSON 이 한 쌍으로 저장된다.
  //  · 출력 영역(#print-sheet) 과 개발 UI(debug / 버튼 / 알림) 는 분리돼 있고, PNG 는 printData 만으로 canvas 에 직접 그린다.
  const pv = $('#print-preview'), Related = window.PlantTreeRelated, Print = window.PlantTreePrint, PrintRender = window.PlantTreePrintRender;
  const pvNotice = window.PlantTreeNotice.createNotice({ els: { root: pv.querySelector('.notice'), message: pv.querySelector('.notice-message'), ok: pv.querySelector('.notice-ok') }, okText: CFG.UI_TEXT.OK });
  pv.addEventListener('cancel', (e) => { if (pvNotice.isOpen()) { e.preventDefault(); pvNotice.close(); } });   // ESC: 알림이 떠 있으면 알림만 닫는다
  let lastPrint = null, savingPrint = false;
  { const root = document.documentElement.style, P = CFG.PRINT;   // 출력 임시값은 config PRINT 한 곳 → CSS 변수
    root.setProperty('--print-width-mm', P.PAPER_WIDTH_MM); root.setProperty('--print-padding-x-mm', P.PADDING_X_MM); root.setProperty('--print-padding-y-mm', P.PADDING_Y_MM);
    root.setProperty('--print-title-size-mm', P.TITLE_SIZE_MM); root.setProperty('--print-title-weight', P.TITLE_WEIGHT); root.setProperty('--print-title-line-height', P.TITLE_LINE_HEIGHT);
    root.setProperty('--print-body-size-mm', P.BODY_SIZE_MM); root.setProperty('--print-body-line-height', P.BODY_LINE_HEIGHT);
    root.setProperty('--print-image-max-height-mm', P.IMAGE_MAX_HEIGHT_MM); root.setProperty('--print-gap-title-image-mm', P.GAP_TITLE_IMAGE_MM);
    root.setProperty('--print-gap-image-body-mm', P.GAP_IMAGE_BODY_MM); root.setProperty('--print-gap-sentence-mm', P.GAP_SENTENCE_MM);
    root.setProperty('--print-gap-body-attribution-mm', P.GAP_BODY_ATTRIBUTION_MM); root.setProperty('--print-attribution-size-mm', P.ATTRIBUTION_SIZE_MM);
    root.setProperty('--print-attribution-line-height', P.ATTRIBUTION_LINE_HEIGHT); root.setProperty('--print-attribution-color', P.ATTRIBUTION_COLOR);
    $('#print-sheet').style.fontFamily = NODE_FONT_FAMILY; }

  $('#ed-preview').onclick = () => {
    const text = $('#ed-text').value.trim(), name = $('#ed-name').value.trim();
    if (!text) { $('#ed-text').focus(); return; }
    const rel = Related.findDiverseRelated({ tree, selectedNodeId: editing, newSentence: text, count: CFG.RELATED_OUTPUT_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY });
    const sel = tree.nodes.get(editing);
    const out = Related.composeOutput({ relatedSentences: rel, relatedCount: CFG.RELATED_OUTPUT_COUNT, corpus: Related.corpusOf(tree), plant: Related.plantOf(tree, editing, Seeds.byId),   // plant = selected 문장의 home SEED (image 경로는 SEED metadata)
      selectedSentence: { id: editing, text: sel.parentId ? sel.text : '', name: sel.name }, newSentence: { text, name }, context: CFG.CONTEXT });
    const printData = Print.buildPrintData(out, CFG.SITE_TITLE), debugData = Print.buildDebugData(out);
    lastPrint = { printData, record: Print.buildArchiveRecord({ out, title: CFG.SITE_TITLE, paperWidthMm: CFG.PRINT.PAPER_WIDTH_MM, archiveImageWidthPx: CFG.ARCHIVE_IMAGE_WIDTH_PX }) };
    // 출력 영역: printData 만 사용
    $('#ps-title').textContent = printData.title;
    const body = $('#ps-body'); body.textContent = '';
    for (const t of printData.sentences) { const p = document.createElement('p'); p.textContent = t; body.appendChild(p); }
    const pimg = $('#ps-plant');
    pimg.onerror = () => { pimg.hidden = true; };
    if (printData.plant && printData.plant.image) { pimg.src = printData.plant.image; pimg.alt = printData.plant.name; pimg.hidden = false; } else { pimg.removeAttribute('src'); pimg.hidden = true; }
    const attr = $('#ps-attr'); attr.textContent = printData.attributionText; attr.hidden = !printData.attributionText;   // 이름이 없으면 영역 자체를 숨긴다
    // 개발 UI: debugData + related 출처
    const o = debugData.ordering;
    $('#pv-debug').textContent = (out.plant ? 'plant: ' + out.plant.name + ' (' + out.plant.seedId + ')\n\n' : '') + out.debug.map((d, i) => (i + 1) + '. [' + d.role + (d.seedName ? ' / ' + d.seedName : '') + (d.score != null ? ' / related score ' + d.score : '') + (d.diversity ? ' · sim↔prev ' + d.diversity.maxSimilarity + ' → penalty ' + d.diversity.penalty + (d.diversity.nearDuplicate ? ' · near-dup ' + d.diversity.nearDuplicate.similarity + '↔' + d.diversity.nearDuplicate.to + ' −' + d.diversity.nearDuplicatePenalty : '') + ' → adjusted ' + d.diversity.adjusted : '') + ']').join('\n')
      + '\n\n' + debugData.transitions.map((t) => t.from + ' → ' + t.to + ' : ' + t.connectionScore + '  (semantic ' + t.semanticScore
        + (t.questionBonus ? ' +question ' + t.questionBonus : '') + (t.contrastBonus ? ' +contrast ' + t.contrastBonus : '') + (t.causeBonus ? ' +cause ' + t.causeBonus : '')
        + (t.consequenceBonus ? ' +consequence ' + t.consequenceBonus : '') + (t.expansionBonus ? ' +expansion ' + t.expansionBonus : '')
        + (t.perspectiveShiftBonus ? ' +shift ' + t.perspectiveShiftBonus + ' ' + t.shift : '') + (t.redundancyPenalty ? ' −redundancy ' + t.redundancyPenalty : '') + ')').join('\n') + '\nsequenceScore ' + o.score + ' (' + o.permutations + '개 평가 / selected→new 만족 ' + o.validPermutations + '개, ' + o.ms.toFixed(1) + 'ms)';
    $('#pv-debug').style.whiteSpace = 'pre-wrap';
    $('#pv-status').textContent = '';
    pv.showModal();
  };

  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image load failed')); im.src = src; });
  const blobToBase64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
  $('#pv-save').onclick = async () => {
    if (!lastPrint || savingPrint) return;
    savingPrint = true; $('#pv-save').disabled = true; $('#pv-status').textContent = '';
    try {   // 저장 과정은 tree / composition 데이터를 읽기만 한다 → 실패해도 TREE state 는 그대로
      const pd = lastPrint.printData;
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const imgEl = pd.plant && pd.plant.image ? await loadImage(pd.plant.image).catch(() => null) : null;
      const mctx = document.createElement('canvas').getContext('2d');
      const layout = PrintRender.layoutPrint(pd, { print: CFG.PRINT, widthPx: CFG.ARCHIVE_IMAGE_WIDTH_PX, fontFamily: NODE_FONT_FAMILY,
        measure: (t, f) => { mctx.font = f; return mctx.measureText(t).width; }, image: imgEl && { width: imgEl.naturalWidth, height: imgEl.naturalHeight } });
      const canvas = PrintRender.renderToCanvas(document.createElement('canvas'), layout, imgEl);
      const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
      const r = await Print.savePrintArchive({ fetchImpl: (u, o) => fetch(u, o), pngBase64: await blobToBase64(blob), metadata: Object.assign({}, lastPrint.record, { createdAt: new Date().toISOString() }) });
      if (!r.ok) throw new Error(r.error);
      $('#pv-status').textContent = CFG.UI_TEXT.SAVE_PRINT_OK + ': exports/prints/' + r.png + ' (+ .json) · ' + layout.width + '×' + layout.height + 'px';
    } catch (e) { pvNotice.show(CFG.UI_TEXT.SAVE_PRINT_FAILED); }
    finally { savingPrint = false; $('#pv-save').disabled = false; }
  };
  $('#pv-close').onclick = () => pv.close();   // ESC 로도 닫힌다 (native dialog)
  $('#ed-cancel').onclick = () => dlg.close();
  $('#ed-save').onclick = saveEditor;
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEditor(); } });
  let saving = false;
  async function saveEditor() {
    if (offline || saving) return;
    saving = true;
    try { if (!(await ensureOnline())) return; } finally { saving = false; }   // 실패하면 창/입력 유지, 저장만 막힘
    const text = $('#ed-text').value.trim(), name = $('#ed-name').value.trim();
    if (!text) { $('#ed-text').focus(); return; }
    const mode = dlg.querySelector('input[name=mode]:checked').value;
    dlg.close();
    if (mode === 'edit') {
      const r = tree.editNode(editing, { text, name });
      if (r.editConflict) { alert('수정된 문장이 현재 공간에 들어가지 않아 저장할 수 없습니다. 기존 문장과 배치는 그대로입니다. (edit-conflict: ' + r.reason + ')'); return; }
      commit(r, []);
    }
    else {
      cancelAnim(); const from = snapshotPositions();
      const r = tree.addChild(editing, { text, name });
      if (r.unresolved) { notice.show(CFG.UI_TEXT.NO_SPACE); lastReport = Object.assign({}, r, { unresolvedCount: 1 }); renderPanel(+svg.getAttribute('width'), +svg.getAttribute('height')); return; }
      lastAdded.push(r.node.id); commit(r, [r.node.id], from);
    }
  }
  $('#ed-delete').onclick = () => {
    const n = tree.nodes.get(editing); if (!n) return;
    const count = (function c(x) { return 1 + x.children.reduce((s, id) => s + c(tree.nodes.get(id)), 0); })(n);
    if (tree.solver !== 'repair' && count > 1 && !confirm(`이 노드와 하위 ${count - 1}개 노드가 함께 삭제됩니다. 계속할까요?`)) return;
    dlg.close();
    deleteNode(editing);
  };
  function deleteNode(id) {
    const n = tree.nodes.get(id); if (!n) return;
    const parentId = n.parentId;
    const res = tree.deleteNode(id);
    if (!res || res.ok === false) { alert(res && res.reason === 'has-children' ? '하위 문장이 있는 노드는 삭제할 수 없습니다.' : res && res.reason === 'seed' ? 'SEED 는 삭제할 수 없습니다.' : '삭제할 수 없습니다.'); return; }
    lastAdded = lastAdded.filter((x) => !res.removed.includes(x));
    targetId = parentId && tree.nodes.has(parentId) ? parentId : tree.roots[0];
    commit({ strategy: `삭제 (${res.removed.length}개${res.softDeleted ? ', soft delete' : ''}, 주변 노드는 이동 없음)`, moved: 0, movedIds: [], maxDisp: 0, totalDisp: 0, growth: 0 }, []);
  }

  // ── 드래그로 화면 이동 / 클릭으로 문장 쓰기 ─────────────────────────
  // 마우스로 빈 곳이든 문장 위든 누른 채 끌면 TREE 가 옆(위/아래)으로 이동한다(스크롤). 거의 안 움직이고 놓으면 클릭 → 문장 쓰기 창.
  // 화면 이동만 하고 world 좌표/solver/layout 은 건드리지 않는다.
  let pan = null, suppressClick = false;
  viewport.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;   // 터치는 기본 스크롤을 그대로 쓴다
    suppressClick = false;
    pan = { x: e.clientX, y: e.clientY, sl: viewport.scrollLeft, st: viewport.scrollTop, moved: false, id: e.pointerId };
  });
  viewport.addEventListener('pointermove', (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!pan.moved) {
      if (Math.hypot(dx, dy) < CFG.DRAG_PAN_THRESHOLD) return;
      pan.moved = true;
      try { viewport.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 등 */ }
    }
    viewport.scrollLeft = pan.sl - dx; viewport.scrollTop = pan.st - dy;
  });
  const endPan = (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    if (pan.moved) { suppressClick = true; try { viewport.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
    pan = null;
  };
  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);
  viewport.addEventListener('click', (e) => { if (suppressClick) { suppressClick = false; e.stopPropagation(); e.preventDefault(); } }, true);   // 드래그 끝에 생기는 click 은 버린다

  // ── SEED 정보 drawer (오른쪽 overlay: TREE canvas / scroll / solver 와 무관) ──
  const drawer = SeedDrawer.createSeedDrawer({
    seeds: Seeds.byId,
    els: { root: $('#seed-drawer'), title: $('#seed-drawer-title'), image: $('#seed-drawer-image'), imagePlaceholder: $('#seed-drawer-image-ph'),
      description: $('#seed-drawer-desc'), close: $('#seed-drawer-close') },
    onToggle: (open) => $('#stage').classList.toggle('drawer-open', open),   // sun indicator 위치만 정리 (layout 영향 없음)
  });
  // ── 알림 popup (viewport overlay; TREE canvas / drawer / solver 와 무관). 문구는 config UI_TEXT ──
  const notice = window.PlantTreeNotice.createNotice({ els: { root: $('#notice'), message: $('#notice .notice-message'), ok: $('#notice .notice-ok') }, okText: CFG.UI_TEXT.OK });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (notice.isOpen()) { notice.close(); return; }
    if (drawer.isOpen() && !dlg.open) drawer.close();
  });

  // ── 테스트 fixture (개발용): TEST_SENTENCES 100개를 solver 없이 직접 배치한다. theme 은 평가용 표시일 뿐 알고리즘 입력이 아니다 ──
  const themeByText = new Map(Object.values(window.PlantTreeTestSentences.TEST_SENTENCES).flat().map((d) => [d.text, d.theme]));
  $('#rel-fixture').onclick = () => {
    if (!confirm('현재 트리를 지우고 테스트 문장 100개(SEED 4개 × 25)로 바꿀까요?')) return;
    cancelAnim();
    const fx = window.PlantTreeTestFixture.buildFixture({ PlantTree, measure, nodeMode: NODE_MODE, solver: SOLVER });
    tree = fx.tree; targetId = tree.roots[0]; lastAdded = []; prevCanvas = null; frameState = null;
    commit(null, []); frameInitial();
    const st = fx.stats, el = $('#rel-status'); el.hidden = false;
    el.textContent = `문장 ${st.total}개 (${Object.values(st.perTree).join(' / ')}) · 생성 ${st.ms.toFixed(1)}ms · 충돌 ${st.conflicts} · solver 미사용`;
  };

  // ── 관련 문장 찾기 (개발용, read-only 분석: tree / layout / solver / 저장과 무관) ──
  $('#rel-find').onclick = () => {
    const out = $('#rel-results'); out.textContent = ''; $('#rel-compose').hidden = true;
    const sel = tree.nodes.get(targetId);
    if (!sel || !sel.parentId) { out.textContent = '먼저 기존 문장을 선택하세요.'; return; }
    const res = window.PlantTreeRelated.findRelatedSentences({ tree, selectedNodeId: targetId, newSentence: $('#rel-new').value, limit: 5, seeds: Seeds.byId });
    if (!res.length) { out.textContent = '관련 문장이 없습니다.'; return; }
    const ol = document.createElement('ol');
    for (const r of res) {
      const li = document.createElement('li'), t = document.createElement('div'), m = document.createElement('div');
      t.textContent = '"' + r.text + '"';
      m.className = 'meta';
      m.textContent = `TREE: ${r.seedName}\nscore ${r.score} = semantic ${r.semanticScore} + sameTree ${r.sameTreeBonus} + dist ${r.treeDistanceBonus}` + (r.matched.length ? `\nmatched: ${r.matched.join(', ')}` : '') + (themeByText.has(r.text) ? `\ntheme(평가용): ${themeByText.get(r.text)}` : '');
      m.style.whiteSpace = 'pre-wrap';
      li.append(t, m); ol.appendChild(li);
    }
    out.appendChild(ol);
    // 출력 순서 미리보기: related 1..N → selected → new (원문 그대로; debug 정보는 별도 라벨)
    const div = window.PlantTreeRelated.findDiverseRelated({ tree, selectedNodeId: targetId, newSentence: $('#rel-new').value, count: CFG.RELATED_OUTPUT_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY });
    const comp = window.PlantTreeRelated.composeOutput({ relatedSentences: div, relatedCount: CFG.RELATED_OUTPUT_COUNT, corpus: window.PlantTreeRelated.corpusOf(tree),
      selectedSentence: { id: targetId, text: sel.text, name: sel.name }, newSentence: { text: $('#rel-new').value, name: '' }, context: CFG.CONTEXT });
    const cl = $('#rel-compose ol'); cl.textContent = '';
    comp.sentences.forEach((text, i) => {
      const li = document.createElement('li'), d = comp.debug[i];
      li.textContent = text;
      const tag = document.createElement('span'); tag.className = 'meta'; tag.textContent = '  [' + d.role + ']';
      li.appendChild(tag); cl.appendChild(li);
    });
    $('#rel-compose').hidden = false;
  };

  svg.addEventListener('click', async (e) => {
    const g = e.target.closest('.node');
    if (!g) return;
    const n = tree.nodes.get(g.dataset.id);
    if (n && !n.parentId) { drawer.open(n.id); targetId = n.id; render(); return; }   // SEED: 문장 입력창이 아니라 식물 정보 drawer (targetId = 개발 패널 버튼의 대상)
    if (!(await ensureOnline())) return;   // 장애 중에는 새 문장 작성을 시작하지 않는다 (상단 status 가 이유를 알려 준다)
    openEditor(g.dataset.id);
  });

  // ── 패널 버튼 ────────────────────────────────────────────────
  if (!CFG.SHOW_DELETE_BUTTON) document.querySelectorAll('[data-act=undo-add],[data-act=delete-target]').forEach((b) => (b.hidden = true));
  $('#hl').addEventListener('change', render);
  $('#dbg').addEventListener('change', render);
  $('#panel').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const n = +btn.dataset.n || 1;
    if (offline && !['center', 'export'].includes(btn.dataset.act)) return;   // 장애 중 개발 패널의 TREE 변경 버튼도 차단
    switch (btn.dataset.act) {
      case 'add': addMany(targetId, n); break;
      case 'seed-child': targetId = tree.rootOf(targetId) || tree.roots[0]; addMany(targetId, 1); break;
      case 'mid': targetId = pickMiddleNode().id; addMany(targetId, 1); break;
      case 'tight': targetId = pickTightNode().id; addMany(targetId, 1); break;
      case 'demo': {
        const mid = demoDense(); addMany(mid.id, 2); frameInitial(); break;
      }
      case 'undo-add': {
        while (lastAdded.length && !tree.nodes.has(lastAdded[lastAdded.length - 1])) lastAdded.pop();
        const id = lastAdded.pop(); if (id) deleteNode(id);
        break;
      }
      case 'delete-target': deleteNode(targetId); break;
      case 'random': {
        const agg = { strategy: '랜덤', moved: 0, maxDisp: 0, totalDisp: 0, growth: 0, movedIds: [], batch: n };
        const strategies = {}, grown = [];
        cancelAnim(); const from = snapshotPositions();
        for (let i = 0; i < n; i++) {
          const ids = tree.solid.map((x) => x.id);
          const inner = tree.solid.filter((x) => x.children.length).map((x) => x.id);
          const pid = inner.length && Math.random() < 0.6 ? pick(inner) : pick(ids);
          const r = tree.addChild(pid, { text: sample(), name: '' });
          if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; continue; }   // atomic: 변경 없음
          lastAdded.push(r.node.id); grown.push(r.node.id);
          const k = r.strategy.split('/')[0]; strategies[k] = (strategies[k] || 0) + 1;
          if (r.forest && r.forest.success) (agg.forest = agg.forest || []).push(r.forest);
          agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp); agg.totalDisp += r.totalDisp; agg.growth += r.growth;
        }
        agg.strategy = Object.entries(strategies).map(([k, v]) => `${k}×${v}`).join(' ');
        commit(agg, [], from, grown);
        break;
      }
      case 'reset':
        if (!confirm('모든 노드를 지우고 SEED 4개로 초기화할까요?')) break;
        tree = newTree(); targetId = tree.roots[0]; lastAdded = []; prevCanvas = null; frameState = null;
        commit(null, []); frameInitial(); break;
      case 'export': {
        const json = JSON.stringify(tree.toJSON());
        (navigator.clipboard ? navigator.clipboard.writeText(json) : Promise.reject()).then(
          () => alert('JSON 을 클립보드에 복사했습니다.'), () => prompt('JSON', json));
        break;
      }
      case 'import': {
        const raw = prompt('JSON 붙여넣기'); if (!raw) break;
        try { tree = PlantTree.fromJSON(JSON.parse(raw), { measure, nodeMode: NODE_MODE, solver: SOLVER }); targetId = tree.roots[0]; lastAdded = []; prevCanvas = null; frameState = null; commit(null, []); frameInitial(); }
        catch (err) { alert('불러오기 실패: ' + err.message); }
        break;
      }
      case 'center': scrollToSeed(tree.rootOf(targetId)); break;   // 명시적 이동: 선택한 노드가 속한 TREE 의 SEED
    }
  });

  // 외부(테스트/콘솔)에서 접근 가능하게
  window.plantTreeLab = { nodeMode: NODE_MODE, solver: SOLVER, get tree() { return tree; }, render, addMany, demoDense };

  async function boot() {
    try { const r = await repo.load(); tree = parseTree(r.tree) || newTree(); } catch (e) { tree = newTree(); }
    targetId = tree.roots[0];
    booted = true;
    render();
    frameInitial();
    if (isDefaultVariant) { if (repo.version === null) setOffline(true); setTimeout(monitor, CFG.CONNECTION.CHECK_INTERVAL_MS); }   // 서버 없이 시작해도 localStorage cache 로 읽기 전용 표시
  }
  boot();
})();
