// node test/print.test.js — 출력 data / archive layout / 저장 server (짧은 테스트만). PNG 래스터 자체는 브라우저 canvas 가 필요해서 여기서는 layout 까지만 본다.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const CFG = require('../src/config.js');
const Seeds = require('../src/seeds.js');
const Rel = require('../src/related-sentences.js');
const Print = require('../src/print.js');
const PR = require('../src/print-render.js');
const { PlantTree } = require('../src/layout.js');
const { buildFixture } = require('../src/test-fixture.js');

let passed = 0, chain = Promise.resolve();
function test(name, fn) { chain = chain.then(async () => { try { await fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }); }

// ragweed TREE 의 문장을 선택 → related 가 다른 TREE 에서도 섞이는 실제 출력
const fx = buildFixture({ nodeMode: 'measured' }).tree, NEW = '도로변과 하천은 씨앗이 이동하는 통로가 된다';
const sel = [...fx.nodes.values()].find((n) => n.text === '하천은 물만 흐르는 공간이 아니라 씨앗이 이동하는 길이기도 하다.');   // seed-ragweed
sel.name = '민지';
const rel = Rel.findRelatedSentences({ tree: fx, selectedNodeId: sel.id, newSentence: NEW, limit: 3, seeds: Seeds.byId });
fx.nodes.get(rel[0].id).name = '수현'; const rel2 = Rel.findRelatedSentences({ tree: fx, selectedNodeId: sel.id, newSentence: NEW, limit: 3, seeds: Seeds.byId });
const out = Rel.composeOutput({ relatedSentences: rel2, corpus: Rel.corpusOf(fx), plant: Rel.plantOf(fx, sel.id, Seeds.byId), selectedSentence: { id: sel.id, text: sel.text, name: sel.name }, newSentence: { text: NEW, name: '지우' } });

test('printData / debugData 분리: 인쇄 data 에 role · score · TREE 이름 · theme 이 없다', () => {
  const pd = Print.buildPrintData(out, CFG.SITE_TITLE), dd = Print.buildDebugData(out);
  assert.deepStrictEqual(Object.keys(pd).sort(), ['attributionText', 'authors', 'plant', 'sentences', 'text', 'title']);
  assert.strictEqual(pd.title, '침입의 글쓰기'); assert.strictEqual(pd.plant.seedId, 'seed-ragweed'); assert.strictEqual(pd.plant.image, './assets/plants/ragweed.png');   // 대표 식물 = selected 의 home SEED
  assert.deepStrictEqual(pd.sentences, out.sentences);                                       // composition 순서 그대로
  const dump = JSON.stringify(pd);
  for (const bad of ['related', 'selected', 'score', 'transition', 'theme', '갯오동나무', '환삼덩굴', '가시박']) assert.ok(!dump.includes(bad), bad);
  assert.ok(Array.isArray(dd.roles) && dd.ordering && dd.transitions.length === 4);
});
test('archive JSON record: 존재하는 값만 / theme 없음 / 이름 없는 participant 는 null', () => {
  const rec = Print.buildArchiveRecord({ out, title: CFG.SITE_TITLE, paperWidthMm: 80, archiveImageWidthPx: 945, createdAt: '2026-10-08T00:00:00.000Z' });
  assert.strictEqual(rec.seedId, 'seed-ragweed'); assert.strictEqual(rec.seedName, '돼지풀'); assert.strictEqual(rec.sentences.length, 5);
  assert.deepStrictEqual(rec.sentences.map((s) => s.text), out.sentences);
  assert.strictEqual(rec.sentences.find((s) => s.role === 'new').id, null);
  assert.deepStrictEqual(rec.sentences.map((s) => s.participant).filter(Boolean), rec.authors);   // participant 순서 = 문장 순서
  assert.strictEqual(rec.attributionText, rec.authors.join(', ')); assert.strictEqual(rec.orderingScore, out.ordering.score);
  assert.ok(!JSON.stringify(rec).includes('theme'));
});

// 가짜 measure (글자당 폭 고정) 로 archive layout 만 검증
const measure = (t, f) => Array.from(t).length * (parseFloat(f.match(/([\d.]+)px/)[1]) * 0.9);
const lay = (pd, image) => PR.layoutPrint(pd, { print: CFG.PRINT, widthPx: CFG.ARCHIVE_IMAGE_WIDTH_PX, fontFamily: 'serif', measure, image });
test('archive layout: 폭 945px, 이미지(50mm 가운데) → 문장(순서 그대로) → 작성자 → 맨 아래 문구, 제목 / debug 문자열 없음', () => {
  const pd = Print.buildPrintData(out, CFG.SITE_TITLE), L = lay(pd, { width: 596, height: 842 });
  assert.strictEqual(L.width, 945); assert.strictEqual(CFG.ARCHIVE_IMAGE_WIDTH_PX, 945); assert.strictEqual(CFG.PRINT.PAPER_WIDTH_MM, 80);
  const texts = L.ops.filter((o) => o.type === 'text'), img = L.ops.filter((o) => o.type === 'image'), px = (f) => parseFloat(f.match(/([\d.]+)px/)[1]), mmPx = 945 / 80;
  assert.strictEqual(img.length, 1); assert.ok(!texts.some((t) => t.text === CFG.SITE_TITLE), '상단 제목 없음');
  assert.ok(img[0].y < texts[0].y, '이미지가 맨 위, 그 아래 본문');
  assert.ok(Math.abs(img[0].w - 50 * mmPx) < 1e-6 && Math.abs(img[0].w / 945 - 50 / 80) < 1e-9, '사진 폭 = 50mm (용지 폭의 0.625)');
  assert.ok(Math.abs(img[0].x - (945 - img[0].w - img[0].x)) < 1e-6 && Math.abs(img[0].x - 15 * mmPx) < 1e-6, '좌우 여백 동일 (각 15mm)');
  assert.ok(Math.abs(img[0].w / img[0].h - 596 / 842) < 1e-6, '비율 유지');
  const foot = texts[texts.length - 1], attr = texts[texts.length - 2];
  assert.strictEqual(foot.text, '〈불온식물〉, 어라우드랩'); assert.strictEqual(foot.align, 'left'); assert.strictEqual(foot.x, texts[0].x); assert.strictEqual(attr.x, texts[0].x); assert.ok(/^500 /.test(foot.font) && /serif/.test(foot.font));
  assert.strictEqual(attr.text, pd.attributionText); assert.ok(/^600 /.test(attr.font));
  const body = texts.slice(0, -2).map((o) => o.text).join(' ').replace(/\s+/g, '');
  assert.strictEqual(body, pd.sentences.join('').replace(/\s+/g, ''));                                   // 줄바꿈만 다르고 원문 그대로
  assert.ok(/^500 /.test(texts[0].font)); assert.ok(Math.abs(px(texts[0].font) - 12 * 25.4 / 72 * mmPx) < 0.01, '본문 12pt'); assert.ok(Math.abs(px(attr.font) - 9 * 25.4 / 72 * mmPx) < 0.01, '출처 9pt');
  assert.ok(px(foot.font) < px(texts[0].font), '맨 아래 문구는 본문보다 작다');
  const all = JSON.stringify(L.ops);
  for (const bad of ['related', 'selected', 'score', 'sequenceScore', '돼지풀 /']) assert.ok(!all.includes(bad));
  assert.ok(L.ops.every((o) => o.type === 'image' || o.x >= 0));
  assert.ok(Math.abs(L.height - (foot.y + (px(foot.font) * CFG.PRINT.FOOTER_LINE_HEIGHT) / 2 + 6 * 25.4 / 96 * mmPx)) < 1, '문구 줄 아래 = 6px');
});
test('archive layout: 작성자가 없으면 attribution 영역 / 간격이 없고 이미지가 없어도 그려진다', () => {
  const pd = Print.buildPrintData(out, CFG.SITE_TITLE); pd.authors = []; pd.attributionText = '';
  const a = lay(pd, null), b = lay(Print.buildPrintData(out, CFG.SITE_TITLE), null);
  assert.ok(a.ops.every((o) => o.type !== 'image')); assert.ok(a.height < b.height - 100);
  assert.ok(!a.ops.some((o) => o.type === 'text' && /^600 /.test(o.font)), '출처(600) 글씨 없음');
});

test('savePrintArchive: 실패해도 throw 하지 않고 ok:false / TREE state 불변', async () => {
  const t = new PlantTree({ nodeMode: 'measured', seeds: Seeds.SEEDS }); t.addChild(Seeds.SEEDS[0].id, { text: '문장' });
  const before = JSON.stringify(t.toJSON());
  const r1 = await Print.savePrintArchive({ fetchImpl: () => Promise.reject(new Error('network down')), pngBase64: 'x', metadata: {} });
  const r2 = await Print.savePrintArchive({ fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: 'disk full' }) }), pngBase64: 'x', metadata: {} });
  assert.strictEqual(r1.ok, false); assert.strictEqual(r2.ok, false); assert.strictEqual(r2.error, 'disk full');
  assert.strictEqual(JSON.stringify(t.toJSON()), before);
});

