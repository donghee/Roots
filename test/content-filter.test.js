// node test/content-filter.test.js — participant 입력 내용 필터 (src/content-filter.js · content_filter.py · server 422 content-rejected)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn, spawnSync } = require('child_process');
const { PlantTree } = require('../src/layout.js');
const Seeds = require('../src/seeds.js');
const F = require('../src/content-filter.js');
const CFG = require('../src/config.js');
const { createRepository } = require('../src/tree-repository.js');
const ROOT = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CASES = JSON.parse(read('test/fixtures/content-filter-cases.json'));

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }); }
const P = 'participant-secret-1', A = 'admin-secret-token-2', TOK = ['--participant-token', P, '--admin-token', A];
let port = 9300 + Math.floor(Math.random() * 90);
const mk = (n) => { const t = new PlantTree({ nodeMode: 'measured', solver: 'repair', seeds: Seeds.SEEDS }); for (let i = 0; i < n; i++) t.addChild(t.roots[0], { text: '문장 ' + i, name: '' }); return t; };
const clone = (j) => JSON.parse(JSON.stringify(j));
const sentences = (j) => j.nodes.filter((n) => n.parentId && !n.deleted);

async function withServer(fn, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-')), p = port++;
  const srv = spawn('python3', [path.join(ROOT, 'server.py'), '--port', String(p), '--db', path.join(dir, 't.db'), '--exports-dir', path.join(dir, 'prints'), '--backups-dir', path.join(dir, 'b'), ...(args || TOK)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d));
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit: ' + out))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const call = (method, url, { token, body } = {}) => new Promise((res, rej) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: p, method, path: url, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, data ? { 'Content-Length': Buffer.byteLength(data) } : {}) },
      (resp) => { let b = ''; resp.on('data', (c) => (b += c)); resp.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* none */ } res({ status: resp.statusCode, body: j }); }); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
  const put = (token, base, tree) => call('PUT', '/api/tree', { token, body: { baseVersion: base, tree } });
  const get = async () => (await call('GET', '/api/tree')).body;
  const add = async (token, text, name) => {   // 현재 서버 TREE 에 새 문장 1개를 붙여 PUT
    const cur = await get(), t = PlantTree.fromJSON(clone(cur.tree), { nodeMode: 'measured', solver: 'repair' });
    const r = t.addChild(sentences(cur.tree)[0].id, { text, name: name || '' }); assert.ok(!r.unresolved);
    return { x: await put(token, cur.version, t.toJSON()), before: cur };
  };
  const edit = async (token, pick, patch) => {   // admin.html 식 관리 편집: 기존 문장의 text / name 을 바꿔 PUT (새 node 없음)
    const cur = await get(), j = clone(cur.tree), n = pick(j); Object.assign(n, patch); return { x: await put(token, cur.version, j), before: cur };
  };
  try { await fn({ call, put, get, add, edit, log: () => out }); } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('일반 문장 / 생태 관련 문장 / 정상 단어(시발점 · 5개년 · 씨앗 · 새끼 새 · 씹다) 통과 (오탐 없음)', () => {
  for (const t of CASES.pass) assert.deepStrictEqual(F.checkContent(t), { ok: true }, JSON.stringify(t));
  for (const w of ['침입', '교란', '유해', '외래', '제거', '토착', '종', '식물', '죽이다', '죽음', '침범', '공격적', '번식']) assert.strictEqual(F.checkContent('이 ' + w + ' 이야기').ok, true, w);
});

test('명백한 욕설 / 비하 / 혐오 / 성적 모욕 차단: reason prohibited-language', () => {
  for (const t of CASES.block) { const r = F.checkContent(t); assert.strictEqual(r.ok, false, JSON.stringify(t)); assert.strictEqual(r.reason, 'prohibited-language'); }
  assert.strictEqual(F.checkContent('씨발').category, 'profanity'); assert.strictEqual(F.checkContent('창녀').category, 'sexual-insult'); assert.strictEqual(F.checkContent('짱깨').category, 'slur'); assert.strictEqual(F.checkContent('난민은 버러지다').category, 'hate');
});

test('조합형 비하: 미친 + 놈/년 은 차단 (공백 · 특수문자 포함), "미친" 단독 · 미친 듯이 / 속도 / 생장 은 통과', () => {
  for (const t of ['미친 놈', '미친놈', '미친 년', '미친년', '미친.놈', '미친_년', '저 미친 새끼']) assert.strictEqual(F.checkContent(t).ok, false, t);
  for (const t of ['미친 듯이 자란다', '미친 속도로 번식한다', '미친 생장 속도', '미친']) assert.strictEqual(F.checkContent(t).ok, true, t);
});

