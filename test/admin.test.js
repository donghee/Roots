// node test/admin.test.js — 관리자 삭제(soft delete) / 수정(geometry frozen) 정책
'use strict';
const assert = require('assert');
const { PlantTree } = require('../src/layout.js');
const CFG = require('../src/config.js');
const fs = require('fs');
const path = require('path');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 6).join('\n      ')); process.exitCode = 1; }
}
const LONG = '아주 오래전에 작은 씨앗 하나가 바람을 타고 이 땅에 내려앉았습니다. 그 씨앗은 비를 기다리며 조용히 흙 속에서 자라나기 시작했어요.';
const mk = (mode) => new PlantTree({ nodeMode: mode || 'measured' });
const pos = (t) => JSON.stringify([...t.nodes.values()].sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.x, n.y, n.top, n.dx, n.level]));
const xy = (t) => JSON.stringify([...t.nodes.values()].sort((a, b) => a.seq - b.seq).map((n) => [n.id, n.x, n.y, n.dx, n.level]));   // top(=y+h) 제외: leaf 의 h 변화는 허용
const live = (t) => [...t.nodes.values()].filter((n) => !n.deleted);
// _globalRelayout / repair solver 호출 계측
function spy(t) {
  const c = { relayout: 0, repair: 0, bestRes: 0 };
  const g = t._globalRelayout.bind(t); t._globalRelayout = () => { c.relayout++; return g(); };
  const r = t._addChildRepair.bind(t); t._addChildRepair = (...a) => { c.repair++; return r(...a); };
  const b = t._bestResolution.bind(t); t._bestResolution = (...a) => { c.bestRes++; return b(...a); };
  return c;
}
function grow(t, n, parent) { const ids = []; for (let i = 0; i < n; i++) { const r = t.addChild(parent, { text: '문장 ' + i }); assert.ok(!r.unresolved); ids.push(r.node.id); } return ids; }

