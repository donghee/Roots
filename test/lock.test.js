// node test/lock.test.js — 문장 잠금 / 작성자 유형 / 미잠금 초기화 (서버 검증 중심, 짧은 테스트)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }); }
const P = 'participant-secret-1', A = 'admin-secret-token-2';
let port = 9400 + Math.floor(Math.random() * 90);
const base = () => new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS.map((s) => Object.assign({}, s, { anchor: true })) });
const clone = (j) => JSON.parse(JSON.stringify(j));
const byText = (j, t) => j.nodes.find((n) => n.text === t);

async function withServer(args, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-')), p = port++;
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(dir, 't.db'), '--exports-dir', path.join(dir, 'prints'), '--backups-dir', path.join(dir, 'b'), '--participant-token', P, '--admin-token', A, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d));
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit: ' + out))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const call = (method, url, { token, body } = {}) => new Promise((res, rej) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: p, method, path: url, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, data ? { 'Content-Length': Buffer.byteLength(data) } : {}) },
      (resp) => { let b = ''; resp.on('data', (c) => (b += c)); resp.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* none */ } res({ status: resp.statusCode, body: j }); }); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
  const get = async () => (await call('GET', '/api/tree')).body;
  const put = (token, base, tree) => call('PUT', '/api/tree', { token, body: { baseVersion: base, tree } });
  const reset = (token, v, dryRun) => call('POST', '/api/reset-unlocked', { token, body: { baseVersion: v, dryRun } });
  try { await fn({ call, get, put, reset, dir }); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}
/** SEED → A → B → C 와 SEED → X, 그 아래 Y. (서버에 admin 으로 저장한 뒤 상태를 돌려준다) */
async function seeded(env) {
  const t = base(), s = t.roots[0];
  const a = t.addChild(s, { text: 'A' }).node, b = t.addChild(a.id, { text: 'B' }).node; t.addChild(b.id, { text: 'C' });
  const x = t.addChild(t.roots[1], { text: 'X' }).node; t.addChild(x.id, { text: 'Y' });
  const r = await env.put(A, 0, t.toJSON()); assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  return env.get();
}
const lockTexts = (j, texts, v = true) => { const t = clone(j.tree); for (const n of t.nodes) if (texts.includes(n.text)) n.locked = v; return t; };

test('locked 가 JSON / SQLite 왕복에서 유지되고, 기존 데이터(필드 없음)는 미잠금으로 읽힌다', () => withServer([], async (env) => {
  const j = await seeded(env), t = lockTexts(j, ['A']);
  assert.strictEqual((await env.put(A, j.version, t)).status, 200);
  const g = await env.get(); assert.strictEqual(byText(g.tree, 'A').locked, true); assert.strictEqual(byText(g.tree, 'B').locked, false);
  const back = PlantTree.fromJSON(g.tree, { nodeMode: 'measured' }); assert.strictEqual(back.toJSON().nodes.find((n) => n.text === 'A').locked, true);
  const legacy = clone(g.tree); for (const n of legacy.nodes) delete n.locked; const lt = PlantTree.fromJSON(legacy, { nodeMode: 'measured' });
  assert.ok(lt.toJSON().nodes.every((n) => n.locked === false));
}));

test('작성자 유형: 서버가 token 역할로 찍는다 (client 가 admin 이라고 써도 participant 는 participant)', () => withServer([], async (env) => {
  const j = await seeded(env); assert.ok(j.tree.nodes.filter((n) => n.parentId).every((n) => n.authorType === 'admin'));
  const t = PlantTree.fromJSON(j.tree, { nodeMode: 'measured', solver: 'repair' }), c = byText(j.tree, 'C');
  const add = t.addChild(c.id, { text: '참여자 문장' }); const pj = t.toJSON(); pj.nodes.find((n) => n.id === add.node.id).authorType = 'admin';   // 위조 시도
  const r = await env.put(P, j.version, pj); assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const g = await env.get(); assert.strictEqual(byText(g.tree, '참여자 문장').authorType, 'participant'); assert.strictEqual(byText(g.tree, 'A').authorType, 'admin');
}));

test('participant: 잠긴 문장 아래 자식 추가는 가능 / locked 변경 · 삭제 · SEED 에 직접 첫 문장은 거부', () => withServer([], async (env) => {
  let j = await seeded(env); assert.strictEqual((await env.put(A, j.version, lockTexts(j, ['C']))).status, 200); j = await env.get();
  const mk = () => PlantTree.fromJSON(j.tree, { nodeMode: 'measured', solver: 'repair' });
  const t1 = mk(); t1.addChild(byText(j.tree, 'C').id, { text: '잠긴 문장 아래' });
  assert.strictEqual((await env.put(P, j.version, t1.toJSON())).status, 200, '잠긴 부모 아래 추가');
  j = await env.get();
  const u = clone(j.tree); byText(u, 'Y').locked = true;
  assert.strictEqual((await env.put(P, j.version, u)).status, 403, 'participant 는 잠글 수 없다');
  const d = clone(j.tree); byText(d, 'C').deleted = true;
  assert.strictEqual((await env.put(P, j.version, d)).status, 403, 'participant 삭제');
  const t2 = mk(); t2.addChild(t2.roots[2], { text: 'SEED 직접' });
  assert.strictEqual((await env.put(P, j.version, t2.toJSON())).status, 403, 'SEED 직접 첫 문장은 관리자만');
  assert.strictEqual((await env.put(A, j.version, t2.toJSON())).status, 200, '관리자는 가능 (하나의 SEED 에 여러 첫 문장)');
}));

