/*
 * 식물(SEED) drawer 설명 client: 서버 GET / PUT /api/seed-descriptions. 설명은 TREE 와 별개의 metadata 이고 seedId 별 plain text 이다.
 *  - 읽기: 누구나 (viewer / participant / admin 모두 같은 값).  쓰기: admin token 만 (서버가 다시 확인한다).
 *  - DOM 의존 없음 (fetchFn 주입 가능).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeSeedDescriptions = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const API = '/api/seed-descriptions';
  const f = (fetchFn) => fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);

  /** → { seedId: description } (실패하면 throw) */
  async function load(fetchFn) {
    const res = await f(fetchFn)(API, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return j && j.descriptions && typeof j.descriptions === 'object' ? j.descriptions : {};
  }

  /** seedId 한 개만 저장 (admin token). → { ok, status } — 401 token 없음 / 틀림, 403 권한 없음 */
  async function save(seedId, description, { token, fetchFn } = {}) {
    const res = await f(fetchFn)(API + '/' + encodeURIComponent(seedId), {
      method: 'PUT', cache: 'no-store',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: JSON.stringify({ description }),
    });
    return { ok: res.ok, status: res.status };
  }

  return { load, save, API };
});
