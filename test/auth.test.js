// node test/auth.test.js — 쓰기 권한 (viewer / participant / admin token) 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const { createRepository } = require('../src/tree-repository.js');
const Auth = require('../src/auth-client.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }); }
const P = 'participant-secret-1', A = 'admin-secret-token-2', PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('x')]).toString('base64');
let port = 9200 + Math.floor(Math.random() * 90);
const mk = (n) => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); for (let i = 0; i < n; i++) t.addChild(t.roots[0], { text: '문장 ' + i, name: '' }); return t; };
const clone = (j) => JSON.parse(JSON.stringify(j));
const sentences = (j) => j.nodes.filter((n) => n.parentId && !n.deleted);

async function withServer(args, fn, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-')), bin = path.join(dir, 'bin'), p = port++; fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'lp'), `#!/bin/sh\necho "$@" >> "${dir}/lp.log"\n`, { mode: 0o755 });
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(dir, 't.db'), '--exports-dir', path.join(dir, 'prints'), '--backups-dir', path.join(dir, 'b'), '--allowed-host', '10.1.2.3', ...args],
    { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { PATH: bin + ':' + process.env.PATH }, env || {}) });
  let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d));
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit: ' + out))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const call = (method, url, { token, body, host } = {}) => new Promise((res, rej) => {   // http.request: fetch 는 Host header 를 바꿀 수 없다
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: p, method, path: url, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, host ? { Host: host } : {}, data ? { 'Content-Length': Buffer.byteLength(data) } : {}) },
      (resp) => { let b = ''; resp.on('data', (c) => (b += c)); resp.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* none */ } res({ status: resp.statusCode, body: j, www: resp.headers['www-authenticate'] }); }); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
  const put = (token, base, tree) => call('PUT', '/api/tree', { token, body: { baseVersion: base, tree } });
  const get = async () => (await call('GET', '/api/tree')).body;
  try { await fn({ call, put, get, dir, p, log: () => out, lp: () => (fs.existsSync(path.join(dir, 'lp.log')) ? fs.readFileSync(path.join(dir, 'lp.log'), 'utf8') : '') }); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const TOK = ['--participant-token', P, '--admin-token', A];

test('viewer(token 없음): GET 성공 / PUT · print · backup · restore 는 401 (WWW-Authenticate) / 틀린 token 도 401', () => withServer(TOK.concat(['--printer', 'pr1']), async ({ call, put, get, lp }) => {
  assert.strictEqual((await put(A, 0, mk(1).toJSON())).status, 200);
  assert.strictEqual((await call('GET', '/api/tree')).status, 200); assert.strictEqual((await call('GET', '/api/prints')).status, 401);   // 출력 기록은 admin 전용
  const role = (await call('GET', '/api/role')).body; assert.deepStrictEqual([role.role, role.authRequired], ['viewer', true]);
  for (const tok of [undefined, 'wrong-token-123']) {
    const r = await put(tok, 1, mk(2).toJSON()); assert.strictEqual(r.status, 401); assert.strictEqual(r.www, 'Bearer'); assert.strictEqual(r.body.reason, 'unauthorized');
    assert.strictEqual((await call('POST', '/api/save-print', { token: tok, body: { png: PNG, metadata: {}, print: true } })).status, 401);
    assert.strictEqual((await call('POST', '/api/backup', { token: tok, body: {} })).status, 401);
    assert.strictEqual((await call('POST', '/api/restore', { token: tok, body: { backup: {} } })).status, 401);
  }
  assert.strictEqual((await call('GET', '/api/role', { token: 'wrong-token-123' })).status, 401);
  assert.strictEqual(lp(), '', '인증 없는 요청은 프린터를 작동시키지 못함'); assert.strictEqual((await get()).version, 1);
}));

test('participant token: 새 child 1개 추가 성공 (+ solver 가 바꾼 기존 node 의 dx/level 은 허용) / 기존 문장 수정 · 삭제 · parent 변경 · 교체 · 초기화는 403', () => withServer(TOK, async ({ call, put, get }) => {
  const base = mk(3), j0 = base.toJSON();
  assert.strictEqual((await put(A, 0, j0)).status, 200);
  // 정상: PlantTree.addChild 결과 그대로 (layout 변화 포함)
  const t = PlantTree.fromJSON(clone(j0), { nodeMode: 'measured', solver: 'repair' }), sel = sentences(j0)[0];
  const r = t.addChild(sel.id, { text: '새 문장', name: '참' }); assert.ok(!r.unresolved);
  const j1 = t.toJSON(); const moved = clone(j1); moved.nodes.find((n) => n.id === sentences(j0)[1].id).dx += 17; moved.nodes.find((n) => n.id === sentences(j0)[1].id).level += 1;   // reflow: layout 만 변경
  assert.strictEqual((await put(P, 1, moved)).status, 200); assert.strictEqual((await get()).version, 2);
  const cur = (await get()).tree, ver = 2;
  const expect403 = async (label, mutate) => { const j = clone(cur); mutate(j); const x = await put(P, ver, j); assert.strictEqual(x.status, 403, label + ' ' + JSON.stringify(x.body)); assert.strictEqual((await get()).version, ver, label + ': 서버 그대로'); };
  const first = sentences(cur)[0], last = sentences(cur).pop();
  await expect403('text 수정', (j) => { j.nodes.find((n) => n.id === first.id).text = '바꿈'; });
  await expect403('name 수정', (j) => { j.nodes.find((n) => n.id === first.id).name = '누구'; });
  await expect403('soft delete', (j) => { j.nodes.find((n) => n.id === first.id).deleted = true; });
  await expect403('node 제거', (j) => { j.nodes = j.nodes.filter((n) => n.id !== last.id); });
  await expect403('parent 변경', (j) => { j.nodes.find((n) => n.id === last.id).parentId = first.id; });
  { const x = await put(P, ver, mk(1).toJSON()); assert.strictEqual(x.status, 403); }
  { const x = await put(P, ver, { version: 1, nextId: 1, nextSeq: 1, roots: [], nodes: [] }); assert.strictEqual(x.status, 403); }
  await expect403('문장 2개 추가', (j) => { for (const k of [1, 2]) j.nodes.push({ id: 'zz' + k, parentId: cur.roots[0], text: '둘' + k, name: '', dx: 0, level: 1, seq: 900 + k, deleted: false }); j.nextSeq += 2; j.nextId += 2; });
  await expect403('엉뚱한 필드를 가진 새 node', (j) => { j.nodes.push({ id: 'zz9', parentId: cur.roots[0], text: 'x', name: '', dx: 0, level: 1, seq: 999, deleted: false, admin: true }); });
  await expect403('layout 에 문자열', (j) => { j.nodes[1].dx = 'abc'; });
  // 서버가 비어 있을 때: SEED + 문장 1개로 시작은 허용, SEED 만 보내거나 여러 개는 거절
}));

test('participant 새 문장 120자 제한: 119 · 120자 저장 / 121자는 422 validation (서버 그대로) / admin 은 제한 없음 / 이름 제한은 별개', () => withServer(TOK, async ({ call, put, get }) => {
  assert.strictEqual((await put(A, 0, mk(2).toJSON())).status, 200);
  const add = async (token, text, name) => { const cur = await get(); const t = PlantTree.fromJSON(clone(cur.tree), { nodeMode: 'measured', solver: 'repair' });
    const r = t.addChild(sentences(cur.tree)[0].id, { text, name: name || '' }); assert.ok(!r.unresolved); const x = await put(token, cur.version, t.toJSON()); return { x, before: cur.version }; };
  for (const n of [119, 120]) { const { x, before } = await add(P, '가'.repeat(n)); assert.strictEqual(x.status, 200, n + ' ' + JSON.stringify(x.body)); assert.strictEqual((await get()).version, before + 1); }
  const over = await add(P, '가'.repeat(121)); assert.strictEqual(over.x.status, 422); assert.strictEqual(over.x.body.reason, 'validation'); assert.notStrictEqual(over.x.body.reason, 'forbidden'); assert.strictEqual((await get()).version, over.before);
  const emoji = await add(P, '😀'.repeat(121)); assert.strictEqual(emoji.x.status, 422);   // 글자 수 = code point
  const ok = await add(P, '😀'.repeat(120)); assert.strictEqual(ok.x.status, 200);
  const adm = await add(A, '나'.repeat(300)); assert.strictEqual(adm.x.status, 200, JSON.stringify(adm.x.body));   // admin 은 120자 제한 밖 
}));

test('client: 서버 422 는 offline 이 아니라 invalid / 120자 설정 · 글자 수 표시 · 저장 / 미리보기 재검증 (정적 검사)', async () => {
  const repo = createRepository({ storage: store2(), storageKey: 'k', strictOffline: true, getToken: () => 'x', fetchFn: async (u, init) => (init && init.method === 'PUT' ? { status: 422, ok: false, json: async () => ({ ok: false, reason: 'validation' }) } : { status: 200, ok: true, json: async () => ({ ok: true, version: 1, tree: mk(1).toJSON() }) }) });
  await repo.load(); assert.strictEqual(await repo.save(mk(2).toJSON()), 'invalid');
  const CFG = require('../src/config.js'), app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.strictEqual(CFG.PARTICIPANT_TEXT_MAX, 120); assert.ok(/id="ed-count"/.test(html));
  assert.ok(/n \+ ' \/ ' \+ textMax/.test(app) && /\.maxLength = textMax/.test(app) && /labMode \? Infinity/.test(app));
  assert.strictEqual((app.match(/tooLong\(text\)/g) || []).length, 2, '저장 / 미리보기 두 곳에서 재검증');
  assert.ok(/st === 'invalid'/.test(app) && CFG.UI_TEXT.TEXT_TOO_LONG);
});

test('participant: 삭제된 문장 아래에는 추가할 수 없다 (admin 이 soft delete 한 뒤)', () => withServer(TOK, async ({ put, get }) => {
  const j0 = mk(2).toJSON(); await put(A, 0, j0); const victim = sentences(j0)[0], d = clone(j0); d.nodes.find((n) => n.id === victim.id).deleted = true; await put(A, 1, d);
  const t = PlantTree.fromJSON(clone(d), { nodeMode: 'measured', solver: 'repair' }), ok = t.addChild(sentences(d)[0].id, { text: '살아 있는 곳', name: '' }); assert.ok(!ok.unresolved);
  const j = t.toJSON(); const bad = clone(j); bad.nodes.find((n) => n.text === '살아 있는 곳').parentId = victim.id;
  assert.strictEqual((await put(P, 2, bad)).status, 403); assert.strictEqual((await put(P, 2, j)).status, 200);
}));

test('participant: 서버가 비어 있으면(TREE 초기화 전) 아무것도 만들 수 없다 — SEED 초기화는 관리자 / SEED 에 직접 다는 첫 문장도 관리자만', () => withServer(TOK, async ({ put, get }) => {
  for (const n of [0, 1, 2]) assert.strictEqual((await put(P, 0, mk(n).toJSON())).status, 403); assert.strictEqual((await get()).version, 0);
  assert.strictEqual((await put(A, 0, mk(0).toJSON())).status, 200); assert.strictEqual((await get()).version, 1);   // 관리자가 SEED 만 초기화
  assert.strictEqual((await put(P, 1, mk(1).toJSON())).status, 403, 'participant 는 SEED 에 직접 첫 문장을 달 수 없다'); assert.strictEqual((await get()).version, 1);
}));

test('participant: stale version 은 403 이 아니라 기존대로 409 / 다른 역할 endpoint(backup · restore)는 403 / print 는 허용', () => withServer(TOK.concat(['--printer', 'pr1']), async ({ call, put, lp }) => {
  const j0 = mk(2).toJSON(); await put(A, 0, j0);
  await put(A, 1, mk(3).toJSON());                                                           // admin 이 먼저 저장 → version 2
  const t = PlantTree.fromJSON(clone(j0), { nodeMode: 'measured', solver: 'repair' }); t.addChild(sentences(j0)[0].id, { text: 'stale', name: '' });
  const x = await put(P, 1, t.toJSON()); assert.strictEqual(x.status, 409); assert.strictEqual(x.body.reason, 'version-conflict');
  assert.strictEqual((await call('POST', '/api/backup', { token: P, body: {} })).status, 403);
  assert.strictEqual((await call('POST', '/api/restore', { token: P, body: { backup: { backupVersion: 1, tree: j0 } } })).status, 403);
  const pr = await call('POST', '/api/save-print', { token: P, body: { png: PNG, metadata: { seedId: 'seed-x' }, print: true } });
  assert.strictEqual(pr.status, 200); assert.strictEqual(pr.body.print.status, 'printed'); assert.match(lp(), /^-d pr1 /);
}));

test('admin token: 수정 · 추가 · 삭제 · backup · restore 모두 가능, version 증가, 409 / 400 검증 유지', () => withServer(TOK.concat(['--printer', 'pr1']), async ({ call, put, get, lp }) => {
  const j0 = mk(2).toJSON(); assert.strictEqual((await put(A, 0, j0)).status, 200);
  const edit = clone(j0); edit.nodes.find((n) => n.parentId).text = '관리자가 고침'; assert.strictEqual((await put(A, 1, edit)).status, 200);
  const t = PlantTree.fromJSON(clone(edit), { nodeMode: 'measured', solver: 'repair' }); t.addChild(sentences(edit)[0].id, { text: '관리자 추가', name: '' });
  assert.strictEqual((await put(A, 2, t.toJSON())).status, 200);
  const del = clone(t.toJSON()); del.nodes.find((n) => n.text === '관리자 추가').deleted = true; assert.strictEqual((await put(A, 3, del)).status, 200);
  assert.strictEqual((await get()).version, 4);
  assert.strictEqual((await put(A, 1, del)).status, 409); assert.strictEqual((await put(A, 4, { nodes: 1 })).status, 400);
  const b = await call('POST', '/api/backup', { token: A, body: {} }); assert.strictEqual(b.status, 200);
  const rs = await call('POST', '/api/restore', { token: A, body: { backup: b.body.backup } }); assert.strictEqual(rs.status, 200); assert.strictEqual(rs.body.version, 5);
  assert.strictEqual((await call('POST', '/api/save-print', { token: A, body: { png: PNG, metadata: {}, print: true } })).status, 200); assert.ok(!lp());   // 관리자 token 의 print 요청은 서버에서 차단 (archive 만 저장)
  assert.strictEqual((await call('GET', '/api/role', { token: A })).body.role, 'admin'); assert.strictEqual((await call('GET', '/api/role', { token: P })).body.role, 'participant');
}));

test('Host allow-list 와 인증은 별개: 허용 Host + token 없음 = 401 / 허용 안 된 Host + 올바른 token = 403 / 허용된 LAN Host + token = 성공', () => withServer(TOK, async ({ call, put }) => {
  assert.strictEqual((await call('PUT', '/api/tree', { host: '10.1.2.3:8000', body: { baseVersion: 0, tree: mk(1).toJSON() } })).status, 401);
  assert.strictEqual((await call('PUT', '/api/tree', { token: A, host: 'evil.com', body: { baseVersion: 0, tree: mk(1).toJSON() } })).status, 403);
  assert.strictEqual((await call('POST', '/api/backup', { token: A, host: 'evil.com', body: {} })).status, 403);
  assert.strictEqual((await call('PUT', '/api/tree', { token: A, host: '10.1.2.3:8000', body: { baseVersion: 0, tree: mk(1).toJSON() } })).status, 200);
}));

test('token 설정: CLI / 환경변수, 같은 token · 너무 짧은 token 거부, token 값이 log 에 나오지 않음, token 없으면 인증 꺼짐(경고)', async () => {
  const run = (args, env) => spawnSync('python3', ['server.py', '--port', '1', ...args], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: Object.assign({}, process.env, env || {}), timeout: 4000 });
  assert.match(run(['--participant-token', 'same-token-1', '--admin-token', 'same-token-1']).stderr, /must be different/);
  assert.match(run(['--admin-token', 'short']).stderr, /at least 8/);
  assert.match(run([], { PLANT_TREE_PARTICIPANT_TOKEN: 'abc', PLANT_TREE_ADMIN_TOKEN: '' }).stderr, /at least 8/, '환경변수도 같은 검증');
  await withServer([], async ({ call, put, log }) => { assert.match(log(), /auth: OFF/); assert.strictEqual((await put(undefined, 0, mk(1).toJSON())).status, 200); assert.deepStrictEqual((await call('GET', '/api/role')).body, { ok: true, role: 'open', authRequired: false }); });
  await withServer([], async ({ call, put, log }) => {   // 환경변수로만 설정
    assert.match(log(), /auth: ON/); assert.strictEqual((await put(undefined, 0, mk(1).toJSON())).status, 401); assert.strictEqual((await put('env-admin-token-1', 0, mk(1).toJSON())).status, 200);
  }, { PLANT_TREE_ADMIN_TOKEN: 'env-admin-token-1' });
  await withServer(TOK, async ({ put, log }) => { await put('wrong-token-xyz', 0, mk(1).toJSON()); await put(P, 0, mk(0).toJSON()); const l = log(); for (const t of [P, A, 'wrong-token-xyz']) assert.ok(!l.includes(t), 'log 에 token 이 없다'); });
});

