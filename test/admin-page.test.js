// node test/admin-page.test.js — 관리자 1차: 데이터 계층(admin-data.js) + GET /api/prints (짧은 테스트)
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const A = require('../src/admin-data.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
function seeded() {
  const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS });
  const [p, h, r] = t.roots;
  const a = t.addChild(p, { text: '갯오동나무 문장 Alpha', name: '민수' }).node;
  const b = t.addChild(a.id, { text: '자식 문장', name: '' }).node;
  const c = t.addChild(r, { text: '돼지풀 문장', name: 'Jane' }).node;
  return { t, a, b, c };
}

test('저장 key 규칙 = app.js 와 동일 (기본 measured + myungjo)', () => assert.strictEqual(A.storageKey('').key, 'plant-tree-v2:measured:myungjo'));
test('요약: 데이터 없음 → 0 / SEED 는 문장 수에서 제외 / 숫자 일치', () => {
  const empty = A.summarize(A.sentenceRows(A.treeFromJSON(null, '')), []);
  assert.strictEqual(empty.total, 0); assert.ok(empty.perSeed.every((s) => s.count === 0)); assert.strictEqual(empty.prints, 0);
  const { t } = seeded();
  const rows = A.sentenceRows(A.treeFromJSON(t.toJSON(), '')), s = A.summarize(rows, [{}, {}]);
  assert.strictEqual(s.total, 3); assert.deepStrictEqual(s.perSeed.map((x) => x.count), [2, 0, 1, 0, 0]); assert.strictEqual(s.deleted, 0); assert.strictEqual(s.prints, 2);
});
test('TREE 필터 / 검색(대소문자 무시, 이름 포함) / deleted 포함 여부', () => {
  const { t, b } = seeded(); t.deleteNode(b.id);
  const rows = A.sentenceRows(t);
  assert.strictEqual(A.filterRows(rows).length, 2);
  assert.strictEqual(A.filterRows(rows, { includeDeleted: true }).length, 3);
  assert.strictEqual(A.filterRows(rows, { seedId: 'seed-ragweed' }).length, 1);
  assert.strictEqual(A.filterRows(rows, { query: 'alpha' }).length, 1);
  assert.strictEqual(A.filterRows(rows, { query: 'JANE' })[0].seedName, '돼지풀');
  assert.strictEqual(A.filterRows(rows, { query: 'zzz' }).length, 0);
  assert.strictEqual(A.summarize(rows, []).deleted, 1);
});
test('삭제: 기존 정책 재사용 (active child 있으면 거절 → leaf 삭제 → 부모 삭제 가능)', () => {
  const { t, a, b } = seeded();
  assert.deepStrictEqual(A.deleteSentence(t, a.id), { ok: false, reason: 'has-children' });
  assert.strictEqual(A.deleteSentence(t, t.roots[0]).reason, 'seed');
  assert.ok(A.deleteSentence(t, b.id).ok);
  assert.strictEqual(A.deleteSentence(t, b.id).reason, 'already-deleted');
  assert.ok(A.deleteSentence(t, a.id).ok);
  assert.strictEqual(A.summarize(A.sentenceRows(A.treeFromJSON(t.toJSON(), '')), []).deleted, 2);
});
test('출력 기록: 최신순 / SEED 필터', () => {
  const l = [{ createdAt: '2026-10-08T01', seedId: 'x' }, { createdAt: '2026-10-09T01', seedId: 'y' }];
  assert.strictEqual(A.sortPrints(l)[0].seedId, 'y'); assert.strictEqual(A.filterPrints(l, 'x').length, 1); assert.strictEqual(A.filterPrints(l, 'all').length, 2);
});

function get(port, p) { return new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p }, (r) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => res({ status: r.statusCode, type: r.headers['content-type'], body: Buffer.concat(c) })); }).on('error', rej)); }
test('server.py: GET /api/prints (빈 폴더 / 목록 최신순 / png 서빙 / path traversal 차단) + admin.html 서빙', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prints-')), port = 8900 + Math.floor(Math.random() * 90);
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(port), '--exports-dir', path.join(dir, 'none')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const srv2 = (d, p) => spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--exports-dir', d], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = (s) => new Promise((res, rej) => { s.stdout.once('data', res); setTimeout(() => rej(new Error('start timeout')), 8000); });
  let s2;
  try {
    await ready(srv);
    const e = await get(port, '/api/prints'); assert.strictEqual(e.status, 200); assert.deepStrictEqual(JSON.parse(e.body).prints, []);   // 폴더 없음 → 빈 목록
    assert.strictEqual((await get(port, '/admin.html')).status, 200);
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ createdAt: '2026-10-08T01:00:00Z', seedName: '가시박', files: { png: 'a.png', json: 'a.json' } }));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ createdAt: '2026-10-09T01:00:00Z', seedName: '돼지풀' }));
    fs.writeFileSync(path.join(dir, 'bad.json'), '{oops');
    fs.writeFileSync(path.join(dir, 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(dir, '..', 'secret.txt'), 'x');
    const p2 = port + 100; s2 = srv2(dir, p2); await ready(s2);
    const list = JSON.parse((await get(p2, '/api/prints')).body).prints;
    assert.deepStrictEqual(list.map((x) => x.seedName), ['돼지풀', '가시박']); assert.strictEqual(list[0].files.png, 'b.png');
    const png = await get(p2, '/api/prints/a.png'); assert.strictEqual(png.status, 200); assert.strictEqual(png.type, 'image/png');
    for (const bad of ['/api/prints/..%2Fsecret.txt', '/api/prints/%2e%2e/secret.txt', '/api/prints/secret.txt', '/api/prints/b.png', '/api/prints/..%2f..%2fserver.py']) assert.strictEqual((await get(p2, bad)).status, 404, bad);
  } finally { srv.kill(); if (s2) s2.kill(); fs.rmSync(dir, { recursive: true, force: true }); try { fs.unlinkSync(path.join(dir, '..', 'secret.txt')); } catch (e) {} }
});
chain.then(() => console.log(`\n${passed} passed`));
