// node test/seed-descriptions.test.js — 식물 설명 (drawer): 서버 저장 / 권한 / 식물별 독립 / drawer 렌더 (줄바꿈 · 빈 설명 숨김 · textContent)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const Seeds = require('../src/seeds.js'), { createSeedDrawer } = require('../src/seed-drawer.js'), SD = require('../src/seed-descriptions.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }); }
const P = 'participant-secret-1', A = 'admin-secret-token-2';
let port = 9400 + Math.floor(Math.random() * 90);
async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-')), p = port++, dbp = path.join(dir, 't.db');
  const start = async () => { const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', dbp, '--exports-dir', path.join(dir, 'pr'), '--backups-dir', path.join(dir, 'b'), '--participant-token', P, '--admin-token', A], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit'))); setTimeout(() => rej(new Error('timeout')), 8000); }); return srv; };
  let srv = await start();
  const call = (method, url, { token, body } = {}) => new Promise((res, rej) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: p, method, path: url, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, data ? { 'Content-Length': Buffer.byteLength(data) } : {}) },
      (resp) => { let b = ''; resp.on('data', (c) => (b += c)); resp.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* none */ } res({ status: resp.statusCode, body: j }); }); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
  try { await fn({ call, p, restart: async () => { srv.kill(); await new Promise((r) => srv.on('exit', r)); srv = await start(); } }); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const put = (call, id, token, description) => call('PUT', '/api/seed-descriptions/' + encodeURIComponent(id), { token, body: { description } });

test('초기 5개 모두 빈 값 / viewer(token 없음) 도 읽기 가능 / admin 만 쓰기 (viewer 401, participant 403)', () => withServer(async ({ call }) => {
  const r = await call('GET', '/api/seed-descriptions'); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.descriptions, {});
  assert.strictEqual((await put(call, 'seed-ragweed', null, 'x')).status, 401);
  assert.strictEqual((await put(call, 'seed-ragweed', P, 'x')).status, 403);
  assert.deepStrictEqual((await call('GET', '/api/seed-descriptions')).body.descriptions, {}, '거절된 요청은 아무것도 바꾸지 않는다');
  assert.strictEqual((await put(call, 'seed-ragweed', A, '돼지풀 설명')).status, 200);
  assert.strictEqual((await call('GET', '/api/seed-descriptions', { token: P })).body.descriptions['seed-ragweed'], '돼지풀 설명');
}));

test('식물별 독립 저장 / 덮어쓰기 / 줄바꿈 plain text 유지 / 재시작 후에도 유지 / 빈 문자열 저장 / 입력 검증', () => withServer(async ({ call, restart }) => {
  const text = '첫 번째 문단\n\n두 번째 문단 <b>x</b>';
  for (const s of Seeds.SEEDS) assert.strictEqual((await put(call, s.id, A, s.name + ' 설명')).status, 200);
  assert.strictEqual((await put(call, 'seed-ragweed', A, text)).status, 200);
  let d = (await call('GET', '/api/seed-descriptions')).body.descriptions;
  assert.strictEqual(d['seed-ragweed'], text, '줄바꿈 / 문자 그대로 (HTML 해석 없음)'); for (const s of Seeds.SEEDS.filter((x) => x.id !== 'seed-ragweed')) assert.strictEqual(d[s.id], s.name + ' 설명', '다른 식물 영향 없음');
  await restart(); d = (await call('GET', '/api/seed-descriptions')).body.descriptions; assert.strictEqual(d['seed-ragweed'], text);
  assert.strictEqual((await put(call, 'seed-humulus', A, '')).status, 200); assert.strictEqual((await call('GET', '/api/seed-descriptions')).body.descriptions['seed-humulus'], '');
  assert.strictEqual((await put(call, 'bad id', A, 'x')).status, 400); assert.strictEqual((await put(call, 'seed-ragweed', A, 'x'.repeat(5001))).status, 400);
  assert.strictEqual((await call('PUT', '/api/seed-descriptions/seed-ragweed', { token: A, body: { description: 5 } })).status, 400);
  assert.strictEqual((await call('GET', '/api/tree')).body.tree, null, 'TREE 는 영향 없음');
}));

test('client 모듈: load / save (admin token header)', () => withServer(async ({ p }) => {
  const f = (u, o) => fetch('http://127.0.0.1:' + p + u, o);
  assert.strictEqual((await SD.save('seed-solidago', '양미역취', { token: A, fetchFn: f })).ok, true);
  assert.strictEqual((await SD.save('seed-solidago', 'x', { token: P, fetchFn: f })).status, 403);
  assert.deepStrictEqual(await SD.load(f), { 'seed-solidago': '양미역취' });
}));

const el = () => ({ hidden: false, textContent: '', dataset: {}, addEventListener() {} });
test('drawer: 설명은 textContent 로 표시, 비면(공백 포함) 영역 숨김, 식물 5개 모두 같은 구조, refresh 로 늦게 온 설명 반영', () => {
  const els = { root: el(), title: el(), image: el(), imagePlaceholder: el(), description: el(), close: el() }; let descs = {};
  const dr = createSeedDrawer({ seeds: Seeds.byId, els, describe: (id) => descs[id] });
  for (const s of Seeds.SEEDS) { dr.open(s.id); assert.strictEqual(els.description.hidden, true, s.name + ' 빈 설명은 숨김'); assert.strictEqual(els.description.textContent, ''); }
  descs = { 'seed-ragweed': '문단 1\n\n문단 2 <img src=x onerror=1>', 'seed-humulus': '   ' };
  dr.open('seed-ragweed'); assert.strictEqual(els.description.hidden, false); assert.strictEqual(els.description.textContent, '문단 1\n\n문단 2 <img src=x onerror=1>');
  dr.open('seed-humulus'); assert.strictEqual(els.description.hidden, true, '공백뿐이면 숨김');
  descs['seed-humulus'] = '늦게 도착'; dr.refresh(); assert.strictEqual(els.description.textContent, '늦게 도착'); assert.strictEqual(els.description.hidden, false);
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), css = html.match(/#seed-drawer-desc \{[^}]*\}/)[0]; assert.ok(/white-space: pre-wrap/.test(css), '줄바꿈 유지');
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../src/seed-drawer.js'), 'utf8')), 'innerHTML 없음');
});

test('정적: admin 은 접이식 섹션(기본 닫힘) + 식물 5개 textarea + 개별 저장, 설명 문구 하드코딩 없음', () => {
  const html = fs.readFileSync(path.join(__dirname, '../admin.html'), 'utf8'), js = fs.readFileSync(path.join(__dirname, '../src/admin.js'), 'utf8');
  assert.ok(/<details class="fold" id="d-descs">/.test(html) && !/id="d-descs"[^>]*open/.test(html));
  assert.ok(/for \(const s of Seeds\.SEEDS\)[\s\S]*SD\.save\(s\.id, ta\.value/.test(js));
  assert.ok(/seed-descriptions\.js/.test(fs.readFileSync(path.join(__dirname, '../src/admin-gate.js'), 'utf8')) && /seed-descriptions\.js/.test(fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8')));
});

chain.then(() => console.log(passed + ' passed'));
