(function () {
  'use strict';
  const CFG = window.PlantTreeConfig;
  const { PlantTree } = window.PlantTreeLayout;
  const $ = (s) => document.querySelector(s);
  const svg = $('#tree'), viewport = $('#viewport'), dlg = $('#editor');

  // ── 노드 크기 모드: ?nodeSize=fixed | measured (기본 measured) ──
  const qp = new URLSearchParams(location.search).get('nodeSize');
  const NODE_MODE = qp === 'fixed' || qp === 'measured' ? qp : 'measured';
  const qs = new URLSearchParams(location.search).get('solver');
  const SOLVER = qs === 'legacy' || qs === 'repair' ? qs : CFG.INSERT_SOLVER;   // legacy 는 benchmark/debug 비교용
  const STORAGE_KEY = CFG.STORAGE_KEY + ':' + NODE_MODE + (SOLVER === 'legacy' ? ':legacy' : ''); // 좌표가 다르므로 저장소를 분리
  { const other = NODE_MODE === 'fixed' ? 'measured' : 'fixed', a = $('#mode-link');
    a.href = `?nodeSize=${other}&solver=${SOLVER}`; a.textContent = `현재: ${NODE_MODE} → ${other} 모드로 전환`;
    const o2 = SOLVER === 'legacy' ? 'repair' : 'legacy', b = $('#solver-link');
    b.href = `?nodeSize=${NODE_MODE}&solver=${o2}`; b.textContent = `solver: ${SOLVER} → ${o2} (비교용)`; }

  // ── 타이포그래피: config.js 가 유일한 원본. 측정(canvas)과 렌더링(SVG)이 같은 값을 쓴다 ──
  document.documentElement.style.setProperty('--font', CFG.FONT_FAMILY);
  svg.style.fontFamily = CFG.FONT_FAMILY;
  svg.style.fontSize = CFG.FONT_SIZE + 'px';

  const ctx = document.createElement('canvas').getContext('2d');
  const widthCache = new Map();
  const measure = (s, weight) => {
    const wt = weight || CFG.FONT_WEIGHT, key = wt + '|' + s;
    let w = widthCache.get(key);
    if (w === undefined) {
      ctx.font = `${wt} ${CFG.FONT_SIZE}px ${CFG.FONT_FAMILY}`;
      w = ctx.measureText(s).width;
      widthCache.set(key, w);
    }
    return w;
  };
  const newTree = () => new PlantTree({ measure, nodeMode: NODE_MODE, solver: SOLVER });

  // ── 상태 ──────────────────────────────────────────────────────
  let tree = load() || newTree();
  let targetId = tree.roots[0];
  let lastReport = null, movedIds = new Set(), freshIds = new Set(), lastAdded = [];
  let prevCanvas = null;

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? PlantTree.fromJSON(JSON.parse(raw), { measure, nodeMode: NODE_MODE, solver: SOLVER }) : null;
    } catch (e) { return null; }
  }
  function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(tree.toJSON())); } catch (e) { /* ignore */ } }

  // ── 렌더링 ────────────────────────────────────────────────────
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render() {
    tree.recompute();
    const M = CFG.CANVAS_MARGIN, dbg = $('#dbg').checked;
    const b = tree.bounds();
    const width = Math.ceil(b.maxX - b.minX + 2 * M), height = Math.ceil(b.maxY + 2 * M);
    const ox = M - b.minX;                 // data x → screen x
    const X = (x) => x + ox, Y = (y) => height - M - y; // data y(up) → screen y(down)

    let out = `<line id="ground" x1="0" x2="${width}" y1="${Y(0) + 0.5}" y2="${Y(0) + 0.5}"/>`;
    for (const n of tree.order) {
      if (!n.parentId) continue;
      const [p0, p1, p2, p3] = tree.branchBezier(n);
      if (n.deleted && !CFG.SHOW_DELETED_BRANCH) continue;
      out += `<path class="branch${n.deleted ? ' deleted' : ''}" d="M${X(p0[0])},${Y(p0[1])} C${X(p1[0])},${Y(p1[1])} ${X(p2[0])},${Y(p2[1])} ${X(p3[0])},${Y(p3[1])}"/>`;
    }
    const hl = $('#hl').checked;
    for (const n of tree.order) {
      if (n.deleted) continue;   // soft-deleted: text 는 렌더하지 않고(클릭/편집 불가), branch 는 위에서 SHOW_DELETED_BRANCH 로 따로 제어
      const cls = ['node', n.parentId ? '' : 'seed', n.id === targetId ? 'target' : '',
        hl && movedIds.has(n.id) ? 'moved' : '', hl && freshIds.has(n.id) ? 'fresh' : ''].filter(Boolean).join(' ');
      // 박스(border/fill)는 그리지 않는다. 투명한 hit area 만 실측 박스 크기로 둔다. 이름(name)은 표시하지 않는다.
      let g = `<g class="${cls}" data-id="${n.id}" transform="translate(${X(n.x - n.w / 2)},${Y(n.top)})">` +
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
    if (prevCanvas) {
      viewport.scrollLeft += ox - prevCanvas.ox;
      viewport.scrollTop += height - prevCanvas.height;
    }
    prevCanvas = { ox, height, X, Y };
    renderPanel(width, height);
  }

  function renderPanel(width, height) {
    const t = tree.nodes.get(targetId);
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
      if (r.batch) lines.push(`(배치 ${r.batch}회 합계)`);
    } else lines.push('아직 동작 없음');
    lines.push('');
    lines.push(`모드 ${NODE_MODE} · solver ${SOLVER}`);
    lines.push(`노드 ${tree.nodes.size}개 · 캔버스 ${width}×${height}`);
    lines.push(`겹침/가지관통 ${conflicts === 0 ? '<span class="ok">0 ✓</span>' : '<span class="bad">' + conflicts + ' ✗</span>'}`);
    $('#stats').innerHTML = lines.map((l) => (l.startsWith('겹침') ? l : esc(l).replace(/&lt;/g, '<'))).join('\n');
  }

  function scrollToSeed() {
    const s = tree.nodes.get(tree.roots[0]);
    if (!s || !prevCanvas) return;
    viewport.scrollLeft = prevCanvas.X(s.x) - viewport.clientWidth / 2;
    viewport.scrollTop = viewport.scrollHeight;
  }

  // ── 동작 후 공통 처리 ─────────────────────────────────────────
  function commit(report, fresh) {
    lastReport = report;
    movedIds = new Set(report ? report.movedIds : []);
    freshIds = new Set(fresh || []);
    save();
    render();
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
    for (let i = 0; i < n; i++) {
      if (!tree.nodes.has(parentId)) break;
      const r = tree.addChild(parentId, { text: sample(), name: '' });
      if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; strategies.push('unresolved'); break; }   // atomic: 변경 없음
      ids.push(r.node.id); lastAdded.push(r.node.id);
      strategies.push(r.strategy);
      agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp);
      agg.totalDisp += r.totalDisp; agg.growth += r.growth; agg.stage = r.stage; agg.evals = (agg.evals || 0) + (r.evals || 0); agg.ms = (agg.ms || 0) + (r.ms || 0);
      r.movedIds.forEach((id) => { if (!agg.movedIds.includes(id)) agg.movedIds.push(id); });
    }
    agg.strategy = [...new Set(strategies)].join(', ');
    if (n === 1) agg.batch = 0;
    commit(agg, ids);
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
    $('#ed-delete').disabled = !n.parentId && tree.roots.length <= 1;
    $('#ed-delete').title = $('#ed-delete').disabled ? '마지막 SEED 는 삭제할 수 없습니다' : '';
    dlg.showModal(); $('#ed-text').focus();
  }
  dlg.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => {
    const n = tree.nodes.get(editing); if (!n) return;
    const edit = r.value === 'edit' && r.checked;
    if (!r.checked) return;
    $('#ed-text').value = edit ? n.text : ''; $('#ed-name').value = edit ? n.name : '';
  }));
  $('#ed-cancel').onclick = () => dlg.close();
  $('#ed-save').onclick = saveEditor;
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEditor(); } });
  function saveEditor() {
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
      const r = tree.addChild(editing, { text, name });
      if (r.unresolved) { alert('이 위치에는 문장을 추가할 공간을 만들지 못했습니다. 배치는 바뀌지 않았습니다. (unresolved)'); lastReport = Object.assign({}, r, { unresolvedCount: 1 }); renderPanel(+svg.getAttribute('width'), +svg.getAttribute('height')); return; }
      lastAdded.push(r.node.id); commit(r, [r.node.id]);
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

  svg.addEventListener('click', (e) => {
    const g = e.target.closest('.node');
    if (g) openEditor(g.dataset.id);
  });

  // ── 패널 버튼 ────────────────────────────────────────────────
  if (!CFG.SHOW_DELETE_BUTTON) document.querySelectorAll('[data-act=undo-add],[data-act=delete-target]').forEach((b) => (b.hidden = true));
  $('#hl').addEventListener('change', render);
  $('#dbg').addEventListener('change', render);
  $('#panel').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const n = +btn.dataset.n || 1;
    switch (btn.dataset.act) {
      case 'add': addMany(targetId, n); break;
      case 'seed-child': targetId = tree.roots[0]; addMany(targetId, 1); break;
      case 'mid': targetId = pickMiddleNode().id; addMany(targetId, 1); break;
      case 'tight': targetId = pickTightNode().id; addMany(targetId, 1); break;
      case 'demo': {
        const mid = demoDense(); addMany(mid.id, 2); scrollToSeed(); break;
      }
      case 'undo-add': {
        while (lastAdded.length && !tree.nodes.has(lastAdded[lastAdded.length - 1])) lastAdded.pop();
        const id = lastAdded.pop(); if (id) deleteNode(id);
        break;
      }
      case 'delete-target': deleteNode(targetId); break;
      case 'random': {
        const agg = { strategy: '랜덤', moved: 0, maxDisp: 0, totalDisp: 0, growth: 0, movedIds: [], batch: n };
        const strategies = {};
        for (let i = 0; i < n; i++) {
          const ids = tree.solid.map((x) => x.id);
          const inner = tree.solid.filter((x) => x.children.length).map((x) => x.id);
          const pid = inner.length && Math.random() < 0.6 ? pick(inner) : pick(ids);
          const r = tree.addChild(pid, { text: sample(), name: '' });
          if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; continue; }   // atomic: 변경 없음
          lastAdded.push(r.node.id);
          const k = r.strategy.split('/')[0]; strategies[k] = (strategies[k] || 0) + 1;
          agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp); agg.totalDisp += r.totalDisp; agg.growth += r.growth;
        }
        agg.strategy = Object.entries(strategies).map(([k, v]) => `${k}×${v}`).join(' ');
        commit(agg, []);
        break;
      }
      case 'reset':
        if (!confirm('모든 노드를 지우고 SEED 1개로 초기화할까요?')) break;
        tree = newTree(); targetId = tree.roots[0]; lastAdded = []; prevCanvas = null;
        commit(null, []); scrollToSeed(); break;
      case 'export': {
        const json = JSON.stringify(tree.toJSON());
        (navigator.clipboard ? navigator.clipboard.writeText(json) : Promise.reject()).then(
          () => alert('JSON 을 클립보드에 복사했습니다.'), () => prompt('JSON', json));
        break;
      }
      case 'import': {
        const raw = prompt('JSON 붙여넣기'); if (!raw) break;
        try { tree = PlantTree.fromJSON(JSON.parse(raw), { measure, nodeMode: NODE_MODE, solver: SOLVER }); targetId = tree.roots[0]; lastAdded = []; prevCanvas = null; commit(null, []); scrollToSeed(); }
        catch (err) { alert('불러오기 실패: ' + err.message); }
        break;
      }
      case 'center': scrollToSeed(); break;
    }
  });

  // 외부(테스트/콘솔)에서 접근 가능하게
  window.plantTreeLab = { nodeMode: NODE_MODE, solver: SOLVER, get tree() { return tree; }, render, addMany, demoDense };

  render();
  scrollToSeed();
})();