test('우회 입력: 특수문자 삽입 / 반복 글자 / 대소문자 / 전각 / zero-width 는 막고, 공백 · 단어 경계 문장부호는 건드리지 않는다', () => {
  for (const t of ['씨.발', '씨_발', '씨~발', '씨이이이이발', 'FuCk', 'ＦＵＣＫ', 'f.u.c.k', 'fuuuuuck', '시​발', '병‍신']) assert.strictEqual(F.checkContent(t).ok, false, JSON.stringify(t));
  for (const t of ['  가나다   라마바  ', '그 사람이 시, 발견한 것은', '초시 발표', '시 발견', '씨. 발아율']) assert.strictEqual(F.checkContent(t).ok, true, JSON.stringify(t));
  assert.deepStrictEqual(F.normalize('  A.B   C​ ').spaced, 'a.b c'); assert.strictEqual(F.normalize('씨.발').joined, '씨발'); assert.strictEqual(F.normalize('씨, 발').joined, '씨, 발');
  assert.deepStrictEqual(F.checkContent(undefined), { ok: true }); assert.deepStrictEqual(F.checkContent(''), { ok: true });
});

test('JS / Python 같은 정책: 규칙 JSON 동일, 모든 case 의 결과(ok / category) 동일', () => {
  const py = `import json,sys; sys.path.insert(0, ${JSON.stringify(ROOT)}); import content_filter as c\ncases=json.load(open(${JSON.stringify(path.join(ROOT, 'test/fixtures/content-filter-cases.json'))}, encoding='utf-8'))\nprint(json.dumps({'rules': c.RULES, 'res': [c.check_content(t) for t in cases['pass']+cases['block']]}, ensure_ascii=False))`;
  const r = spawnSync('python3', ['-I', '-c', py], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout); assert.deepStrictEqual(out.rules, F.RULES);
  const all = CASES.pass.concat(CASES.block); assert.strictEqual(out.res.length, all.length);
  all.forEach((t, i) => assert.deepStrictEqual(out.res[i], F.checkContent(t), 'JS/Python 불일치: ' + JSON.stringify(t)));
});

test('server: participant 금칙 문장 / 금칙 이름 → 422 error content-rejected, TREE · version 그대로 (DB 변경 없음)', () => withServer(async ({ put, get, add }) => {
  assert.strictEqual((await put(A, 0, mk(2).toJSON())).status, 200);
  for (const [text, name] of [['씨발 이게 뭐야', ''], ['정상 문장', '병신'], ['f.u.c.k', '']]) {
    const { x, before } = await add(P, text, name);
    assert.strictEqual(x.status, 422, text + '/' + name); assert.strictEqual(x.body.error, 'content-rejected'); assert.strictEqual(x.body.ok, false);
    const after = await get(); assert.strictEqual(after.version, before.version); assert.deepStrictEqual(after.tree, before.tree);
  }
  const ok = await add(P, '하천은 씨앗이 이동하는 길이기도 하다.', '민지'); assert.strictEqual(ok.x.status, 200, JSON.stringify(ok.x.body));
  const ok2 = await add(P, '외래종은 토착 생태계를 교란하고 번식한다.', ''); assert.strictEqual(ok2.x.status, 200);
}));

test('server: 메인 화면의 새 문장은 role 과 무관하게 차단 — admin token 도 422 content-rejected (TREE 그대로) / 정상 문장은 저장', () => withServer(async ({ put, get, add }) => {
  assert.strictEqual((await put(A, 0, mk(2).toJSON())).status, 200);
  for (const [text, name] of [['씨발', ''], ['쌍년', ''], ['정상 문장', '병신'], ['씨.발', '']]) {
    const { x, before } = await add(A, text, name);
    assert.strictEqual(x.status, 422, text + '/' + name); assert.strictEqual(x.body.error, 'content-rejected');
    const after = await get(); assert.strictEqual(after.version, before.version); assert.deepStrictEqual(after.tree, before.tree);
  }
  for (const t of ['시발점은 도로변의 작은 틈이었다.', '씨앗과 발아', '생태계교란식물']) assert.strictEqual((await add(A, t)).x.status, 200, t);
}));

test('server: admin.html 관리 편집(기존 문장 text / name 수정)은 필터 예외 / 기존에 저장된 금칙 문장은 소급 검사하지 않는다', () => withServer(async ({ put, get, add, edit }) => {
  assert.strictEqual((await put(A, 0, mk(2).toJSON())).status, 200);
  const e = await edit(A, (j) => sentences(j)[0], { text: '관리자가 고친 씨발 문장', name: '쌍년' }); assert.strictEqual(e.x.status, 200, JSON.stringify(e.x.body));
  assert.strictEqual(sentences((await get()).tree)[0].text, '관리자가 고친 씨발 문장');
  const part = await add(P, '이어 쓰는 정상 문장', ''); assert.strictEqual(part.x.status, 200, '기존 금칙 문장이 있어도 정상 문장은 저장된다: ' + JSON.stringify(part.x.body));
  const bad = await add(P, '병신 같은 소리', ''); assert.strictEqual(bad.x.status, 422); assert.strictEqual(bad.x.body.error, 'content-rejected');
}));

