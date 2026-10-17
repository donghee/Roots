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


  // ── 타이포그래피: config.js 가 유일한 원본. 측정(canvas)과 렌더링(SVG)이 같은 값을 쓴다 ──
  document.documentElement.style.setProperty('--font', CFG.FONT_FAMILY);
  if (!new URLSearchParams(location.search).has('lab')) { $('#logo').style.top = CFG.LOGO_TOP + 'px'; $('#logo').style.fontSize = CFG.LOGO_FONT_SIZE + 'px'; }   // 메인 화면만 (Layout Lab 은 CSS 기본값)
  $('#logo').textContent = CFG.HEADER_TITLE;   // 화면 상단 타이틀 (출력물 제목 SITE_TITLE 과는 별개 값)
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
  /** prev(현재 TREE)가 있으면 intro 의 현재 text 를 그대로 가져온다. INITIAL_INTRO_TEXT 는 intro node 가 아예 없을 때의 초기 fallback 일 뿐이다. */
  const introTextOf = (prev, seedId) => { const n = prev && prev.nodes.get(Seeds.introId(seedId)); return n ? n.text : (Seeds.INITIAL_INTRO_TEXT[seedId] || ''); };
  const introTextsOf = (prev) => Object.fromEntries(Seeds.SEEDS.map((x) => [x.id, introTextOf(prev, x.id)]));   // 현재 intro text 전부 (빈 문자열 포함)
  const protectIntros = (t) => { t.protect(Seeds.SEEDS.map((x) => Seeds.introId(x.id))); return t; };
  const newTree = (prev) => protectIntros(new PlantTree({ measure, nodeMode: NODE_MODE, solver: SOLVER, seeds: Seeds.SEEDS.map((x) => Object.assign({}, x, { intro: { id: Seeds.introId(x.id), text: introTextOf(prev, x.id) } })) }));   // SEED 5개 + 각 SEED 의 intro node. 초기화: newTree(현재 tree) = SEED root + intro(현재 text 유지)만 남기고 나머지 문장은 지운다
  /** 불러온 TREE 에서 사라진 intro node 만 복구한다 (있으면 text 를 절대 건드리지 않는다). */
  const ensureIntros = (t) => { for (const x of Seeds.SEEDS) t.ensureIntro(x.id, Seeds.introId(x.id), Seeds.INITIAL_INTRO_TEXT[x.id] || ''); return protectIntros(t); };
  let tree = newTree();   // 서버/localStorage 에서 불러오기 전까지의 임시 값 (boot() 가 교체한다)
  let targetId = tree.roots[0];
  let lastReport = null, movedIds = new Set(), freshIds = new Set(), lastAdded = [];
  const dev = { hl: false, dbg: false, onDraw: null };   // Layout Lab 이 mount 될 때만 채워지는 진단 hook (participant 기본값: 강조 / 측정 박스 없음)
  let prevCanvas = null, frameState = null;   // frameState: camera(ox/폭/높이) — 초기화/불러오기에서만 null 로 리셋(= 다시 framing)

  // ── 저장 layer: 서버(SQLite) 우선, localStorage fallback (src/tree-repository.js). 비기본 변형(?nodeSize/solver/font)은 localStorage 만 쓴다 ──
  const labMode = (() => { try { return new URLSearchParams(location.search).has('lab') && window.parent !== window && /\/admin\.html$/.test(window.parent.location.pathname); } catch (e) { return false; } })();
  const Auth = window.PlantTreeAuth, authRole = labMode ? 'admin' : 'write';   // Layout Lab(admin 의 iframe)은 admin token. participant 화면은 'write' = participant token (없으면 admin token) — admin 도 같은 작성 흐름
  const isDefaultVariant = NODE_MODE === 'measured' && SOLVER === CFG.INSERT_SOLVER && NODE_FONT === CFG.NODE_FONT;
  const repo = window.PlantTreeRepository.createRepository({ storage: localStorage, storageKey: STORAGE_KEY, serverEnabled: isDefaultVariant, strictOffline: true, getToken: () => Auth.getToken(authRole) });   // strictOffline: 서버가 확인한 TREE 만 localStorage(cache)에 쓴다
  let booted = false, conflictPending = false;
  // ── 화면 표시 배율 (visual only): #world 에 CSS zoom 을 건다. world(data) 좌표 / layout / 저장 데이터는 그대로이고, 화면 폭 / 스크롤 위치만 world 단위(viewScale 로 나눔)로 환산해 쓴다. Layout Lab 은 1 ──
  //  scale 은 CSS viewport 폭 기준 (src/viewport.js responsiveScale). 모든 role 공통 — 권한별 차이 없음. 창 크기 변경 후에는 아래 resize 핸들러(debounce)가 다시 계산한다.
  //  finalScale = baseScale × userZoom. baseScale = CSS viewport 폭 기준 (src/viewport.js responsiveScale, 모든 role 공통), userZoom = + / − 버튼 (새로고침하면 1). 창 크기가 바뀌어도 userZoom 은 유지된다.
  const calcBaseScale = () => Viewport.responsiveScale(window.innerWidth, CFG.VIEW_SCALE, CFG.VIEW_SCALE_BASE_WIDTH);
  let userZoom = 1;
  const calcViewScale = () => labMode ? 1 : calcBaseScale() * userZoom;
  let viewScale = calcViewScale();
  $('#world').style.zoom = viewScale;
  const parseTree = (json) => { try { if (!json) return null; const t = PlantTree.fromJSON(json, { measure, nodeMode: NODE_MODE, solver: SOLVER }); return ensureIntros(t); } catch (e) { return null; } };
  function save() {   // → Promise<'saved'|'conflict'|'offline'|'local'> (booted 전이면 undefined)
    if (!booted) return undefined;
    return repo.save(tree.toJSON()).then((st) => {
      if (st === 'conflict') onVersionConflict();
      else if (st === 'offline') { unsavedLocal = true; setOffline(true); }
      else if (st === 'rejected') { reloadFromServer(true); notice.show(CFG.UI_TEXT.CONTENT_REJECTED); }   // 서버의 표현 필터(422 content-rejected): 저장 안 된 문장은 되돌린다
      else if (st === 'invalid') { reloadFromServer(true); notice.show(CFG.UI_TEXT.TEXT_TOO_LONG); }   // 서버가 길이 검증으로 거절: 저장 안 된 문장은 되돌린다 (offline 아님)
      else if (st === 'unauthorized' || st === 'forbidden') { reloadFromServer(true); notice.show(st === 'unauthorized' ? CFG.UI_TEXT.TOKEN_INVALID : CFG.UI_TEXT.NO_WRITE_PERMISSION); }   // 서버 장애가 아니다: 저장 안 된 문장은 서버 TREE 로 되돌리고 권한 안내만 한다
      return st;
    });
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
  // ── 역할 (viewer / participant): 서버의 GET /api/role 로 확인한다. 작성 권한이 없으면(viewer) 문장 node 는 클릭 자체가 안 된다 (SEED 는 가능). 확인 전에는 viewer 로 시작한다 ──
  let canInteract = !isDefaultVariant;   // 서버 모드가 아니면(비교용 변형) 기존대로
  function applyRole(info) {
    if (!info || info.state === 'unreachable') return;   // 서버 장애는 역할을 바꾸지 않는다 (장애 status 는 monitor 가 따로 처리)
    canInteract = Auth.canWrite(info, 'participant');
    svg.classList.toggle('viewer', !canInteract);
  }
  async function refreshRole() { applyRole(await Auth.fetchRole(authRole)); }
  svg.classList.toggle('viewer', !canInteract);
  /** 문장 작성 권한까지 확인 (서버 연결 + 이 기기의 token). 연결 문제는 기존대로 offline 처리하고, 권한 문제(token 없음 / 틀림)는 안내만 한다 — '태양빛을 모으는 중…' 이 아니다. */
  const ContentFilter = window.PlantTreeContentFilter;
  const contentBlocked = (text, name) => !labMode && !(ContentFilter.checkContent(text).ok && ContentFilter.checkContent(name).ok);   // 메인 화면에서 쓰는 새 문장 = 참여자 입력: role(participant / admin / auth-off)과 무관하게 항상 검사. Layout Lab(admin.html iframe)만 예외. 서버가 최종 검사 — 이건 요청 전 안내용
  async function ensureCanWrite(showNotice) {
    if (!(await ensureOnline())) return false;
    if (!isDefaultVariant) return true;
    const info = await Auth.fetchRole(authRole);
    if (info.state === 'unreachable') { setOffline(true); return false; }
    if (Auth.canWrite(info, 'participant')) return true;
    applyRole(info);
    if (showNotice) notice.show(info.state === 'unauthorized' ? CFG.UI_TEXT.TOKEN_INVALID : CFG.UI_TEXT.NO_WRITE_PERMISSION);   // 저장 도중 권한이 사라진 경우만 안내한다 (viewer 의 클릭은 애초에 막혀 있고 popup 도 없다)
    return false;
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
      if (c.online) {
        if (offline) await recover(c.version);
        else if (!repo.busy && repo.version !== null && c.version > repo.version) {   // 다른 화면(admin 복원/삭제 등)이 서버 TREE 를 바꿨다 → 새로고침 없이 최신 TREE 로 갱신
          if (dlg.open) { conflictPending = true; silentReload = true; }   // 입력 중이면 TREE 를 바꾸지 않는다 (저장 시 409 규칙, 닫힌 뒤 갱신)
          else await reloadFromServer(true);
        }
      } else setOffline(true);
    } catch (e) { /* 다음 tick 에서 재시도 */ }
    setTimeout(monitor, CFG.CONNECTION.CHECK_INTERVAL_MS);
  }

  // ── SEED 렌더 ─────────────────────────────────────────────────
  // SEED 는 domain 상 root(식물 identity / anchor)이다. 화면에는 가로 기준선 아래의 SEED 아이콘만 그린다 (클릭 → 식물 drawer).
  //  - 가로선 위 첫 문장은 SEED 의 첫 child 인 일반 sentence node (intro) 라서 아래 일반 node 렌더 경로가 그린다. SEED 전용 문장 renderer 는 없다.
  //  - 아이콘 path: src/seed-icon.js (assets/icons/seed.svg 와 같은 도형). S = 아이콘 높이, 폭은 비율대로. 색은 CSS(.seed-icon) 로 항상 검정.
  //  - trunk: 아이콘 위 → 기준선 → root(크기 0 anchor). 첫 문장은 일반 child 가지로 root 위에서 갈라진다.
  const SeedIcon = window.PlantTreeSeedIcon, seedIconW = (S) => (S * SeedIcon.WIDTH) / SeedIcon.HEIGHT;
  // 식물별 씨앗 라인드로잉(src/seeds.js 의 seedSvg): 불러온 것만 쓴다. 없는 SEED 는 기존 generic 씨앗 아이콘 (공중 씨앗도 나오지 않는다)
  const seedArt = {};   // seedId → { href, aspect(가로/세로) }
  const loadSeedArt = () => Promise.all(Seeds.SEEDS.filter((s) => s.seedSvg).map((s) => new Promise((res) => {
    const im = new Image(); im.onload = () => { seedArt[s.id] = { href: s.seedSvg, aspect: im.naturalWidth && im.naturalHeight ? im.naturalWidth / im.naturalHeight : 1 }; res(); };
    im.onerror = () => { console.warn('[seed art] load failed:', s.seedSvg); res(); }; im.src = s.seedSvg; })));
  const iconW = (id, S) => (seedArt[id] ? S * seedArt[id].aspect : seedIconW(S));
  /** 가로선 아래 씨앗: 투명 hit rect 가 있는 wrapper (hover 시 CSS scale 만). 좌표 원점 = 아이콘 아래 중앙, 위쪽이 -y */
  const seedIcon = (id, S) => { const w = iconW(id, S), art = seedArt[id];
    return `<g class="seed-icon-wrap"><rect class="icon-hit" x="${-w / 2}" y="${-S}" width="${w}" height="${S}"/>` +
      (art ? `<image class="seed-art" href="${esc(art.href)}" x="${-w / 2}" y="${-S}" width="${w}" height="${S}" preserveAspectRatio="xMidYMid meet"/>`
        : `<path class="seed-icon" transform="translate(${-w / 2},${-S}) scale(${S / SeedIcon.HEIGHT})" d="${SeedIcon.PATH}"/>`) + '</g>'; };
  /** SEED 시각 기하 (data y, 위쪽이 +). 모든 SEED 는 y=0 이다. 위에서부터: root anchor [base, top] → 기준선 → 아이콘 [iconBottom, iconTop]. */
  function seedGeom(root) {
    const base = root.y, ground = base - CFG.TRUNK_ABOVE_GROUND, iconTop = ground - CFG.SEED_ICON_GAP, iconBottom = iconTop - CFG.SEED_ICON_SIZE;
    return { base, top: root.top, ground, iconTop, iconBottom };
  }
  /** 아이콘만. 좌표 원점 = 아이콘 아래 중앙. */
  function seedSvg(n, g, X, Y, cls) {
    return `<g class="${cls}" data-id="${n.id}" transform="translate(${X(n.x)},${Y(g.iconBottom)})">` + seedIcon(n.id, CFG.SEED_ICON_SIZE) + '</g>';
  }

  // ── 성장 애니메이션 (렌더링 전용) ──────────────────────────────
  // solver 가 이미 계산한 S0 → S1 만 보간한다. tree(도메인)는 addChild 직후부터 항상 최종(S1) 상태이고, 저장도 즉시 된다.
  // 새 layout 계산 / 좌표 변경 / 충돌 판정 변경 없음. 움직이지 않은 node 는 from == final 이라 전혀 움직이지 않는다.
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let anim = null;   // { t0, dur, from: Map(id → [x,y] S0), news: Set(id), raf }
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
    anim = { t0: performance.now(), dur, from, news: new Set(news), raf: 0 };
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

  const isBlank = (n) => !labMode && !!n.parentId && !String(n.text).trim();   // 빈 문장 node (admin 입력 대기 중인 intro): participant 화면에서는 그리지 않고 클릭도 없다. Layout Lab 은 node 가 있는지 보여야 하므로 placeholder 로 그린다

  function draw(withPanel) {
    if (!anim) tree.recompute();
    const M = CFG.CANVAS_MARGIN, Mb = labMode ? CFG.CANVAS_BOTTOM_MARGIN_LAB : CFG.CANVAS_BOTTOM_MARGIN, dbg = dev.dbg;
    const b = tree.bounds();
    const geo = seedGeom(tree.nodes.get(tree.roots[0]));
    const below = Math.max(0, -geo.iconBottom) + 8;      // data y=0 아래(가로선 / SEED 아이콘 영역)에 필요한 여백
    // camera: bounds 중심 recenter 없음. ox/width/height 는 필요할 때만 늘어난다 (src/viewport.js). 가로선 폭 = max(콘텐츠 폭, 화면 폭)
    const fr = Viewport.computeFrame(frameState, b, { viewW: viewport.clientWidth / viewScale, M, Mb, below, seedX: meanRootX(), scrollLeft: viewport.scrollLeft / viewScale });   // seedX 는 첫 framing(최초/초기화/불러오기)에서만 쓰인다: 모든 SEED 의 평균 x
    frameState = fr.state;
    const { ox, width, height } = fr;
    const X = (x) => x + ox, Y = (y) => height - Mb - below - y;    // data x → screen x, data y(up) → screen y(down)

    // 맨 뒤: 기준선 → trunk/branch → SEED → 문장 text (그리는 순서 = z-order)
    const gy = Y(geo.ground);
    let out = `<line id="ground" x1="0" x2="${width}" y1="${gy + 0.5}" y2="${gy + 0.5}"/>`;
    // idle sway 용 시각 grouping: TREE(SEED 하나) 별로 branch 층 / node 층을 각각 <g class="sway-tree"> 로 감싼다 (두 층에 같은 변환 → 가지와 글씨가 같이 움직인다).
    // 층 순서(모든 branch → 모든 node)와 각 층 안의 순서는 그대로다. 좌표 / 저장 데이터는 바뀌지 않는다 — 평소에는 아무 변환도 없는 빈 wrapper 일 뿐이다.
    const Sway = window.PlantTreeSway, SW = CFG.SWAY, rootMap = new Map(), treeH = new Map(), bufB = new Map(), bufN = new Map();
    for (const rid of tree.roots) { bufB.set(rid, ''); bufN.set(rid, ''); treeH.set(rid, 0); }
    for (const n of tree.order) {   // parent 가 항상 먼저
      const rid = n.parentId ? rootMap.get(n.parentId) : n.id; rootMap.set(n.id, rid);
      if (!n.deleted && n.parentId) treeH.set(rid, Math.max(treeH.get(rid), n.y + n.h));
    }
    for (const rid of tree.roots) {                  // SEED 아이콘 → trunk → SEED 문장 box 바닥
      const r = tree.nodes.get(rid), rg = seedGeom(r);
      bufB.set(rid, bufB.get(rid) + `<line class="branch trunk" x1="${X(r.x)}" x2="${X(r.x)}" y1="${Y(rg.iconTop)}" y2="${Y(rg.base)}"/>`);
    }
    // 현재 프레임의 node 위치 P(id) 와 branch 를 같이 계산한다 (parent 가 항상 먼저 나온다).
    //  - 기존 node: S0 → S1 보간 (이동 없으면 정지)   - 새 node: branch 곡선(최종 위치까지)의 성장 끝점을 따라 올라온다
    //  - branch 는 항상 "parent 의 현재 branch origin → child 의 현재 위치" 이므로 node 와 떨어지지 않는다
    const e = anim ? easeInOut(Math.min(1, (performance.now() - anim.t0) / anim.dur)) : 1;
    const P = new Map(), fresh = (id) => anim && anim.news.has(id);
    for (const n of tree.order) {
      if (!n.parentId) { P.set(n.id, [n.x, n.y]); continue; }
      const par = tree.nodes.get(n.parentId), pp = P.get(par.id);
      const fin = [n.x, n.y];
      const bezStart = [pp[0], pp[1] + par.h];   // SEED 도 일반 부모처럼 box 위 중앙에서 시작
      let cur = fin, g = 1;
      if (fresh(n.id)) g = e;
      else if (anim && anim.from.has(n.id)) cur = lerp2(anim.from.get(n.id), fin, e);
      const full = bezierOf(bezStart, fresh(n.id) ? fin : cur);
      const seg = g < 1 ? bezierPrefix(full, g) : full;
      P.set(n.id, fresh(n.id) ? seg[3] : cur);
      if (n.deleted && !CFG.SHOW_DELETED_BRANCH) continue;
      if (isBlank(n)) continue;   // 아직 작성되지 않은 첫 문장 (admin 입력 대기): 가지도 그리지 않는다
      const q = seg.map(([x, y]) => `${X(x)},${Y(y)}`);
      const rb = rootMap.get(n.id);
      bufB.set(rb, bufB.get(rb) + `<path class="branch${n.deleted ? ' deleted' : ''}" data-for="${n.id}" d="M${q[0]} C${q[1]} ${q[2]} ${q[3]}"/>`);
    }
    const hl = dev.hl;
    for (const n of tree.order) {
      if (n.deleted || isBlank(n)) continue;   // soft-deleted: text 는 렌더하지 않고(클릭/편집 불가), branch 는 위에서 SHOW_DELETED_BRANCH 로 따로 제어
      const cls = ['node', n.parentId ? '' : 'seed', n.id === targetId ? 'target' : '',
        hl && movedIds.has(n.id) ? 'moved' : '', hl && freshIds.has(n.id) ? 'fresh' : ''].filter(Boolean).join(' ');
      const rn = rootMap.get(n.id);
      if (!n.parentId) { bufN.set(rn, bufN.get(rn) + seedSvg(n, seedGeom(n), X, Y, cls)); continue; }   // SEED: node 단위 sway 없음 (TREE skew 만 — 바닥 쪽이라 거의 안 움직인다)
      // 박스(border/fill)는 그리지 않는다. 투명한 hit area 만 실측 박스 크기로 둔다. 이름(name)은 표시하지 않는다.
      const pos = P.get(n.id), op = fresh(n.id) ? Math.max(0, Math.min(1, (e - 0.25) / 0.75)) : 1;   // 새 문장: 가지가 자라는 동안 서서히 나타남
      let g = `<g class="${cls}" data-id="${n.id}"${op < 1 ? ` opacity="${op.toFixed(3)}"` : ''} transform="translate(${X(pos[0] - n.w / 2)},${Y(pos[1] + n.h)})">` +
        `<g class="sway-node" style="${Sway.nodeStyle(Sway.nodeParams(n.id, n.y / Math.max(treeH.get(rn), 1), SW))}">` +   // 글씨 + 시각 요소를 한 묶음으로 (sway 는 이 묶음에만 걸린다; 바깥 g 의 transform 속성은 그대로)
        `<rect class="hit${dbg ? ' dbg' : ''}" width="${n.w}" height="${n.h}"/>`;
      const blankLab = labMode && !String(n.text).trim();   // Lab 전용: 빈 intro 의 placeholder
      (blankLab ? ['(빈 첫 문장)'] : n.lines).forEach((ln, i) => {
        g += `<text class="t"${blankLab ? ' opacity="0.4"' : ''} font-weight="${n.fontWeight}" x="${n.w / 2}" y="${CFG.NODE_PAD + CFG.LINE_HEIGHT * (i + 0.5)}">${esc(ln)}</text>`;
      });
      bufN.set(rn, bufN.get(rn) + g + '</g></g>');
    }
    const swayOpen = (rid) => `<g class="sway-tree" data-root="${rid}" style="${Sway.treeStyle(Sway.treeParams(rid, treeH.get(rid), SW), gy)}">`;   // transform-origin = 땅(ground) 선
    for (const rid of tree.roots) out += swayOpen(rid) + bufB.get(rid) + '</g>';
    for (const rid of tree.roots) out += swayOpen(rid) + bufN.get(rid) + '</g>';
    svg.setAttribute('width', width); svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.innerHTML = out;
    floatState = { ox, width, height, X, Y, gy, ready: !anim };

    // 트리가 커져도 보던 위치(아래/SEED 기준)가 흔들리지 않도록 스크롤 보정
    if (prevCanvas) {   // 왼쪽/위쪽 확장 때문에 ox/height 가 늘어난 만큼만 보정 → screenX = worldX + ox - scrollLeft 불변
      viewport.scrollLeft += fr.dx * viewScale;
      viewport.scrollTop += fr.dy * viewScale;
    }
    prevCanvas = { ox, height, X, Y, frame: fr };
    if (withPanel) renderPanel(width, height);
    updateFloating(true);
  }

  // ── 공중 씨앗 (visual / click only): TREE 와 분리된 #floating-seeds layer. TREE JSON · 저장 · solver 와 무관하다. 계산은 src/floating-seeds.js ──
  //  world(data) 좌표로 chunk 단위 생성: 보이는 chunk + buffer 만 그리고, 화면에서 멀어진 chunk 의 element 는 다음 갱신 때 사라진다 (DOM 이 쌓이지 않는다).
  const Floating = window.PlantTreeFloatingSeeds, floatSvg = $('#floating-seeds'), floatOn = CFG.ENABLE_FLOATING_SEEDS && !labMode;
  let floatState = null, floatKey = '', floatCache = new Map();
  const NO_TREE = { rects: [] };   // 씨앗 위치 계산에는 TREE 장애물을 쓰지 않는다 (문장이 씨앗을 피한다. 반대가 아니다)
  function updateFloating(force) {
    if (!floatOn || !floatState || !floatState.ready) return;   // 성장 애니메이션 중에는 갱신하지 않는다 (끝나면 render → 다시 호출)
    const { ox, width, height, X, Y, gy } = floatState, ids = Seeds.SEEDS.filter((s) => seedArt[s.id]).map((s) => s.id);
    if (!ids.length) { if (floatSvg.firstChild) floatSvg.textContent = ''; return; }
    const vw = viewport.clientWidth / viewScale, sl = viewport.scrollLeft / viewScale, center = sl + vw / 2 - ox, half = vw / 2 + CFG.FLOATING_SEED_BUFFER_PX;
    const floatH = Math.max(height, viewport.clientHeight / viewScale), off = floatH - height;   // TREE 가 화면보다 낮으면 (world 는 아래 정렬) 위쪽 빈 화면까지 씨앗 layer 를 늘린다
    if (force) floatCache.clear();
    const chunks = Floating.visibleChunks(center - half, center + half, CFG), bounds = { minX: -ox, maxX: width - ox };   // world 밖으로는 놓지 않는다
    const all = [];
    for (const c of chunks) { if (!floatCache.has(c)) floatCache.set(c, Floating.placeChunk(c, CFG, ids, (id) => seedArt[id].aspect, NO_TREE)); all.push(...floatCache.get(c).filter((p) => p.x - p.w / 2 >= bounds.minX && p.x + p.w / 2 <= bounds.maxX)); }   // 위치는 TREE 와 무관하게 고정 (장애물 없음) — world 밖 씨앗은 옮기지 않고 거를 뿐이다
    for (const c of [...floatCache.keys()]) if (!chunks.includes(c)) floatCache.delete(c);   // 멀어진 chunk 는 버린다
    const picked = Floating.pickNearest(all, ids, center, CFG.FLOATING_SEED_PER_KIND), key = floatH + '|' + picked.map((p) => p.key).sort().join(',');
    if (!force && key === floatKey) return;
    floatKey = key; picked.sort((a, b) => (a.key < b.key ? -1 : 1));   // DOM 순서도 항상 같게
    floatSvg.setAttribute('width', width); floatSvg.setAttribute('height', floatH); floatSvg.setAttribute('viewBox', `0 0 ${width} ${floatH}`);
    let html = '';
    for (const p of picked) {
      const cx = X(p.x), cy = off + Y(p.y), top = cy - p.h / 2;
      if (top < 0 || cy + p.h / 2 > off + gy) continue;   // canvas 위쪽을 벗어난 것 (화면이 낮을 때)
      html += `<g class="floating-seed" data-seed="${p.seedId}" transform="rotate(${p.rot.toFixed(1)} ${cx} ${cy})"><image class="seed-scale" href="${esc(seedArt[p.seedId].href)}" x="${cx - p.w / 2}" y="${top}" width="${p.w}" height="${p.h}" preserveAspectRatio="xMidYMid meet"/></g>`;   // opacity 없음 (문장 글씨와 같은 불투명)
    }
    floatSvg.innerHTML = html;
  }
  /** world 안의 모든 deterministic 씨앗 (화면에 보이는 것만이 아니다 — 스크롤하면 다른 씨앗이 보이므로, 새 문장이 어느 씨앗과도 겹치지 않아야 한다) */
  function allSeedsInWorld() {
    const { ox, width } = floatState, ids = Seeds.SEEDS.filter((s) => seedArt[s.id]).map((s) => s.id), out = [];
    for (const c of Floating.visibleChunks(-ox, width - ox, Object.assign({}, CFG, { FLOATING_SEED_BUFFER_PX: 0 }))) out.push(...Floating.placeChunk(c, CFG, ids, (id) => seedArt[id].aspect, NO_TREE).filter((p) => p.x - p.w / 2 >= -ox && p.x + p.w / 2 <= width - ox));
    return out;
  }
  /** 공중 씨앗 → solver 고정 장애물 [{x(가운데), y(바닥), w, h}] (회전한 bbox + CFG.FLOATING_SEED_OBSTACLE_MARGIN). solver 의 BOX_CLEARANCE 가 그 위에 더해진다 */
  const seedObstacles = () => !floatOn || !floatState ? [] : allSeedsInWorld().map((p) => { const [hx, hy] = Floating.halfExtents(p.w, p.h, p.rot), m = CFG.FLOATING_SEED_OBSTACLE_MARGIN; return { x: p.x, y: p.y - hy - m, w: 2 * (hx + m), h: 2 * (hy + m) }; });
  viewport.addEventListener('scroll', () => updateFloating(false), { passive: true });

  function renderPanel(width, height) { if (dev.onDraw) dev.onDraw(width, height); }   // Layout Lab 의 진단 panel (일반 실행에서는 아무것도 하지 않는다)

  // ── 우상단 서버 indicator (placeholder) ───────────────────────────
  // 지금은 정적인 sun SVG 파일(경로 CFG.SUN_SVG, 크기 CFG.SUN_SIZE). 나중에 renderServerIndicator({ usage: 0..1 }) 처럼 값을 넘겨 모양/채움을 바꾼다. (서버 API 연결 없음)
  function renderServerIndicator({ usage = null } = {}) {
    document.documentElement.style.setProperty('--sun-w', CFG.SUN_SIZE + 'px');
    $('#server-indicator').innerHTML = (labMode ? '' : '<div class="sun-core"></div>') + `<img src="${esc(CFG.SUN_SVG)}" alt="" draggable="false">`;   // 메인 화면: 중앙 원 모양의 가림막(테마 배경색)을 선 아래에 깐다
    const core = $('#server-indicator .sun-core');
    if (core) { const u = `url("${CFG.SUN_CORE_SVG}")`; core.style.webkitMaskImage = u; core.style.maskImage = u; }
    $('#server-indicator').dataset.usage = usage == null ? '' : String(usage);
  }
  renderServerIndicator({ usage: null });

  /** scale 이 바뀌면 zoom 만 갱신하고(TREE 데이터 / 좌표는 그대로) 화면 중심의 world 위치를 유지한다. 바닥(SEED)을 보고 있었다면 바닥에 붙어 있는다 */
  function applyViewScale() {
    const next = calcViewScale();
    if (next === viewScale) { render(); return; }   // 폭만 변함: 가로선 폭 = 보이는 화면 폭
    const cw = viewport.clientWidth, ch = viewport.clientHeight;
    const cx = (viewport.scrollLeft + cw / 2) / viewScale, cy = (viewport.scrollTop + ch / 2) / viewScale;
    const atBottom = viewport.scrollHeight - viewport.scrollTop - ch < 2, fromBottom = (viewport.scrollHeight - viewport.scrollTop - ch) / viewScale;
    viewScale = next; $('#world').style.zoom = viewScale;
    render();
    viewport.scrollLeft = cx * viewScale - cw / 2;
    viewport.scrollTop = atBottom ? viewport.scrollHeight : cy * viewScale - ch / 2;
  }
  // ── 화면 zoom 컨트롤 (+ / −): userZoom 만 바꾼다. TREE 데이터 / layout / solver 와 무관 ──
  const zoomEl = $('#zoom-control');
  if (labMode) zoomEl.remove();
  else {
    const Z = CFG.VIEW_ZOOM, zin = $('#zoom-in'), zout = $('#zoom-out'), EPS = 1e-9;
    const syncZoomButtons = () => { zin.disabled = userZoom >= Z.MAX - EPS; zout.disabled = userZoom <= Z.MIN + EPS; };
    const stepZoom = (f) => { userZoom = Math.min(Z.MAX, Math.max(Z.MIN, userZoom * f)); syncZoomButtons(); applyViewScale(); };
    zin.addEventListener('click', () => stepZoom(Z.STEP)); zout.addEventListener('click', () => stepZoom(1 / Z.STEP));
    syncZoomButtons();
  }
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(applyViewScale, CFG.VIEW_SCALE_RESIZE_DEBOUNCE_MS); });   // fullscreen 전환도 resize 로 들어온다

  /** 명시적인 사용자 동작(“SEED로 이동”)에서만 호출한다. 자동 호출 금지. */
  function scrollToSeed(seedId) {
    const s = tree.nodes.get(seedId || tree.roots[0]);
    if (!s || !prevCanvas) return;
    viewport.scrollLeft = Viewport.scrollToCenter(prevCanvas.frame, s.x, viewport.clientWidth / viewScale) * viewScale;
    viewport.scrollTop = viewport.scrollHeight;
  }
  /** 최초 로드 / 초기화 / 불러오기에서 한 번만: 모든 SEED 의 중심을 화면 중앙에 둔다 (이후 insertion/resize/drawer 에서는 호출하지 않는다) */
  function frameInitial() {
    if (!prevCanvas) return;
    viewport.scrollLeft = Viewport.scrollToCenter(prevCanvas.frame, meanRootX(), viewport.clientWidth / viewScale) * viewScale;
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
    const saved = save();
    const g = grown || fresh;
    if (from && g && g.length) startAnim(from, g); else render();
    return saved;   // 저장 결과 promise (participant 의 저장 → 출력 순서에 쓴다)
  }

  // ── 편집 모달 ────────────────────────────────────────────────
  let editing = null;
  // participant 새 문장 길이 제한 (Layout Lab = admin 은 제외). 글자 수는 code point 기준 (server.py 와 동일)
  const textMax = labMode ? Infinity : CFG.PARTICIPANT_TEXT_MAX, charCount = (t) => Array.from(t).length;
  function updateCount() {
    const ta = $('#ed-text'), el = $('#ed-count'); if (textMax === Infinity) { el.hidden = true; return; }
    if (charCount(ta.value) > textMax) ta.value = Array.from(ta.value).slice(0, textMax).join('');   // 붙여넣기 등으로 넘치면 잘라서 더 입력되지 않게 한다
    const n = charCount(ta.value); el.textContent = n + ' / ' + textMax; el.classList.toggle('full', n >= textMax);
  }
  $('#ed-text').addEventListener('input', updateCount);
  if (textMax !== Infinity) $('#ed-text').maxLength = textMax;
  const tooLong = (text) => charCount(text) > textMax;   // 저장 / 미리보기에서 다시 검증
  function openEditor(id) {
    const n = tree.nodes.get(id); if (!n) return;
    editing = id; targetId = id; render();
    $('#ed-ctx').textContent = n.text;   // 선택한 기존 문장 (읽기 전용 표시)
    $('#ed-text').value = ''; $('#ed-name').value = ''; updateCount();
    applyConnectionUI();
    dlg.showModal(); $('#ed-text').focus();
  }
  // ── 출력 미리보기 popup (개발/검토용) ──
  //  · 미리보기를 열어도 아무것도 저장하지 않는다. [PNG + 기록 저장] 을 눌러야 exports/prints/ 에 PNG + JSON 이 한 쌍으로 저장된다.
  //  · 출력 영역(#print-sheet) 과 개발 UI(debug / 버튼 / 알림) 는 분리돼 있고, PNG 는 printData 만으로 canvas 에 직접 그린다.
  const pv = $('#print-preview'), Related = window.PlantTreeRelated, Print = window.PlantTreePrint, PrintRender = window.PlantTreePrintRender;
  const pvNotice = window.PlantTreeNotice.createNotice({ els: { root: pv.querySelector('.notice'), message: pv.querySelector('.notice-message'), ok: pv.querySelector('.notice-ok') }, okText: CFG.UI_TEXT.OK });
  pv.addEventListener('cancel', (e) => { if (pvNotice.isOpen()) { e.preventDefault(); pvNotice.close(); } });   // ESC: 알림이 떠 있으면 알림만 닫는다
  let lastPrint = null, savingPrint = false;
  { const root = document.documentElement.style, P = CFG.PRINT;   // 출력 임시값은 config PRINT 한 곳 → CSS 변수
    root.setProperty('--seed-hover-scale', CFG.SEED_HOVER_SCALE); root.setProperty('--seed-hover-ms', CFG.SEED_HOVER_TRANSITION_MS + 'ms');
    root.setProperty('--print-width-mm', P.PAPER_WIDTH_MM); root.setProperty('--print-padding-x-mm', P.PADDING_X_MM); root.setProperty('--print-padding-y-mm', P.PADDING_Y_MM);
    root.setProperty('--print-caption-size-mm', P.CAPTION_SIZE_MM); root.setProperty('--print-caption-weight', P.CAPTION_WEIGHT); root.setProperty('--print-caption-line-height', P.CAPTION_LINE_HEIGHT); root.setProperty('--print-gap-caption-image-mm', P.GAP_CAPTION_IMAGE_MM); root.setProperty('--print-credit-size-mm', P.CREDIT_SIZE_MM); root.setProperty('--print-gap-image-credit-mm', P.GAP_IMAGE_CREDIT_MM);
    root.setProperty('--print-padding-bottom-mm', P.PADDING_BOTTOM_MM); root.setProperty('--print-image-width-mm', P.IMAGE_WIDTH_MM);
    root.setProperty('--print-body-size-mm', P.BODY_SIZE_MM); root.setProperty('--print-body-weight', P.BODY_WEIGHT); root.setProperty('--print-body-line-height', P.BODY_LINE_HEIGHT);
    root.setProperty('--print-attribution-weight', P.ATTRIBUTION_WEIGHT); root.setProperty('--print-gap-footer-mm', P.GAP_FOOTER_MM);
    root.setProperty('--print-footer-size-mm', P.FOOTER_SIZE_MM); root.setProperty('--print-footer-weight', P.FOOTER_WEIGHT); root.setProperty('--print-footer-line-height', P.FOOTER_LINE_HEIGHT);
    root.setProperty('--print-gap-image-body-mm', P.GAP_IMAGE_BODY_MM); root.setProperty('--print-gap-sentence-mm', P.GAP_SENTENCE_MM);
    root.setProperty('--print-gap-body-attribution-mm', P.GAP_BODY_ATTRIBUTION_MM); root.setProperty('--print-attribution-size-mm', P.ATTRIBUTION_SIZE_MM);
    root.setProperty('--print-attribution-line-height', P.ATTRIBUTION_LINE_HEIGHT); root.setProperty('--print-attribution-color', P.ATTRIBUTION_COLOR);
    $('#print-sheet').style.fontFamily = NODE_FONT_FAMILY; $('#ps-attr').style.fontFamily = CFG.FONT_FAMILY; $('#ps-caption').style.fontFamily = CFG.FONT_FAMILY; $('#ps-credit').style.fontFamily = CFG.FONT_FAMILY; $('#ps-foot').style.fontFamily = CFG.NODE_FONT_STACKS.myungjo; $('#ps-foot').textContent = P.FOOTER_TEXT; }   // 출처 = drawer 와 같은 고딕(FONT_FAMILY), 맨 아래 문구 = 명조

  // 출력 미리보기 (구현은 유지; participant 팝업의 접근 버튼만 제거했다. 나중에 출력 흐름에서 openPrintPreview 를 연결한다)
  /** 출력 composition (read-only: tree / 저장과 무관). selectedId 문장에 text/name 을 이을 때의 출력물. 새 문장이 tree 에 들어가기 전의 tree 로 계산해야 자기 자신이 related 로 뽑히지 않는다. */
  function composeFor(selectedId, text, name) {
    const rel = Related.findDiverseRelated({ tree, selectedNodeId: selectedId, newSentence: text, count: CFG.RELATED_OUTPUT_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: Seeds.byId,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY, relation: CFG.RELATION, context: CFG.CONTEXT });
    const sel = tree.nodes.get(selectedId);
    const out = Related.composeOutput({ relatedSentences: rel, relatedCount: CFG.RELATED_OUTPUT_COUNT, corpus: Related.corpusOf(tree), plant: Related.plantOf(tree, selectedId, Seeds.byId),   // plant = selected 문장의 home SEED (image 경로는 SEED metadata)
      selectedSentence: { id: selectedId, text: sel.text, name: sel.name }, newSentence: { text, name }, context: CFG.CONTEXT });
    const printData = Print.buildPrintData(out, CFG.SITE_TITLE), debugData = Print.buildDebugData(out);
    return { out, printData, debugData, record: Print.buildArchiveRecord({ out, title: CFG.SITE_TITLE, paperWidthMm: CFG.PRINT.PAPER_WIDTH_MM, archiveImageWidthPx: CFG.ARCHIVE_IMAGE_WIDTH_PX }) };
  }
  /** 사진 위 문구 "식물 이름, 학명" (Seeds.photoCaption). 사진이 없거나 문구가 없으면 ''. 미리보기와 PNG 가 같이 쓴다 */
  const captionOf = (pd) => (pd.plant && pd.plant.image && Seeds.byId[pd.plant.seedId] && Seeds.byId[pd.plant.seedId].photoCaption) || '';
  const creditOf = (pd) => (pd.plant && pd.plant.image && Seeds.byId[pd.plant.seedId] && Seeds.byId[pd.plant.seedId].photoCredit) || '';   // 사진 아래 출처
  const openPrintPreview = () => {
    const text = $('#ed-text').value.trim(), name = $('#ed-name').value.trim();
    if (!text) { $('#ed-text').focus(); return; }
    if (tooLong(text)) { updateCount(); notice.show(CFG.UI_TEXT.TEXT_TOO_LONG); return; }
    const comp = composeFor(editing, text, name), out = comp.out, printData = comp.printData, debugData = comp.debugData;
    lastPrint = { printData, record: comp.record };
    // 출력 영역: printData 만 사용
    const body = $('#ps-body'); body.textContent = '';
    for (const t of printData.sentences) { const p = document.createElement('p'); p.textContent = t; body.appendChild(p); }
    const cap = $('#ps-caption'), capText = captionOf(printData); cap.textContent = capText; cap.hidden = !capText;
    const pimg = $('#ps-plant'), cred = $('#ps-credit'), credText = creditOf(printData); cred.textContent = credText; cred.hidden = !credText;
    pimg.onload = () => { cap.hidden = !capText; cred.hidden = !credText; };
    pimg.onerror = () => { pimg.hidden = true; cap.hidden = true; cred.hidden = true; };
    if (printData.plant && printData.plant.image) { pimg.src = printData.plant.image; pimg.alt = printData.plant.name; pimg.hidden = false; } else { pimg.removeAttribute('src'); pimg.hidden = true; }
    const attr = $('#ps-attr'); attr.textContent = printData.attributionText; attr.hidden = !printData.attributionText;   // 이름이 없으면 영역 자체를 숨긴다
    // 개발 UI: debugData + related 출처
    const o = debugData.ordering;
    $('#pv-debug').textContent = (out.plant ? 'plant: ' + out.plant.name + ' (' + out.plant.seedId + ')\n\n' : '') + out.debug.map((d, i) => (i + 1) + '. [' + d.role + (d.seedName ? ' / ' + d.seedName : '') + (d.score != null ? ' / sem ' + d.semanticScore + ' +tree ' + d.sameTreeBonus + ' +dist ' + d.treeDistanceBonus + ' +relation ' + (d.relationScore || 0) + (d.relationSignals && d.relationSignals.length ? ' (' + d.relationSignals.join('/') + ' ← ' + d.relationFrom + ')' : '') + (d.diversity ? ' −redundancy ' + d.diversity.redundancyPenalty + ' = final ' + d.diversity.finalCandidateScore : '') : '') + (d.diversity ? ' · sim↔prev ' + d.diversity.maxSimilarity + ' → penalty ' + d.diversity.penalty + (d.diversity.nearDuplicate ? ' · near-dup ' + d.diversity.nearDuplicate.similarity + '↔' + d.diversity.nearDuplicate.to + ' −' + d.diversity.nearDuplicatePenalty : '') + ' → adjusted ' + d.diversity.adjusted : '') + ']').join('\n')
      + '\n\n' + debugData.transitions.map((t) => t.from + ' → ' + t.to + ' : ' + t.connectionScore + '  (semantic ' + t.semanticScore
        + (t.questionBonus ? ' +question ' + t.questionBonus : '') + (t.contrastBonus ? ' +contrast ' + t.contrastBonus : '') + (t.causeBonus ? ' +cause ' + t.causeBonus : '')
        + (t.consequenceBonus ? ' +consequence ' + t.consequenceBonus : '') + (t.expansionBonus ? ' +expansion ' + t.expansionBonus : '')
        + (t.perspectiveShiftBonus ? ' +shift ' + t.perspectiveShiftBonus + ' ' + t.shift : '') + (t.redundancyPenalty ? ' −redundancy ' + t.redundancyPenalty : '') + ')').join('\n') + '\nsequenceScore ' + o.score + ' (' + o.permutations + '개 평가 / selected→new 만족 ' + o.validPermutations + '개, ' + o.ms.toFixed(1) + 'ms)';
    $('#pv-debug').style.whiteSpace = 'pre-wrap';
    $('#pv-status').textContent = '';
    pv.showModal();
  };
  { const b = $('#ed-preview'); if (b) b.onclick = openPrintPreview; }   // 버튼이 없으면 연결하지 않는다

  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image load failed')); im.src = src; });
  const blobToBase64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
  /** printData → PNG blob (canvas 직접 렌더링; popup screenshot 아님). widthPx = raster 폭 */
  async function renderPrintPng(pd, widthPx) {
    await loadNodeFonts(4000); if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const imgEl = pd.plant && pd.plant.image ? await loadImage(pd.plant.image).catch(() => null) : null;
    const mctx = document.createElement('canvas').getContext('2d');
    const layout = PrintRender.layoutPrint(pd, { print: CFG.PRINT, widthPx, fontFamily: NODE_FONT_FAMILY, attributionFontFamily: CFG.FONT_FAMILY, footerFontFamily: CFG.NODE_FONT_STACKS.myungjo, caption: imgEl ? captionOf(pd) : '', credit: imgEl ? creditOf(pd) : '',
      measure: (t, f) => { mctx.font = f; return mctx.measureText(t).width; }, image: imgEl && { width: imgEl.naturalWidth, height: imgEl.naturalHeight } });
    const canvas = PrintRender.renderToCanvas(document.createElement('canvas'), layout, imgEl);
    const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
    return { blob, layout };
  }
  /** TREE 저장 성공 뒤에만 호출: archive(PNG+JSON) 저장 → 서버가 같은 PNG 를 프린터로 출력. 어느 단계가 실패해도 TREE / archive 는 그대로, 재시도하지 않는다. */
  async function archiveAndPrint(comp) {
    try {
      const { blob } = await renderPrintPng(comp.printData, CFG.ARCHIVE_IMAGE_WIDTH_PX);
      const rasterW = CFG.PRINTER_IMAGE_WIDTH_PX;   // null = archive PNG 를 그대로 출력
      const printBlob = rasterW && rasterW !== CFG.ARCHIVE_IMAGE_WIDTH_PX ? (await renderPrintPng(comp.printData, rasterW)).blob : null;
      const r = await Print.savePrintArchive({ fetchImpl: (u, o) => fetch(u, Auth.withAuth(o, authRole)), pngBase64: await blobToBase64(blob), metadata: Object.assign({}, comp.record, { createdAt: new Date().toISOString() }),
        print: true, printPngBase64: printBlob ? await blobToBase64(printBlob) : undefined });
      if (!r.ok) throw new Error(r.error);
      if (r.print && r.print.status === 'failed') throw new Error('print failed: ' + r.print.error);
    } catch (e) { console.warn('[print]', e && e.message ? e.message : e); notice.show(CFG.UI_TEXT.PRINT_FAILED); }   // 서버가 꺼져 있는 등 (disabled 는 조용히 넘어간다)
  }
  $('#pv-save').onclick = async () => {
    if (!lastPrint || savingPrint) return;
    savingPrint = true; $('#pv-save').disabled = true; $('#pv-status').textContent = '';
    try {   // 저장 과정은 tree / composition 데이터를 읽기만 한다 → 실패해도 TREE state 는 그대로
      const { blob, layout } = await renderPrintPng(lastPrint.printData, CFG.ARCHIVE_IMAGE_WIDTH_PX);
      const r = await Print.savePrintArchive({ fetchImpl: (u, o) => fetch(u, Auth.withAuth(o, authRole)), pngBase64: await blobToBase64(blob), metadata: Object.assign({}, lastPrint.record, { createdAt: new Date().toISOString() }) });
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
    try { if (!(await ensureCanWrite(true))) return; } finally { saving = false; }   // 실패하면 창/입력 유지, 저장만 막힘
    const text = $('#ed-text').value.trim(), name = $('#ed-name').value.trim();
    if (!text) { $('#ed-text').focus(); return; }
    if (tooLong(text)) { dlg.close(); notice.show(CFG.UI_TEXT.TEXT_TOO_LONG); return; }   // 저장 버튼에서도 다시 검증. 안내(.notice)는 showModal 된 editor 뒤에 가려지므로 content-rejected 와 같이 editor 를 먼저 닫는다 (저장 안 함 / TREE 변경 없음)
    if (contentBlocked(text, name)) { dlg.close(); notice.show(CFG.UI_TEXT.CONTENT_REJECTED); return; }   // 표현 필터: 저장 안 함 / TREE 변경 없음. 안내(.notice)는 일반 fixed 요소라 showModal 된 editor 뒤에 가려지므로 editor 를 먼저 닫는다 (서버 422 content-rejected 는 editor 를 이미 닫은 뒤라 같은 모양). 다시 열면 입력은 기존대로 비워진다
    dlg.close();
    let comp = null;   // composition 은 새 문장이 tree 에 들어가기 전의 tree 로 계산한다 (read-only). 실패하면 출력만 건너뛴다
    try { comp = composeFor(editing, text, name); } catch (e) { console.warn('[print] composition failed', e); }
    cancelAnim(); const from = snapshotPositions();
    tree.setFixedObstacles(seedObstacles());   // 화면에 있는 공중 씨앗 bbox 를 고정 장애물로 (새 문장 + local repair 만 피한다)
    const r = tree.addChild(editing, { text, name });   // 선택한 문장의 child 로만 추가
    if (r.unresolved) { notice.show(CFG.UI_TEXT.NO_SPACE); lastReport = Object.assign({}, r, { unresolvedCount: 1 }); renderPanel(+svg.getAttribute('width'), +svg.getAttribute('height')); return; }
    lastAdded.push(r.node.id);
    const st = await commit(r, [r.node.id], from);
    // 순서: TREE PUT 성공('saved') → composition → archive 저장 → 프린터. 409 / offline / local(서버 미사용) / composition 실패면 출력하지 않는다
    if (st === 'saved') { if (comp) archiveAndPrint(comp); else notice.show(CFG.UI_TEXT.PRINT_FAILED); }
  }
  // participant 는 새 문장 추가(child) 만 한다. 기존 문장 수정 / 삭제는 admin.html 에서만 가능하다 (이 화면에는 해당 코드 경로가 없다).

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
  // 식물 설명: 서버(GET /api/seed-descriptions)에서 읽는다 — 모든 역할이 같은 값. drawer 를 열 때마다 다시 읽어 admin 의 수정이 바로 보인다. 비어 있으면 설명 영역이 숨겨진다
  let seedDescriptions = {};
  const refreshDescriptions = () => window.PlantTreeSeedDescriptions.load().then((d) => { seedDescriptions = d; drawer.refresh(); }).catch(() => { /* 서버 없음: 이전 값 유지 */ });
  const drawer = SeedDrawer.createSeedDrawer({
    seeds: Seeds.byId, describe: (id) => seedDescriptions[id] || '',
    renderDescription: (text, els) => {   // 맨 앞 "라벨: 값" 줄 → 사진 아래 오른쪽 정보 / 나머지: 본문 [n] → 윗첨자, 줄 시작 "[n] 내용" → 하단 각주 (plain text → DOM, innerHTML 없음)
      const { info, rest } = window.PlantTreeInfo.split(text);
      window.PlantTreeInfo.render(document, els.facts, info);
      window.PlantTreeFootnotes.render(document, els.description, els.footnotes, rest);
    },
    els: { root: $('#seed-drawer'), title: $('#seed-drawer-title'), facts: $('#seed-drawer-facts'), image: $('#seed-drawer-image'), imagePlaceholder: $('#seed-drawer-image-ph'),
      description: $('#seed-drawer-desc'), footnotes: $('#seed-drawer-notes'), close: $('#seed-drawer-close') },
    onToggle: (open) => { $('#stage').classList.toggle('drawer-open', open); if (open) refreshDescriptions(); },   // sun indicator 위치만 정리 (layout 영향 없음)
  });
  // ── 알림 popup (viewport overlay; TREE canvas / drawer / solver 와 무관). 문구는 config UI_TEXT ──
  const notice = window.PlantTreeNotice.createNotice({ els: { root: $('#notice'), message: $('#notice .notice-message'), ok: $('#notice .notice-ok') }, okText: CFG.UI_TEXT.OK });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (notice.isOpen()) { notice.close(); return; }
    if (drawer.isOpen() && !dlg.open) drawer.close();
  });

  // 공중 씨앗 click → 같은 seedId 의 기존 식물 drawer (문장 작성 / node 선택 / 새 SEED 없음). 가로선 아래 씨앗도 click 으로만 drawer 를 연다 (아래 svg click handler) — hover 는 크기만 바뀐다
  floatSvg.addEventListener('click', (e) => { const el = e.target.closest('.floating-seed'); if (!el) return; e.stopPropagation(); drawer.open(el.dataset.seed); });
  svg.addEventListener('click', async (e) => {
    const icon = e.target.closest('.seed-icon-wrap');   // 씨앗 그림 → 식물 설명 drawer (문장 작성은 열지 않는다)
    if (icon) { const sg = icon.closest('.node.seed'); if (sg) { drawer.open(sg.dataset.id); if (labMode) { targetId = sg.dataset.id; render(); } } return; }   // Lab 의 개발 패널만 targetId 를 쓴다
    const g = e.target.closest('.node');
    if (!g) return;
    if (g.classList.contains('seed')) return;   // SEED root 는 문장이 아니다 (씨앗 그림 클릭은 위에서 drawer 로 처리)
    if (!canInteract) return;   // viewer: 문장 (첫 문장 포함)은 선택 / 입력 팝업 없음 (CSS 로 이미 클릭이 안 되고, 여기서도 한 번 더 막는다)
    if (!(await ensureCanWrite())) return;   // 장애 중 / 작성 권한 없음이면 새 문장 작성을 시작하지 않는다 (장애는 상단 status, 권한은 안내 popup)
    openEditor(g.dataset.id);   // 첫 문장(intro)도 다른 문장과 같은 add-child 흐름 (120자 제한 포함)
  });

  // ── idle sway (visual only): 입력이 CFG.SWAY.IDLE_START_MS 동안 없으면 svg 에 class 'sway' 를 붙여 CSS animation 을 켠다. 입력이 있으면 즉시 떼고 원래 위치로 돌려보낸다.
  //    layout 좌표 / solver / 저장 데이터와 무관하다 (draw() 가 만든 wrapper 의 CSS transform 만 움직인다). 상세: src/sway.js, index.html 의 .sway-* CSS
  const swayCfg = CFG.SWAY, reducedMotionQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  svg.style.setProperty('--sway-return', swayCfg.RETURN_MS + 'ms');
  function swayStopSmooth() {   // class 만 떼면 중간 위치에서 툭 끊긴다 → 현재 transform 을 잡아 둔 뒤 transition 으로 원래 위치로 돌려보낸다
    const els = svg.querySelectorAll('.sway-tree, .sway-node'), cur = Array.from(els, (el) => getComputedStyle(el).transform);
    svg.classList.remove('sway');
    els.forEach((el, i) => { el.style.transition = 'none'; el.style.transform = cur[i]; });
    void svg.getBoundingClientRect();   // 잡아 둔 값을 먼저 적용(flush)
    els.forEach((el) => { el.style.transition = ''; el.style.transform = ''; });
  }
  const swayCtl = !swayCfg.ENABLED || labMode ? null : window.PlantTreeSway.createIdleSway({   // Layout Lab(admin) 에는 적용하지 않는다
    idleMs: swayCfg.IDLE_START_MS,
    isBlocked: () => drawer.isOpen() || document.hidden || !!anim,   // drawer / 성장 애니메이션 중에는 시작하지 않는다 (popup 이 열려 있어도 뒤 화면은 계속 흔들린다)
    reducedMotion: () => !!(reducedMotionQ && reducedMotionQ.matches),   // prefers-reduced-motion: 시작하지 않는다 (CSS 도 이중으로 끈다)
    onStart: () => svg.classList.add('sway'), onStop: swayStopSmooth,
    now: () => performance.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
  });
  if (swayCtl) {
    const inPopup = (e) => !!(e.target && e.target.closest && e.target.closest('dialog, .notice'));   // popup 안의 입력(타이핑 / 클릭)은 뒤 화면 sway 를 멈추지 않는다
    const act = (e) => { if (e && inPopup(e)) return; swayCtl.activity(); };
    for (const t of ['pointerdown', 'mousedown', 'click', 'touchstart', 'keydown', 'wheel']) window.addEventListener(t, act, { passive: true, capture: true });
    let lx = null, ly = null;   // 움직임이 없는 가짜 mousemove(layout 변화로 브라우저가 보내는 것)는 입력으로 보지 않는다
    for (const t of ['pointermove', 'mousemove']) window.addEventListener(t, (e) => { if (e.clientX === lx && e.clientY === ly) return; lx = e.clientX; ly = e.clientY; if (inPopup(e)) return; swayCtl.activity(); }, { passive: true, capture: true });
    dlg.addEventListener('close', act);   // editor 가 닫히면 그때부터 다시 idle 시간을 센다
    swayCtl.start();
  }

  // ── Layout Lab (개발 도구): admin.html 의 iframe(index.html?lab=1)에서만 mount 한다. 일반 participant 실행에서는 파일도 불러오지 않고 handler 도 연결하지 않는다 ──
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load failed: ' + src)); document.head.appendChild(s); });
  async function mountLab() {
    for (const f of ['src/test-sentences.js', 'src/test-fixture.js', 'src/layout-lab.js']) await loadScript(f);
    window.PlantTreeLayoutLab.mount({
      dev, PlantTree, Seeds, measure, NODE_MODE, SOLVER, NODE_FONT, newTree, ensureIntros, introTextsOf, commit, cancelAnim, snapshotPositions, render, frameInitial, scrollToSeed,
      get tree() { return tree; }, set tree(v) { tree = v; }, get targetId() { return targetId; }, set targetId(v) { targetId = v; },
      get lastAdded() { return lastAdded; }, set lastAdded(v) { lastAdded = v; }, get lastReport() { return lastReport; }, get offline() { return offline; },
      resetView() { prevCanvas = null; frameState = null; },   // 초기화 / 불러오기 후 camera 를 다시 framing
    });
  }

  /** 순바탕 웹폰트(src/fonts.css)를 쓰기 전에 받는다: canvas measureText 는 로딩 전이면 fallback(serif) 폭을 돌려주므로, 측정(layout)보다 먼저 끝나야 렌더링과 측정이 같은 폰트가 된다.
   *  CDN 이 느리거나 실패해도 timeoutMs 뒤에는 그대로 진행한다 (문장은 serif 로 보인다). */
  const loadNodeFonts = (timeoutMs) => {
    if (!(document.fonts && document.fonts.load)) return Promise.resolve();
    const all = Promise.all([document.fonts.load(`${CFG.FONT_WEIGHT} ${CFG.FONT_SIZE}px ${NODE_FONT_FAMILY}`, '가나다abc').catch(() => null)]);
    return Promise.race([all, new Promise((r) => setTimeout(r, timeoutMs))]);
  };
  async function boot() {
    await loadNodeFonts(4000); widthCache.clear();   // 위 let tree = newTree() 가 fallback 폰트로 잰 폭을 버린다
    await loadSeedArt();
    refreshDescriptions();
    try { const r = await repo.load(); tree = parseTree(r.tree) || newTree(); } catch (e) { tree = newTree(); }
    targetId = tree.roots[0];
    booted = true;
    render();
    frameInitial();
    if (labMode) Auth.fetchRole('admin').then((info) => { if (Auth.canWrite(info, 'admin')) return mountLab(); }).catch((e) => console.error('Layout Lab', e));   // admin role 이 확인된 경우에만 Lab 을 불러온다
    if (isDefaultVariant) { refreshRole(); setInterval(refreshRole, 15000); }
    if (isDefaultVariant) { if (repo.version === null) setOffline(true); setTimeout(monitor, CFG.CONNECTION.CHECK_INTERVAL_MS); }   // 서버 없이 시작해도 localStorage cache 로 읽기 전용 표시
  }
  boot();
})();