test('client: 401 → unauthorized / 403 → forbidden (offline · stale 아님), 쓰기에만 Authorization, token 은 localStorage 에서', async () => {
  const mem = new Map(), storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.strictEqual(Auth.getToken('participant', storage), null); Auth.setToken('participant', ' tok-123456 ', storage);
  assert.strictEqual(Auth.getToken('participant', storage), 'tok-123456'); assert.deepStrictEqual(Auth.headers('participant', storage), { Authorization: 'Bearer tok-123456' }); assert.deepStrictEqual(Auth.headers('admin', storage), {});
  const seen = []; let code = 401;
  const fetchFn = async (url, init) => { seen.push({ method: init.method, auth: init.headers && init.headers.Authorization }); const ok = init.method === 'GET'; return { status: ok ? 200 : code, ok, json: async () => (ok ? { ok: true, version: 1, tree: { nodes: [], roots: [] } } : { ok: false }) }; };
  const repo = createRepository({ storage: store2(), storageKey: 'k', fetchFn, strictOffline: true, getToken: () => Auth.getToken('participant', storage) });
  await repo.load();
  assert.strictEqual(await repo.save({ nodes: [], roots: [] }), 'unauthorized'); code = 403; assert.strictEqual(await repo.save({ nodes: [], roots: [] }), 'forbidden'); assert.strictEqual(repo.stale, false);
  code = 500; assert.strictEqual(await repo.save({ nodes: [], roots: [] }), 'offline');
  assert.deepStrictEqual(seen.filter((s) => s.method === 'GET').map((s) => s.auth), [undefined]); assert.ok(seen.filter((s) => s.method === 'PUT').every((s) => s.auth === 'Bearer tok-123456'));
  // fetchRole: 401 = unauthorized, 5xx / 연결 실패 = unreachable (이것만 서버 장애)
  const role = (res) => Auth.fetchRole('participant', { storage, fetchFn: async () => { if (res === 'throw') throw new Error('x'); return res; } });
  assert.strictEqual((await role({ status: 401, ok: false })).state, 'unauthorized'); assert.strictEqual((await role({ status: 503, ok: false })).state, 'unreachable'); assert.strictEqual((await role('throw')).state, 'unreachable');
  const ok = await role({ status: 200, ok: true, json: async () => ({ ok: true, role: 'viewer', authRequired: true }) });
  assert.strictEqual(Auth.canWrite(ok, 'participant'), false); assert.strictEqual(Auth.canWrite({ state: 'ok', role: 'participant', authRequired: true }, 'participant'), true); assert.strictEqual(Auth.canWrite({ state: 'ok', role: 'participant', authRequired: true }, 'admin'), false);
  assert.strictEqual(Auth.canWrite({ state: 'ok', role: 'open', authRequired: false }, 'admin'), true);
});
function store2() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; }