test('server: 인증 꺼짐(open, token 미설정) 개발 모드도 새 문장은 차단 / 관리 편집은 통과', () => withServer(async ({ put, get, add, edit }) => {
  assert.strictEqual((await put(undefined, 0, mk(2).toJSON())).status, 200);
  const bad = await add(undefined, '씨발', ''); assert.strictEqual(bad.x.status, 422); assert.strictEqual(bad.x.body.error, 'content-rejected'); assert.deepStrictEqual((await get()).tree, bad.before.tree);
  assert.strictEqual((await add(undefined, '외래종은 토착 생태계를 교란한다.', '')).x.status, 200);
  assert.strictEqual((await edit(undefined, (j) => sentences(j)[0], { text: '씨발' })).x.status, 200);
}, []));

test('server: 120자 제한과 함께 동작 — 120자 정상 통과 / 121자는 길이 422(validation) / 120자 이내 금칙은 content-rejected / admin 은 길이 제한 밖', () => withServer(async ({ put, get, add }) => {
  assert.strictEqual((await put(A, 0, mk(2).toJSON())).status, 200);
  assert.strictEqual((await add(P, '가'.repeat(120))).x.status, 200);
  const long = await add(P, '가'.repeat(121)); assert.strictEqual(long.x.status, 422); assert.strictEqual(long.x.body.reason, 'validation'); assert.notStrictEqual(long.x.body.error, 'content-rejected');
  const bad = await add(P, '시발 ' + '가'.repeat(100)); assert.strictEqual(bad.x.status, 422); assert.strictEqual(bad.x.body.error, 'content-rejected');
  const both = await add(P, '시발 ' + '가'.repeat(130)); assert.strictEqual(both.x.status, 422); assert.strictEqual(both.x.body.reason, 'validation');   // 길이 검증이 먼저
  assert.strictEqual((await add(A, '가'.repeat(200))).x.status, 200);   // admin 은 120자 제한 밖 (필터는 별개)
  assert.strictEqual((await get()).tree.nodes.length > 0, true);
}));

test('client: 422 content-rejected 는 offline / invalid 가 아닌 rejected, 검증은 길이 다음 · role 무관 · editor 를 닫고 안내, 문구는 config 한 곳', async () => {
  const m = new Map(), store = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  const repoFor = (body) => createRepository({ storage: store, storageKey: 'k', strictOffline: true, getToken: () => 'x', fetchFn: async (u, init) => (init && init.method === 'PUT' ? { status: 422, ok: false, json: async () => body } : { status: 200, ok: true, json: async () => ({ ok: true, version: 1, tree: mk(1).toJSON() }) }) });
  const r1 = repoFor({ ok: false, reason: 'validation', error: 'content-rejected' }); await r1.load(); assert.strictEqual(await r1.save(mk(2).toJSON()), 'rejected');
  const r2 = repoFor({ ok: false, reason: 'validation', error: 'sentence must be at most 120 characters' }); await r2.load(); assert.strictEqual(await r2.save(mk(2).toJSON()), 'invalid');
  const app = read('src/app.js'), html = read('index.html'), save = app.slice(app.indexOf('async function saveEditor()'), app.indexOf('async function saveEditor()') + 1600);
  assert.ok(save.indexOf('tooLong(text)') > 0 && save.indexOf('tooLong(text)') < save.indexOf('contentBlocked(text, name)'), 'saveEditor: 길이 → 필터');
  assert.ok(save.indexOf('contentBlocked(text, name)') < save.indexOf('tree.addChild(editing'), '필터는 TREE 에 추가하기 전');
  assert.ok(!/writerRole/.test(app) && /!labMode && !\(ContentFilter\.checkContent/.test(app), '메인 화면은 role 과 무관하게 항상 검사 (Lab 만 예외)');
  assert.ok(/if \(tooLong\(text\)\) \{ dlg\.close\(\); notice\.show\(CFG\.UI_TEXT\.TEXT_TOO_LONG\); return; \}/.test(app), '120자 초과 안내도 editor 를 먼저 닫은 뒤');
  assert.ok(/if \(contentBlocked\(text, name\)\) \{ dlg\.close\(\); notice\.show\(CFG\.UI_TEXT\.CONTENT_REJECTED\); return; \}/.test(app), '안내는 editor 를 먼저 닫은 뒤 (showModal 뒤에 가려지지 않게)'); assert.ok(/st === 'rejected'/.test(app) && /CFG\.UI_TEXT\.CONTENT_REJECTED/.test(app));
  assert.ok(html.indexOf('<script src="src/content-filter.js">') > 0 && html.indexOf('<script src="src/content-filter.js">') < html.indexOf('<script src="src/app.js">'));
  assert.deepStrictEqual(CFG.UI_TEXT.CONTENT_REJECTED, ['사용할 수 없는 표현이 포함되어 있습니다.', '문장을 다시 확인해 주세요.']);
  assert.ok(!/사용할 수 없는 표현/.test(app + read('server.py') + read('src/content-filter.js')), '문구는 config 한 곳에만');
});

chain.then(() => console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : '')));
