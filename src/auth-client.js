/*
 * 쓰기 권한 token (client). token 은 이 기기의 localStorage 에만 있다 — source code / URL / 서버 DB / git 어디에도 없다.
 *  - 전시장 작성 컴퓨터: setup.html 에서 participant token 을 한 번 저장한다.  admin 기기: admin token.
 *  - 쓰기 요청(PUT /api/tree, POST /api/save-print, /api/backup, /api/restore)에만 `Authorization: Bearer <token>` 을 붙인다. 읽기(GET)는 token 없이 된다.
 *  - 서버의 판정: 401 = token 없음 / 틀림, 403 = 그 역할에 권한 없음 — 둘 다 '서버 장애(offline)' 가 아니다. fetchRole() 이 GET /api/role 로 역할을 확인한다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeAuth = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = { participant: 'plant-tree-token:participant', admin: 'plant-tree-token:admin' };
  const store = (s) => s || (typeof localStorage !== 'undefined' ? localStorage : null);

  // 'write' = participant 화면의 작성용 역할. fetchRole('write') 가 서버에서 확인한 token 역할을 기억한다 ({ role, token }) — 쓰기 요청은 그 token 을 쓴다.
  // 확인 전에는 participant token, 없으면 admin token. (오래된 participant token 이 localStorage 에 남아 있어도 서버가 거절했다면 admin token 을 쓴다)
  let verified = null;
  function getToken(role, storage) {
    if (role === 'write') {
      if (verified) { const t = getToken(verified.role, storage); if (t && t === verified.token) return t; }
      return getToken('participant', storage) || getToken('admin', storage);
    }
    try { const t = store(storage) && store(storage).getItem(KEY[role]); return t ? String(t) : null; } catch (e) { return null; }
  }
  function setToken(role, token, storage) { try { store(storage).setItem(KEY[role], String(token).trim()); return true; } catch (e) { return false; } }
  function clearToken(role, storage) { try { store(storage).removeItem(KEY[role]); } catch (e) { /* ignore */ } }
  /** 쓰기 요청 header (token 이 없으면 {}) */
  function headers(role, storage) { const t = getToken(role, storage); return t ? { Authorization: 'Bearer ' + t } : {}; }
  /** fetch init 에 Authorization 을 합친 새 init */
  function withAuth(init, role, storage) { return Object.assign({}, init, { headers: Object.assign({}, init && init.headers, headers(role, storage)) }); }

  /**
   * GET /api/role → { state: 'ok' | 'unauthorized' | 'unreachable', role, authRequired }
   *   ok           : 서버가 응답. role = 'viewer' | 'participant' | 'admin' | 'open'(서버에 인증이 꺼져 있음)
   *   unauthorized : token 을 보냈는데 틀림 (401)
   *   unreachable  : 연결 실패 / timeout / 5xx — 이것만 서버 장애로 본다
   */
  async function fetchRole(role, opts) {
    if (role !== 'write') return fetchRoleOnce(role, opts);
    // participant 화면: participant token → (401 이면) admin token → 둘 다 안 되면 viewer. 네트워크 오류(unreachable)는 바로 돌려준다.
    verified = null;
    let last = null;
    for (const r of ['participant', 'admin']) {
      const tok = getToken(r, (opts || {}).storage); if (!tok) continue;
      const info = await fetchRoleOnce(r, opts); last = info;
      if (info.state === 'unreachable') return info;
      if (info.state === 'ok') { verified = { role: r, token: tok }; return info; }
      // 'unauthorized' → 다음 token
    }
    return last || fetchRoleOnce('none', opts);   // token 이 아예 없으면 token 없이 확인 (viewer / open)
  }
  async function fetchRoleOnce(role, opts) {
    const o = opts || {}, fetchFn = o.fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ctl ? setTimeout(() => ctl.abort(), o.timeoutMs || 2500) : null;
      let res; try { res = await fetchFn('/api/role', { cache: 'no-store', signal: ctl ? ctl.signal : undefined, headers: headers(role, o.storage) }); } finally { if (timer) clearTimeout(timer); }
      if (res.status === 401) return { state: 'unauthorized', role: null, authRequired: true };
      if (!res.ok) return { state: 'unreachable', role: null, authRequired: null };
      const j = await res.json();
      return { state: 'ok', role: j.role, authRequired: j.authRequired === true };
    } catch (e) { return { state: 'unreachable', role: null, authRequired: null }; }
  }
  /** 이 역할 정보로 쓸 수 있는가 (needed: 'participant' = participant 또는 admin / 'admin' = admin) */
  function canWrite(info, needed) {
    if (!info || info.state !== 'ok') return false;
    if (!info.authRequired) return true;
    return needed === 'admin' ? info.role === 'admin' : info.role === 'participant' || info.role === 'admin';
  }

  return { KEY, getToken, setToken, clearToken, headers, withAuth, fetchRole, canWrite };
});
