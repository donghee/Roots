// Roots 사전 문장 일괄 입력: scripts/roots-sentences.txt (빈 줄로 SEED 구분, 첫 줄 = SEED 이름) → 잠긴 admin 문장으로 서버 TREE 에 저장.
// 1) 서버 TREE 백업(POST /api/backup → backups/roots)  2) 헤드리스 Chrome 으로 실제 폰트 측정 배치(scripts/roots-layout.html)  3) PUT /api/tree (version 충돌 시 아무것도 바꾸지 않음)
// 기존 문장은 그대로 두고, 이미 있는 문장과 같은 텍스트는 건너뛴다. 사용: node scripts/import-roots-sentences.js [--dry] [서버 URL=http://localhost:8001]
// 토큰: 환경변수 PLANT_TREE_ADMIN_TOKEN 또는 .roots.env (출력하지 않는다). 이 서버가 --db data/roots.db 로 떠 있어야 한다 (운영 DB 는 다른 포트/파일).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const dry = process.argv.includes('--dry'), base = (process.argv.slice(2).find((a) => a.startsWith('http')) || 'http://localhost:8001').replace(/\/$/, '');
let token = process.env.PLANT_TREE_ADMIN_TOKEN;
if (!token) { try { const m = fs.readFileSync(path.join(__dirname, '..', '.roots.env'), 'utf8').match(/PLANT_TREE_ADMIN_TOKEN='?([^'\n]*)'?/); token = m && m[1]; } catch (e) {} }
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
(async () => {
  const cur = await (await fetch(base + '/api/tree')).json();
  const live = (cur.tree ? cur.tree.nodes : []).filter((n) => n.parentId && !n.deleted);
  console.log('현재 서버 version', cur.version, '· 활성 문장', live.length, '· 잠김', live.filter((n) => n.locked).length);
  if (live.length) console.log('※ 기존 문장이 있습니다 (보존됩니다):', live.map((n) => n.text).slice(0, 10));
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--virtual-time-budget=300000', '--dump-dom', base + '/scripts/roots-layout.html'], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  const txt = m && m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  if (!txt || !txt.startsWith('RESULT:')) { console.error('배치 실패:', (txt || dom).slice(0, 800)); process.exit(1); }
  const { report, tree } = JSON.parse(txt.slice(7, -4));
  console.log('배치:', JSON.stringify({ added: report.added, stones: report.stones, stoneOverlaps: report.stoneOverlaps, skippedDuplicates: report.skipped.length, conflicts: report.conflicts, structural: report.structural, fontOk: report.fontOk, parentFallbacks: report.unresolved, bounds: report.bounds }));
  if (report.conflicts || report.structural || !report.fontOk) { console.error('충돌/구조 위반/폰트 미적용 — 저장하지 않습니다.'); process.exit(1); }
  if (dry) { console.log('--dry: 저장하지 않았습니다.'); return; }
  const b = await fetch(base + '/api/backup', { method: 'POST', headers: H, body: '{}' }); const bj = await b.json();
  if (!b.ok) { console.error('백업 실패', b.status, bj); process.exit(1); }
  console.log('백업:', bj.file);
  const r = await fetch(base + '/api/tree', { method: 'PUT', headers: H, body: JSON.stringify({ baseVersion: report.baseVersion, tree }) });
  console.log('저장:', r.status, (await r.text()).slice(0, 300));
  if (!r.ok) process.exit(1);
})();
