/*
 * 관리자 화면 게이트. admin role 이 서버에서 확인되기 전에는 관리자 UI / 데이터 / Layout Lab 을 전혀 만들지 않는다 (CSS 로 숨기는 방식이 아니다).
 *   확인 순서: GET /api/role (admin token) → admin 이면 template 을 mount → 그 뒤에야 관리 코드(admin.js …)를 불러온다 (그 코드가 TREE / 출력 기록을 fetch 한다).
 *   token 없음 / participant token / 틀린 token → "관리자 권한이 필요합니다." 만 표시. 서버에 연결할 수 없으면 (이건 권한 문제가 아니다) 안내하고 5초마다 다시 확인한다.
 *   서버 인증이 꺼져 있으면(개발용, token 미설정) 통과한다.
 */
(function () {
  'use strict';
  const Auth = window.PlantTreeAuth, gate = document.getElementById('gate');
  const SCRIPTS = ['src/config.js', 'src/repair.js', 'src/forest.js', 'src/layout.js', 'src/seeds.js', 'src/floating-seeds.js', 'src/relayout.js', 'src/tree-repository.js', 'src/seed-descriptions.js', 'src/admin-data.js', 'src/admin.js'];
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load failed: ' + src)); document.body.appendChild(s); });

  function say(text, withLink) {
    gate.textContent = '';
    const p = document.createElement('p'); p.textContent = text; gate.appendChild(p);
    if (withLink) { const a = document.createElement('a'); a.href = 'setup.html'; a.textContent = '권한 설정'; gate.appendChild(a); }
  }
  async function mount() {
    const tpl = document.getElementById('admin-template'), app = document.getElementById('admin-app');
    app.appendChild(tpl.content.cloneNode(true)); gate.remove(); app.hidden = false;
    for (const src of SCRIPTS) await loadScript(src);   // 순서대로: admin.js 는 마지막 (DOM 이 있는 뒤에 실행된다)
  }
  async function check() {
    const info = await Auth.fetchRole('admin');
    if (info.state === 'unreachable') { say('서버에 연결할 수 없습니다. 다시 확인하는 중…'); setTimeout(check, 5000); return; }
    if (Auth.canWrite(info, 'admin')) { mount().catch((e) => say('관리자 화면을 불러오지 못했습니다.')); return; }
    say('관리자 권한이 필요합니다.', true);   // viewer / participant / 틀린 token 모두 같은 화면 (이유를 구분해 알려 주지 않는다)
  }
  say('');
  check();
})();
