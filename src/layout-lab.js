/*
 * Layout Lab (개발 / 진단 도구). admin.html 의 "개발 도구" 영역(iframe → index.html?lab=1)에서만 mount 된다.
 *  - participant 일반 실행에서는 이 파일을 불러오지도, handler 를 연결하지도 않는다 (src/app.js 의 labMode 조건 참고).
 *  - TREE 를 바꾸는 동작(자식 추가 / 랜덤 / 초기화 / JSON 불러오기 / 테스트 문장)은 모두 app.js 의 commit() → save() 를 거친다.
 *    즉 서버 저장은 항상 PUT { baseVersion } 이고, stale 이면 기존 409 규칙(서버 보호 + 최신 TREE 재로딩)이 그대로 적용된다.
 *  - 참고: admin 인증은 아직 없다. 외부 공개 전에 HTTPS + admin authentication 이 필요하다.
 */
(function () {
  'use strict';
  const CFG = window.PlantTreeConfig;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PANEL_HTML = `<aside id="panel">
  <h1>🌱 Plant Tree — Layout Lab</h1>
  <p class="sub">노드를 클릭하면 문장 추가창이 열립니다. 아래 버튼으로 테스트 상황을 반복할 수 있어요.</p>

  <div id="target-info"></div>
  <div class="row">
    <span class="seg" title="자동 추가 시 문장 길이">
      <label><input type="radio" name="len" value="short"><span>짧게</span></label>
      <label><input type="radio" name="len" value="mix" checked><span>섞기</span></label>
      <label><input type="radio" name="len" value="long"><span>길게</span></label>
    </span>
  </div>

  <h2>선택 노드에 자식 추가</h2>
  <div class="row">
    <button data-act="add" data-n="1">+1</button>
    <button data-act="add" data-n="2">+2</button>
    <button data-act="add" data-n="3">+3</button>
    <button data-act="add" data-n="4">+4</button>
  </div>

  <h2>시나리오</h2>
  <div class="row">
    <button data-act="seed-child">SEED에 자식 1개</button>
    <button data-act="mid">중간 노드에 추가</button>
    <button data-act="tight">빽빽한 곳에 추가</button>
    <button data-act="demo">공간 부족 데모</button>
  </div>

  <h2>대량 생성 (스크롤 확인)</h2>
  <div class="row">
    <button data-act="random" data-n="10">랜덤 +10</button>
    <button data-act="random" data-n="40">랜덤 +40</button>
    <button data-act="random" data-n="100">랜덤 +100</button>
    <button data-act="reset" class="danger">초기화</button>
  </div>

  <h2>관련 문장 찾기 (개발용)</h2>
  <div class="row"><button type="button" id="rel-fixture">테스트 문장 100개 불러오기</button></div>
  <div id="rel-status" class="rel-box" hidden></div>
  <div id="rel-selected" class="rel-box"></div>
  <textarea id="rel-new" rows="2" placeholder="새 문장"></textarea>
  <div class="row"><button type="button" id="rel-find">관련 문장 찾기</button></div>
  <div id="rel-results"></div>
  <div id="rel-compose" hidden><h2>출력 순서 미리보기</h2><ol></ol></div>

  <h2>마지막 동작 결과</h2>
  <div id="stats"></div>
  <div class="row" style="margin-top:8px">
    <label><input type="checkbox" id="hl" checked> 이동한 노드 강조(주황) / 새 노드(초록)</label>
  </div>
  <div class="row" style="margin-top:6px">
    <label><input type="checkbox" id="dbg"> 디버그: 측정 박스 표시</label>
  </div>
  <div class="row" style="margin-top:6px">
    <a id="mode-link"></a>
  </div>
  <div class="row" style="margin-top:2px">
    <a id="solver-link"></a>
  </div>
  <div class="row" style="margin-top:2px">
    <a id="font-link"></a>
  </div>
  <div class="row" style="margin-top:8px">
    <button data-act="export">JSON 복사</button>
    <button data-act="import">JSON 불러오기</button>
    <button data-act="center">SEED로 이동</button>
  </div>
</aside>`;

  /** @param A app.js 가 넘기는 좁은 API (tree / targetId / lastAdded / lastReport 접근자 + commit·render 등) */
  function mount(A) {
    document.body.insertAdjacentHTML('afterbegin', PANEL_HTML);
    document.body.classList.add('lab');
    A.dev.hl = $('#hl').checked; A.dev.dbg = $('#dbg').checked;   // 강조 표시는 Lab 에서만 켜진다
{ const other = A.NODE_MODE === 'fixed' ? 'measured' : 'fixed', a = $('#mode-link'), fo = A.NODE_FONT === 'sans' ? 'myungjo' : 'sans', q = (m, s, f) => `?lab=1&nodeSize=${m}&solver=${s}&font=${f}`   /* 상대 URL: 현재 origin 그대로, query 만 바뀐다 */;
        a.href = q(other, A.SOLVER, A.NODE_FONT); a.textContent = `현재: ${A.NODE_MODE} → ${other} 모드로 전환`;
        const o2 = A.SOLVER === 'legacy' ? 'repair' : 'legacy', b = $('#solver-link');
        b.href = q(A.NODE_MODE, o2, A.NODE_FONT); b.textContent = `solver: ${A.SOLVER} → ${o2} (비교용)`;
        const c = $('#font-link'); c.href = q(A.NODE_MODE, A.SOLVER, fo); c.textContent = `문장 글꼴: ${A.NODE_FONT} → ${fo} (비교용)`; }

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

  // ── intro invariant: 모든 SEED 는 intro 를 정확히 하나 가진다. 개발도구는 SEED root 에 직접 문장을 달지 않고 intro 아래에 단다 ──
  const requireIntros = () => A.ensureIntros(A.tree);   // 없는 intro 만 복구 (있으면 text / id 불변)
  const parentFor = (id) => { const n = A.tree.nodes.get(id); return n && !n.parentId ? A.Seeds.introId(id) : id; };   // root → 그 SEED 의 intro

  /** n개 연속 추가하고 결과를 합산한다. */
  function addMany(parentId, n) {
    requireIntros(); parentId = parentFor(parentId);
    const agg = { strategy: '', moved: 0, maxDisp: 0, totalDisp: 0, growth: 0, movedIds: [], batch: n };
    const ids = [];
    const strategies = [];
    A.cancelAnim(); const from = A.snapshotPositions();
    for (let i = 0; i < n; i++) {
      if (!A.tree.nodes.has(parentId)) break;
      const r = A.tree.addChild(parentId, { text: sample(), name: '' });
      if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; strategies.push('unresolved'); break; }   // atomic: 변경 없음
      ids.push(r.node.id); A.lastAdded.push(r.node.id);
      strategies.push(r.strategy);
      agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp);
      if (r.forest && r.forest.success) (agg.forest = agg.forest || []).push(r.forest);
      agg.totalDisp += r.totalDisp; agg.growth += r.growth; agg.stage = r.stage; agg.evals = (agg.evals || 0) + (r.evals || 0); agg.ms = (agg.ms || 0) + (r.ms || 0);
      r.movedIds.forEach((id) => { if (!agg.movedIds.includes(id)) agg.movedIds.push(id); });
    }
    agg.strategy = [...new Set(strategies)].join(', ');
    if (n === 1) agg.batch = 0;
    A.commit(agg, ids, from);
  }

  function pickMiddleNode() {
    const inner = A.tree.solid.filter((n) => n.parentId && n.children.length);
    return inner.length ? pick(inner) : pick(A.tree.solid.filter((n) => n.parentId)) || A.tree.solid[0];
  }
  function pickTightNode() {
    const slot = CFG.NODE_WIDTH + CFG.BOX_CLEARANCE; // 근접도 판정용 대략 값
    let best = [], score = -1;
    for (const n of A.tree.solid) {
      let c = 0;
      for (const o of A.tree.solid) if (o !== n && Math.abs(o.x - n.x) < 2.2 * slot && o.y >= n.y - 20 && o.y < n.top + 200) c++;
      if (c > score) { score = c; best = [n]; } else if (c === score) best.push(n);
    }
    return pick(best);
  }

  function demoDense() {
    A.tree = A.newTree(A.tree);
    A.lastAdded = [];
    const seedId = A.Seeds.introId(A.tree.roots[0]);   // 문장은 intro 아래에
    const mk = (pid, text) => A.tree.addChild(pid, { text, name: '' }).node;
    const l1 = ['잎', '비가 온다', '바람'].map((t) => mk(seedId, t));
    const l2 = [];
    for (const p of l1) for (const t of ['이슬', '새싹 하나가 올라온다']) l2.push(mk(p.id, t));
    for (const p of l2) mk(p.id, '봄');
    const mid = l2[2];
    A.targetId = mid.id;
    A.lastReport = null;
    A.commit(null, []);
    return mid;
  }


  // ── 테스트 fixture (개발용): TEST_SENTENCES 100개를 solver 없이 직접 배치한다. theme 은 평가용 표시일 뿐 알고리즘 입력이 아니다 ──
  const themeByText = new Map(Object.values(window.PlantTreeTestSentences.TEST_SENTENCES).flat().map((d) => [d.text, d.theme]));
  $('#rel-fixture').onclick = () => {
    if (!confirm('현재 트리를 지우고 테스트 문장 100개(SEED 5개 (문장은 25개씩, intro 유지))로 바꿀까요?')) return;
    A.cancelAnim();
    const fx = window.PlantTreeTestFixture.buildFixture({ PlantTree: A.PlantTree, measure: A.measure, nodeMode: A.NODE_MODE, solver: A.SOLVER, intros: true, introTexts: A.introTextsOf(A.tree) });
    A.tree = A.ensureIntros(fx.tree); A.targetId = A.tree.roots[0]; A.lastAdded = []; A.resetView();
    A.commit(null, []); A.frameInitial();
    const st = fx.stats, el = $('#rel-status'); el.hidden = false;
    el.textContent = `문장 ${st.total}개 (${Object.values(st.perTree).join(' / ')}) · 생성 ${st.ms.toFixed(1)}ms · 충돌 ${st.conflicts} · solver 미사용`;
  };

  // ── 관련 문장 찾기 (개발용, read-only 분석: A.tree / layout / solver / 저장과 무관) ──
  $('#rel-find').onclick = () => {
    const out = $('#rel-results'); out.textContent = ''; $('#rel-compose').hidden = true;
    const sel = A.tree.nodes.get(A.targetId);
    if (!sel || !sel.parentId) { out.textContent = '먼저 기존 문장을 선택하세요.'; return; }
    const res = window.PlantTreeRelated.findRelatedSentences({ tree: A.tree, selectedNodeId: A.targetId, newSentence: $('#rel-new').value, limit: 5, seeds: A.Seeds.byId });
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
    const div = window.PlantTreeRelated.findDiverseRelated({ tree: A.tree, selectedNodeId: A.targetId, newSentence: $('#rel-new').value, count: CFG.RELATED_OUTPUT_COUNT, weight: CFG.RELATED_DIVERSITY_WEIGHT, seeds: A.Seeds.byId,
      nearDuplicateThreshold: CFG.NEAR_DUPLICATE_THRESHOLD, nearDuplicatePenalty: CFG.NEAR_DUPLICATE_PENALTY });
    const comp = window.PlantTreeRelated.composeOutput({ relatedSentences: div, relatedCount: CFG.RELATED_OUTPUT_COUNT, corpus: window.PlantTreeRelated.corpusOf(A.tree),
      selectedSentence: { id: A.targetId, text: sel.text, name: sel.name }, newSentence: { text: $('#rel-new').value, name: '' }, context: CFG.CONTEXT });
    const cl = $('#rel-compose ol'); cl.textContent = '';
    comp.sentences.forEach((text, i) => {
      const li = document.createElement('li'), d = comp.debug[i];
      li.textContent = text;
      const tag = document.createElement('span'); tag.className = 'meta'; tag.textContent = '  [' + d.role + ']';
      li.appendChild(tag); cl.appendChild(li);
    });
    $('#rel-compose').hidden = false;
  };


  // ── 패널 버튼 ────────────────────────────────────────────────
  $('#hl').addEventListener('change', () => { A.dev.hl = $('#hl').checked; A.render(); });
  $('#dbg').addEventListener('change', () => { A.dev.dbg = $('#dbg').checked; A.render(); });
  $('#panel').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const n = +btn.dataset.n || 1;
    if (A.offline && !['center', 'export'].includes(btn.dataset.act)) return;   // 장애 중 개발 패널의 TREE 변경 버튼도 차단
    switch (btn.dataset.act) {
      case 'add': addMany(A.targetId, n); break;
      case 'seed-child': requireIntros(); A.targetId = A.Seeds.introId(A.tree.rootOf(A.targetId) || A.tree.roots[0]); addMany(A.targetId, 1); break;
      case 'mid': A.targetId = pickMiddleNode().id; addMany(A.targetId, 1); break;
      case 'tight': A.targetId = pickTightNode().id; addMany(A.targetId, 1); break;
      case 'demo': {
        const mid = demoDense(); addMany(mid.id, 2); A.frameInitial(); break;
      }
      case 'random': {
        const agg = { strategy: '랜덤', moved: 0, maxDisp: 0, totalDisp: 0, growth: 0, movedIds: [], batch: n };
        const strategies = {}, grown = [];
        requireIntros(); A.cancelAnim(); const from = A.snapshotPositions();
        for (let i = 0; i < n; i++) {
          const ids = A.tree.solid.map((x) => x.id);
          const inner = A.tree.solid.filter((x) => x.children.length).map((x) => x.id);
          const pid = inner.length && Math.random() < 0.6 ? pick(inner) : pick(ids);
          const r = A.tree.addChild(parentFor(pid), { text: sample(), name: '' });
          if (r.unresolved) { agg.unresolvedCount = (agg.unresolvedCount || 0) + 1; continue; }   // atomic: 변경 없음
          A.lastAdded.push(r.node.id); grown.push(r.node.id);
          const k = r.strategy.split('/')[0]; strategies[k] = (strategies[k] || 0) + 1;
          if (r.forest && r.forest.success) (agg.forest = agg.forest || []).push(r.forest);
          agg.moved += r.moved; agg.maxDisp = Math.max(agg.maxDisp, r.maxDisp); agg.totalDisp += r.totalDisp; agg.growth += r.growth;
        }
        agg.strategy = Object.entries(strategies).map(([k, v]) => `${k}×${v}`).join(' ');
        A.commit(agg, [], from, grown);
        break;
      }
      case 'reset':
        if (!confirm('SEED 와 첫 문장(intro)만 남기고 아래 문장을 모두 지울까요?')) break;
        A.tree = A.newTree(A.tree); A.targetId = A.tree.roots[0]; A.lastAdded = []; A.resetView();
        A.commit(null, []); A.frameInitial(); break;
      case 'export': {
        const json = JSON.stringify(A.tree.toJSON());
        (navigator.clipboard ? navigator.clipboard.writeText(json) : Promise.reject()).then(
          () => alert('JSON 을 클립보드에 복사했습니다.'), () => prompt('JSON', json));
        break;
      }
      case 'import': {
        const raw = prompt('JSON 붙여넣기'); if (!raw) break;
        try { A.tree = A.ensureIntros(A.PlantTree.fromJSON(JSON.parse(raw), { measure: A.measure, nodeMode: A.NODE_MODE, solver: A.SOLVER })); A.targetId = A.tree.roots[0]; A.lastAdded = []; A.resetView(); A.commit(null, []); A.frameInitial(); }
        catch (err) { alert('불러오기 실패: ' + err.message); }
        break;
      }
      case 'center': A.scrollToSeed(A.tree.rootOf(A.targetId)); break;   // 명시적 이동: 선택한 노드가 속한 TREE 의 SEED
    }
  });


  function onDraw(width, height) {
    const t = A.tree.nodes.get(A.targetId);
    $('#rel-selected').textContent = t && t.parentId ? t.text : '(문장을 선택하세요)';
    $('#target-info').textContent = t ? '선택: ' + (t.text.length > 28 ? t.text.slice(0, 28) + '…' : t.text) : '선택 없음';
    const conflicts = A.tree.findConflicts().length;
    const r = A.lastReport;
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
    lines.push(`모드 ${A.NODE_MODE} · solver ${A.SOLVER}`);
    lines.push(`노드 ${A.tree.nodes.size}개 · 캔버스 ${width}×${height}`);
    lines.push(`겹침/가지관통 ${conflicts === 0 ? '<span class="ok">0 ✓</span>' : '<span class="bad">' + conflicts + ' ✗</span>'}`);
    $('#stats').innerHTML = lines.map((l) => (l.startsWith('겹침') ? l : esc(l).replace(/&lt;/g, '<'))).join('\n');
  }


    A.dev.onDraw = onDraw;
    // 외부(테스트/콘솔)에서 접근 가능하게
    window.plantTreeLab = { nodeMode: A.NODE_MODE, solver: A.SOLVER, get tree() { return A.tree; }, render: A.render, addMany, demoDense };
    window.dispatchEvent(new Event('resize'));   // 패널이 생겨 stage 폭이 줄었다 → 다시 그린다 (render 안에서 onDraw 도 호출된다)
    A.render();
  }

  window.PlantTreeLayoutLab = { mount };
})();
