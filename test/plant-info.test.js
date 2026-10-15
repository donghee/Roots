// node test/plant-info.test.js — 설명 맨 앞 "라벨: 값" 줄 → drawer 사진 아래 오른쪽 정보 (plain text, 안전한 DOM)
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const I = require('../src/plant-info.js');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }
const doc = { createElement: (t) => ({ tag: t, className: '', hidden: false, children: [], _t: '', set textContent(v) { this._t = v; if (v === '') this.children = []; }, get textContent() { return this._t; }, appendChild(c) { this.children.push(c); return c; } }), createTextNode: (s) => ({ text: s }) };

const SAMPLE = '학명: Myoporum bontioides\n분류: 현삼과(Scrophulariaceae)\n생육형: 목본식물\n주요 서식 환경: 난·아열대 해안\n생태적 유형: 준맹그로브 식물\n\n\n2026년 5월, 제주의 해안가에서 키 작은[1] 나무가 발견됐다.\n\n[1] 각주';
test('맨 앞 "라벨: 값" 덩어리 → info, 나머지 본문 (빈 줄 정리, 항목 수 / 라벨은 자유)', () => {
  const r = I.split(SAMPLE);
  assert.deepStrictEqual(r.info.map((x) => x.label), ['학명', '분류', '생육형', '주요 서식 환경', '생태적 유형']); assert.strictEqual(r.info[0].value, 'Myoporum bontioides');
  assert.strictEqual(r.rest, '2026년 5월, 제주의 해안가에서 키 작은[1] 나무가 발견됐다.\n\n[1] 각주');
  const e = I.split('학명: Y\n유입 경로: \n\n본문'); assert.deepStrictEqual(e.info, [{ label: '학명', value: 'Y' }]); assert.strictEqual(e.rest, '본문', '값이 빈 "라벨:" 줄도 덩어리에 속하지만 표시하지 않는다');
  assert.deepStrictEqual(I.split('학명: X').info, [{ label: '학명', value: 'X' }]); assert.strictEqual(I.split('\n\n학명: X\n\n본문').rest, '본문');
});
test('일반 설명은 그대로: 정보 덩어리가 없거나 문장이 섞이면 아무것도 빼지 않는다', () => {
  for (const t of ['일반 설명입니다.\n\n둘째 문단', '학명: X\n본문 문장이 바로 이어진다.', '본문: 문장 중간에 콜론이 있어도, 문장이라 정보가 아니다.', '[1] 각주만', '', '비어 있는 땅에 가장 먼저 자라나는 식물이다.']) { const r = I.split(t); assert.deepStrictEqual(r.info, [], t); assert.strictEqual(r.rest, t); }
});
test('render: 항목마다 <p class="info-row"> 라벨 + 값, 학명 값만 기울임 class, 비면 hidden, HTML 은 글자 그대로 (innerHTML 없음)', () => {
  const el = doc.createElement('div'); assert.strictEqual(I.render(doc, el, I.split(SAMPLE).info), true); assert.strictEqual(el.hidden, false); assert.strictEqual(el.children.length, 5);
  const p0 = el.children[0]; assert.strictEqual(p0.className, 'info-row'); assert.strictEqual(p0.children[0].textContent, '학명:'); assert.strictEqual(p0.children[2].className, 'info-value info-sci'); assert.strictEqual(el.children[1].children[2].className, 'info-value');
  const x = doc.createElement('div'); I.render(doc, x, I.split('학명: <img src=x onerror=1>').info); assert.strictEqual(x.children[0].children[2].textContent, '<img src=x onerror=1>');
  I.render(doc, el, []); assert.strictEqual(el.hidden, true); assert.strictEqual(el.children.length, 0);
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../src/plant-info.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
});
test('정적: 2단 grid (35% / 1fr), 이름은 메인 타이틀과 같은 GabiaCheongyeon (기존 @font-face 재사용), 권한별 CSS 없음', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
  assert.ok(/#seed-drawer-info \{ display: grid; grid-template-columns: 35% minmax\(0, 1fr\)/.test(html) && /align-items: start/.test(html));
  assert.ok(/#seed-drawer-title \{[^}]*'GabiaCheongyeon'/.test(html) && (html.match(/@font-face \{/g) || []).length === 1);
  assert.ok(/PlantTreeInfo\.split\(text\)/.test(app) && /src\/plant-info\.js/.test(html));
});
console.log(passed + ' passed');
