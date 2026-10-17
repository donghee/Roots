(function () {
  'use strict';
  const D = window.PlantTreeAdminData, Seeds = window.PlantTreeSeeds;
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
    for (const c of kids) e.append(c);
    return e;
  };
  const search = location.search;
  const repo = window.PlantTreeRepository.createRepository({ storage: localStorage, storageKey: D.storageKey(search).key, serverEnabled: D.storageKey(search).isDefault, strictOffline: true, getToken: () => window.PlantTreeAuth.getToken('admin') });
  // 수정 / 추가의 text 측정은 participant 화면(app.js)과 같은 canvas 설정을 쓴다 → 같은 box 크기 / 같은 layout
  const CFG = window.PlantTreeConfig, fontFamily = CFG.NODE_FONT_STACKS[CFG.NODE_FONT], mctx = document.createElement('canvas').getContext('2d'), mcache = new Map();
  const measure = (s, weight) => {
    const wt = weight || CFG.FONT_WEIGHT, key = wt + '|' + s; let w = mcache.get(key);
    if (w === undefined) { mctx.font = `${wt} ${CFG.FONT_SIZE}px ${fontFamily}`; w = mctx.measureText(s).width; mcache.set(key, w); }
    return w;
  };
  if (document.fonts && document.fonts.load) Promise.all([400, 500, 700].map((w) => document.fonts.load(`${w} ${CFG.FONT_SIZE}px ${fontFamily}`, '가나다abc').catch(() => null))).then(() => mcache.clear());   // 웹폰트(순바탕) 로딩 전에 잰 폭을 버린다
  const toTree = (json) => D.treeFromJSON(json, search, measure);
  let tree = null, rows = [], prints = [], printsFailed = false, canWrite = true;   // 이 코드는 admin-gate.js 가 admin role 을 확인한 뒤에만 불러온다. 이후 권한을 잃으면 refreshAuth 가 화면을 다시 게이트로 돌린다

  const seedOptions = (sel) => {
    sel.append(el('option', { value: 'all' }, '전체'));
    for (const s of Seeds.SEEDS) sel.append(el('option', { value: s.id }, s.name));
  };
  seedOptions($('#s-tree')); seedOptions($('#p-tree'));

  function renderSummary() {
    const s = D.summarize(rows, prints), dl = $('#summary-list');
    dl.textContent = '';
    const item = (k, v) => dl.append(el('div', {}, el('dt', {}, k), el('dd', {}, String(v))));
    item('전체 문장 수', s.total);
    for (const p of s.perSeed) item(p.name + ' TREE 문장 수', p.count);
    item('soft deleted 문장 수', s.deleted);
    item('출력 기록 수', printsFailed ? '—' : s.prints);
  }

  function renderIntros() {   // SEED 별 첫 문장: 기존 수정 dialog(openDialog 'edit') 를 그대로 쓴다
    const ul = $('#i-list'); ul.textContent = '';
    for (const s of Seeds.SEEDS) {
      const r = rows.find((x) => x.id === Seeds.introId(s.id));
      const btn = el('button', { type: 'button', class: 'i-edit' }, r && r.text ? '수정' : '작성');
      btn.disabled = !r || r.deleted || !canWrite;
      if (r) btn.addEventListener('click', () => openDialog(r));
      ul.append(el('li', {}, el('strong', {}, s.name + ' — 첫 문장'), ' ', el('span', { class: 'text' }, r ? (r.text || '(아직 작성되지 않음)') : '(node 없음)'), ' ', btn));
    }
  }

  function renderSentences() {
    renderIntros();
    const list = D.filterRows(rows, { seedId: $('#s-tree').value, includeDeleted: $('#s-deleted').checked, query: $('#s-query').value });
    const body = $('#s-body');
    body.textContent = '';
    for (const r of list) {
      const btn = el('button', { type: 'button' }, '삭제'), editBtn = el('button', { type: 'button', class: 'a-edit' }, '수정');
      if (r.intro) btn.disabled = true;   // 첫 문장은 삭제 불가 (수정만)
      if (r.deleted || !canWrite) { btn.disabled = true; editBtn.disabled = true; }
      btn.addEventListener('click', () => onDelete(r));
      editBtn.addEventListener('click', () => openDialog(r));
      body.append(el('tr', { class: r.deleted ? 'deleted' : '' },
        el('td', {}, String(r.seq)), el('td', {}, r.id), el('td', {}, r.seedName), el('td', { class: 'text' }, r.text),
        el('td', {}, r.displayName || '—'), el('td', {}, r.deleted ? el('span', { class: 'badge' }, 'deleted') : 'active'), el('td', { class: 'actions-cell' }, editBtn, btn)));
    }
    $('#s-empty').hidden = list.length > 0;
    $('#s-count').textContent = list.length + '개 표시';
    $('#s-total').textContent = '(' + rows.filter((r) => !r.deleted).length + ')';   // 접혀 있어도 최신 개수
  }

  async function onDelete(r) {
    if (!confirm('이 문장을 삭제하시겠습니까?')) return;
    const before = tree.toJSON(), res = D.deleteSentence(tree, r.id);
    if (!res.ok) { alert(D.DELETE_MESSAGES[res.reason] || '삭제할 수 없습니다.'); return; }
    const st = await saveTree(before);
    if (st === 'conflict') { alert(D.DELETE_MESSAGES.conflict); return; }
    if (st !== 'saved') alert(D.EDIT_MESSAGES[st === 'unauthorized' || st === 'forbidden' ? st : 'save-failed']);
  }

  /** 변경한 tree 를 PUT /api/tree { baseVersion } 로 저장. 성공이 아니면 (409 / 서버 오류) 서버의 최신 TREE 를 다시 불러와 화면을 서버와 일치시킨다 (서버 데이터는 덮어쓰지 않는다). → 'saved' | 'conflict' | 'offline' */
  async function saveTree(before) {   // before: 변경 직전의 tree JSON (서버에 다시 연결할 수 없을 때 화면을 되돌리는 용도)
    const st = await repo.save(tree.toJSON());
    if (st !== 'saved') tree = toTree(await repo.resync()) || toTree(before) || tree;
    rows = D.sentenceRows(tree); renderSummary(); renderSentences();
    return st;
  }

  // ── 문장 수정 dialog (admin 전용; 새 문장 작성은 메인 화면(/)의 참여자 팝업을 쓴다) ──
  const dlg = $('#a-dialog'); let dlgRow = null, dlgBusy = false;
  function openDialog(r) {
    if (!tree) return;
    dlgRow = r;
    $('#a-title').textContent = '문장 수정';
    $('#a-ctx').textContent = r.id;
    $('#a-text').value = r.text; $('#a-name').value = r.displayName;
    $('#a-error').hidden = true; dlg.showModal(); $('#a-text').focus();
  }
  $('#a-cancel').addEventListener('click', () => dlg.close());
  $('#a-save').addEventListener('click', async () => {
    if (dlgBusy) return; dlgBusy = true;
    try {
      const v = { text: $('#a-text').value, name: $('#a-name').value };
      const before = tree.toJSON();
      const res = D.editSentence(tree, dlgRow.id, v);   // 실패하면 tree 는 변경되지 않는다
      if (!res.ok) { $('#a-error').hidden = false; $('#a-error').textContent = D.EDIT_MESSAGES[res.reason] || '저장할 수 없습니다.'; return; }
      const st = await saveTree(before);
      if (st === 'saved') { dlg.close(); return; }
      $('#a-error').hidden = false; $('#a-error').textContent = st === 'conflict' ? D.DELETE_MESSAGES.conflict : D.EDIT_MESSAGES[st === 'unauthorized' || st === 'forbidden' ? st : 'save-failed'];
    } finally { dlgBusy = false; }
  });

  // ── 식물 설명 (drawer): 식물(seedId)마다 textarea + 개별 저장 → PUT /api/seed-descriptions/<seedId> (admin token). TREE 와 무관한 별도 metadata ──
  const SD = window.PlantTreeSeedDescriptions, dsBoxes = new Map();
  function renderDescriptions(values) {
    const list = $('#ds-list'); list.textContent = '';
    for (const s of Seeds.SEEDS) {
      const ta = el('textarea', { rows: '8', 'data-seed': s.id, 'aria-label': s.name + ' 설명' }), msg = el('span', { class: 'meta' }), btn = el('button', { type: 'button' }, '저장');
      ta.value = values[s.id] || ''; dsBoxes.set(s.id, ta);
      btn.addEventListener('click', async () => {
        btn.disabled = true; msg.textContent = '저장 중…';
        try {
          const r = await SD.save(s.id, ta.value, { token: window.PlantTreeAuth.getToken('admin') });
          msg.textContent = r.ok ? '저장했습니다.' : r.status === 401 || r.status === 403 ? D.EDIT_MESSAGES[r.status === 401 ? 'unauthorized' : 'forbidden'] : '저장하지 못했습니다 (HTTP ' + r.status + ').';
        } catch (e) { msg.textContent = '저장하지 못했습니다 (서버에 연결할 수 없습니다).'; }
        btn.disabled = !canWrite;
      });
      btn.disabled = !canWrite;
      list.append(el('div', { class: 'ds-item' }, el('label', {}, el('strong', {}, s.name)), ta, el('div', {}, btn, ' ', msg)));
    }
  }
  renderDescriptions({});
  SD.load().then(renderDescriptions, () => { $('#ds-list').prepend(el('p', { class: 'empty' }, '저장된 설명을 불러오지 못했습니다 (server.py 로 실행 중인지 확인).')); });

  // ── archive PNG: <img src> 는 Authorization header 를 붙일 수 없다 → 인증 fetch → blob → object URL. 화면에 보일 때 한 장씩 불러오고, 다시 그리거나 페이지를 떠날 때 revoke 한다 ──
  const objectUrls = new Set();
  const revokeAll = () => { for (const u of objectUrls) URL.revokeObjectURL(u); objectUrls.clear(); };
  window.addEventListener('pagehide', revokeAll);
  const pngUrl = (name) => '/api/prints/' + encodeURIComponent(name);
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); e.target.loadPng(); } }, { rootMargin: '200px' }) : null;
  function printImage(name) {
    const img = el('img', { alt: name }), a = el('a', { target: '_blank', rel: 'noopener' }, img);
    let started = false;
    a.loadPng = async () => {
      if (started) return; started = true;
      try {
        const res = await fetch(pngUrl(name), Auth.withAuth({ cache: 'no-store' }, 'admin'));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const url = URL.createObjectURL(await res.blob());
        if (!a.isConnected) { URL.revokeObjectURL(url); return; }   // 그 사이 목록이 다시 그려졌다
        objectUrls.add(url); img.src = url; a.href = url;
      } catch (e) { img.replaceWith(document.createTextNode('이미지를 불러오지 못했습니다')); }
    };
    if (io) io.observe(a); else a.loadPng();
    return a;
  }

  function renderPrints() {
    const list = D.filterPrints(D.sortPrints(prints), $('#p-tree').value), ul = $('#p-list');
    revokeAll();   // 이전 목록의 object URL 정리
    ul.textContent = '';
    for (const p of list) {
      const png = p.files && p.files.png;
      const sentences = el('ol', {});
      for (const s of p.sentences || []) sentences.append(el('li', {}, s.text || ''));
      const authors = (p.authors && p.authors.length ? p.authors.join(', ') : '') || p.attributionText || '—';
      ul.append(el('li', {},
        png ? printImage(png) : el('div', {}, '이미지 없음'),
        el('div', {},
          el('div', {}, el('strong', {}, p.seedName || p.seedId || '—'), ' ', el('span', { class: 'meta' }, p.createdAt || '')),
          el('div', { class: 'meta' }, '작성자: ' + authors + ' · ' + (png || '—')),
          sentences,
          el('details', {}, el('summary', {}, 'JSON metadata'), el('pre', {}, JSON.stringify(p, null, 2))))));
    }
    $('#p-empty').hidden = printsFailed || list.length > 0;
    $('#p-count').textContent = list.length + '개';
    $('#p-total').textContent = printsFailed ? '' : '(' + prints.length + ')';
  }

  // ── TREE 백업 / 복원 (서버: POST /api/backup, /api/restore). 출력 기록(exports/prints)과는 별개 ──
  const bMsg = (t) => { const m = $('#b-msg'); m.hidden = !t; m.textContent = t || ''; };
  const post = async (url, body) => {
    const res = await fetch(url, window.PlantTreeAuth.withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }, 'admin'));
    let json = null; try { json = await res.json(); } catch (e) { /* non-json */ }
    if (res.status === 401) throw new Error(D.EDIT_MESSAGES.unauthorized);   // 권한 문제는 서버 장애가 아니다
    if (res.status === 403) throw new Error(D.EDIT_MESSAGES.forbidden);
    if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || 'HTTP ' + res.status);
    return json;
  };
  $('#b-backup').addEventListener('click', async () => {
    try {
      const r = await post('/api/backup');
      const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(r.backup, null, 2)], { type: 'application/json' })), download: r.file });
      document.body.append(a); a.click(); a.remove();
      bMsg('백업했습니다: backups/tree/' + r.file + ' (version ' + r.backup.treeVersion + ') — 같은 파일을 다운로드했습니다.');
    } catch (e) { bMsg('백업하지 못했습니다: ' + e.message); }
  });
  $('#b-restore').addEventListener('click', () => $('#b-file').click());
  $('#b-file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0]; ev.target.value = '';
    if (!file) return;
    let backup;
    try { backup = JSON.parse(await file.text()); } catch (e) { bMsg('복원하지 못했습니다: 백업 파일을 읽을 수 없습니다 (JSON 오류). 현재 TREE 는 그대로입니다.'); return; }
    if (!backup || backup.backupVersion !== 1 || !backup.tree || !Array.isArray(backup.tree.nodes)) { bMsg('복원하지 못했습니다: 올바른 TREE 백업 파일이 아닙니다. 현재 TREE 는 그대로입니다.'); return; }
    if (!confirm('현재 TREE 상태를 선택한 백업 상태로 교체합니다.\n계속하시겠습니까?')) return;   // 취소하면 아무것도 바꾸지 않는다
    try {
      const r = await post('/api/restore', { backup });
      tree = toTree(await repo.resync()) || tree; rows = D.sentenceRows(tree); renderSummary(); renderSentences();
      bMsg('복원했습니다 (server version ' + r.version + ').' + (r.preRestore ? ' 직전 상태는 backups/tree/' + r.preRestore + ' 로 자동 백업했습니다.' : ''));
    } catch (e) { bMsg('복원하지 못했습니다: ' + e.message + ' 현재 TREE 는 그대로입니다.'); }
  });

  // ── 개발 도구: Layout Lab 은 열었을 때만 불러온다 (iframe → index.html?lab=1; 상대 URL 이라 접속한 origin 그대로). participant 화면에는 Lab 코드가 없다 ──
  const devTools = $('#dev-tools'), labFrame = $('#lab-frame');
  const loadLab = () => { if (!labFrame.getAttribute('src')) labFrame.setAttribute('src', 'index.html?lab=1'); };
  devTools.addEventListener('toggle', () => { if (devTools.open) loadLab(); });
  if (location.hash === '#lab') devTools.open = true;

  for (const id of ['#s-tree', '#s-deleted']) $(id).addEventListener('change', renderSentences);
  $('#s-query').addEventListener('input', renderSentences);
  $('#p-tree').addEventListener('change', renderPrints);

  // ── 쓰기 권한 표시: admin token 이 서버에서 admin 으로 인정될 때만 쓰기 버튼이 켜진다 (읽기는 token 없이 된다). 401 / 403 은 서버 장애가 아니다 ──
  const Auth = window.PlantTreeAuth;
  async function refreshAuth() {
    const info = await Auth.fetchRole('admin');
    if (info.state !== 'unreachable' && !Auth.canWrite(info, 'admin')) { location.reload(); return; }   // 권한을 잃었다 (token 삭제 / 교체 / 서버 token 변경): 관리 화면을 내리고 게이트로 돌아간다
    canWrite = Auth.canWrite(info, 'admin');
    const msg = info.state === 'unreachable' ? '서버에 연결할 수 없어 권한을 확인하지 못했습니다.'
      : canWrite ? (info.authRequired ? '권한: 관리자 (admin token 확인됨)' : '권한: 인증 꺼짐 (서버에 token 이 설정되지 않음)')
      : '';
    $('#auth-status').textContent = msg;
    for (const b of document.querySelectorAll('#b-backup, #b-restore')) b.disabled = !canWrite;
    renderSentences();   // 행의 [수정] [삭제] 도 권한에 맞춰 다시 그린다
  }
  refreshAuth(); setInterval(refreshAuth, 15000);   // 게이트가 이미 확인했다 — 여기서는 상태 문구를 채우고, 이후 권한을 잃으면 게이트로 돌린다

  repo.load().then((r) => { tree = toTree(r.tree); rows = D.sentenceRows(tree); renderSummary(); renderSentences(); });
  D.fetchPrints((u, o) => fetch(u, Auth.withAuth(o, 'admin'))).then((l) => { prints = l; }, () => { printsFailed = true; $('#p-error').hidden = false; $('#p-error').textContent = '출력 기록을 불러오지 못했습니다 (server.py 로 실행 중인지 확인).'; })
    .then(() => { renderSummary(); renderPrints(); });
})();