for (const mode of ['fixed', 'measured']) {
  console.log('--- ' + mode);
  test('SEED 삭제 거절 (' + mode + ')', () => {
    const t = mk(mode); const before = pos(t);
    const r = t.deleteNode(t.roots[0]);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'seed');
    assert.ok(!t.nodes.get(t.roots[0]).deleted); assert.strictEqual(pos(t), before);
  });

  test('active child 가 있는 node 삭제 거절 (' + mode + ')', () => {
    const t = mk(mode); const [a] = grow(t, 1, t.roots[0]); grow(t, 2, a);
    const before = pos(t); const r = t.deleteNode(a);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'has-children');
    assert.ok(!t.nodes.get(a).deleted); assert.strictEqual(pos(t), before);
  });

  test('leaf soft delete: 좌표 변화 0, record 유지, solver 호출 0, JSON 왕복 (' + mode + ')', () => {
    const t = mk(mode); const ids = grow(t, 6, t.roots[0]); grow(t, 3, ids[2]);
    const c = spy(t); const before = pos(t);
    const leaf = ids[4]; const r = t.deleteNode(leaf);
    assert.strictEqual(r.ok, true); assert.strictEqual(r.softDeleted, true);
    assert.strictEqual(pos(t), before, '삭제 순간 모든 좌표/dx/level 동일');
    assert.ok(t.nodes.has(leaf) && t.nodes.get(leaf).deleted === true);
    assert.ok(t.order.includes(t.nodes.get(leaf)), 'order(렌더용)에는 남는다');
    assert.ok(!t.solid.includes(t.nodes.get(leaf)), 'solid(obstacle)에서는 제외');
    assert.deepStrictEqual(c, { relayout: 0, repair: 0, bestRes: 0 });
    const t2 = PlantTree.fromJSON(JSON.parse(JSON.stringify(t.toJSON())), { nodeMode: mode });
    assert.strictEqual(t2.nodes.get(leaf).deleted, true); assert.strictEqual(pos(t2), before);
    assert.strictEqual(JSON.stringify(t2.toJSON()), JSON.stringify(t.toJSON()), '결정성');
    assert.strictEqual(t.deleteNode(leaf).ok, false, '이미 삭제된 node');
  });

  test('모든 child 가 deleted 이면 부모 삭제 허용 (' + mode + ')', () => {
    const t = mk(mode); const [a] = grow(t, 2, t.roots[0]); const kids = grow(t, 2, a);
    for (const k of kids) assert.ok(t.deleteNode(k).ok);
    const before = pos(t);
    assert.strictEqual(t.deleteNode(a).ok, true); assert.strictEqual(pos(t), before);
    assert.strictEqual(t.addChild(a, { text: 'x' }).unresolved, true, '삭제된 부모에는 추가 불가');
  });

  test('deleted box/branch 는 collision 에서 제외, 삭제된 공간에 후속 node 배치 (' + mode + ')', () => {
    const t = mk(mode); const ids = grow(t, 5, t.roots[0]);
    const victim = t.nodes.get(ids[2]);
    // victim 의 box 위치에 직접 새 node 를 놓아 본다: 삭제 전에는 충돌, 후에는 허용
    const probe = t._newNode(t.roots[0], { text: 'probe' }); const par = t.nodes.get(t.roots[0]); par.children.push(probe.id);
    probe.dx = victim.dx; probe.level = victim.level; t.recompute();
    assert.ok(t.findConflicts().length > 0, '삭제 전: 겹침');
    par.children.pop(); t.nodes.delete(probe.id); t.recompute();
    assert.ok(t.deleteNode(victim.id).ok);
    par.children.push(probe.id); t.nodes.set(probe.id, probe); t.recompute();
    assert.strictEqual(t.findConflicts().length, 0, '삭제 후: 같은 자리가 비어 있다 (box + branch 모두 obstacle 아님)');
    par.children.pop(); t.nodes.delete(probe.id); t.recompute();
    // 실제 insertion: 기존 live node 이동 없이 deleted 자리를 재사용해 배치된다 (A 단계 = 새 node 만 이동)
    const before = new Map(live(t).map((n) => [n.id, [n.x, n.y]]));
    const r = t.addChild(t.roots[0], { text: '새 문장' });
    assert.ok(!r.unresolved); assert.strictEqual(t.findConflicts().length, 0);
    assert.strictEqual(r.moved, 0, '삭제로 생긴 빈 공간이 있어 기존 node 를 움직이지 않는다');
    for (const [id, [x, y]] of before) { const n = t.nodes.get(id); assert.deepStrictEqual([n.x, n.y], [x, y]); }
    assert.ok(Math.abs(r.node.x - victim.x) <= (victim.w + r.node.w), '삭제된 자리 근처 재사용');
  });

  test('leaf edit: collision 없으면 성공 (' + mode + ')', () => {
    const t = mk(mode); const ids = grow(t, 3, t.roots[0]);
    const c = spy(t); const before = pos(t).replace(/"text[^]*?"/, '');
    const r = t.editNode(ids[1], { text: '짧' });
    assert.ok(!r.unresolved && !r.editConflict); assert.strictEqual(t.nodes.get(ids[1]).text, '짧');
    for (const n of live(t)) assert.ok(JSON.parse(before).find((q) => q[0] === n.id)[1] === n.x);
    assert.strictEqual(t.findConflicts().length, 0);
    assert.deepStrictEqual(c, { relayout: 0, repair: 0, bestRes: 0 });
  });

  test('leaf edit: collision 이면 atomic rollback (' + mode + ')', () => {
    const t = mk(mode); let seed = 3; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 40; i++) { const l = live(t); t.addChild(l[Math.floor(rnd() * l.length)].id, { text: '문장 ' + i }); }
    const ids = live(t).filter((n) => n.parentId && !t.activeChildren(n).length).map((n) => n.id);
    const snap = JSON.stringify(t.toJSON()), p0 = pos(t), c = spy(t);
    const state = new Map([...t.nodes.values()].map((n) => [n.id, [n.text, n.name, n.w, n.h, n.lines.join('|'), n.top]]));
    let rejected = 0;
    for (const id of ids) {
      const r = t.editNode(id, { text: LONG, name: 'zz' });
      if (r.editConflict) {
        rejected++;
        assert.strictEqual(r.unresolved, true); assert.ok(r.reason);
        assert.strictEqual(JSON.stringify(t.toJSON()), snap, 'domain/저장 JSON 불변'); assert.strictEqual(pos(t), p0);
        const n = t.nodes.get(id); assert.deepStrictEqual([n.text, n.name, n.w, n.h, n.lines.join('|'), n.top], state.get(id));
      } else { // 성공했다면 되돌려서 계속 비교 가능하게 한다
        t.editNode(id, { text: state.get(id)[0], name: state.get(id)[1] }); assert.strictEqual(JSON.stringify(t.toJSON()), snap);
      }
    }
    assert.ok(rejected > 0, '빽빽한 형제 사이에서 긴 문장은 최소 하나는 거절되어야 한다');
    assert.strictEqual(t.findConflicts().length, 0);
    assert.deepStrictEqual(c, { relayout: 0, repair: 0, bestRes: 0 });
  });

  test('parent edit: h 동일 + collision 없음이면 성공 / h 변화면 거절 (' + mode + ')', () => {
    const t = mk(mode); const [a, b] = grow(t, 2, t.roots[0]); grow(t, 2, a);
    const A = t.nodes.get(a), oldH = A.h, p0 = pos(t), snap = JSON.stringify(t.toJSON());
    // h 변화 → 하위 문장이 함께 움직이므로 새 충돌이 생기면 거절 + 전부 rollback, 생기지 않으면 받아들인다 (그래도 충돌 0)
    const rj = t.editNode(a, { text: LONG });
    if (rj.editConflict) { assert.strictEqual(rj.reason, 'height-changed'); assert.strictEqual(A.h, oldH); assert.strictEqual(pos(t), p0); assert.strictEqual(JSON.stringify(t.toJSON()), snap); }
    else assert.strictEqual(t.findConflicts().length, 0);
    // h 동일(한 줄 → 한 줄, 폭만 다를 수 있음) → 성공, 모든 좌표 동일
    const ok = t.editNode(a, { text: '문장 9' });
    assert.ok(!ok.editConflict, 'reason ' + ok.reason); assert.strictEqual(A.h, oldH); assert.strictEqual(A.text, '문장 9');
    assert.strictEqual(pos(t), p0);
    assert.ok(b);
  });

  test('deleted child 만 남은 parent: h 가 변하는 edit 거절, 전후 모든 node/branch 좌표 동일 (' + mode + ')', () => {
    const t = mk(mode); const [a] = grow(t, 2, t.roots[0]); const kids = grow(t, 2, a);
    for (const k of kids) assert.ok(t.deleteNode(k).ok);
    assert.strictEqual(t.activeChildren(t.nodes.get(a)).length, 0); assert.strictEqual(t.nodes.get(a).children.length, 2);
    const snap = JSON.stringify(t.toJSON()), p0 = pos(t); const A = t.nodes.get(a), oldH = A.h;
    const samples0 = JSON.stringify([...t.nodes.values()].map((n) => n.samples));   // branch 곡선(삭제 흔적 포함)
    const r = t.editNode(a, { text: LONG });
    if (r.editConflict) { assert.strictEqual(r.reason, 'height-changed'); assert.strictEqual(A.h, oldH); assert.strictEqual(pos(t), p0); assert.strictEqual(JSON.stringify(t.toJSON()), snap); }
    else assert.strictEqual(t.findConflicts().length, 0);
    if (r.editConflict) assert.strictEqual(JSON.stringify([...t.nodes.values()].map((n) => n.samples)), samples0, 'branch geometry 불변');
    const ok = t.editNode(a, { text: '문장 9' });                                  // h 동일이면 허용, 흔적 불변
    assert.ok(!ok.editConflict, ok.reason); assert.strictEqual(pos(t), p0);
    assert.strictEqual(JSON.stringify([...t.nodes.values()].map((n) => n.samples)), samples0);
  });

  test('child record 가 0개인 leaf 는 h 변화 edit 허용(collision 없을 때) (' + mode + ')', () => {
    const t = mk(mode); const [a] = grow(t, 1, t.roots[0]);
    const r = t.editNode(a, { text: LONG }); assert.ok(!r.editConflict, r.reason); assert.ok(t.nodes.get(a).h > 25);
    assert.strictEqual(t.findConflicts().length, 0);
  });

  test('draft 취소/실패한 add 는 deleted record 를 남기지 않음 (' + mode + ')', () => {
    const t = mk(mode); let seed = 5; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 80; i++) { const l = live(t); const before = JSON.stringify(t.toJSON()); const n0 = t.nodes.size;
      const r = t.addChild(l[Math.floor(rnd() * l.length)].id, { text: rnd() < 0.5 ? LONG : '문장 ' + i });
      if (r.unresolved) { assert.strictEqual(JSON.stringify(t.toJSON()), before); assert.strictEqual(t.nodes.size, n0); assert.ok(![...t.nodes.values()].some((n) => n.deleted)); } }
    assert.ok(![...t.nodes.values()].some((n) => n.deleted), 'unresolved add 는 삭제 흔적 없음');
  });

  test('deleted node 편집 불가 (' + mode + ')', () => {
    const t = mk(mode); const [a] = grow(t, 2, t.roots[0]); t.deleteNode(a);
    const snap = JSON.stringify(t.toJSON());
    const r = t.editNode(a, { text: '수정' }); assert.strictEqual(r.editConflict, true); assert.strictEqual(r.reason, 'deleted');
    assert.strictEqual(JSON.stringify(t.toJSON()), snap);
  });

  test('랜덤 혼합: add/edit/delete 후 hard 제약 0, edit/delete 는 좌표 불변, relayout 0 (' + mode + ')', () => {
    let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const t = mk(mode); const c = spy(t);
    for (let i = 0; i < 120; i++) {
      const ids = live(t).map((n) => n.id); const op = rnd();
      if (op < 0.15) { const v = ids[Math.floor(rnd() * ids.length)]; const p = pos(t); t.deleteNode(v); assert.strictEqual(pos(t), p); }
      else if (op < 0.3) { const v = ids[Math.floor(rnd() * ids.length)]; const p = xy(t); const r = t.editNode(v, { text: rnd() < 0.5 ? LONG : 'ab' }); if (r.editConflict) assert.strictEqual(xy(t), p); }   // 거절되면 전부 rollback. 받아들여진 수정은 (새 충돌이 없는 한) 하위 문장의 y 가 함께 움직일 수 있다
      else t.addChild(ids[Math.floor(rnd() * ids.length)], { text: rnd() < 0.5 ? LONG : '문장' + i });
      assert.strictEqual(t.findConflicts().length, 0, 'step ' + i);
      assert.strictEqual(t.findStructuralViolations().length, 0);
    }
    assert.strictEqual(c.relayout, 0); assert.strictEqual(c.bestRes, 0);
    assert.ok([...t.nodes.values()].some((n) => n.deleted));
  });
}