test("client: participant 화면의 'write' 역할 = participant token, 없으면 admin token, 둘 다 없으면 viewer (admin.html 은 계속 'admin' token 만)", () => {
  const st = store2(); assert.strictEqual(Auth.getToken('write', st), null); assert.deepStrictEqual(Auth.headers('write', st), {});   // viewer: Authorization 없음
  Auth.setToken('admin', 'adm-123456', st);
  assert.deepStrictEqual(Auth.headers('write', st), { Authorization: 'Bearer adm-123456' }); assert.deepStrictEqual(Auth.headers('participant', st), {}); assert.deepStrictEqual(Auth.headers('admin', st), { Authorization: 'Bearer adm-123456' });
  Auth.setToken('participant', 'par-123456', st); assert.deepStrictEqual(Auth.headers('write', st), { Authorization: 'Bearer par-123456' });   // 둘 다 있으면 participant 와 동일
  assert.strictEqual(Auth.canWrite({ state: 'ok', role: 'admin', authRequired: true }, 'participant'), true); assert.strictEqual(Auth.canWrite({ state: 'ok', role: 'viewer', authRequired: true }, 'participant'), false);
});

test("client: 'write' role 확인 순서 — participant 유효 → participant / 거절(401) + admin 유효 → admin / 둘 다 invalid → viewer / 네트워크 오류는 unreachable. write token 은 확인된 역할 기준", async () => {
  const mkFetch = (valid) => async (u, init) => { const a = (init.headers || {}).Authorization || ''; const t = a.replace('Bearer ', '');
    if (!t) return { status: 200, ok: true, json: async () => ({ role: 'viewer', authRequired: true }) };
    if (t === valid.p) return { status: 200, ok: true, json: async () => ({ role: 'participant', authRequired: true }) };
    if (t === valid.a) return { status: 200, ok: true, json: async () => ({ role: 'admin', authRequired: true }) };
    return { status: 401, ok: false, json: async () => ({}) }; };
  const run = async (tokens, valid) => { const st = store2(); if (tokens.p) Auth.setToken('participant', tokens.p, st); if (tokens.a) Auth.setToken('admin', tokens.a, st);
    const info = await Auth.fetchRole('write', { storage: st, fetchFn: mkFetch(valid) }); return { info, tok: Auth.getToken('write', st), canWrite: Auth.canWrite(info, 'participant') }; };
  let r = await run({ p: 'par-123456' }, { p: 'par-123456' }); assert.strictEqual(r.info.role, 'participant'); assert.strictEqual(r.tok, 'par-123456');
  r = await run({ a: 'adm-123456' }, { a: 'adm-123456' }); assert.strictEqual(r.info.role, 'admin'); assert.strictEqual(r.tok, 'adm-123456');
  r = await run({ p: 'par-123456', a: 'adm-123456' }, { p: 'par-123456', a: 'adm-123456' }); assert.strictEqual(r.info.role, 'participant'); assert.strictEqual(r.tok, 'par-123456');
  r = await run({ p: 'old-par-1234', a: 'adm-123456' }, { p: 'new', a: 'adm-123456' }); assert.strictEqual(r.info.role, 'admin'); assert.strictEqual(r.tok, 'adm-123456'); assert.ok(r.canWrite);   // 오래된 participant token 이 남아 있어도 admin
  r = await run({ p: 'old-par-1234', a: 'bad-adm-1234' }, { p: 'x', a: 'y' }); assert.strictEqual(r.info.state, 'unauthorized'); assert.strictEqual(r.canWrite, false);
  r = await run({}, { p: 'x' }); assert.strictEqual(r.info.role, 'viewer'); assert.strictEqual(r.canWrite, false); assert.deepStrictEqual(Auth.headers('write', store2()), {});
  const st = store2(); Auth.setToken('participant', 'par-123456', st); const net = await Auth.fetchRole('write', { storage: st, fetchFn: async () => { throw new Error('x'); } }); assert.strictEqual(net.state, 'unreachable');
});

