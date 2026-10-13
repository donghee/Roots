// node test/host.test.js — 쓰기 요청 Host allow-list 짧은 테스트 (--allowed-host)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const tree = () => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); t.addChild(t.roots[0], { text: 'a', name: '' }); return t.toJSON(); };
let port = 9900 + Math.floor(Math.random() * 90);
async function withServer(extra, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-')), p = port++;
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(dir, 't.db'), '--exports-dir', path.join(dir, 'prints'), '--backups-dir', path.join(dir, 'bk'), ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit'))); setTimeout(() => rej(new Error('timeout')), 8000); });
  // fetch 는 Host 를 바꿀 수 없으므로 http.request 로 Host header 를 직접 지정한다
  const req = (host, method, url, body) => new Promise((res, rej) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: p, method, path: url, headers: Object.assign({ Host: host }, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) }, (resp) => { let b = ''; resp.on('data', (c) => (b += c)); resp.on('end', () => res({ status: resp.statusCode, body: b ? JSON.parse(b) : null })); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
  try { await fn(req); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const put = (req, host, base) => req(host, 'PUT', '/api/tree', { baseVersion: base, tree: tree() });

test('기본 실행: localhost / 127.0.0.1 (port 포함) 허용, LAN IP / 임의 Host 는 403', () => withServer([], async (req) => {
  assert.strictEqual((await put(req, 'localhost:8000', 0)).status, 200);
  assert.strictEqual((await put(req, '127.0.0.1:8000', 1)).status, 200);
  for (const h of ['172.30.1.97:8000', '172.30.1.97', 'evil.example.com', 'evil.example.com:8000']) assert.strictEqual((await put(req, h, 2)).status, 403, h);
}));

test('--allowed-host: LAN IP 허용 (port 유무 무관) / 그 외 Host 는 여전히 403 / localhost 계속 허용', () => withServer(['--allowed-host', '172.30.1.97'], async (req) => {
  assert.strictEqual((await put(req, '172.30.1.97:8000', 0)).status, 200);
  assert.strictEqual((await put(req, '172.30.1.97', 1)).status, 200);
  assert.strictEqual((await put(req, 'localhost:8000', 2)).status, 200);
  for (const h of ['172.30.1.98:8000', 'evil.example.com:8000', '172.30.1.97.evil.com']) assert.strictEqual((await put(req, h, 3)).status, 403, h);
}));

test('LAN Host: 409 protection / GET / backup / restore / save-print 검증 경로 모두 동작', () => withServer(['--allowed-host', '172.30.1.97'], async (req) => {
  const H = '172.30.1.97:8000';
  assert.strictEqual((await put(req, H, 0)).status, 200);
  assert.strictEqual((await put(req, H, 0)).status, 409);                           // stale
  assert.strictEqual((await req(H, 'GET', '/api/tree')).body.version, 1);
  assert.strictEqual((await req(H, 'GET', '/api/prints')).status, 200);
  const b = await req(H, 'POST', '/api/backup', {}); assert.strictEqual(b.status, 200);
  assert.strictEqual((await req(H, 'POST', '/api/restore', { backup: b.body.backup })).body.version, 2);
  assert.strictEqual((await req(H, 'POST', '/api/save-print', {})).status, 400);   // Host 는 통과, 내용 검증에서 400 (403 아님)
  assert.strictEqual((await req('evil.com', 'POST', '/api/backup', {})).status, 403);
  assert.strictEqual((await req('evil.com', 'POST', '/api/restore', { backup: b.body.backup })).status, 403);
  assert.strictEqual((await req('evil.com', 'POST', '/api/save-print', {})).status, 403);
}));

chain.then(() => console.log(`\n${passed} passed`));