test('admin 이라도 잠긴 문장 삭제 / 잠긴 하위 문장이 있는 상위 문장 삭제 / 잠금 해제+삭제 동시 요청은 서버가 거부', () => withServer([], async (env) => {
  let j = await seeded(env); assert.strictEqual((await env.put(A, j.version, lockTexts(j, ['A', 'C']))).status, 200); j = await env.get();
  const del = (texts, unlock) => { const t = clone(j.tree); for (const n of t.nodes) { if (texts.includes(n.text)) { n.deleted = true; if (unlock) n.locked = false; } } return t; };
  assert.strictEqual((await env.put(A, j.version, del(['A']))).status, 403, '잠긴 문장 삭제');
  assert.strictEqual((await env.put(A, j.version, del(['A'], true))).status, 403, '해제와 삭제를 한 요청에서');
  assert.strictEqual((await env.put(A, j.version, del(['B']))).status, 403, '잠긴 C 의 상위 B 삭제 (연쇄 손상)');
  const rm = clone(j.tree); rm.nodes = rm.nodes.filter((n) => n.text !== 'C'); assert.strictEqual((await env.put(A, j.version, rm)).status, 403, '잠긴 문장 제거');
  assert.strictEqual((await env.put(A, j.version, del(['X', 'Y']))).status, 200, '잠기지 않은 문장 삭제는 가능');
  const cur = await env.get(), root = clone(cur.tree); root.nodes.find((n) => n.id === root.roots[0]).deleted = true; assert.strictEqual((await env.put(A, cur.version, root)).status, 403, 'SEED 삭제 불가');
  assert.strictEqual((await env.get()).tree.nodes.filter((n) => n.deleted).length, 2);
}));

test('미잠금 초기화: dryRun 계산 / 잠긴 문장의 상위 문장 보호 / 백업 생성 / 잠긴 문장·연결 유지 / 대상 없으면 실행 안 함', () => withServer([], async (env) => {
  let j = await seeded(env); assert.strictEqual((await env.put(A, j.version, lockTexts(j, ['A', 'C']))).status, 200); j = await env.get();   // SEED→A(잠김)→B(미잠금)→C(잠김), X→Y 미잠금
  assert.strictEqual((await env.reset(P, j.version, true)).status, 403, 'participant 불가');
  assert.strictEqual((await env.reset(null, j.version, true)).status, 401, 'viewer 불가');
  const d = await env.reset(A, j.version, true); assert.strictEqual(d.status, 200);
  assert.deepStrictEqual([d.body.dryRun, d.body.targets, d.body.locked, d.body.protectedParents], [true, 2, 2, 1], JSON.stringify(d.body));   // 대상 X,Y / 잠금 A,C / 보호된 상위 B
  assert.strictEqual((await env.get()).version, j.version, 'dryRun 은 아무것도 바꾸지 않는다'); assert.strictEqual(fs.existsSync(path.join(env.dir, 'b')), false, 'dryRun 은 백업도 만들지 않는다');
  assert.strictEqual((await env.reset(A, j.version - 1, false)).status, 409, 'stale version');
  const r = await env.reset(A, j.version, false); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.strictEqual(r.body.deleted, 2);
  const files = fs.readdirSync(path.join(env.dir, 'b')); assert.ok(files.some((f) => f.startsWith('pre-reset-')) && files.includes(r.body.backup));
  const bk = JSON.parse(fs.readFileSync(path.join(env.dir, 'b', r.body.backup), 'utf8')); assert.strictEqual(bk.tree.nodes.filter((n) => n.deleted).length, 0, '백업 = 초기화 전 상태');
  const g = await env.get(), live = g.tree.nodes.filter((n) => n.parentId && !n.deleted).map((n) => n.text).sort();
  assert.deepStrictEqual(live, ['A', 'B', 'C']); assert.strictEqual(g.tree.roots.length, 5);
  const c = byText(g.tree, 'C'), b = byText(g.tree, 'B'); assert.strictEqual(c.parentId, b.id); assert.strictEqual(b.parentId, byText(g.tree, 'A').id);   // 연결 관계 유지
  const again = await env.reset(A, g.version, false); assert.strictEqual(again.body.deleted, 0); assert.strictEqual((await env.get()).version, g.version, '대상이 없으면 버전도 그대로');
}));

test('운영 모드(--exhibition)에서는 초기화 API 가 꺼져 있다 (admin 도 403, TREE 는 그대로)', () => withServer(['--exhibition'], async (env) => {
  const j = await seeded(env), r = await env.reset(A, j.version, false);
  assert.strictEqual(r.status, 403); assert.strictEqual(r.body.reason, 'disabled'); assert.strictEqual((await env.get()).version, j.version);
}));

chain.then(() => console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : '')));
