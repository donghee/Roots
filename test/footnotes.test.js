// node test/footnotes.test.js — 식물 설명 각주 표기: plain text 문법 → 본문 윗첨자 + 하단 각주 목록 (안전한 DOM)
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const F = require('../src/footnotes.js');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; } }

// 최소 fake DOM (innerHTML 이 없다 — 있었다면 이 테스트가 깨진다)
const doc = { createElement: (t) => ({ tag: t, className: '', hidden: false, children: [], _t: '', set textContent(v) { this._t = v; if (v === '') this.children = []; }, get textContent() { return this._t; }, appendChild(c) { this.children.push(c); return c; } }), createTextNode: (s) => ({ text: s }) };
const flat = (el) => el.children.map((c) => (c.text !== undefined ? c.text : c.tag === 'sup' ? '<sup>' + c.textContent + '</sup>' : '<' + c.tag + '>' + flat(c) + '</' + c.tag + '>')).join('');
const run = (t) => { const b = doc.createElement('p'), n = doc.createElement('div'), r = F.render(doc, b, n, t); return { b, n, r, body: flat(b), notes: n.children.map((c) => /fn-meta/.test(c.className) ? c.children.map(flat).join(' ').trim() : flat(c)), metaRows: n.children.filter((c) => /fn-meta/.test(c.className)).map((c) => c.children.map(flat)) }; };

