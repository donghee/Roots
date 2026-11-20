// node test/printer.test.js — 자동 출력 (server.py --printer → lp) 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(fn).then(() => { passed++; console.log('  ok  ' + name); }, (e) => { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 5).join('\n      ')); process.exitCode = 1; }); }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake')]).toString('base64');
let port = 9400 + Math.floor(Math.random() * 90);

// 가짜 lp: 받은 인자를 로그 파일에 남기고 종료코드를 FAKE_LP_RC 로 돌려준다 (실제 프린터 호출 없음)
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prn-')), bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  const lp = path.join(bin, 'lp');
  fs.writeFileSync(lp, `#!/bin/sh\necho "$@" >> "${dir}/lp.log"\nfor a in "$@"; do case "$a" in *.png) cp "$a" "${dir}/last-printed.png";; esac; done\n[ "$FAKE_LP_RC" = "0" ] || { echo "lp: fake failure" >&2; exit "$FAKE_LP_RC"; }\necho "request id is fake-1 (1 file(s))"\n`, { mode: 0o755 });
  return { dir, bin, log: () => (fs.existsSync(path.join(dir, 'lp.log')) ? fs.readFileSync(path.join(dir, 'lp.log'), 'utf8') : '') };
}
async function withServer(args, rc, fn) {
  const s = setup(), p = port++;
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(p), '--db', path.join(s.dir, 't.db'), '--exports-dir', path.join(s.dir, 'prints'), '--backups-dir', path.join(s.dir, 'b'), ...args],
    { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { PATH: s.bin + ':' + process.env.PATH, FAKE_LP_RC: String(rc) }) });
  let stderr = ''; srv.stderr.on('data', (d) => (stderr += d));
  await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('exit', () => rej(new Error('exit'))); setTimeout(() => rej(new Error('timeout')), 8000); });
  const post = async (body) => { const r = await fetch('http://127.0.0.1:' + p + '/api/save-print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), url: r.url }; };
  try { await fn({ post, s, stderr: () => stderr }); } finally { srv.kill(); fs.rmSync(s.dir, { recursive: true, force: true }); }
}
const meta = { seedId: 'seed-ragweed', sentences: [] };

test('--printer 없으면 출력 기능 비활성: archive 만 저장, lp 호출 없음', () => withServer([], 0, async ({ post, s }) => {
  const r = await post({ png: PNG, metadata: meta, print: true });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.print.status, 'disabled'); assert.strictEqual(s.log(), '');
}));

test('--printer 지정: archive 저장 뒤 같은 PNG 를 lp -d <printer> <file> 로 호출, JSON 에 printStatus/printerName 기록', () => withServer(['--printer', 'my_printer-1'], 0, async ({ post, s }) => {
  const r = await post({ png: PNG, metadata: meta, print: true });
  assert.strictEqual(r.body.print.status, 'printed');
  const [dflag, name, file] = s.log().trim().split(' '); assert.strictEqual(dflag, '-d'); assert.strictEqual(name, 'my_printer-1');
  assert.strictEqual(path.basename(file), r.body.png);                                     // archive 로 저장된 바로 그 파일
  assert.strictEqual(fs.readFileSync(path.join(s.dir, 'last-printed.png')).toString(), Buffer.from(PNG, 'base64').toString());
  const rec = JSON.parse(fs.readFileSync(path.join(s.dir, 'prints', r.body.json), 'utf8')); assert.strictEqual(rec.printStatus, 'printed'); assert.strictEqual(rec.printerName, 'my_printer-1');
}));

test('--printer webusb: lp 호출 없이 status webusb + pending 기록, /api/print-result 로 한 번만 갱신', () => withServer(['--printer', 'webusb'], 0, async ({ post, s }) => {
  const r = await post({ png: PNG, metadata: meta, print: true });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.print.status, 'webusb'); assert.strictEqual(s.log(), '');
  const recPath = path.join(s.dir, 'prints', r.body.json), rec = () => JSON.parse(fs.readFileSync(recPath, 'utf8'));
  assert.strictEqual(rec().printStatus, 'webusb-pending'); assert.strictEqual(rec().printerName, 'webusb');
  const base = r.url, result = async (body) => { const x = await fetch(base.replace('/api/save-print', '/api/print-result'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return x.status; };
  assert.strictEqual(await result({ json: r.body.json, status: 'bogus' }), 400);
  assert.strictEqual(await result({ json: '../x.json', status: 'printed' }), 404);
  assert.strictEqual(await result({ json: r.body.json, status: 'failed', error: 'TRANSPORT_CONNECT_FAILED' }), 200);
  assert.strictEqual(rec().printStatus, 'failed'); assert.strictEqual(rec().printError, 'TRANSPORT_CONNECT_FAILED');
  assert.strictEqual(await result({ json: r.body.json, status: 'printed' }), 409);              // pending 이 아니면 바꿀 수 없다
}));

test('print 요청이 없으면(예: Lab 의 archive 저장) 출력하지 않음', () => withServer(['--printer', 'p1'], 0, async ({ post, s }) => {
  const r = await post({ png: PNG, metadata: meta }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.print, undefined); assert.strictEqual(s.log(), '');
}));

test('archive 실패(잘못된 PNG / metadata)면 lp 호출 안 함', () => withServer(['--printer', 'p1'], 0, async ({ post, s }) => {
  assert.strictEqual((await post({ png: Buffer.from('notpng').toString('base64'), metadata: meta, print: true })).status, 400);
  assert.strictEqual((await post({ png: PNG, print: true })).status, 400);
  assert.strictEqual(s.log(), '');
}));

test('lp 실패: archive 는 유지 + status failed + stderr/return code 가 server log 에 남음, 재시도 없음', () => withServer(['--printer', 'p1'], 3, async ({ post, s, stderr }) => {
  const r = await post({ png: PNG, metadata: meta, print: true });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.print.status, 'failed'); assert.match(r.body.print.error, /fake failure/);
  assert.ok(fs.existsSync(path.join(s.dir, 'prints', r.body.png)) && fs.existsSync(path.join(s.dir, 'prints', r.body.json)));
  assert.strictEqual(s.log().trim().split('\n').length, 1);                                // lp 는 한 번만
  await new Promise((res) => setTimeout(res, 200)); assert.match(stderr(), /print failed: printer=p1 rc=3 stderr=lp: fake failure/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'prints', r.body.json), 'utf8')).printStatus, 'failed');
}));

