// node test/repair-bench.node.js [--quick] [--mode=fixed|measured] [--config='{"REPAIR":{...}}']
// 새 solver(repair) vs legacy: 일반 24 seeds × 60 insertion, 문제 상태 재시험, 같은 입력 비교. (근사 폭 측정)
const { PlantTree } = require('../src/layout.js');
const RB = require('./repair-bench-core.js');
const args = process.argv.slice(2), has = (k) => args.some((a) => a === '--' + k);
const val = (k) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const config = val('config') ? JSON.parse(val('config')) : undefined;
const modes = val('mode') ? [val('mode')] : ['fixed', 'measured'];
const seeds = has('quick') ? 6 : 24;

for (const mode of modes) {
  console.log('\n################ mode =', mode, '################');
  const states = [];
  const t0 = Date.now();
  const legacy = RB.runGeneral(PlantTree, { mode, solver: 'legacy', seeds, capture: states });
  console.log(`(legacy general run + problem-state capture: ${((Date.now() - t0) / 1000).toFixed(1)}s, ${states.length} problem states)`);
  const unresolvedStates = [];
  const repair = RB.runGeneral(PlantTree, { mode, solver: 'repair', seeds, config, captureUnresolved: unresolvedStates });
  console.log('\n== [1] general: ' + seeds + ' seeds × 60 insertions (each solver evolves its own tree)');
  console.log(RB.fmtRow('repair', RB.summarize(repair)));
  console.log(RB.fmtRow('legacy', RB.summarize(legacy)));

  const pr = RB.runProblemStates(PlantTree, states, { mode, solver: 'repair', config });
  const pl = RB.runProblemStates(PlantTree, states, { mode, solver: 'legacy', config });
  console.log('\n== [2] problem states (legacy fell to slab/far/relayout): same S0 + same new sentence, both solvers');
  console.log(RB.fmtRow('repair', RB.summarize(pr)));
  console.log(RB.fmtRow('legacy', RB.summarize(pl)));
  const both = pr.map((r, i) => [r, pl[i]]).filter(([r]) => r.resolved);
  const better = both.filter(([r, l]) => Math.round(r.maxDisp) < Math.round(l.maxDisp)).length, worse = both.filter(([r, l]) => Math.round(r.maxDisp) > Math.round(l.maxDisp)).length;
  console.log(`  head-to-head existing max-disp (resolved only, ${both.length}): repair smaller ${better}, larger ${worse}, equal ${both.length - better - worse}`);
  const byL = {}; for (let i = 0; i < pr.length; i++) { const k = pl[i].strategy.split(':')[0]; (byL[k] = byL[k] || []).push([pr[i], pl[i]]); }
  for (const [k, xs] of Object.entries(byL)) { const ok = xs.filter(([r]) => r.resolved); console.log(`  legacy ${k.padEnd(12)} n=${xs.length}: repair resolved ${ok.length}, median max-disp ${RB.pct(ok.map(([r]) => r.maxDisp), 0.5).toFixed(0)} vs legacy ${RB.pct(xs.map(([, l]) => l.maxDisp), 0.5).toFixed(0)}`); }
  const unres = pr.map((r, i) => [r, states[i]]).filter(([r]) => !r.resolved);
  console.log(`  unresolved problem states: ${unres.length}`);
  if (val('dump')) require('fs').writeFileSync(val('dump') + '.' + mode + '.json', JSON.stringify({ problem: unres.map(([, st]) => st), general: unresolvedStates }));
}