test('client 정적 검사: participant 는 participant token / Lab(admin iframe) 은 admin token, 권한 없음은 offline 이 아님, source 에 token 하드코딩 없음', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src/app.js'), 'utf8');
  assert.ok(/authRole = labMode \? 'admin' : 'write'/.test(app) && /getToken: \(\) => Auth\.getToken\(authRole\)/.test(app));
  assert.ok(/st === 'unauthorized' \|\| st === 'forbidden'/.test(app) && !/st === 'unauthorized'[^;]*setOffline/.test(app));
  assert.ok(/NO_WRITE_PERMISSION/.test(fs.readFileSync(path.join(__dirname, '..', 'src/config.js'), 'utf8')));
  for (const f of ['src/app.js', 'src/admin.js', 'src/auth-client.js', 'setup.html', 'server.py']) assert.ok(!/Bearer [A-Za-z0-9_-]{12,}/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f);
});

test('읽기 정책: GET /api/tree · /api/role 은 공개, GET /api/prints* (목록 · PNG · JSON)는 viewer 401 / participant 403 / admin 200', () => withServer(TOK, async ({ call, put, dir }) => {
  await put(A, 0, mk(1).toJSON());
  const pr = await call('POST', '/api/save-print', { token: P, body: { png: PNG, metadata: { seedId: 'seed-x', sentences: [{ text: '비밀 문장' }] } } });
  assert.strictEqual(pr.status, 200); const png = pr.body.png, json = pr.body.json;
  assert.strictEqual((await call('GET', '/api/tree')).status, 200);
  for (const u of ['/api/prints', '/api/prints/' + png, '/api/prints/' + json]) {
    assert.strictEqual((await call('GET', u)).status, 401, 'viewer ' + u);
    assert.strictEqual((await call('GET', u, { token: 'wrong-token-123' })).status, 401, 'wrong ' + u);
    assert.strictEqual((await call('GET', u, { token: P })).status, 403, 'participant ' + u);
    assert.strictEqual((await call('GET', u, { token: A })).status, 200, 'admin ' + u);
  }
  assert.strictEqual((await call('GET', '/api/prints', { token: A })).body.prints.length, 1);
}));

