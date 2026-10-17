/*
 * TreeRepository: TREE 저장 layer (domain / layout 과 무관; tree.toJSON() 결과(JSON 객체)만 주고받는다).
 *
 *  - 서버(GET/PUT /api/tree, SQLite)가 기준이다. localStorage 는 최초 migration 원본이자 서버가 꺼져 있을 때의 fallback 이다.
 *  - load()  : 서버 tree → (서버에 없으면) localStorage 를 서버로 1회 migration → (서버 실패 시) localStorage.
 *  - save()  : localStorage 에도 항상 쓰고, 서버에는 PUT { baseVersion, tree }. 409(version-conflict) 이면 서버를 덮어쓰지 않고
 *              stale 상태가 되어 resync() 전까지 더 이상 PUT 하지 않는다 (오래된 상태는 절대 서버를 덮어쓰지 않는다).
 *  - 쓰기(PUT)에는 o.getToken() 의 token 을 `Authorization: Bearer` 로 붙인다. 401 → 'unauthorized', 403 → 'forbidden' (서버 장애 'offline' 이 아니고, 409 처럼 stale 이 되지도 않는다).
 *  - URL 은 상대경로('/api/tree') → 개발 컴퓨터 / 전시장 컴퓨터 / 서버가 바뀌어도 frontend 코드는 그대로.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeRepository = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const API = '/api/tree';

  /** @param o { storage, storageKey, serverEnabled?: true, fetchFn?, timeoutMs?: 3000, strictOffline?: false, getToken?: () => string|null }
   *  strictOffline(participant): 서버가 저장을 확인한 TREE 만 localStorage 에 쓴다 (localStorage = 마지막 정상 TREE cache). 서버 불가 시 save() 는 'offline' 이고 아무것도 쓰지 않는다. */
  function createRepository(o) {
    const getToken = o.getToken || (() => null), storage = o.storage, key = o.storageKey, enabled = o.serverEnabled !== false, strict = o.strictOffline === true;
    const fetchFn = o.fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null), timeoutMs = o.timeoutMs || 3000;
    let version = null;   // 서버 version (null = 서버와 동기화되지 않음 → localStorage 만 쓴다)
    let stale = false;    // 409 를 받은 뒤 resync() 전까지 true
    let chain = Promise.resolve(), pending = 0;   // pending: 진행 중인 save 수

    const readLocal = () => { try { const raw = storage && storage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; } };
    const writeLocal = (tree) => { try { if (storage) storage.setItem(key, JSON.stringify(tree)); } catch (e) { /* ignore */ } };

    async function request(method, body, ms) {
      if (!fetchFn) throw new Error('no fetch');
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ctl ? setTimeout(() => ctl.abort(), ms || timeoutMs) : null;
      try {
        const res = await fetchFn(API, { method, cache: 'no-store', signal: ctl ? ctl.signal : undefined, headers: body ? Object.assign({ 'Content-Type': 'application/json' }, getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) : undefined, body: body ? JSON.stringify(body) : undefined });
        let json = null;
        try { json = await res.json(); } catch (e) { /* non-json */ }
        return { status: res.status, ok: res.ok, json };
      } finally { if (timer) clearTimeout(timer); }
    }
    const put = (tree) => request('PUT', { baseVersion: version, tree });

    /** → { tree: json|null, source: 'server'|'migrated'|'local'|'none' } */
    async function load() {
      if (!enabled) { const t = readLocal(); return { tree: t, source: t ? 'local' : 'none' }; }
      let got;
      try { got = await request('GET'); } catch (e) { got = null; }
      if (!got || !got.ok || !got.json || got.json.ok !== true) { version = null; const t = readLocal(); return { tree: t, source: t ? 'local' : 'none' }; }   // 서버 사용 불가 → fallback
      version = got.json.version; stale = false;
      if (got.json.tree) { writeLocal(got.json.tree); return { tree: got.json.tree, source: 'server' }; }
      const local = readLocal();
      if (!local) return { tree: null, source: 'none' };
      try {                                                   // 서버가 비어 있고 localStorage 에 TREE 가 있으면 최초 1회 migration (localStorage 는 지우지 않는다)
        const r = await put(local);
        if (r.ok && r.json && r.json.ok) { version = r.json.version; return { tree: local, source: 'migrated' }; }
        if (r.status === 409) { const latest = await resync(); if (latest) return { tree: latest, source: 'server' }; }
        if (r.status === 401 || r.status === 403) return { tree: local, source: 'local' };   // 서버는 살아 있다 (version 유지) — 쓰기 권한만 없다: 읽기 전용으로 local cache 를 보여 준다
      } catch (e) { /* fallthrough */ }
      version = null;
      return { tree: local, source: 'local' };
    }

    /** 서버 최신 TREE 를 다시 읽는다 (stale 해제 + localStorage 갱신). 실패하면 null. */
    async function resync() {
      try {
        const r = await request('GET');
        if (!r.ok || !r.json || r.json.ok !== true) return null;
        version = r.json.version; stale = false;
        if (r.json.tree) writeLocal(r.json.tree);
        return r.json.tree;
      } catch (e) { return null; }
    }

    /** 서버 연결 확인 (GET /api/tree). 연결 실패 / timeout / 5xx / 비정상 응답이면 online:false. TREE 상태는 바꾸지 않는다. → { online, version } */
    async function check(ms) {
      if (!enabled) return { online: false, version: null };
      try {
        const r = await request('GET', null, ms);
        return r.ok && r.json && r.json.ok === true ? { online: true, version: r.json.version } : { online: false, version: null };
      } catch (e) { return { online: false, version: null }; }
    }

    /** 저장. 절대 throw 하지 않는다. → 'saved' | 'conflict' | 'unauthorized'(401) | 'forbidden'(403) | 'invalid'(422) | 'rejected'(422 content-rejected) | 'offline' | 'local' (서버 미사용) */
    function save(tree) {
      if (!enabled) { writeLocal(tree); return Promise.resolve('local'); }
      if (strict) { if (version === null) return Promise.resolve('offline'); } else { writeLocal(tree); if (version === null) return Promise.resolve('local'); }
      const run = async () => {
        if (stale) return 'conflict';
        try {
          const r = await put(tree);
          if (r.ok && r.json && r.json.ok) { version = r.json.version; if (strict) writeLocal(tree); return 'saved'; }
          if (r.status === 409) { stale = true; return 'conflict'; }
          if (r.status === 401) return 'unauthorized';
          if (r.status === 403) return 'forbidden';
          if (r.status === 422) return r.json && r.json.error === 'content-rejected' ? 'rejected' : 'invalid';   // 'rejected' = 표현 필터(content-rejected), 'invalid' = 길이 등 그 밖의 검증 오류
          // 둘 다 입력 검증 오류 (예: 120자 초과 / 금칙 표현) — 서버 장애('offline')도 충돌도 아니다
          return 'offline';
        } catch (e) { return 'offline'; }
      };
      pending++;
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      p.then(() => { pending--; }, () => { pending--; });
      return p;
    }

    return { load, save, resync, check, readLocal, get version() { return version; }, get stale() { return stale; }, get busy() { return pending > 0; } };
  }

  return { createRepository };
});
