// node test/connection.test.js — participant 서버 장애 감지 (repository 수준) 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs');
const { createRepository } = require('../src/tree-repository.js');
const CFG = require('../src/config.js');
let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m }; };
const tree = (n) => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: 'n' + i })) });
// 가짜 서버: state.up=false → 연결 거부, state.code → 해당 HTTP status
function fake(state) {
  return async (url, init) => {
    if (!state.up) throw new Error('refused');
    const res = (status, json) => ({ status, ok: status >= 200 && status < 300, json: async () => json });
    if (state.code) return res(state.code, { ok: false });
    if (init.method === 'PUT') { const b = JSON.parse(init.body); if (b.baseVersion !== state.version) return res(409, { ok: false, reason: 'version-conflict', currentVersion: state.version }); state.version++; state.tree = b.tree; return res(200, { ok: true, version: state.version }); }
    return res(200, { ok: true, version: state.version, tree: state.tree });
  };
}
const KEY = 'k';

test('문구는 config UI_TEXT, 정상 상태에서는 status 가 hidden (index.html)', () => {
  assert.strictEqual(CFG.UI_TEXT.SERVER_DOWN, '태양빛을 모으는 중... 새 문장 작성이 잠시 중단됩니다.');
  const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
  assert.ok(/<div id="server-status"[^>]* hidden>/.test(html));
  assert.ok(/#server-status\[hidden\] \{ display: none; \}/.test(html));   // hidden 이면 text 도 렌더되지 않아 animation 도 실행되지 않음
});

test('animation: 오른쪽 → 왼쪽 / 15s / loop / 내부 text 만 / reduced-motion 정적', () => {
  const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
  assert.ok(/\.server-status-text \{[^}]*animation: server-status-flow 15s linear infinite/.test(html));
  assert.ok(/@keyframes server-status-flow \{ from \{ transform: translateX\(100vw\); transform: translateX\(100cqw\); \} to \{ transform: translateX\(-100%\); \} \}/.test(html));
  assert.ok(/prefers-reduced-motion: reduce\) \{ #server-status \{ text-align: center; \} #server-status \.server-status-text \{ animation: none; transform: none;/.test(html));
});

test('check(): 정상 → online / 연결 실패 · 5xx → offline / 복구 후 다시 online', async () => {
  const s = { up: true, version: 3, tree: tree(1) }, r = createRepository({ storage: store(), storageKey: KEY, fetchFn: fake(s) });
  assert.deepStrictEqual(await r.check(), { online: true, version: 3 });
  s.up = false; assert.strictEqual((await r.check()).online, false);
  s.up = true; s.code = 500; assert.strictEqual((await r.check()).online, false);
  s.code = 0; assert.deepStrictEqual(await r.check(), { online: true, version: 3 });
});

test('offline 중 save: 거절(offline) + localStorage 에 새 contribution 이 쓰이지 않음 (cache 는 마지막 정상 TREE 유지)', async () => {
  const s = { up: true, version: 1, tree: tree(2) }, st = store(), r = createRepository({ storage: st, storageKey: KEY, fetchFn: fake(s), strictOffline: true });
  await r.load(); assert.strictEqual(JSON.parse(st.getItem(KEY)).nodes.length, 2);
  s.up = false;
  assert.strictEqual(await r.save(tree(3)), 'offline'); assert.strictEqual(JSON.parse(st.getItem(KEY)).nodes.length, 2);
  // 서버 없이 시작: load 는 cache 로 읽기 fallback, save 는 거절
  const r2 = createRepository({ storage: st, storageKey: KEY, fetchFn: fake(s), strictOffline: true });
  const l = await r2.load(); assert.strictEqual(l.source, 'local'); assert.strictEqual(r2.version, null);
  assert.strictEqual(await r2.save(tree(9)), 'offline'); assert.strictEqual(JSON.parse(st.getItem(KEY)).nodes.length, 2);
});

test('복구 후: resync 로 최신 TREE 반영 + 다시 저장 가능 / stale 이면 409 (서버 보호)', async () => {
  const s = { up: true, version: 1, tree: tree(2) }, st = store(), r = createRepository({ storage: st, storageKey: KEY, fetchFn: fake(s), strictOffline: true });
  await r.load(); s.up = false; assert.strictEqual(await r.save(tree(3)), 'offline');
  s.up = true; s.version = 2; s.tree = tree(5);                          // 장애 중 다른 화면(admin)이 저장
  assert.strictEqual(await r.save(tree(3)), 'conflict');                 // stale 상태가 서버를 덮어쓰지 못함
  assert.strictEqual(s.tree.nodes.length, 5);
  const latest = await r.resync(); assert.strictEqual(latest.nodes.length, 5);
  assert.strictEqual(await r.save(tree(6)), 'saved'); assert.strictEqual(JSON.parse(st.getItem(KEY)).nodes.length, 6);
});

chain.then(() => console.log(`\n${passed} passed`));
