// node test/sway.test.js — idle sway (visual only) 짧은 테스트: 상태 기계 / deterministic 변화 / 진폭 / 정적 구조 검사
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../src/sway.js'), CFG = require('../src/config.js'), SW = CFG.SWAY;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 4).join('\n      ')); process.exitCode = 1; } };

// 가짜 시계 / timer
function harness(over) {
  let t = 0, seq = 0; const timers = new Map(), log = [], st = { blocked: false, reduced: false };
  const ctl = S.createIdleSway(Object.assign({ idleMs: 10000, isBlocked: () => st.blocked, reducedMotion: () => st.reduced, onStart: () => log.push('start'), onStop: () => log.push('stop'),
    now: () => t, setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; }, clearTimer: (id) => timers.delete(id) }, over));
  const advance = (ms) => { const end = t + ms; for (;;) { const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; timers.delete(due[0]); t = due[1].at; due[1].fn(); } t = end; };
  return { ctl, advance, log, st, now: () => t };
}

test('처음에는 animation 없음 → 10초 idle 후 sway 시작', () => {
  const h = harness(); h.ctl.start(); h.advance(9999); assert.deepStrictEqual(h.log, []); assert.strictEqual(h.ctl.isActive(), false);
  h.advance(1); assert.deepStrictEqual(h.log, ['start']); assert.strictEqual(h.ctl.isActive(), true);
});
test('입력(mousemove / click / touch / key / wheel = activity)이 있으면 즉시 멈추고, 다시 10초 idle 뒤 재개', () => {
  const h = harness(); h.ctl.start(); h.advance(10000); assert.deepStrictEqual(h.log, ['start']);
  h.advance(3000); h.ctl.activity(); assert.deepStrictEqual(h.log, ['start', 'stop'], '즉시 stop'); assert.strictEqual(h.ctl.isActive(), false);
  h.advance(9999); assert.deepStrictEqual(h.log, ['start', 'stop']); h.advance(1); assert.deepStrictEqual(h.log, ['start', 'stop', 'start']);
});
test('입력이 계속 있으면 시작하지 않는다 (사용 중에는 움직이지 않음)', () => {
  const h = harness(); h.ctl.start(); for (let i = 0; i < 30; i++) { h.advance(2000); h.ctl.activity(); } assert.deepStrictEqual(h.log, []);
});
test('editor / drawer / popup 이 열려 있으면 시작하지 않고, 닫힌 뒤 다시 idle 시간이 지나면 재개', () => {
  const h = harness(); h.st.blocked = true; h.ctl.start(); h.advance(35000); assert.deepStrictEqual(h.log, [], '열려 있는 동안 시작 안 함');
  h.st.blocked = false; h.ctl.activity(); h.advance(10000); assert.deepStrictEqual(h.log, ['start']);
});
test('prefers-reduced-motion 이면 절대 시작하지 않는다', () => {
  const h = harness(); h.st.reduced = true; h.ctl.start(); h.advance(120000); assert.deepStrictEqual(h.log, []);
});
test('dispose: 돌고 있으면 멈추고 더 이상 시작하지 않는다', () => {
  const h = harness(); h.ctl.start(); h.advance(10000); h.ctl.dispose(); assert.deepStrictEqual(h.log, ['start', 'stop']); h.advance(60000); assert.deepStrictEqual(h.log, ['start', 'stop']);
});

