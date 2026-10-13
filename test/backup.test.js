// node test/backup.test.js — TREE 백업 / 복원 (server.py) 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const mkTree = (n) => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); for (let i = 0; i < n; i++) t.addChild(t.roots[0], { text: '문장 ' + i, name: '' }); return t.toJSON(); };
const sentences = (j) => j.nodes.filter((n) => n.parentId).length;
let port = 9600 + Math.floor(Math.random() * 300);
async function withServer(fn, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), p = port++, prints = path.join(dir, 'prints'), backups = (opts && opts.backups) || path.join(dir, 'backups', 'tree');
  fs.mkdirSync(prints, { recursive: true });
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(dir, 'db', 't.db'), '--exports-dir', prints, '--backups-dir', backups], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit'))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const base = 'http://127.0.0.1:' + p;
  const j = (m, u, b) => fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  try { await fn({ j, dir, prints, backups }); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('백업 JSON 생성 + 파일 저장 (없는 TREE 는 400, 값은 임의로 만들지 않음)', () => withServer(async ({ j, backups }) => {
  assert.strictEqual((await j('POST', '/api/backup')).status, 400);
  await j('PUT', '/api/tree', { baseVersion: 0, tree: mkTree(2) });
  const r = await j('POST', '/api/backup'); assert.strictEqual(r.status, 200);
  assert.match(r.body.file, /^tree-backup-\d{4}-\d\d-\d\d_\d{6}\.json$/);
  const saved = JSON.parse(fs.readFileSync(path.join(backups, r.body.file), 'utf8'));
  assert.deepStrictEqual(saved, r.body.backup);
  assert.deepStrictEqual(Object.keys(saved), ['backupVersion', 'createdAt', 'treeVersion', 'treeUpdatedAt', 'tree']);
  assert.strictEqual(saved.backupVersion, 1); assert.strictEqual(saved.treeVersion, 1); assert.strictEqual(sentences(saved.tree), 2);
}));

test('잘못된 backup 은 거부 + 현재 TREE / version 유지, 파일도 생기지 않음', () => withServer(async ({ j, backups }) => {
  await j('PUT', '/api/tree', { baseVersion: 0, tree: mkTree(2) });
  for (const bad of [undefined, null, 'x', {}, { backupVersion: 2, tree: mkTree(1) }, { backupVersion: 1 }, { backupVersion: 1, tree: { nodes: 1, roots: [] } }, { backupVersion: 1, tree: { nodes: [1], roots: [] } }]) {
    assert.strictEqual((await j('POST', '/api/restore', { backup: bad })).status, 400);
  }
  assert.strictEqual((await j('POST', '/api/restore', [1])).status, 400);
  const g = await j('GET', '/api/tree'); assert.strictEqual(g.body.version, 1); assert.strictEqual(sentences(g.body.tree), 2);
  assert.ok(!fs.existsSync(backups) || fs.readdirSync(backups).length === 0);
}));

test('정상 복원: tree 교체 + version 증가(과거 숫자로 되돌리지 않음) + 직전 상태 pre-restore 자동 백업 + exports/prints 불변 + stale 은 409', () => withServer(async ({ j, prints, backups }) => {
  await j('PUT', '/api/tree', { baseVersion: 0, tree: mkTree(1) });
  const b = (await j('POST', '/api/backup')).body.backup;            // version 1 (문장 1개)
  for (let v = 1; v < 4; v++) await j('PUT', '/api/tree', { baseVersion: v, tree: mkTree(v + 1) });   // 현재 version 4, 문장 4개
  fs.writeFileSync(path.join(prints, 'a.json'), '{"x":1}'); fs.writeFileSync(path.join(prints, 'a.png'), 'png');
  const before = fs.readdirSync(prints).map((n) => [n, fs.readFileSync(path.join(prints, n), 'utf8')]);
  const r = await j('POST', '/api/restore', { backup: b }); assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.version, 5);                              // 4 → 5 (백업의 treeVersion 1 로 돌아가지 않음)
  const g = await j('GET', '/api/tree'); assert.strictEqual(g.body.version, 5); assert.strictEqual(sentences(g.body.tree), 1);
  assert.match(r.body.preRestore, /^pre-restore-/);
  const pre = JSON.parse(fs.readFileSync(path.join(backups, r.body.preRestore), 'utf8')); assert.strictEqual(pre.treeVersion, 4); assert.strictEqual(sentences(pre.tree), 4);
  assert.deepStrictEqual(fs.readdirSync(prints).map((n) => [n, fs.readFileSync(path.join(prints, n), 'utf8')]), before);
  assert.strictEqual((await j('PUT', '/api/tree', { baseVersion: 4, tree: mkTree(9) })).status, 409);   // 복원 전 상태를 들고 있던 화면은 서버를 덮어쓰지 못함
  // pre-restore 로 다시 되돌릴 수 있다
  assert.strictEqual((await j('POST', '/api/restore', { backup: pre })).body.version, 6);
  assert.strictEqual(sentences((await j('GET', '/api/tree')).body.tree), 4);
}));

test('복원 실패(백업 폴더 쓰기 불가) → 500 + 기존 TREE / version 그대로', async () => {
  const blocker = path.join(os.tmpdir(), 'bk-blocker-' + process.pid); fs.writeFileSync(blocker, 'file');   // 폴더가 아닌 파일 → pre-restore 쓰기 실패
  try {
    await withServer(async ({ j }) => {
      await j('PUT', '/api/tree', { baseVersion: 0, tree: mkTree(2) });
      const r = await j('POST', '/api/restore', { backup: { backupVersion: 1, tree: mkTree(5) } }); assert.strictEqual(r.status, 500);
      const g = await j('GET', '/api/tree'); assert.strictEqual(g.body.version, 1); assert.strictEqual(sentences(g.body.tree), 2);
    }, { backups: path.join(blocker, 'tree') });
  } finally { fs.rmSync(blocker, { force: true }); }
});

chain.then(() => console.log(`\n${passed} passed`));