const SAMPLE = '테스트 본문입니다.[1]\n\n두 번째 문장입니다.[2]\n\n[1] 첫 번째 출처입니다.\n[2] 두 번째 출처입니다.';
test('본문 [n] → 윗첨자, 줄 시작 "[n] 내용" → 각주 목록, 빈 줄(문단) 유지', () => {
  const r = run(SAMPLE);
  assert.strictEqual(r.body, '테스트 본문입니다.<sup>1</sup>\n\n두 번째 문장입니다.<sup>2</sup>');
  assert.deepStrictEqual(r.notes, ['<sup>1</sup> 첫 번째 출처입니다.', '<sup>2</sup> 두 번째 출처입니다.']);
  assert.deepStrictEqual(r.r, { body: true, notes: true }); assert.strictEqual(r.b.hidden, false); assert.strictEqual(r.n.hidden, false);
});
test('각주 없는 설명은 이전과 동일 (본문 그대로, 각주 영역 숨김)', () => {
  const t = '일반 설명입니다.\n\n둘째 문단\n셋째 줄'; const r = run(t);
  assert.strictEqual(r.body, t); assert.strictEqual(r.n.hidden, true); assert.deepStrictEqual(r.notes, []); assert.deepStrictEqual(F.parse(t), { body: t, notes: [], meta: [] });
});
test('여러 자리 숫자 [12] / 정의 없는 참조 / 참조 없는 정의 / 같은 [n] 도 위치로 구분', () => {
  let r = run('열두 번째.[12] 정의 없음.[3]\n[12] 열둘 출처\n[4] 참조 안 됨'); assert.strictEqual(r.body, '열두 번째.<sup>12</sup> 정의 없음.<sup>3</sup>'); assert.strictEqual(r.notes.length, 2);
  assert.ok(r.notes[1].includes('참조 안 됨'), '본문에서 참조하지 않은 정의도 그대로 표시');
  r = run('줄 중간의 [1] 은 참조\n[1] 줄 시작은 정의'); assert.strictEqual(r.body, '줄 중간의 <sup>1</sup> 은 참조'); assert.strictEqual(r.notes.length, 1);
  r = run('[0] [100] [a] [ 1 ] [1a] 는 각주가 아니다'); assert.ok(!r.body.includes('<sup>') && r.notes.length === 0);
  r = run('[1]출처인데 공백이 없다'); assert.strictEqual(r.notes.length, 0, '"[n]" 뒤에 공백이 있어야 정의');
});
test('HTML / script 문자열은 글자 그대로 (태그로 해석되지 않는다), innerHTML 사용 없음', () => {
  const r = run('<img src=x onerror=alert(1)> <script>x</script>[1]\n[1] <b>굵게</b>');
  assert.ok(r.body.startsWith('<img src=x onerror=alert(1)> <script>x</script><sup>1</sup>')); assert.ok(r.notes[0].includes('<b>굵게</b>'));
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../src/footnotes.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../src/seed-drawer.js'), 'utf8')));
});
test('빈 설명 / 각주만 있는 설명: 영역 숨김', () => {
  let r = run(''); assert.strictEqual(r.b.hidden, true); assert.strictEqual(r.n.hidden, true);
  r = run('[1] 출처만'); assert.strictEqual(r.b.hidden, true); assert.strictEqual(r.n.hidden, false);
});
test('정적: drawer 는 renderDescription 훅, 5개 식물 공통 (식물별 분기 없음), CSS 윗첨자 / 각주 목록 selector', () => {
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(/renderDescription: \(text, els\) => window\.PlantTreeFootnotes\.render/.test(app) && !/seed-ragweed|ragweed/.test(fs.readFileSync(path.join(__dirname, '../src/footnotes.js'), 'utf8')));
  for (const s of ['#seed-drawer-desc .fn-ref', '#seed-drawer-notes', '#seed-drawer-notes .fn-num']) assert.ok(html.includes(s), s);
  assert.ok(/src\/footnotes\.js/.test(html) && /id="seed-drawer-notes" hidden/.test(html));
});
test('참고. / 사진. : 줄 시작만 인식, 각주 아래에 번호 없이 같은 영역, 여러 줄 · 입력 순서, 없으면 영역 없음', () => {
  const T = '테스트 본문입니다.[1]\n\n[1] 테스트 각주입니다.\n\n참고. 테스트 참고자료입니다.\n사진. 테스트 이미지 출처입니다.';
  let r = run(T);
  assert.strictEqual(r.body, '테스트 본문입니다.<sup>1</sup>'); assert.deepStrictEqual(r.notes, ['<sup>1</sup> 테스트 각주입니다.', '참고. 테스트 참고자료입니다.', '사진. 테스트 이미지 출처입니다.']);
  assert.strictEqual(r.n.children[0].className, ''); assert.strictEqual(r.n.children[1].className, 'fn-meta fn-meta-first'); assert.strictEqual(r.n.children[2].className, 'fn-meta');
  assert.strictEqual(r.n.hidden, false);
  r = run('본문\n사진. B 먼저\n참고. 첫째\n참고. 둘째\n사진. 두번째');   // 표시 순서: 참고(입력순) → 사진(입력순)
  assert.deepStrictEqual(r.notes, ['참고. 첫째', '둘째', '사진. B 먼저', '두번째']); assert.deepStrictEqual(r.metaRows, [['참고.', '첫째'], ['', '둘째'], ['사진.', 'B 먼저'], ['', '두번째']], '라벨은 종류의 첫 줄에만, 이어지는 줄은 라벨 칸이 빈다'); assert.strictEqual(r.body, '본문'); assert.strictEqual(r.n.children[0].className, 'fn-meta', '각주가 없으면 간격 class 없음');
  r = run('본문 중간에 참고. 가 있어도, 또는 사진. 도 처리하지 않는다\n참고.붙어있음\n 참고. 앞에 공백\n참고 아님'); assert.strictEqual(r.n.hidden, true); assert.ok(r.body.includes('참고.붙어있음') && r.body.includes('참고 아님'));
  r = run('본문\n이미지출처. 옛 키워드\n사진.붙어있음\n사진. Wikimedia / 작가 / CC'); assert.deepStrictEqual(r.notes, ['사진. Wikimedia / 작가 / CC']); assert.ok(r.body.includes('이미지출처. 옛 키워드') && r.body.includes('사진.붙어있음'));   // 이미지출처. 는 더 이상 특별 파싱 없음
  r = run('일반 설명\n\n[1] 각주만'); assert.deepStrictEqual(r.notes, ['<sup>1</sup> 각주만']);   // 둘 다 없으면 기존 각주 렌더링과 동일
  r = run('참고. 참고만'); assert.strictEqual(r.b.hidden, true); assert.strictEqual(r.n.hidden, false); assert.deepStrictEqual(r.notes, ['참고. 참고만']);
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../src/footnotes.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'); assert.ok(/#seed-drawer-notes p\.fn-meta-first/.test(html) && !/\.fn-meta \{[^}]*(font|color|opacity)/.test(html) && /p\.fn-meta \{ display: grid; grid-template-columns: 3em/.test(html), '각주와 같은 글씨 CSS 재사용 (meta 는 라벨 / 내용 grid 배치만)');
});
console.log(passed + ' passed');
