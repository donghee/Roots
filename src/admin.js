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
  // 웹폰트(순바탕) 로딩 전에 잰 폭을 버린다. 첫 TREE 도 폰트가 로드된 뒤에 만든다 — 아니면 대체 글꼴의 폭으로 box 를 만들어 새 문장 배치 / 수정 판정이 틀어진다 (최대 3초 대기)
  const fontsReady = (document.fonts && document.fonts.load ? Promise.race([document.fonts.load(`${CFG.FONT_WEIGHT} ${CFG.FONT_SIZE}px ${fontFamily}`, '가나다abc').catch(() => null), new Promise((r) => setTimeout(r, 3000))]) : Promise.resolve()).then(() => mcache.clear());
  const toTree = (json) => D.treeFromJSON(json, search, measure);
  let photos = {}, tree = null, rows = [], prints = [], printsFailed = false, canWrite = true;   // 이 코드는 admin-gate.js 가 admin role 을 확인한 뒤에만 불러온다. 이후 권한을 잃으면 refreshAuth 가 화면을 다시 게이트로 돌린다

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
    item('잠긴 문장 수', s.locked);
    item('soft deleted 문장 수', s.deleted);
    item('출력 기록 수', printsFailed ? '—' : s.prints);
  }

  const AUTHOR_LABEL = { admin: '관리자', participant: '참여자' };
  // 자물쇠 아이콘 (정적 SVG): 닫힘 = 잠김, 열림 = 미잠금
  const LOCK_CLOSED = '<svg viewBox="0 0 16 16" fill="none" stroke="#000" stroke-width="1.3" aria-hidden="true"><rect x="3" y="7" width="10" height="7" fill="#000"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>';
  const LOCK_OPEN = '<svg viewBox="0 0 16 16" fill="none" stroke="#000" stroke-width="1.3" aria-hidden="true"><rect x="3" y="7" width="10" height="7"/><path d="M5 7V5a3 3 0 0 1 5.6-1.5"/></svg>';

  function renderSentences() {
    const list = D.filterRows(rows, { seedId: $('#s-tree').value, includeDeleted: $('#s-deleted').checked, query: $('#s-query').value, lock: $('#s-lock').value, author: $('#s-author').value });
    const body = $('#s-body');
    body.textContent = '';
    for (const r of list) {
      const btn = el('button', { type: 'button' }, '삭제'), editBtn = el('button', { type: 'button', class: 'a-edit' }, '수정');
      const lockBtn = el('button', { type: 'button', class: 'lock', title: r.locked ? '잠김 — 눌러서 잠금 해제' : '미잠금 — 눌러서 잠금', 'aria-label': r.locked ? '잠금 해제' : '잠금', 'aria-pressed': String(r.locked) });
      lockBtn.innerHTML = r.locked ? LOCK_CLOSED : LOCK_OPEN;   // 정적 SVG 문자열
      if (r.locked) btn.disabled = true;   // 잠긴 문장은 삭제 불가 (잠금 해제 후)
      if (r.deleted || !canWrite) { btn.disabled = true; editBtn.disabled = true; lockBtn.disabled = true; }
      btn.addEventListener('click', () => onDelete(r));
      editBtn.addEventListener('click', () => openDialog(r));
      lockBtn.addEventListener('click', () => onToggleLock(r));
      body.append(el('tr', { class: r.deleted ? 'deleted' : '' },
        el('td', {}, String(r.seq)), el('td', {}, r.id), el('td', {}, r.seedName), el('td', { class: 'text' }, r.text),
        el('td', {}, r.displayName || '—'), el('td', {}, AUTHOR_LABEL[r.authorType] || '—'), photoCell(r), el('td', {}, r.deleted ? el('span', { class: 'badge' }, 'deleted') : 'active'), el('td', { class: 'actions-cell' }, lockBtn, editBtn, btn)));
    }
    $('#s-empty').hidden = list.length > 0;
    $('#s-count').textContent = list.length + '개 표시';
    $('#s-total').textContent = '(' + rows.filter((r) => !r.deleted).length + ')';   // 접혀 있어도 최신 개수
  }

  // ── 문장별 사진 1장 + 설명: /api/sentence-photos (읽기 공개 · 쓰기 admin). TREE 와 별개의 metadata 라 문장 / 연결 / 잠금 / 배치는 바뀌지 않는다 ──
  const photoAuth = (o) => Auth.withAuth(o, 'admin');
  async function loadPhotos() {
    try { const r = await fetch('/api/sentence-photos', { cache: 'no-store' }); if (r.ok) photos = (await r.json()).photos || {}; } catch (e) { /* 서버 없음: 이전 값 유지 */ }
    renderSentences();
  }
  function photoCell(r) {
    const ph = photos[r.id], btn = el('button', { type: 'button', class: 'a-photo' }, ph && (ph.url || ph.caption) ? '사진 수정' : '사진 등록');
    btn.disabled = r.deleted || !canWrite; btn.addEventListener('click', () => openPhoto(r));
    const td = el('td', { class: 'photo-cell' });
    if (ph && ph.url) td.append(el('img', { class: 'ph-thumb', src: ph.url, alt: '' }));
    if (ph && ph.caption) td.append(el('span', { class: 'cap' }, ph.caption));
    td.append(btn); return td;
  }
  const pdlg = $('#ph-dialog'); let phRow = null, phBusy = false;
  const phErr = (m) => { $('#ph-error').hidden = !m; $('#ph-error').textContent = m || ''; };
  function openPhoto(r) {
    phRow = r; const ph = photos[r.id] || {};
    $('#ph-ctx').textContent = r.id + ' · ' + r.text;
    const img = $('#ph-img'); if (ph.url) { img.src = ph.url; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; }
    $('#ph-file').value = ''; $('#ph-caption').value = ph.caption || ''; $('#ph-remove').hidden = !(ph.url || ph.caption); phErr('');
    pdlg.showModal();
  }
  $('#ph-file').addEventListener('change', () => {   // 선택한 파일 미리보기 (저장 전)
    const f = $('#ph-file').files[0]; if (!f) return; phErr('');
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { phErr('JPEG / PNG / WebP 사진만 등록할 수 있습니다.'); $('#ph-file').value = ''; return; }
    if (f.size > 5 * 1024 * 1024) { phErr('사진은 5MB 이하여야 합니다.'); $('#ph-file').value = ''; return; }
    const img = $('#ph-img'); img.src = URL.createObjectURL(f); img.hidden = false;
  });
  const toBase64 = (file) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = no; fr.readAsDataURL(file); });
  const phMessage = (status) => status === 401 ? D.EDIT_MESSAGES.unauthorized : status === 403 ? D.EDIT_MESSAGES.forbidden : status === 404 ? '이 문장을 찾을 수 없습니다.' : '저장하지 못했습니다 (HTTP ' + status + ').';
  $('#ph-cancel').addEventListener('click', () => pdlg.close());
  $('#ph-save').addEventListener('click', async () => {
    if (phBusy) return; phBusy = true; phErr('');
    try {
      const body = { caption: $('#ph-caption').value.trim() }, f = $('#ph-file').files[0];
      if (f) body.imageBase64 = await toBase64(f);
      const res = await fetch('/api/sentence-photos/' + encodeURIComponent(phRow.id), photoAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      if (!res.ok) { phErr(phMessage(res.status)); return; }
      pdlg.close(); await loadPhotos();
    } catch (e) { phErr('저장하지 못했습니다 (서버에 연결할 수 없습니다).'); } finally { phBusy = false; }
  });
  $('#ph-remove').addEventListener('click', async () => {
    if (phBusy || !confirm('이 문장의 사진과 설명을 삭제할까요? (문장 자체는 그대로입니다)')) return; phBusy = true; phErr('');
    try {
      const res = await fetch('/api/sentence-photos/' + encodeURIComponent(phRow.id), photoAuth({ method: 'DELETE' }));
      if (!res.ok) { phErr(phMessage(res.status)); return; }
      pdlg.close(); await loadPhotos();
    } catch (e) { phErr('삭제하지 못했습니다 (서버에 연결할 수 없습니다).'); } finally { phBusy = false; }
  });

  /** 저장 결과 안내. 저장됐으면 true */
  function reportSave(st) {
    if (st === 'saved') return true;
    alert(st === 'conflict' ? D.DELETE_MESSAGES.conflict : D.EDIT_MESSAGES[st === 'unauthorized' || st === 'forbidden' ? st : 'save-failed']);
    return false;
  }
  async function onToggleLock(r) {
    const before = tree.toJSON(), res = D.setLocked(tree, r.id, !r.locked);
    if (!res.ok) { alert(D.EDIT_MESSAGES[res.reason] || '잠금을 바꿀 수 없습니다.'); return; }
    reportSave(await saveTree(before));   // 실패하면 saveTree 가 서버 상태로 되돌린다
  }
  async function onLockAll(lock) {   // 현재 검색 / 필터와 무관하게 모든 활성 문장 (soft-deleted 와 SEED 제외). 한 번의 PUT
    const n = D.countLockChange(tree, lock), msg = $('#s-lock-msg'); msg.textContent = '';
    if (!n) { msg.textContent = lock ? '잠글 문장이 없습니다 (모든 활성 문장이 이미 잠겨 있습니다).' : '잠금을 해제할 문장이 없습니다.'; return; }
    if (!confirm(lock ? '잠기지 않은 활성 문장 ' + n + '개를 모두 잠급니다. (이미 잠긴 문장은 그대로)\n계속하시겠습니까?'
      : '잠긴 활성 문장 ' + n + '개의 잠금을 모두 해제합니다.\n해제하면 이 문장들의 삭제 보호가 사라지고 \'미잠금 문장 초기화\' 대상이 됩니다.\n계속하시겠습니까?')) return;
    const before = tree.toJSON(); D.setAllLocked(tree, lock);
    if (reportSave(await saveTree(before))) msg.textContent = n + '개를 ' + (lock ? '잠갔습니다.' : '잠금 해제했습니다.');
  }
  $('#s-lock-all').addEventListener('click', () => onLockAll(true));
  $('#s-unlock-all').addEventListener('click', () => onLockAll(false));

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

  // ── 새 문장 작성: 카테고리(SEED) + 문장만 입력. 부모 / 좌표는 admin-data 의 자동 규칙과 기존 배치 알고리즘이 정한다. 사진 / 설명은 [사진] 버튼으로 따로 등록 ──
  const ndlg = $('#n-dialog'); let ndBusy = false;
  const nErr = (m) => { $('#n-error').hidden = !m; $('#n-error').textContent = m || ''; };
  const Lay = window.PlantTreeLayout;
  function renderNewPreview() {   // 저장 전 미리보기: 실제 화면과 같은 규칙(강제 줄바꿈 + 자동 줄바꿈, 같은 최대 폭 / 측정)
    const v = $('#n-text').value;
    $('#n-preview').textContent = v.trim() ? Lay.breakLines(v.trim(), CFG.NODE_WIDTH - 2 * CFG.NODE_PAD, (s) => measure(s, CFG.FONT_WEIGHT)).join('\n') : '';
  }
  { const sel = $('#n-seed'); for (const s of Seeds.SEEDS) sel.append(el('option', { value: s.id }, s.name)); }
  $('#n-text').addEventListener('input', renderNewPreview);
  $('#s-new').addEventListener('click', () => { if (!tree) return; $('#n-text').value = ''; renderNewPreview(); nErr(''); ndlg.showModal(); $('#n-text').focus(); });
  $('#n-cancel').addEventListener('click', () => ndlg.close());
  $('#n-save').addEventListener('click', async () => {
    if (ndBusy) return; ndBusy = true; $('#n-save').disabled = true;
    try {
      const before = tree.toJSON();
      const res = D.addSentence(tree, $('#n-seed').value, $('#n-text').value);   // 실패하면 tree 는 변경되지 않는다
      if (!res.ok) { tree = toTree(before) || tree; nErr(D.EDIT_MESSAGES[res.reason] || '등록할 수 없습니다.'); return; }
      const st = await saveTree(before);
      if (st === 'saved') { ndlg.close(); return; }
      nErr(st === 'conflict' ? D.DELETE_MESSAGES.conflict : D.EDIT_MESSAGES[st === 'unauthorized' || st === 'forbidden' ? st : 'save-failed']);
    } finally { ndBusy = false; $('#n-save').disabled = false; }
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
      for (const s of p.sentences || []) sentences.append(el('li', {}, (s.role === 'selected' ? '● ' : '') + (s.text || ''), s.id ? el('span', { class: 'meta' }, '  [' + s.id + ']') : '',
        s.photo || s.caption ? el('div', { class: 'meta' }, '사진: ' + (s.photo || '없음') + (s.caption ? ' · 설명: ' + s.caption : '')) : ''));
      const st = { printed: '출력됨', paused: '출력 꺼짐 (기록만 저장)', failed: '출력 실패' }[p.printStatus] || (p.printStatus || '—');
      const authors = (p.authors && p.authors.length ? p.authors.join(', ') : '') || p.attributionText || '—';
      ul.append(el('li', {},
        png ? printImage(png) : el('div', {}, '이미지 없음'),
        el('div', {},
          el('div', {}, el('strong', {}, p.seedName || p.seedId || '—'), ' ', el('span', { class: 'meta' }, p.createdAt || '')),
          el('div', { class: 'meta' }, '출력: ' + st + ' · 작성자: ' + authors + ' · ' + (png || '—')),
          sentences,
          el('details', {}, el('summary', {}, 'JSON metadata'), el('pre', {}, JSON.stringify(p, null, 2))))));
    }
    $('#p-empty').hidden = printsFailed || list.length > 0;
    $('#p-count').textContent = list.length + '개';
    $('#p-total').textContent = printsFailed ? '' : '(' + prints.length + ')';
  }

  // ── 프린터 출력 켜기 / 끄기 (기록 저장 · 문장 선택은 그대로, 프린터 작동만 멈춘다) ──
  { const cb = $('#p-enabled'), note = $('#p-enabled-note'), show = (on) => { cb.checked = on; note.textContent = on ? '' : '꺼짐: 위치 찾기를 눌러도 프린터는 작동하지 않고 기록만 저장됩니다'; };
    fetch('/api/print-setting', { cache: 'no-store' }).then((r) => r.json()).then((b) => show(b.enabled !== false), () => { note.textContent = '설정을 불러오지 못했습니다'; });
    cb.onchange = async () => {
      const want = cb.checked;
      try {
        const r = await fetch('/api/print-setting', Auth.withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: want }) }, 'admin'));
        const b = await r.json(); if (!r.ok || !b.ok) throw new Error(b.error || 'HTTP ' + r.status); show(b.enabled);
      } catch (e) { show(!want); note.textContent = '변경하지 못했습니다'; }
    }; }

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

  // ── 문장 재배치: 시드로 가지 구성을 섞어 미리보기 → 적용 (적용은 /api/restore 라서 직전 상태가 서버에서 자동 백업된다). 미리보기는 저장하지 않는다 ──
  { const seedIn = $('#rl-seed'), btnShuffle = $('#rl-shuffle'), btnApply = $('#rl-apply'), msg = $('#rl-msg'), cv = $('#rl-canvas');
    let pending = null;   // { tree(JSON), version, seed }
    const rlMsg = (t) => { msg.hidden = !t; msg.textContent = t || ''; };
    const draw = (t) => {
      const ns = [...t.nodes.values()].filter((n) => !n.deleted && n.w > 0), W = cv.width, H = cv.height, ctx = cv.getContext('2d');
      const minX = Math.min(...ns.map((n) => n.x - n.w / 2)), maxX = Math.max(...ns.map((n) => n.x + n.w / 2)), minY = Math.min(...ns.map((n) => n.y)), maxY = Math.max(...ns.map((n) => n.y + n.h));
      const k = Math.min((W - 20) / (maxX - minX), (H - 20) / (maxY - minY)), X = (x) => 10 + (x - minX) * k, Y = (y) => H - 10 - (y - minY) * k;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.6;
      for (const n of ns) { if (!n.parentId) continue; const bz = t.branchBezier(n); ctx.beginPath(); ctx.moveTo(X(bz[0][0]), Y(bz[0][1])); ctx.bezierCurveTo(X(bz[1][0]), Y(bz[1][1]), X(bz[2][0]), Y(bz[2][1]), X(bz[3][0]), Y(bz[3][1])); ctx.stroke(); }   // 실제 가지 곡선
      for (const n of ns) { ctx.fillStyle = n.parentId ? '#ddd' : '#000'; ctx.fillRect(X(n.x - n.w / 2), Y(n.y + n.h), Math.max(1, n.w * k), Math.max(1, n.h * k)); }
    };
    btnShuffle.addEventListener('click', async () => {
      btnShuffle.disabled = true; btnApply.disabled = true; pending = null; rlMsg('배치를 계산하는 중…');
      try {
        await fontsReady;
        const cur = await repo.resync(), version = repo.version;
        const typed = parseInt(seedIn.value, 10) > 0, limit = parseInt($('#rl-limit').value, 10) || 0;
        // 시드를 직접 넣으면 그 시드 하나만. 비우면 조건을 만족하는 배치가 나올 때까지 최대 6번 시도
        let seed = typed ? Math.min(999999, parseInt(seedIn.value, 10)) : 1 + Math.floor(Math.random() * 999999), r = null, best = null, lastErr = '', okCount = 0;
        const maxAttempts = typed ? 1 : 6;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          seedIn.value = seed; rlMsg('배치를 계산하는 중… (시드 ' + seed + (typed ? '' : ', ' + attempt + '/' + maxAttempts + '번째 시도') + ')');
          await new Promise((res) => setTimeout(res, 30));
          const common = { treeJSON: cur, seed, measure, Layout: window.PlantTreeLayout, CFG, Seeds: window.PlantTreeSeeds, Floating: window.PlantTreeFloatingSeeds };
          r = window.PlantTreeRelayout.relayout(Object.assign(common, { maxLengthPx: limit, seedSpacing: parseInt($('#rl-spacing').value, 10) || 0, crossCount: Math.max(0, Math.min(10, parseInt($('#rl-ncross').value, 10) || 0)) }));
          if (r.ok) { okCount++; best = r; break; } else lastErr = r.error;
          seed = seed % 999999 + 1;
        }
        r = best;
        if (!r) { rlMsg('재배치하지 못했습니다: ' + lastErr); return; }
        seed = r.report.seed;
        pending = { tree: r.tree, version, seed }; draw(r.preview); cv.hidden = false; btnApply.disabled = !canWrite;
        const W = window.PlantTreeRelayout, mNow = W.metrics(tree, CFG.TRUNK_ABOVE_GROUND), mNew = W.metrics(r.preview, CFG.TRUNK_ABOVE_GROUND), cmp = $('#rl-compare');
        const row = (label, m) => label.padEnd(12) + '폭 ' + String(m.width).padStart(5) + 'px · 가장 깊은 문장 ' + String(m.maxLength).padStart(4) + 'px · 가장 긴 런 ' + String(m.longestRun).padStart(5) + 'px · 끼어든 문장 ' + String(m.interleaved).padStart(3) + ' · 같은 식물 교차 ' + String(m.crossSame).padStart(3) + ' · 다른 식물 교차 ' + String(m.crossOther).padStart(4) + ' · 침범한 식물 쌍 ' + m.overlapPairs;
        cmp.textContent = row('현재 TREE', mNow) + '\n' + row('미리보기', mNew); cmp.hidden = false;
        rlMsg('시드 ' + seed + ' 미리보기 (문장 ' + r.report.sentences + '개, 배치 실패 0, 겹침 ' + r.report.conflicts + '). 마음에 들면 [이 배치로 적용]을 누르세요. 아직 저장되지 않았습니다.');
        seedIn.value = '';   // 다음 [섞어 보기]는 새 무작위 시드 (번호를 넣으면 그 번호)
      } catch (e) { rlMsg('재배치하지 못했습니다: ' + e.message); } finally { btnShuffle.disabled = !canWrite; }
    });
    btnApply.addEventListener('click', async () => {
      if (!pending) return;
      if (!confirm('시드 ' + pending.seed + ' 배치를 TREE 에 적용합니다.\n적용 직전 상태는 자동 백업됩니다. 계속하시겠습니까?')) return;
      btnApply.disabled = true;
      try {
        await repo.resync();
        if (repo.version !== pending.version) { rlMsg('미리보기 이후 TREE 가 변경되었습니다. 아무것도 적용하지 않았습니다. [섞어 보기]를 다시 눌러 주세요.'); pending = null; return; }
        const r = await post('/api/restore', { backup: { backupVersion: 1, tree: pending.tree } });
        tree = toTree(await repo.resync()) || tree; rows = D.sentenceRows(tree); renderSummary(); renderSentences();
        rlMsg('적용했습니다 (시드 ' + pending.seed + ', server version ' + r.version + ').' + (r.preRestore ? ' 직전 상태: backups/roots/' + r.preRestore : '')); pending = null;
      } catch (e) { rlMsg('적용하지 못했습니다: ' + e.message + ' 현재 TREE 는 그대로입니다.'); btnApply.disabled = !pending || !canWrite; }
    });
  }

  // ── 미잠금 문장 초기화 (개발용): 계산 / 백업 / 삭제는 서버가 한 트랜잭션으로 한다 (POST /api/reset-unlocked). 먼저 dryRun 으로 대상 수를 받아 확인한 뒤 실행 ──
  const rMsg = (t) => { $('#r-msg').textContent = t || ''; };
  const resetCall = async (dryRun) => {
    const res = await fetch('/api/reset-unlocked', Auth.withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseVersion: repo.version, dryRun }) }, 'admin'));
    let json = null; try { json = await res.json(); } catch (e) { /* non-json */ }
    return { status: res.status, json: json || {} };
  };
  const resetError = async (r) => {
    if (r.status === 409) { tree = toTree(await repo.resync()) || tree; rows = D.sentenceRows(tree); renderSummary(); renderSentences(); return '다른 화면에서 먼저 변경되어 최신 상태로 갱신했습니다. 다시 시도해 주세요. (아무것도 삭제하지 않았습니다.)'; }
    if (r.status === 401) return D.EDIT_MESSAGES.unauthorized;
    if (r.status === 403) return r.json.reason === 'disabled' ? '전시 운영 모드에서는 초기화를 사용할 수 없습니다. (서버를 --exhibition 없이 실행해야 합니다.)' : D.EDIT_MESSAGES.forbidden;
    return '실행하지 못했습니다: ' + (r.json.error || 'HTTP ' + r.status) + ' (TREE 는 그대로입니다.)';
  };
  $('#r-reset').addEventListener('click', async () => {
    const btn = $('#r-reset'); rMsg('');
    if (repo.version === null) { rMsg('서버와 연결되어 있지 않습니다.'); return; }
    btn.disabled = true;
    try {
      const d = await resetCall(true);
      if (d.status !== 200 || !d.json.ok) { rMsg(await resetError(d)); return; }
      const j = d.json;
      if (!j.targets) { rMsg('초기화할 미잠금 문장이 없습니다. (잠긴 문장 ' + j.locked + '개' + (j.protectedParents ? ', 연결 유지로 보호되는 상위 문장 ' + j.protectedParents + '개' : '') + ')'); return; }
      if (!confirm('미잠금 문장 ' + j.targets + '개를 삭제(soft delete)합니다.\n\n· 유지: 잠긴 문장 ' + j.locked + '개' + (j.protectedParents ? ' + 연결 유지를 위해 보호되는 상위 문장 ' + j.protectedParents + '개' : '') + ' + SEED 5개\n· 실행 전에 현재 상태를 서버 백업 폴더에 백업합니다.\n\n전시 중에 관람객이 쓴 문장도 잠기지 않았다면 삭제됩니다. 계속하시겠습니까?')) return;
      const r = await resetCall(false);
      if (r.status !== 200 || !r.json.ok) { rMsg(await resetError(r)); return; }
      tree = toTree(await repo.resync()) || tree; rows = D.sentenceRows(tree); renderSummary(); renderSentences();
      rMsg(r.json.deleted + '개를 삭제했습니다. 잠긴 문장 ' + r.json.locked + '개는 유지했습니다.' + (r.json.backup ? ' 백업: ' + r.json.backup + ' (서버 백업 폴더 — 복구는 위 [백업 복원])' : ''));
    } catch (e) { rMsg('서버에 연결할 수 없습니다. (TREE 는 그대로입니다.)'); } finally { btn.disabled = !canWrite; }
  });

  // ── 개발 도구: Layout Lab 은 열었을 때만 불러온다 (iframe → index.html?lab=1; 상대 URL 이라 접속한 origin 그대로). participant 화면에는 Lab 코드가 없다 ──
  const devTools = $('#dev-tools'), labFrame = $('#lab-frame');
  const loadLab = () => { if (!labFrame.getAttribute('src')) labFrame.setAttribute('src', 'index.html?lab=1'); };
  devTools.addEventListener('toggle', () => { if (devTools.open) loadLab(); });
  if (location.hash === '#lab') devTools.open = true;

  for (const id of ['#s-tree', '#s-deleted', '#s-lock', '#s-author']) $(id).addEventListener('change', renderSentences);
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
    for (const b of document.querySelectorAll('#b-backup, #b-restore, #rl-shuffle, #r-reset, #s-lock-all, #s-unlock-all')) b.disabled = !canWrite;
    renderSentences();   // 행의 [수정] [삭제] 도 권한에 맞춰 다시 그린다
  }
  refreshAuth(); setInterval(refreshAuth, 15000);   // 게이트가 이미 확인했다 — 여기서는 상태 문구를 채우고, 이후 권한을 잃으면 게이트로 돌린다

  loadPhotos();
  Promise.all([repo.load(), fontsReady]).then(([r]) => { tree = toTree(r.tree); rows = D.sentenceRows(tree); renderSummary(); renderSentences(); });
  D.fetchPrints((u, o) => fetch(u, Auth.withAuth(o, 'admin'))).then((l) => { prints = l; }, () => { printsFailed = true; $('#p-error').hidden = false; $('#p-error').textContent = '출력 기록을 불러오지 못했습니다 (server.py 로 실행 중인지 확인).'; })
    .then(() => { renderSummary(); renderPrints(); });
})();