// ── 저장 server (python3 server.py 를 임시 폴더로 띄운다) ──
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
function post(port, body, host) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: '/api/save-print', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Host: host || 'localhost:' + port } }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    });
    req.on('error', reject); req.end(data);
  });
}
test('server.py: PNG + JSON 한 쌍 저장 / 같은 초에 두 번 저장해도 이름 충돌 없음 / 잘못된 요청은 아무것도 쓰지 않음 / 정적 파일 serving', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prints-')), port = 8700 + Math.floor(Math.random() * 200);
  const srv = spawn('python3', [path.join(__dirname, '..', 'server.py'), '--port', String(port), '--exports-dir', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((res, rej) => { srv.stdout.once('data', res); srv.on('error', rej); setTimeout(() => rej(new Error('server start timeout')), 8000); });
    const rec = Print.buildArchiveRecord({ out, title: CFG.SITE_TITLE, paperWidthMm: 80, archiveImageWidthPx: 945 });
    const a = await post(port, { png: PNG_1PX, metadata: rec }), b = await post(port, { png: PNG_1PX, metadata: rec });
    assert.strictEqual(a.status, 200); assert.strictEqual(b.status, 200); assert.notStrictEqual(a.body.png, b.body.png);
    assert.ok(/^\d{4}-\d\d-\d\d_\d{6}_ragweed(_\d+)?\.png$/.test(a.body.png), a.body.png); assert.strictEqual(a.body.json, a.body.png.replace(/\.png$/, '.json'));
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), [a.body.json, a.body.png, b.body.json, b.body.png].sort());   // .tmp 잔여물 없음
    assert.ok(fs.readFileSync(path.join(dir, a.body.png)).slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));
    const saved = JSON.parse(fs.readFileSync(path.join(dir, a.body.json), 'utf8'));
    assert.strictEqual(saved.seedId, 'seed-ragweed'); assert.deepStrictEqual(saved.files, { png: a.body.png, json: a.body.json }); assert.strictEqual(saved.sentences.length, 5);
    const before = fs.readdirSync(dir).length;
    assert.strictEqual((await post(port, { png: 'bm90IGEgcG5n', metadata: rec })).status, 400);           // PNG 가 아님
    assert.strictEqual((await post(port, { png: PNG_1PX, metadata: 'x' })).status, 400);                  // metadata 형식 오류
    assert.strictEqual((await post(port, { png: PNG_1PX, metadata: rec }, 'evil.example')).status, 403);  // host 검사
    assert.strictEqual(fs.readdirSync(dir).length, before);
    const page = await new Promise((res) => http.get({ host: '127.0.0.1', port, path: '/index.html' }, (r) => { r.resume(); res(r.statusCode); }));
    assert.strictEqual(page, 200);
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

chain.then(() => console.log(`\n${passed} passed`));
