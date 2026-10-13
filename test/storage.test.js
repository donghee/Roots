// node test/storage.test.js — SQLite 서버 저장 + TreeRepository (migration / 서버 우선 / fallback / version conflict) 짧은 테스트
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { createRepository } = require('../src/tree-repository.js');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const A = require('../src/admin-data.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const store = (init) => { const m = new Map(Object.entries(init || {})); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m }; };
const KEY = 'plant-tree-v2:measured:myungjo';
const mkTree = (n) => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); for (let i = 0; i < n; i++) t.addChild(t.roots[0], { text: '문장 ' + i, name: '' }); return t; };
const sentences = (json) => json.nodes.filter((n) => n.parentId).length;

const ready = (s) => new Promise((res, rej) => { s.stdout.once('data', res); s.on('exit', () => rej(new Error('server exited'))); setTimeout(() => rej(new Error('start timeout')), 8000); });
let port = 9100 + Math.floor(Math.random() * 400);
async function startServer(dir, p) {
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(dir, 'sub', 'plant-tree.db'), '--exports-dir', path.join(dir, 'prints')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await ready(srv); return srv;
}
const api = (p) => (url, init) => fetch('http://127.0.0.1:' + p + url, init);
const putRaw = (p, base, tree) => fetch('http://127.0.0.1:' + p + '/api/tree', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseVersion: base, tree }) });

