// node test/roles.test.js — participant(add child only) / admin(edit · add child · delete) 역할 분리 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const A = require('../src/admin-data.js');
const { createRepository } = require('../src/tree-repository.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
const mk = () => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); t.addChild(t.roots[0], { text: '첫 문장', name: '' }); t.addChild(t.roots[0], { text: '둘째 문장', name: '' }); return t; };
const leaf = (t) => [...t.nodes.values()].filter((n) => n.parentId)[0];

test('participant: 팝업에 수정/삭제/출력 미리보기/mode/제목 UI 없음, 입력 요소만 남음, 코드 경로도 add 만', () => {
  const html = read('index.html'), app = read('src/app.js');
  const dialog = html.slice(html.indexOf('<dialog id="editor">'), html.indexOf('</dialog>', html.indexOf('<dialog id="editor">')));
  for (const gone of ['ed-title', 'name="mode"', '자식 추가', '이 노드 수정', 'ed-delete', '삭제', 'ed-preview', '출력 미리보기']) assert.ok(!dialog.includes(gone), gone);
  for (const kept of ['id="ed-ctx"', 'id="ed-text"', 'id="ed-name"', 'id="ed-cancel"', 'id="ed-save"']) assert.ok(dialog.includes(kept), kept);
  assert.ok(!/editNode|deleteNode|ed-delete/.test(app), 'participant 코드에 edit / delete 경로 없음');
  assert.ok(!/data-act="(undo-add|delete-target)"/.test(html));
  assert.ok(/tree\.addChild\(editing, \{ text, name \}\)/.test(app));
  assert.ok(app.includes('openPrintPreview') && fs.existsSync(path.join(__dirname, '..', 'src/print-render.js')), '출력 미리보기 구현은 유지');
});

test('participant 저장 = 선택 node 의 child 생성 (PlantTree.addChild)', () => {
  const t = mk(), sel = leaf(t), r = t.addChild(sel.id, { text: '새 문장', name: '' });
  assert.ok(!r.unresolved); assert.strictEqual(t.nodes.get(r.node.id).parentId, sel.id);
});

test('admin: 수정 / 새 문장 추가 / 삭제 버튼이 있고 순서는 [수정][새 문장 추가][삭제], 문장 dialog 존재', () => {
  const js = read('src/admin.js'), html = read('admin.html');
  assert.ok(/el\('td', \{ class: 'actions-cell' \}, editBtn, addBtn, btn\)/.test(js));
  assert.ok(html.includes('id="a-dialog"') && html.includes('id="a-text"') && html.includes('id="a-name"'));
});

test('admin 수정: text / displayName 변경 (기존 frozen edit 재사용) / SEED·빈 문장 거부 / 실패 시 TREE 그대로', () => {
  const t = mk(), n = leaf(t);
  assert.deepStrictEqual(A.editSentence(t, n.id, { text: '고침', name: '민' }), { ok: true });
  assert.strictEqual(t.nodes.get(n.id).text, '고침'); assert.strictEqual(t.nodes.get(n.id).name, '민');
  assert.strictEqual(A.editSentence(t, t.roots[0], { text: 'x' }).reason, 'seed');
  assert.strictEqual(A.editSentence(t, n.id, { text: '  ' }).reason, 'empty');
  const parent = t.nodes.get(t.addChild(n.id, { text: '자식', name: '' }).node.id); void parent;
  const before = JSON.stringify(t.toJSON());
  const r = A.editSentence(t, n.id, { text: '아주 긴 문장 '.repeat(30) });   // 높이가 바뀌고 child 가 있으면 frozen edit 이 거절
  assert.strictEqual(r.ok, false); assert.strictEqual(JSON.stringify(t.toJSON()), before);
});

test('admin 새 문장 추가: parent = 선택 node, 좌표는 solver/layout 이 계산(충돌 없음), 실패 시 TREE 그대로', () => {
  const t = mk(), sel = leaf(t), before = t.nodes.size;
  const r = A.addSentence(t, sel.id, { text: '관리자가 더한 문장', name: '관' });
  assert.ok(r.ok); const n = t.nodes.get(r.nodeId);
  assert.strictEqual(n.parentId, sel.id); assert.strictEqual(n.name, '관'); assert.strictEqual(t.nodes.size, before + 1);
  assert.ok(Number.isFinite(n.dx) && Number.isFinite(n.level)); assert.strictEqual(t.findConflicts().length, 0);
  // participant 와 같은 addChild 결과: 같은 입력을 직접 addChild 한 TREE 와 배치가 같다
  const t2 = mk(), s2 = leaf(t2), r2 = t2.addChild(s2.id, { text: '관리자가 더한 문장', name: '관' });
  assert.deepStrictEqual([t2.nodes.get(r2.node.id).dx, t2.nodes.get(r2.node.id).level], [n.dx, n.level]);
  assert.strictEqual(A.addSentence(t, 'nope', { text: 'x' }).reason, 'not-found');
  assert.strictEqual(A.addSentence(t, sel.id, { text: '' }).reason, 'empty');
  A.deleteSentence(t, r.nodeId); assert.strictEqual(A.addSentence(t, r.nodeId, { text: 'x' }).reason, 'deleted');
});

test('서버: admin 수정/추가 → version 증가, stale 은 409 (participant 는 polling 의 c.version > repo.version 으로 감지)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-')), port = 9800 + Math.floor(Math.random() * 90);
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(port), '--db', path.join(dir, 't.db'), '--exports-dir', path.join(dir, 'p'), '--backups-dir', path.join(dir, 'b')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit'))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const f = (u, i) => fetch('http://127.0.0.1:' + port + u, i);
  try {
    const mkRepo = () => createRepository({ storage: store(), storageKey: 'k', fetchFn: f, strictOffline: true });
    const part = mkRepo(), adm = mkRepo();
    await part.load(); assert.strictEqual(await part.save(mk().toJSON()), 'saved');          // version 1
    const loaded = await adm.load(); const t = A.treeFromJSON(loaded.tree, '');
    const n = leaf(t);
    assert.ok(A.editSentence(t, n.id, { text: '수정됨', name: '' }).ok); assert.strictEqual(await adm.save(t.toJSON()), 'saved');   // version 2
    assert.ok(A.addSentence(t, n.id, { text: '자식', name: '' }).ok); assert.strictEqual(await adm.save(t.toJSON()), 'saved');       // version 3
    const g = await (await f('/api/tree')).json(); assert.strictEqual(g.version, 3);
    assert.ok(g.version > part.version, 'participant 는 version 이 뒤처져 있음을 polling 으로 감지');
    assert.strictEqual(await part.save(mk().toJSON()), 'conflict');                           // 오래된 participant 는 서버를 덮어쓰지 못한다
    assert.strictEqual((await (await f('/api/tree')).json()).version, 3);
    const latest = await part.resync(); assert.ok(latest.nodes.some((x) => x.text === '수정됨'));
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

chain.then(() => console.log(`\n${passed} passed`));
