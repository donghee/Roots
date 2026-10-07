// node test/bench.node.js  — fixed vs measured 비교 (근사 폭 측정, DOM 불필요)
const { PlantTree } = require('../src/layout.js');
const { runAll, table } = require('./bench-core.js');
const rows = runAll(PlantTree, {});
console.log(table(rows));
console.log('\nstrategy mix:');
for (const r of rows) console.log(r.scenario.padEnd(22), r.mode.padEnd(9), JSON.stringify(r.strat));
