// node test/lab.test.js — Layout Lab 이 admin 전용인지 (정적 검사) 짧은 테스트
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 4).join('\n      ')); process.exitCode = 1; } };
const html = read('index.html'), app = read('src/app.js'), lab = read('src/layout-lab.js'), admin = read('admin.html'), adminJs = read('src/admin.js');

test('participant DOM 에 Layout Lab 요소 없음 / Lab 전용 script 를 정적으로 불러오지 않음', () => {
  for (const gone of ['id="panel"', 'data-act=', 'id="rel-', 'id="stats"', 'id="hl"', 'id="dbg"', 'id="mode-link"', 'src/test-sentences.js', 'src/test-fixture.js', 'src/layout-lab.js']) assert.ok(!html.includes(gone), gone);
});

test('participant 코드(app.js)에 Lab handler 없음, Lab 은 admin iframe(?lab=1) 에서만 동적 로드', () => {
  for (const gone of ['rel-find', 'rel-fixture', "data-act", 'demoDense', 'addMany', 'pickTightNode', "'reset'", 'themeByText', 'mode-link']) assert.ok(!app.includes(gone), gone);
  assert.ok(/labMode = .*has\('lab'\).*window\.parent !== window.*admin\\\.html/.test(app));
  assert.ok(app.includes("'src/layout-lab.js'") && /if \(labMode\) Auth\.fetchRole\('admin'\)\.then\(\(info\) => \{ if \(Auth\.canWrite\(info, 'admin'\)\) return mountLab/.test(app));
});

test('Lab 의 TREE 변경은 app.js commit()→save() (PUT baseVersion / 409) 를 거치고, 서버를 직접 호출하지 않음', () => {
  assert.ok(!/fetch\(|XMLHttpRequest|\/api\//.test(lab));
  assert.ok((lab.match(/A\.commit\(/g) || []).length >= 6);
});

test('비교 링크는 상대 query (origin / localhost 하드코딩 없음), lab=1 유지', () => {
  assert.ok(!/localhost|127\.0\.0\.1|location\.origin|https?:\/\//.test(lab));
  assert.ok(lab.includes('`?lab=1&nodeSize=${m}&solver=${s}&font=${f}`'));
});

test('admin: 접을 수 있는 "개발 도구 — Plant Tree · Layout Lab", 열 때만 iframe 로드', () => {
  assert.ok(/<details id="dev-tools">\s*<summary>개발 도구 — Plant Tree · Layout Lab<\/summary>/.test(admin));
  assert.ok(!/<iframe[^>]*\ssrc=/.test(admin));
  assert.ok(adminJs.includes("'index.html?lab=1'"));
});

console.log(`\n${passed} passed`);
