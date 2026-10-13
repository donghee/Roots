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
  const repo = window.PlantTreeRepository.createRepository({ storage: localStorage, storageKey: D.storageKey(search).key, serverEnabled: D.storageKey(search).isDefault, strictOffline: true });
  // 수정 / 추가의 text 측정은 participant 화면(app.js)과 같은 canvas 설정을 쓴다 → 같은 box 크기 / 같은 layout
  const CFG = window.PlantTreeConfig, fontFamily = CFG.NODE_FONT_STACKS[CFG.NODE_FONT], mctx = document.createElement('canvas').getContext('2d'), mcache = new Map();
  const measure = (s, weight) => {
    const wt = weight || CFG.FONT_WEIGHT, key = wt + '|' + s; let w = mcache.get(key);
    if (w === undefined) { mctx.font = `${wt} ${CFG.FONT_SIZE}px ${fontFamily}`; w = mctx.measureText(s).width; mcache.set(key, w); }
    return w;
  };
  const toTree = (json) => D.treeFromJSON(json, search, measure);
  let tree = null, rows = [], prints = [], printsFailed = false;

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

  function renderSentences() {
    const list = D.filterRows(rows, { seedId: $('#s-tree').value, includeDeleted: $('#s-deleted').checked, query: $('#s-query').value });
    const body = $('#s-body');
    body.textContent = '';
    for (const r of list) {
      const btn = el('button', { type: 'button' }, '삭제'), editBtn = el('button', { type: 'button', class: 'a-edit' }, '수정'), addBtn = el('button', { type: 'button', class: 'a-add' }, '새 문장 추가');
      if (r.deleted) { btn.disabled = true; editBtn.disabled = true; addBtn.disabled = true; }
      btn.addEventListener('click', () => onDelete(r));
      editBtn.addEventListener('click', () => openDialog('edit', r));
      addBtn.addEventListener('click', () => openDialog('add', r));
      body.append(el('tr', { class: r.deleted ? 'deleted' : '' },
        el('td', {}, String(r.seq)), el('td', {}, r.id), el('td', {}, r.seedName), el('td', { class: 'text' }, r.text),
        el('td', {}, r.displayName || '—'), el('td', {}, r.deleted ? el('span', { class: 'badge' }, 'deleted') : 'active'), el('td', { class: 'actions-cell' }, editBtn, addBtn, btn)));
    }
    $('#s-empty').hidden = list.length > 0;
    $('#s-count').textContent = list.length + '개 표시';
  }

  async function onDelete(r) {
    if (!confirm('이 문장을 삭제하시겠습니까?')) return;
    const before = tree.toJSON(), res = D.deleteSentence(tree, r.id);
    if (!res.ok) { alert(D.DELETE_MESSAGES[res.reason] || '삭제할 수 없습니다.'); return; }
    const st = await saveTree(before);
    if (st === 'conflict') { alert(D.DELETE_MESSAGES.conflict); return; }
    if (st !== 'saved') alert(D.EDIT_MESSAGES['save-failed']);
  }

  /** 변경한 tree 를 PUT /api/tree { baseVersion } 로 저장. 성공이 아니면 (409 / 서버 오류) 서버의 최신 TREE 를 다시 불러와 화면을 서버와 일치시킨다 (서버 데이터는 덮어쓰지 않는다). → 'saved' | 'conflict' | 'offline' */
  async function saveTree(before) {   // before: 변경 직전의 tree JSON (서버에 다시 연결할 수 없을 때 화면을 되돌리는 용도)
    const st = await repo.save(tree.toJSON());
    if (st !== 'saved') tree = toTree(await repo.resync()) || toTree(before) || tree;
    rows = D.sentenceRows(tree); renderSummary(); renderSentences();
    return st;
  }

  // ── 수정 / 새 문장 추가 dialog (admin 전용; participant 화면에는 없다) ──
  const dlg = $('#a-dialog'); let dlgMode = null, dlgRow = null, dlgBusy = false;
  function openDialog(mode, r) {
    if (!tree) return;
    dlgMode = mode; dlgRow = r;
    $('#a-title').textContent = mode === 'edit' ? '문장 수정' : '새 문장 추가';
    $('#a-ctx').textContent = mode === 'edit' ? r.id : '선택한 문장 (' + r.id + '): ' + r.text;
    $('#a-text').value = mode === 'edit' ? r.text : ''; $('#a-name').value = mode === 'edit' ? r.displayName : '';
    $('#a-error').hidden = true; dlg.showModal(); $('#a-text').focus();
  }
  $('#a-cancel').addEventListener('click', () => dlg.close());
  $('#a-save').addEventListener('click', async () => {
    if (dlgBusy) return; dlgBusy = true;
    try {
      const v = { text: $('#a-text').value, name: $('#a-name').value };
      const before = tree.toJSON();
      const res = dlgMode === 'edit' ? D.editSentence(tree, dlgRow.id, v) : D.addSentence(tree, dlgRow.id, v);   // 실패하면 tree 는 변경되지 않는다
      if (!res.ok) { $('#a-error').hidden = false; $('#a-error').textContent = D.EDIT_MESSAGES[res.reason] || '저장할 수 없습니다.'; return; }
      const st = await saveTree(before);
      if (st === 'saved') { dlg.close(); return; }
      $('#a-error').hidden = false; $('#a-error').textContent = st === 'conflict' ? D.DELETE_MESSAGES.conflict : D.EDIT_MESSAGES['save-failed'];
    } finally { dlgBusy = false; }
  });

  function renderPrints() {
    const list = D.filterPrints(D.sortPrints(prints), $('#p-tree').value), ul = $('#p-list');
    ul.textContent = '';
    for (const p of list) {
      const png = p.files && p.files.png;
      const sentences = el('ol', {});
      for (const s of p.sentences || []) sentences.append(el('li', {}, s.text || ''));
      const authors = (p.authors && p.authors.length ? p.authors.join(', ') : '') || p.attributionText || '—';
      ul.append(el('li', {},
        png ? el('a', { href: '/api/prints/' + encodeURIComponent(png), target: '_blank' }, el('img', { src: '/api/prints/' + encodeURIComponent(png), alt: png, loading: 'lazy' })) : el('div', {}, '이미지 없음'),
        el('div', {},
          el('div', {}, el('strong', {}, p.seedName || p.seedId || '—'), ' ', el('span', { class: 'meta' }, p.createdAt || '')),
          el('div', { class: 'meta' }, '작성자: ' + authors + ' · ' + (png || '—')),
          sentences,
          el('details', {}, el('summary', {}, 'JSON metadata'), el('pre', {}, JSON.stringify(p, null, 2))))));
    }
    $('#p-empty').hidden = printsFailed || list.length > 0;
    $('#p-count').textContent = list.length + '개';
  }

  // ── TREE 백업 / 복원 (서버: POST /api/backup, /api/restore). 출력 기록(exports/prints)과는 별개 ──
  const bMsg = (t) => { const m = $('#b-msg'); m.hidden = !t; m.textContent = t || ''; };
  const post = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    let json = null; try { json = await res.json(); } catch (e) { /* non-json */ }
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

  repo.load().then((r) => { tree = toTree(r.tree); rows = D.sentenceRows(tree); renderSummary(); renderSentences(); });
  D.fetchPrints().then((l) => { prints = l; }, () => { printsFailed = true; $('#p-error').hidden = false; $('#p-error').textContent = '출력 기록을 불러오지 못했습니다 (server.py 로 실행 중인지 확인).'; })
    .then(() => { renderSummary(); renderPrints(); });
})();
