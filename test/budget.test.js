// node test/budget.test.js — insertion 시간 상한(INSERTION_TIME_BUDGET_MS): 초과 시 atomic 실패 + 알림 popup. 짧은 테스트만 둔다.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PlantTree } = require('../src/layout.js');
const CFG = require('../src/config.js');
const Seeds = require('../src/seeds.js');
const { createNotice } = require('../src/notice.js');

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 7).join('\n      ')); process.exitCode = 1; } }
const IDS = Seeds.SEEDS.map((s) => s.id);
const TEXTS = ['짧은', '비가 온다', '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다.', '씨앗', '그 씨앗은 비를 기다리며 조용히 자라나기 시작했어요.'];
const rnd = (seed) => { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const GAP = 200;
const cfgOf = (extra) => Object.assign({ INITIAL_SEED_GAP: GAP }, extra);
const mk = (extra) => new PlantTree({ nodeMode: 'measured', seeds: Seeds.SEEDS, config: cfgOf(extra) });
const load = (json, extra) => PlantTree.fromJSON(JSON.parse(JSON.stringify(json)), { nodeMode: 'measured', config: cfgOf(extra) });
const state = (t) => JSON.stringify([t.toJSON(), [...t.nodes.values()].sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.x, n.y])]);

// 사례 캡처: ForestSolver 가 성공하는 첫 insertion 직전 상태 (짧게: 최대 300 step)
function captureForest() {
  const t = mk(), r = rnd(3), w = [1, 3, 3, 1];
  const pick = () => { let x = r() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < 4; i++) { x -= w[i]; if (x < 0) return IDS[i]; } return IDS[3]; };
  for (let i = 0; i < 300; i++) {
    const home = pick(), live = [...t.nodes.values()].filter((n) => !n.deleted && t.rootOf(n.id) === home);
    const parent = live[Math.floor(r() * live.length)], text = TEXTS[Math.floor(r() * TEXTS.length)];
    const json = JSON.parse(JSON.stringify(t.toJSON()));
    const res = t.addChild(parent.id, { text });
    if (res.forest && res.forest.success) return { json, parentId: parent.id, text };
  }
  return null;
}

test('config: 기본 time budget 과 UI 문구가 config 에 있다', () => {
  assert.strictEqual(CFG.INSERTION_TIME_BUDGET_MS, 2500);
  assert.deepStrictEqual(CFG.UI_TEXT.NO_SPACE, ['새로운 가지가 자랄 자리가 없습니다.', '다른 문장에서 이어가 주세요.']);
});

test('A. 일반 insertion: budget 을 켜도(기본) 꺼도(0) 결과가 같다', () => {
  const run = (b) => { const t = mk({ INSERTION_TIME_BUDGET_MS: b }); const r = rnd(5); for (let i = 0; i < 25; i++) { const live = [...t.nodes.values()].filter((n) => !n.deleted); t.addChild(live[Math.floor(r() * live.length)].id, { text: TEXTS[i % TEXTS.length] }); } return state(t); };
  assert.strictEqual(run(2500), run(0));
});

let forestCase;
test('B. ForestSolver 로 빠르게 풀리는 경우는 budget 안에서 성공한다', () => {
  forestCase = captureForest(); assert.ok(forestCase, 'forest 성공 사례를 찾지 못했다');
  const t = load(forestCase.json); const t0 = Date.now();
  const r = t.addChild(forestCase.parentId, { text: forestCase.text });
  assert.strictEqual(r.unresolved, false); assert.ok(r.forest && r.forest.success);
  assert.ok(Date.now() - t0 < CFG.INSERTION_TIME_BUDGET_MS + 500, 'budget 근처 시간 안에 끝나야 한다');
  assert.strictEqual(t.findConflicts().length, 0);
});

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/unresolved-measured.json'), 'utf8'));
test('C/F. budget 초과 → timedOut 실패, 좌표/저장 JSON 모두 호출 직전과 동일', () => {
  const t = PlantTree.fromJSON(JSON.parse(JSON.stringify(FX.before)), { nodeMode: 'measured', config: cfgOf() });
  const before = state(t), nextId = t._nextId, nextSeq = t._nextSeq;
  const r = t.addChild(FX.pid, { text: FX.text }, { timeBudgetMs: 1 });
  assert.strictEqual(r.unresolved, true); assert.strictEqual(r.timedOut, true); assert.strictEqual(r.reason, 'time-budget'); assert.strictEqual(r.node, null);
  assert.strictEqual(state(t), before); assert.strictEqual(t._nextId, nextId); assert.strictEqual(t._nextSeq, nextSeq);
  assert.strictEqual(t._deadline, 0, 'deadline 은 호출 후 남지 않는다');
});

test('C2. forest 단계에서 시간 초과해도 SEED/TREE 이동 없이 원상 복구', () => {
  assert.ok(forestCase);
  const t = load(forestCase.json); const before = state(t);
  for (const ms of [1, 5, 20, 60]) {                    // 여러 지점(repair / plan / 재시도)에서 끊어 본다
    const r = t.addChild(forestCase.parentId, { text: forestCase.text }, { timeBudgetMs: ms });
    if (!r.unresolved) { Object.assign(t, load(forestCase.json)); continue; }   // 그 budget 안에 풀렸다면 다음 값
    assert.strictEqual(state(t), before, `budget ${ms}ms: 실패 후 상태가 달라졌다`);
  }
});

test('D/E. 실패 popup 표시 / ESC·확인으로 닫기', () => {
  const el = () => ({ textContent: '', hidden: true, dataset: {}, handlers: {}, focused: false, addEventListener(t, f) { this.handlers[t] = f; }, focus() { this.focused = true; } });
  const els = { root: el(), message: el(), ok: el() };
  const n = createNotice({ els, okText: CFG.UI_TEXT.OK });
  assert.strictEqual(n.isOpen(), false);
  n.show(CFG.UI_TEXT.NO_SPACE);
  assert.strictEqual(n.isOpen(), true); assert.strictEqual(els.root.hidden, false);
  assert.strictEqual(els.message.textContent, '새로운 가지가 자랄 자리가 없습니다.\n다른 문장에서 이어가 주세요.'); assert.strictEqual(els.ok.textContent, '확인');
  els.ok.handlers.click(); assert.strictEqual(n.isOpen(), false); assert.strictEqual(els.root.hidden, true);
  n.show('x'); n.close(); assert.strictEqual(n.isOpen(), false);   // ESC 는 app 이 close() 를 호출한다
});

console.log(`\n${passed} passed`);
