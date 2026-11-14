// 새 Roots DB 초기화: SEED 5개(문장 없음)만 있는 TREE 를 서버에 한 번 저장한다 (baseVersion 0 일 때만 성공 — 이미 있으면 덮어쓰지 않는다).
// 사용: node scripts/init-roots-db.js [서버 URL=http://localhost:8001] [admin token]
const Layout = require('../src/layout.js'), Seeds = require('../src/seeds.js');
const base = (process.argv[2] || 'http://localhost:8001').replace(/\/$/, ''), token = process.argv[3] || process.env.PLANT_TREE_ADMIN_TOKEN;
const tree = new Layout.PlantTree({ nodeMode: 'measured', seeds: Seeds.SEEDS.map((x) => Object.assign({}, x, { anchor: true })) });   // 고정 첫 문장(intro) 없음 — 첫 문장은 관리자가 메인 화면에서 직접 쓴다
(async () => {
  const headers = { 'Content-Type': 'application/json' }; if (token) headers.Authorization = 'Bearer ' + token;
  const cur = await (await fetch(base + '/api/tree')).json();
  if (cur.tree) { console.error('이미 TREE 가 있습니다 (version ' + cur.version + '). 덮어쓰지 않습니다.'); process.exit(1); }
  const r = await fetch(base + '/api/tree', { method: 'PUT', headers, body: JSON.stringify({ baseVersion: 0, tree: tree.toJSON() }) });
  console.log(r.status, await r.text());
  if (!r.ok) process.exit(1);
})();