test('server: DB 자동 생성 / 빈 GET / 최초 PUT / version 증가 / 409 는 덮어쓰지 않음 / 재시작 후 유지 / print API 영향 없음', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-')), p = port++;
  let srv = await startServer(dir, p);
  try {
    assert.ok(fs.existsSync(path.join(dir, 'sub', 'plant-tree.db')), 'data 폴더/DB 자동 생성');
    assert.deepStrictEqual(await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json(), { ok: true, version: 0, updatedAt: null, tree: null });
    const t1 = mkTree(1).toJSON(), t2 = mkTree(2).toJSON(), t3 = mkTree(3).toJSON();
    const r1 = await putRaw(p, 0, t1); assert.strictEqual(r1.status, 200); const j1 = await r1.json(); assert.strictEqual(j1.version, 1); assert.ok(j1.updatedAt);
    assert.strictEqual((await (await putRaw(p, 1, t2)).json()).version, 2);
    const stale = await putRaw(p, 1, t3); assert.strictEqual(stale.status, 409);
    assert.deepStrictEqual(await stale.json(), { ok: false, reason: 'version-conflict', currentVersion: 2 });
    assert.strictEqual((await putRaw(p, 0, t3)).status, 409);   // 이미 데이터가 있는데 base 0 도 거절
    for (const bad of [{ baseVersion: 'x', tree: t1 }, { baseVersion: 2, tree: 'nope' }, { baseVersion: -1, tree: t1 }]) assert.strictEqual((await fetch(`http://127.0.0.1:${p}/api/tree`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bad) })).status, 400);
    let g = await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json(); assert.strictEqual(g.version, 2); assert.strictEqual(sentences(g.tree), 2);   // 서버 데이터 그대로
    srv.kill(); await new Promise((r) => srv.on('exit', r));
    srv = await startServer(dir, p);
    g = await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json(); assert.strictEqual(g.version, 2); assert.strictEqual(sentences(g.tree), 2);   // 재시작 후 유지
    assert.deepStrictEqual((await (await fetch(`http://127.0.0.1:${p}/api/prints`)).json()), { ok: true, prints: [] });
    assert.strictEqual((await fetch(`http://127.0.0.1:${p}/api/save-print`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);   // 기존 POST 경로 살아 있음
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('repository: 서버 비어 있고 localStorage 있음 → 최초 migration (localStorage 유지) / 이후엔 서버 우선', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-')), p = port++, srv = await startServer(dir, p);
  try {
    const local = mkTree(3).toJSON(), st = store({ [KEY]: JSON.stringify(local) });
    const r = createRepository({ storage: st, storageKey: KEY, fetchFn: api(p) });
    const first = await r.load(); assert.strictEqual(first.source, 'migrated'); assert.strictEqual(sentences(first.tree), 3); assert.strictEqual(r.version, 1);
    assert.ok(st.getItem(KEY), 'localStorage 는 삭제하지 않는다');
    assert.strictEqual((await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json()).version, 1);
    // 다른 localStorage(다른 브라우저) 가 달라도 서버가 있으면 서버 우선
    const other = store({ [KEY]: JSON.stringify(mkTree(7).toJSON()) }), r2 = createRepository({ storage: other, storageKey: KEY, fetchFn: api(p) });
    const second = await r2.load(); assert.strictEqual(second.source, 'server'); assert.strictEqual(sentences(second.tree), 3);
    assert.strictEqual(sentences(JSON.parse(other.getItem(KEY))), 3);   // local 은 서버 상태로 mirror
    assert.strictEqual((await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json()).version, 1);   // 서버는 안 바뀜
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('repository: 서버 실패(연결 거부 / 500) → localStorage fallback, 저장은 local 에만', async () => {
  const local = mkTree(2).toJSON();
  for (const fetchFn of [() => Promise.reject(new Error('refused')), async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) })]) {
    const st = store({ [KEY]: JSON.stringify(local) }), r = createRepository({ storage: st, storageKey: KEY, fetchFn });
    const l = await r.load(); assert.strictEqual(l.source, 'local'); assert.strictEqual(sentences(l.tree), 2);
    assert.strictEqual(await r.save(mkTree(3).toJSON()), 'local'); assert.strictEqual(sentences(JSON.parse(st.getItem(KEY))), 3);
  }
  assert.deepStrictEqual(await createRepository({ storage: store(), storageKey: KEY, fetchFn: () => Promise.reject(new Error('x')) }).load(), { tree: null, source: 'none' });
  assert.strictEqual((await createRepository({ storage: store({ [KEY]: '{}' }), storageKey: KEY, serverEnabled: false, fetchFn: () => { throw new Error('호출되면 안 됨'); } }).load()).source, 'local');
});

test('participant + admin 이 같은 서버 상태를 쓰고, stale 쪽은 서버를 덮어쓰지 못한다 (admin soft delete → participant 409 → resync)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-')), p = port++, srv = await startServer(dir, p);
  try {
    const t = mkTree(2); const leaf = [...t.nodes.values()].filter((n) => n.parentId).pop();
    const part = createRepository({ storage: store(), storageKey: KEY, fetchFn: api(p) }), adm = createRepository({ storage: store(), storageKey: KEY, fetchFn: api(p) });
    await part.load();                                                  // 서버 비어 있음, local 도 없음 → version 0
    assert.strictEqual(await part.save(t.toJSON()), 'saved');           // participant 가 최초 저장 (base 0 → 1)
    const loaded = await adm.load(); assert.strictEqual(loaded.source, 'server');
    const aTree = A.treeFromJSON(loaded.tree, '');                      // admin: GET → deleteNode → PUT
    assert.ok(A.deleteSentence(aTree, leaf.id).ok); assert.strictEqual(await adm.save(aTree.toJSON()), 'saved');
    const serverNow = await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json(); assert.strictEqual(serverNow.version, 2);
    assert.strictEqual(serverNow.tree.nodes.find((n) => n.id === leaf.id).deleted, true);
    // participant 는 아직 version 1 기준 → 문장을 추가해 저장하면 409, 서버 그대로
    const stale = mkTree(5).toJSON();
    assert.strictEqual(await part.save(stale), 'conflict'); assert.strictEqual(part.stale, true);
    assert.strictEqual(await part.save(stale), 'conflict');            // stale 동안은 PUT 자체를 보내지 않는다
    const after = await (await fetch(`http://127.0.0.1:${p}/api/tree`)).json(); assert.strictEqual(after.version, 2); assert.strictEqual(sentences(after.tree), 2);
    const latest = await part.resync(); assert.strictEqual(latest.nodes.find((n) => n.id === leaf.id).deleted, true); assert.strictEqual(part.stale, false);
    assert.strictEqual(await part.save(latest), 'saved'); assert.strictEqual(part.version, 3);
    // admin 쪽도 이제 stale → 삭제 시도는 conflict
    assert.strictEqual(await adm.save(aTree.toJSON()), 'conflict');
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

chain.then(() => console.log(`\n${passed} passed`));