test('레거시 solver: 기존 경로(서브트리 하드 삭제) 유지', () => {
  const t = new PlantTree({ solver: 'legacy' }); const a = t.addChild(t.roots[0], { text: 'a' }).node; t.addChild(a.id, { text: 'b' });
  const r = t.deleteNode(a.id); assert.strictEqual(r.removed.length, 2); assert.ok(!t.nodes.has(a.id));
});

test('렌더 정책: text / branch 표시는 독립 설정, collision 과 무관', () => {
  assert.strictEqual(CFG.SHOW_DELETED_TEXT, false); assert.strictEqual(CFG.SHOW_DELETED_BRANCH, false);
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
  assert.ok(/if \(n\.deleted && !CFG\.SHOW_DELETED_BRANCH\) continue;/.test(app), 'branch 가시성은 SHOW_DELETED_BRANCH');
  assert.ok(/if \(n\.deleted(?: \|\| isBlank\(n\))?\) continue;/.test(app), 'deleted node 는 text/hit area 를 렌더하지 않아 클릭/편집 불가');
});

test('app: 편집창 취소는 tree 를 건드리지 않고, "추가 취소" 는 이미 commit/저장된 node 의 soft delete', () => {
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
  assert.ok(/\$\('#ed-cancel'\)\.onclick = \(\) => dlg\.close\(\);/.test(app), 'draft 취소 = 다이얼로그만 닫음 (addChild 호출 없음)');
  assert.ok(/lastAdded\.push\(r\.node\.id\); commit\(r, \[r\.node\.id\](, from)?\)/.test(app), 'lastAdded 는 commit(저장) 된 node 만 담는다');
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