test('변화는 deterministic (같은 id → 같은 값, Math.random 없음), id 마다 phase / duration 이 다르고 config 범위 안', () => {
  assert.deepStrictEqual(S.treeParams('n1', 900, SW), S.treeParams('n1', 900, SW)); assert.deepStrictEqual(S.nodeParams('n7', 0.5, SW), S.nodeParams('n7', 0.5, SW));
  const roots = ['seed-a', 'seed-b', 'seed-c', 'seed-d'].map((id) => S.treeParams(id, 900, SW));
  assert.ok(new Set(roots.map((r) => r.delayS)).size > 1 && new Set(roots.map((r) => r.durationS)).size > 1);
  const nodes = Array.from({ length: 60 }, (_, i) => S.nodeParams('n' + i, 0.6, SW));
  assert.ok(new Set(nodes.map((n) => n.delayS)).size > 20 && new Set(nodes.map((n) => n.durationS)).size > 20);
  for (const r of roots) { assert.ok(r.durationS >= SW.TREE_DURATION_S[0] && r.durationS <= SW.TREE_DURATION_S[1]); assert.ok(r.delayS >= 0 && r.delayS <= SW.TREE_PHASE_S); }
  for (const n of nodes) { assert.ok(n.durationS >= SW.NODE_DURATION_S[0] && n.durationS <= SW.NODE_DURATION_S[1] && n.delayS >= 0 && n.delayS <= SW.NODE_PHASE_S); }
  assert.ok(!/Math\.random/.test(read('src/sway.js')));
});
test('진폭: SEED 쪽은 거의 고정, 위쪽일수록 커지고 범위 안 (TREE skew 로 맨 위 ≈ ±2.6px 이하, rotate ≤ 0.35deg)', () => {
  const tanDeg = (d) => Math.tan((d * Math.PI) / 180);
  for (const H of [200, 600, 1200, 2500]) {
    const p = S.treeParams('seed-x', H, SW), top = tanDeg(p.skewDeg) * H;   // 맨 위 문장의 이동량(px)
    assert.ok(top <= SW.TREE_MAX_PX + 0.01 && p.skewDeg <= SW.TREE_MAX_DEG + 1e-9, 'H=' + H + ' top=' + top);
    assert.ok(tanDeg(p.skewDeg) * H * 0.1 < top * 0.11, 'SEED 근처(높이 10%)는 맨 위의 10%');
  }
  const lo = S.nodeParams('n1', 0, SW), hi = S.nodeParams('n1', 1, SW);
  assert.ok(hi.px > lo.px && hi.deg > lo.deg && hi.px <= SW.NODE_PX[1] && hi.deg <= SW.NODE_DEG[1] && lo.px <= SW.NODE_PX[0]);
});

test('정적 구조: layout 은 건드리지 않고 wrapper + CSS 로만, 평소엔 animation 없음, reduced-motion 비활성, 입력 이벤트 / Lab 제외 / popup 차단', () => {
  const app = read('src/app.js'), html = read('index.html');
  for (const ev of ['pointermove', 'mousemove', 'pointerdown', 'mousedown', 'click', 'touchstart', 'keydown', 'wheel']) assert.ok(app.includes("'" + ev + "'"), ev);
  assert.ok(/!swayCfg\.ENABLED \|\| labMode \? null/.test(app), 'Layout Lab 제외');
  assert.ok(/dlg\.open \|\| drawer\.isOpen\(\)/.test(app) && /reducedMotion: \(\) =>/.test(app));
  assert.ok(/svg\.sway \.sway-tree \{ animation/.test(html) && !/\.sway-tree \{[^}]*animation/.test(html.replace(/svg\.sway \.sway-tree \{ animation[^}]*\}/, '')), 'animation 은 svg.sway 일 때만');
  assert.ok(/prefers-reduced-motion: reduce\) \{ svg\.sway \.sway-tree, svg\.sway \.sway-node \{ animation: none/.test(html));
  assert.ok(/transform-origin:0px \$\{originY\}px/.test(read('src/sway.js')) && /@keyframes sway-tree/.test(html) && /@keyframes sway-node/.test(html));
  assert.ok(!/requestAnimationFrame\(.*sway/i.test(app + read('src/sway.js')), 'JS 프레임 루프 없음');
  const layout = read('src/layout.js'), repair = read('src/repair.js'); assert.ok(!/sway/i.test(layout + repair + read('src/forest.js') + read('src/viewport.js')), 'layout / solver / viewport 무관');
});

console.log(`\n${passed} passed`);