test('정적 serving 에서 data/ · exports/ · backups/ · .git/ 은 404 (GET / HEAD, 인코딩 우회 포함) — 코드 / 화면 파일은 계속 serving', () => withServer(TOK, async ({ call, p }) => {
  for (const u of ['/data/plant-tree.db', '/data/', '/exports/prints/', '/exports/prints/x.png', '/backups/tree/.gitkeep', '/.git/config', '/%65xports/prints/', '/exports%2Fprints/', '/./data/plant-tree.db', '/src/../data/plant-tree.db']) {
    for (const m of ['GET', 'HEAD']) assert.strictEqual((await call(m, u)).status, 404, m + ' ' + u);
  }
  for (const u of ['/index.html', '/admin.html', '/setup.html', '/src/app.js', '/src/auth-client.js', '/src/admin-gate.js']) assert.strictEqual((await call('GET', u)).status, 200, u);
}));

test('admin.html 정적 검사: 관리 UI 는 template 안 (mount 전에는 없음), 관리 코드 / 데이터 fetch / Lab iframe 은 확인 뒤에만, 권한 없으면 문구만', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('admin.html'), gate = read('src/admin-gate.js'), adm = read('src/admin.js');
  const outside = html.replace(/<template[\s\S]*<\/template>/, '');
  for (const id of ['summary', 'sentences', 'backup', 'prints', 'dev-tools', 'lab-frame', 's-body']) assert.ok(!outside.includes('id="' + id + '"'), id + ' 는 template 밖에 없다');
  assert.ok(html.includes('<template id="admin-template">') && html.includes('id="lab-frame"'));
  assert.ok(!/<iframe[^>]*\ssrc=/.test(html));
  assert.deepStrictEqual([...outside.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]), ['src/auth-client.js', 'src/admin-gate.js'], 'mount 전에는 인증 코드와 게이트만 불러온다');
  assert.ok(/fetchRole\('admin'\)/.test(gate) && /canWrite\(info, 'admin'\)/.test(gate) && /src\/admin\.js/.test(gate) && /관리자 권한이 필요합니다\./.test(gate));
  assert.ok(gate.indexOf("fetchRole('admin')") < gate.lastIndexOf('mount()'), '확인 → mount 순서');
  assert.ok(/Auth\.withAuth\(o, 'admin'\)/.test(adm) && /createObjectURL/.test(adm) && /revokeObjectURL/.test(adm) && !/src: '\/api\/prints/.test(adm), 'archive PNG 는 인증 fetch → blob URL');
});

chain.then(() => console.log(`\n${passed} passed`));
