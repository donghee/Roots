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
  const repo = window.PlantTreeRepository.createRepository({ storage: localStorage, storageKey: D.storageKey(search).key, serverEnabled: D.storageKey(search).isDefault });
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
      const btn = el('button', { type: 'button' }, '삭제');
      if (r.deleted) btn.disabled = true;
      btn.addEventListener('click', () => onDelete(r));
      body.append(el('tr', { class: r.deleted ? 'deleted' : '' },
        el('td', {}, String(r.seq)), el('td', {}, r.id), el('td', {}, r.seedName), el('td', { class: 'text' }, r.text),
        el('td', {}, r.displayName || '—'), el('td', {}, r.deleted ? el('span', { class: 'badge' }, 'deleted') : 'active'), el('td', {}, btn)));
    }
    $('#s-empty').hidden = list.length > 0;
    $('#s-count').textContent = list.length + '개 표시';
  }

  async function onDelete(r) {
    if (!confirm('이 문장을 삭제하시겠습니까?')) return;
    const res = D.deleteSentence(tree, r.id);
    if (!res.ok) { alert(D.DELETE_MESSAGES[res.reason] || '삭제할 수 없습니다.'); return; }
    const st = await repo.save(tree.toJSON());      // PUT /api/tree { baseVersion } — 409 면 서버는 그대로
    if (st === 'conflict') {
      tree = D.treeFromJSON(await repo.resync(), search) || tree;
      rows = D.sentenceRows(tree); renderSummary(); renderSentences();
      alert(D.DELETE_MESSAGES.conflict); return;
    }
    rows = D.sentenceRows(tree); renderSummary(); renderSentences();
  }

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

  for (const id of ['#s-tree', '#s-deleted']) $(id).addEventListener('change', renderSentences);
  $('#s-query').addEventListener('input', renderSentences);
  $('#p-tree').addEventListener('change', renderPrints);

  repo.load().then((r) => { tree = D.treeFromJSON(r.tree, search); rows = D.sentenceRows(tree); renderSummary(); renderSentences(); });
  D.fetchPrints().then((l) => { prints = l; }, () => { printsFailed = true; $('#p-error').hidden = false; $('#p-error').textContent = '출력 기록을 불러오지 못했습니다 (server.py 로 실행 중인지 확인).'; })
    .then(() => { renderSummary(); renderPrints(); });
})();