test('printPng(별도 raster) 가 있으면 archive 대신 그 파일을 출력', () => withServer(['--printer', 'p1'], 0, async ({ post, s }) => {
  const raster = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('RASTER')]);
  const r = await post({ png: PNG, metadata: meta, print: true, printPng: raster.toString('base64') });
  assert.strictEqual(r.body.print.status, 'printed'); assert.deepStrictEqual(fs.readFileSync(path.join(s.dir, 'last-printed.png')), raster);
}));

test('shell injection 방지: printer 이름 검증 + subprocess 는 인자 배열 / shell=False', () => {
  const src = read('server.py');
  assert.ok(/cmd = \["lp", "-d", printer\] \+ lp_page_options\(path\) \+ \[path\]/.test(src) && /shell=False/.test(src) && !/shell=True|os\.system|os\.popen/.test(src));
  const bad = ['x; rm -rf /', '$(id)', 'a b', '-oFoo', '../x', 'a|b', ''];
  for (const b of bad) { const r = spawnSync('python3', ['-c', 'import server,sys; sys.exit(0 if server.PRINTER_NAME_RE.match(sys.argv[1]) else 1)', b], { cwd: path.join(__dirname, '..') }); assert.strictEqual(r.status, 1, JSON.stringify(b)); }
  const r = spawnSync('python3', ['server.py', '--printer', 'a;b'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }); assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /invalid printer name/);
  // print_file 단위: 잘못된 이름이면 subprocess 를 실행하지 않는다
  const u = spawnSync('python3', ['-c', 'import server; r = server.print_file("a;b", "/x.png", run=lambda *a, **k: (_ for _ in ()).throw(AssertionError("called")));\nassert not r["ok"]'], { cwd: path.join(__dirname, '..') }); assert.strictEqual(u.status, 0, u.stderr.toString());
});

test('client 순서: TREE saved 일 때만 archiveAndPrint, 출력 버튼 없음 (정적 검사)', () => {
  const app = read('src/app.js'), html = read('index.html');
  assert.ok(/if \(st === 'saved' && printIt\) \{ if \(comp\) archiveAndPrint\(comp\)/.test(app));
  assert.ok(!html.includes('id="ed-preview"') && !/>출력[^<]*</.test(html.slice(html.indexOf('<dialog id="editor">'), html.indexOf('</dialog>', html.indexOf('<dialog id="editor">')))));
  assert.ok(/print: true/.test(app) && !/window\.print\(/.test(app));
});

chain.then(() => console.log(`\n${passed} passed`));

test('lp PageSize: PNG 비율로 80mm 폭 기준 높이 계산 (945x2034 → 172.2), print-scaling=fill, 인자 배열', () => {
  const code = `
import server, struct, tempfile, os
def mk(w, h):
    fd, p = tempfile.mkstemp(suffix=".png"); os.write(fd, server.PNG_SIGNATURE + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", w, h) + b"\\x08\\x02\\x00\\x00\\x00"); os.close(fd); return p
assert server.page_height_mm(945, 2034) == 172.2
assert server.page_height_mm(945, 1200) == 101.6 and server.page_height_mm(945, 2800) == 237.0
calls = []
class R: returncode = 0; stdout = ""; stderr = ""
p = mk(945, 2034); server.print_file("nemonic_MIP_001", p, run=lambda cmd, **k: calls.append(cmd) or R())
assert calls[0] == ["lp", "-d", "nemonic_MIP_001", "-o", "PageSize=Custom.80x172.2mm", "-o", "print-scaling=fill", p], calls
p2 = mk(945, 1200); calls.clear(); server.print_file("x", p2, run=lambda cmd, **k: calls.append(cmd) or R())
assert "PageSize=Custom.80x101.6mm" in calls[0]
`;
  const r = spawnSync('python3', ['-c', code], { cwd: path.join(__dirname, '..') }); assert.strictEqual(r.status, 0, r.stderr.toString());
});
