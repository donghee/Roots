#!/usr/bin/env python3
"""
plant-tree-design 로컬 서버 (표준 라이브러리만 사용).

  python3 server.py [--port 8000] [--host 127.0.0.1] [--exports-dir exports/prints]

 - 기존 `python3 -m http.server 8000` 처럼 프로젝트 폴더를 정적으로 serving 한다 (http://localhost:8000/).
 - POST /api/save-print : 출력 기록(PNG + 같은 basename 의 JSON)을 exports/prints/ 에 한 쌍으로 저장한다.
     요청 JSON : { "png": "<base64 PNG>", "metadata": { ..., "seedId": "seed-ragweed", ... } }
     응답 JSON : { "ok": true, "base": "2026-10-08_143012_ragweed", "png": "...png", "json": "...json" }
 - 파일명: YYYY-MM-DD_HHmmss_<seed 영문 slug>.png / .json. 같은 이름이 있으면 _2, _3 … 을 붙인다 (덮어쓰지 않는다).
 - 자동 출력(선택): `--printer <CUPS printer name>` 을 주면, POST /api/save-print 에 "print": true 가 있을 때 archive(PNG+JSON) 저장에 성공한 뒤
     같은 PNG 를 `lp -d <printer> <png>` (subprocess, shell 없음) 로 1장 출력한다. 응답에 "print": { "status": "printed" | "failed" | "disabled", ... } 를 덧붙인다.
     요청에 "printPng"(base64 PNG)가 있으면 archive 대신 그 raster 를 출력한다 (archive 와 프린터용 raster 분리용). --printer 가 없으면 출력 기능은 꺼져 있다 (archive 만 저장).
     프린터 이름은 runtime 설정이다 (코드 / DB 에 저장하지 않는다). 컴퓨터를 바꾸면 `lpstat -a` 로 이름을 확인해 --printer 값만 바꾼다.
 - GET /api/prints : (관리자용, read-only) exports/prints/ 의 JSON metadata 목록 { "ok": true, "prints": [ {...metadata, "files": {...}}, ... ] } (최신순)
 - GET /api/prints/<name>.png|.json : exports/prints/ 안의 파일 한 개 (파일명 화이트리스트 + 경로 이탈 방지)
 - GET /api/tree : 서버 TREE 상태 { "ok": true, "version": N, "updatedAt": "...", "tree": {...} }  (아직 없으면 version 0, tree null)
 - PUT /api/tree : { "baseVersion": N, "tree": {...} } → 서버 version 이 N 일 때만 저장하고 version+1 (아니면 409 { ok:false, reason:"version-conflict", currentVersion }; 서버 데이터는 그대로)
     저장소: SQLite (data/plant-tree.db, 표준 sqlite3). 테이블 tree_state(id=1 한 행: version, updated_at, data=tree JSON 문자열)
 - POST /api/backup : (관리자용) 현재 서버 TREE 를 backups/tree/tree-backup-YYYY-MM-DD_HHMMSS.json 으로 저장하고 { ok, file, backup } 반환. TREE 가 아직 없으면 400.
     backup JSON : { "backupVersion": 1, "createdAt", "treeVersion", "treeUpdatedAt", "tree" }
 - POST /api/restore : { "backup": {...} } → 검증 통과 시, 한 트랜잭션 안에서 (1) 현재 상태를 pre-restore-<stamp>.json 으로 자동 백업 (2) tree 를 교체하고 version 을 current+1 로 올린다
     (과거 version 으로 되돌리지 않는다 → participant 의 409 보호 / 폴링 갱신이 그대로 동작). 검증/백업/DB 저장 중 하나라도 실패하면 아무것도 바꾸지 않는다. exports/prints 는 건드리지 않는다.
 - 쓰기 권한 (token 기반 역할; Host allow-list 와는 별개 — 둘 다 통과해야 쓸 수 있다):
     --participant-token / --admin-token (또는 환경변수 PLANT_TREE_PARTICIPANT_TOKEN / PLANT_TREE_ADMIN_TOKEN; CLI 가 우선). token 은 코드 / DB / git 에 저장하지 않고 log 에도 쓰지 않는다.
     쓰기 요청은 `Authorization: Bearer <token>` 으로 역할을 판정한다.  viewer(token 없음) = GET 만.  participant = 새 child 문장 1개 추가(PUT /api/tree, 서버가 diff 검증)와 POST /api/save-print.
     admin = 전체 쓰기 (PUT /api/tree 전체 / POST /api/backup / POST /api/restore / POST /api/save-print).  token 이 하나도 설정되지 않으면 인증 없이 기존처럼 동작한다 (개발용; 시작 시 경고).
     401 = token 없음 / 틀림,  403 = 유효한 token 이지만 그 역할에 권한 없음 (또는 participant 가 허용되지 않은 변경),  409 = version conflict.
 - 읽기 정책: GET /api/tree 와 /api/role 은 token 없이 공개.  GET /api/prints* (출력 기록 PNG / JSON: 참여자 문장과 이름)는 admin 전용 (viewer 401, participant 403).
     프로젝트 폴더를 정적 serving 하지만 data/ (SQLite) · exports/ · backups/ · .git/ 은 정적으로 내보내지 않는다 (404) — 읽으려면 위 API 를 거쳐야 한다.
 - GET /api/seed-descriptions : 식물(SEED) drawer 설명 { ok, descriptions: { seedId: text } } (누구나 읽기).  PUT /api/seed-descriptions/<seedId> { description } : admin 전용 (식물 하나만 덮어쓴다). SQLite 테이블 seed_descriptions — TREE 와 별개.
 - GET /api/role : (읽기 전용) 현재 요청의 역할 { ok, role: "viewer"|"participant"|"admin"|"open", authRequired }. 틀린 token 이면 401. client 가 '권한 없음' 과 '서버 장애' 를 구분하는 데 쓴다.
 - 쓰기 endpoint 가 있으므로 기본으로 127.0.0.1 에만 bind 한다.
 - 쓰기 요청(PUT/POST)은 Host header 의 hostname 이 허용 목록에 있어야 한다 (DNS rebinding 방지). 기본 허용: localhost / 127.0.0.1 / ::1.
     LAN 에 공개할 때는 서버 컴퓨터의 LAN 주소를 명시한다 (여러 번 지정 가능, port 는 쓰지 않는다):
       python3 server.py --host 0.0.0.0 --allowed-host 172.30.1.97
"""
import argparse
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.parse import unquote
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from content_filter import check_content   # participant 입력 욕설 · 비하 · 혐오 표현 필터 (규칙은 src/content-filter.js 와 공유)

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(ROOT, "data", "plant-tree.db")   # 프로젝트 폴더 기준 상대 위치 (컴퓨터/경로에 의존하지 않는다)
MAX_BODY = 25 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def slug_of(metadata):
    """seedId('seed-ragweed') → 'ragweed'. ASCII 영문/숫자/- 만 남긴다."""
    raw = str(metadata.get("seedId") or "print")
    raw = re.sub(r"^seed-", "", raw.lower())
    raw = re.sub(r"[^a-z0-9]+", "-", raw).strip("-")
    return raw or "print"


def save_pair(exports_dir, png_bytes, metadata, now=None):
    """PNG + JSON 을 한 쌍으로 저장한다. 이름 충돌 시 접미사를 붙이고, 한쪽이 실패하면 둘 다 지운다. → (base, png_name, json_name)"""
    os.makedirs(exports_dir, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d_%H%M%S", now or time.localtime())
    stem = "%s_%s" % (stamp, slug_of(metadata))
    n = 1
    while True:
        base = stem if n == 1 else "%s_%d" % (stem, n)
        png_name, json_name = base + ".png", base + ".json"
        png_path, json_path = os.path.join(exports_dir, png_name), os.path.join(exports_dir, json_name)
        record = dict(metadata)
        record["files"] = {"png": png_name, "json": json_name}
        tmp_png, tmp_json = png_path + ".tmp", json_path + ".tmp"
        try:
            with open(tmp_png, "wb") as f:
                f.write(png_bytes)
            with open(tmp_json, "w", encoding="utf-8") as f:
                json.dump(record, f, ensure_ascii=False, indent=2)
                f.write("\n")
            try:
                os.link(tmp_json, json_path)       # 이미 있으면 FileExistsError (원자적 예약)
            except FileExistsError:
                n += 1
                continue
            try:
                if os.path.exists(png_path):       # json 은 없는데 png 만 있는 이름도 건너뛴다
                    raise FileExistsError(png_path)
                os.replace(tmp_png, png_path)
            except BaseException:
                os.unlink(json_path)
                raise
            return base, png_name, json_name
        except FileExistsError:
            n += 1
            continue
        finally:
            for p in (tmp_png, tmp_json):
                try:
                    os.unlink(p)
                except FileNotFoundError:
                    pass


# ── TREE 상태 (SQLite, 전체 JSON snapshot 한 행) ────────────────────────────
def db_connect(db_path):
    conn = sqlite3.connect(db_path, timeout=10, isolation_level=None)   # autocommit; 트랜잭션은 직접 BEGIN IMMEDIATE
    try:
        conn.execute("PRAGMA journal_mode=WAL")
    except sqlite3.DatabaseError:
        pass
    return conn


def init_db(db_path):
    """DB 파일과 폴더를 (없으면) 만든다."""
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = db_connect(db_path)
    try:
        conn.execute("CREATE TABLE IF NOT EXISTS tree_state ("
                     "id INTEGER PRIMARY KEY CHECK (id = 1), "
                     "version INTEGER NOT NULL, "
                     "updated_at TEXT NOT NULL, "
                     "data TEXT NOT NULL)")
        conn.execute("CREATE TABLE IF NOT EXISTS seed_descriptions ("     # 식물(SEED) drawer 설명: TREE 와 별개의 metadata (seed_id 별 한 행)
                     "seed_id TEXT PRIMARY KEY, "
                     "description TEXT NOT NULL, "
                     "updated_at TEXT NOT NULL)")
    finally:
        conn.close()


SEED_ID_RE = re.compile(r"^seed-[a-z0-9-]{1,40}$")
MAX_DESCRIPTION_LEN = 5000


def get_descriptions(db_path):
    """→ { seed_id: description } (설명이 저장된 식물만)"""
    conn = db_connect(db_path)
    try:
        return {r[0]: r[1] for r in conn.execute("SELECT seed_id, description FROM seed_descriptions")}
    finally:
        conn.close()


def put_description(db_path, seed_id, description):
    """seed_id 한 개의 설명만 덮어쓴다 (다른 식물은 건드리지 않는다). plain text 로 저장하고 '' 도 허용(= 설명 없음). → updated_at"""
    updated_at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    conn = db_connect(db_path)
    try:
        conn.execute("INSERT INTO seed_descriptions (seed_id, description, updated_at) VALUES (?, ?, ?) "
                     "ON CONFLICT(seed_id) DO UPDATE SET description = excluded.description, updated_at = excluded.updated_at",
                     (seed_id, description, updated_at))
    finally:
        conn.close()
    return updated_at


def get_tree_state(db_path):
    """→ { version, updatedAt, tree } (없으면 version 0 / tree None)"""
    conn = db_connect(db_path)
    try:
        row = conn.execute("SELECT version, updated_at, data FROM tree_state WHERE id = 1").fetchone()
    finally:
        conn.close()
    if not row:
        return {"version": 0, "updatedAt": None, "tree": None}
    return {"version": row[0], "updatedAt": row[1], "tree": json.loads(row[2])}


def put_tree_state(db_path, base_version, tree, validator=None):
    """base_version 이 현재 version 과 같을 때만 저장한다 (BEGIN IMMEDIATE 로 check-and-set 이 원자적).
    validator(oldTreeOrNone, newTree) → 거절 사유(str) | None.  version 이 맞은 뒤 같은 transaction 안에서 실행되므로 검증한 상태 = 덮어쓰는 상태다 (stale 이면 검증 전에 409).
    → ("ok", newVersion, updatedAt) | ("conflict", currentVersion, None) | ("forbidden", reason, None)"""
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    data = json.dumps(tree, ensure_ascii=False)
    conn = db_connect(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            row = conn.execute("SELECT version, data FROM tree_state WHERE id = 1").fetchone()
            current = row[0] if row else 0
            if current != base_version:
                conn.execute("ROLLBACK")
                return "conflict", current, None
            if validator:
                reason = validator(json.loads(row[1]) if row else None, tree)
                if reason:
                    conn.execute("ROLLBACK")
                    return "forbidden", reason, None
            if row:
                conn.execute("UPDATE tree_state SET version = ?, updated_at = ?, data = ? WHERE id = 1", (current + 1, now, data))
            else:
                conn.execute("INSERT INTO tree_state (id, version, updated_at, data) VALUES (1, 1, ?, ?)", (now, data))
            conn.execute("COMMIT")
        except BaseException:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            raise
        return "ok", current + 1, now
    finally:
        conn.close()


# ── 쓰기 권한: token → 역할, participant 변경 검증 ─────────────────────────
TOKEN_ENV = {"participant": "PLANT_TREE_PARTICIPANT_TOKEN", "admin": "PLANT_TREE_ADMIN_TOKEN"}
MIN_TOKEN_LEN = 8
MAX_SENTENCE_LEN, MAX_NAME_LEN = 2000, 200
MAX_PARTICIPANT_SENTENCE_LEN = 120   # participant 가 새로 쓰는 문장만 (admin 은 MAX_SENTENCE_LEN). 글자 수 = Unicode code point
REASON_TEXT_TOO_LONG = "sentence text too long"
REASON_CONTENT_REJECTED = "content-rejected"   # participant 새 문장 / displayName 이 내용 필터에 걸림 (422). admin 에는 적용하지 않는다


class Auth:
    """Bearer token → 역할. token 은 sha256 digest 로만 들고 있고 (compare_digest 로 비교), 어디에도 출력하지 않는다. token 이 하나도 없으면 enabled=False (개발용: 인증 없음)."""

    def __init__(self, participant=None, admin=None):
        self._digest = {r: hashlib.sha256(t.encode("utf-8")).digest() for r, t in (("participant", participant), ("admin", admin)) if t}

    @property
    def enabled(self):
        return bool(self._digest)

    def configured(self):
        return sorted(self._digest)

    def role_of(self, header):
        """Authorization header → "admin" | "participant" | None (header 없음 / 형식 오류 / 틀린 token)"""
        h = (header or "").strip()
        if not h[:7].lower() == "bearer ":
            return None
        given = hashlib.sha256(h[7:].strip().encode("utf-8")).digest()
        found = None
        for role, digest in self._digest.items():      # 모두 비교한다 (조기 종료 없음)
            if hmac.compare_digest(given, digest):
                found = role
        return found


def make_auth(participant, admin):
    """CLI 값 → 환경변수 순으로 token 을 정하고 검증한다. 잘못되면 ValueError."""
    p = participant if participant is not None else os.environ.get(TOKEN_ENV["participant"])
    a = admin if admin is not None else os.environ.get(TOKEN_ENV["admin"])
    p, a = (p or None), (a or None)
    for name, t in (("participant", p), ("admin", a)):
        if t is not None and len(t) < MIN_TOKEN_LEN:
            raise ValueError("%s token must be at least %d characters" % (name, MIN_TOKEN_LEN))
    if p is not None and p == a:
        raise ValueError("participant and admin tokens must be different")
    return Auth(p, a)


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def _is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float("inf"), float("-inf"))


NODE_DOMAIN_FIELDS = ("id", "parentId", "text", "name", "seq", "deleted")     # 의미 데이터: participant 는 기존 node 의 이 값을 바꿀 수 없다
NODE_LAYOUT_FIELDS = ("dx", "level")                                          # layout 데이터: solver / reflow 때문에 기존 node 도 바뀔 수 있다 (유한한 숫자만)
NODE_KNOWN_FIELDS = NODE_DOMAIN_FIELDS + NODE_LAYOUT_FIELDS


INTRO_PREFIX = "intro-"    # SEED 의 첫 문장 node id 규칙 (src/seeds.js introId)


def _is_intro(n, roots):
    """SEED 첫 문장 node: id 가 intro- 로 시작하는 root 의 child. (participant 가 새 문장으로 쓸 수 없다)"""
    return isinstance(n.get("id"), str) and n["id"].startswith(INTRO_PREFIX) and n.get("parentId") in roots


def validate_new_sentence_content(old, new):
    """participant 이외(admin token / 인증 꺼짐) 의 PUT 용. 메인 화면에서 쓰는 새 문장 = 참여자 입력이므로, 이 PUT 이 새로 만든 문장(= 기존 TREE 에 없던 non-root / non-intro node)의 text / name 만 표현 필터를 본다.
    기존 문장의 수정 / 삭제 (admin.html 관리 기능) 는 새 node 가 없으므로 대상이 아니다 → 권한(role)이 아니라 '요청 종류(새 문장 생성 vs 관리 편집)' 기준. → 거절 사유(str) | None"""
    if not (isinstance(new, dict) and isinstance(new.get("nodes"), list) and isinstance(new.get("roots"), list)):
        return None
    old_ids = {n.get("id") for n in (old or {}).get("nodes", []) if isinstance(n, dict)}
    for n in new["nodes"]:
        if not isinstance(n, dict) or n.get("id") in old_ids or n.get("parentId") is None or _is_intro(n, new["roots"]) or bool(n.get("deleted")):
            continue
        text, name = n.get("text"), n.get("name")
        if (isinstance(text, str) and not check_content(text)["ok"]) or (isinstance(name, str) and not check_content(name)["ok"]):
            return REASON_CONTENT_REJECTED
    return None


def validate_participant_change(old, new):
    """participant 가 PUT 한 TREE 가 '새 child 문장 1개 추가' 인지 검증한다. → 거절 사유(str) | None (허용)
    허용: 기존 node 전부 유지 (domain 필드 동일), layout(dx / level)만 변경 가능, 새 node 정확히 1개 (기존 살아 있는 node 또는 SEED 의 child).
    old 가 None (서버가 아직 비어 있음) 이면 SEED(root)들 + 새 문장 1개로 시작하는 경우만."""
    nodes, roots = new.get("nodes"), new.get("roots")
    if not (isinstance(nodes, list) and isinstance(roots, list)) or not all(isinstance(n, dict) and isinstance(n.get("id"), str) for n in nodes):
        return "malformed tree"
    ids = [n["id"] for n in nodes]
    if len(set(ids)) != len(ids):
        return "duplicate node id"
    top_keys = {k: v for k, v in new.items() if k not in ("nodes", "roots", "nextId", "nextSeq")}
    old_nodes = {n["id"]: n for n in old["nodes"]} if old else {}
    if old:
        if old.get("roots") != roots:
            return "roots changed"
        if {k: v for k, v in old.items() if k not in ("nodes", "roots", "nextId", "nextSeq")} != top_keys:
            return "tree metadata changed"
        for k in ("nextId", "nextSeq"):
            if k in old and not (_is_int(new.get(k)) and new[k] >= old[k]):
                return "%s must not decrease" % k
    for n in nodes:
        for k in NODE_LAYOUT_FIELDS:
            if k in n and not _is_num(n[k]):
                return "layout value must be a finite number"
    removed = [i for i in old_nodes if i not in set(ids)]
    if removed:
        return "existing node removed"
    added = [n for n in nodes if n["id"] not in old_nodes]
    for n in nodes:
        o = old_nodes.get(n["id"])
        if o is None:
            continue
        for k in NODE_DOMAIN_FIELDS:
            a, b = o.get(k), n.get(k)
            if k == "deleted":
                a, b = bool(a), bool(b)
            if a != b:
                return "existing node %s changed" % k
        extra = {k for k in set(o) | set(n) if k not in NODE_KNOWN_FIELDS}
        if any(o.get(k) != n.get(k) for k in extra):
            return "existing node has changed fields"
    if old is None:
        seeds = [n for n in added if n.get("parentId") is None]
        if sorted(n["id"] for n in seeds) != sorted(roots):
            return "initial tree must consist of its roots plus one sentence"
        intros = [n for n in added if _is_intro(n, roots)]
        if any(bool(i.get("deleted")) or not isinstance(i.get("text", ""), str) or len(i.get("text", "")) > MAX_SENTENCE_LEN for i in intros):
            return "invalid intro sentence"
        added = [n for n in added if n.get("parentId") is not None and not _is_intro(n, roots)]   # 초기 TREE = root + 각 SEED 의 첫 문장(intro) + 새 문장 1개
    if len(added) != 1:
        return "exactly one new sentence is allowed (got %d)" % len(added)
    n = added[0]
    if set(n) - set(NODE_KNOWN_FIELDS):
        return "new node has unexpected fields"
    if n.get("parentId") is None or n["parentId"] not in ({i for i in ids} if old is None else old_nodes):
        return "new sentence must be a child of an existing node"
    parent = old_nodes.get(n["parentId"]) if old else next((x for x in nodes if x["id"] == n["parentId"]), None)
    if old and bool(parent.get("deleted")):
        return "parent is deleted"
    if old is None and parent.get("parentId") is not None and not _is_intro(parent, roots):
        return "initial sentence must be a child of a root or an intro sentence"
    if bool(n.get("deleted")):
        return "new sentence must not be deleted"
    if not (isinstance(n.get("text"), str) and n["text"].strip()) or len(n["text"]) > MAX_SENTENCE_LEN:
        return "invalid sentence text"
    if len(n["text"]) > MAX_PARTICIPANT_SENTENCE_LEN:
        return REASON_TEXT_TOO_LONG
    if not isinstance(n.get("name", ""), str) or len(n.get("name") or "") > MAX_NAME_LEN:
        return "invalid name"
    if not check_content(n["text"])["ok"] or not check_content(n.get("name") or "")["ok"]:   # 길이 / 형식 검증 뒤: 표현 필터 (participant 만 — admin 은 이 함수를 거치지 않는다)
        return REASON_CONTENT_REJECTED
    if old:
        if not _is_int(n.get("seq")) or any(_is_int(o.get("seq")) and n["seq"] <= o["seq"] for o in old_nodes.values()):
            return "new sentence seq must be greater than existing ones"
    return None


# ── TREE 백업 / 복원 ──────────────────────────────────────────────────────
DEFAULT_BACKUPS = os.path.join(ROOT, "backups", "tree")
BACKUP_VERSION = 1


def valid_tree(tree):
    return (isinstance(tree, dict) and isinstance(tree.get("roots"), list) and isinstance(tree.get("nodes"), list)
            and all(isinstance(n, dict) and isinstance(n.get("id"), str) for n in tree["nodes"]))


def validate_backup(backup):
    """→ 오류 문장 (정상이면 None)"""
    if not isinstance(backup, dict):
        return "backup must be an object"
    if backup.get("backupVersion") != BACKUP_VERSION or isinstance(backup.get("backupVersion"), bool):
        return "unsupported backupVersion"
    if not valid_tree(backup.get("tree")):
        return "backup has no valid tree"
    return None


def build_backup(version, updated_at, tree, now=None):
    return {"backupVersion": BACKUP_VERSION,
            "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S", now or time.gmtime()) + "Z",
            "treeVersion": version, "treeUpdatedAt": updated_at, "tree": tree}


def write_backup_file(backups_dir, prefix, backup, now=None):
    """backups_dir/<prefix>-YYYY-MM-DD_HHMMSS[_n].json 을 새로 만든다 (기존 파일은 덮어쓰지 않는다). → 파일명"""
    os.makedirs(backups_dir, exist_ok=True)
    stem = "%s-%s" % (prefix, time.strftime("%Y-%m-%d_%H%M%S", now or time.localtime()))
    n = 1
    while True:
        name = (stem if n == 1 else "%s_%d" % (stem, n)) + ".json"
        path = os.path.join(backups_dir, name)
        try:
            f = open(path, "x", encoding="utf-8")
        except FileExistsError:
            n += 1
            continue
        try:
            with f:
                json.dump(backup, f, ensure_ascii=False, indent=2)
                f.write("\n")
        except BaseException:
            try:
                os.unlink(path)
            except OSError:
                pass
            raise
        return name


def backup_current(db_path, backups_dir):
    """→ (파일명, backup) | None (저장된 TREE 가 아직 없음)"""
    st = get_tree_state(db_path)
    if st["tree"] is None:
        return None
    backup = build_backup(st["version"], st["updatedAt"], st["tree"])
    return write_backup_file(backups_dir, "tree-backup", backup), backup


def restore_tree_state(db_path, backups_dir, tree):
    """한 트랜잭션(BEGIN IMMEDIATE): 현재 상태를 pre-restore 파일로 백업 → tree 교체 + version+1.
    pre-restore 파일 쓰기나 DB 저장이 실패하면 ROLLBACK (파일은 지운다). → (newVersion, updatedAt, preRestoreFileOrNone)"""
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    data = json.dumps(tree, ensure_ascii=False)
    conn = db_connect(db_path)
    pre = None
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            row = conn.execute("SELECT version, updated_at, data FROM tree_state WHERE id = 1").fetchone()
            if row:
                pre = write_backup_file(backups_dir, "pre-restore", build_backup(row[0], row[1], json.loads(row[2])))
                conn.execute("UPDATE tree_state SET version = ?, updated_at = ?, data = ? WHERE id = 1", (row[0] + 1, now, data))
                version = row[0] + 1
            else:
                conn.execute("INSERT INTO tree_state (id, version, updated_at, data) VALUES (1, 1, ?, ?)", (now, data))
                version = 1
            conn.execute("COMMIT")
        except BaseException:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            if pre:
                try:
                    os.unlink(os.path.join(backups_dir, pre))
                except OSError:
                    pass
            raise
        return version, now, pre
    finally:
        conn.close()


BLOCKED_STATIC = ("data", "exports", "backups", ".git")     # 정적 serving 에서 제외 (SQLite / 출력 기록 / 백업 / git)
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")


def host_name(header):
    """Host header → 소문자 hostname (port 제거). 'a.b:8000' / '[::1]:8000' / '[::1]' / 'a.b' 지원. 비정상이면 ''."""
    h = (header or "").strip().lower()
    if h.startswith("["):
        end = h.find("]")
        return h[1:end] if end > 0 else ""
    return h.split(":")[0] if h.count(":") <= 1 else ""


def normalize_allowed_hosts(extra):
    """--allowed-host 값 목록 → 허용 hostname 집합 (기본 local 항목 + 지정한 항목; port 가 붙어 있으면 떼어 낸다)."""
    hosts = set(LOCAL_HOSTS)
    for v in extra or []:
        n = host_name(v) or v.strip().lower().strip("[]")
        if n:
            hosts.add(n)
    return hosts


# ── 프린터 출력 (macOS/CUPS lp) ───────────────────────────────────────────
PRINTER_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,127}$")   # CUPS destination 이름. 공백 / '/' / 선행 '-' 불가
LP_TIMEOUT_S = 30


def log(msg):
    sys.stderr.write("[server] %s\n" % msg)
    sys.stderr.flush()


PRINT_PAPER_WIDTH_MM = 80   # MIP-001 용지 폭. 높이는 출력마다 PNG 비율로 계산한다 (PPD 기본 PageSize 80x80mm 로 가면 축소 / 눕는다)


def png_size(path):
    """PNG 헤더(IHDR)에서 (width, height) px. PNG 가 아니면 None."""
    try:
        with open(path, "rb") as f:
            head = f.read(24)
    except OSError:
        return None
    if len(head) < 24 or not head.startswith(PNG_SIGNATURE) or head[12:16] != b"IHDR":
        return None
    return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")


def page_height_mm(width_px, height_px, paper_width_mm=PRINT_PAPER_WIDTH_MM):
    """최종 출력 PNG 비율로 80mm 폭 기준 page 높이 (mm, 소수 1자리). 945x2034 → 172.2"""
    return round(height_px / width_px * paper_width_mm, 1)


def lp_page_options(path):
    """lp 에 줄 PageSize / scaling 옵션. PNG 크기를 읽을 수 없으면 [] (기본 설정 그대로)."""
    size = png_size(path)
    if not size or size[0] <= 0 or size[1] <= 0:
        return []
    page = "Custom.%gx%gmm" % (PRINT_PAPER_WIDTH_MM, page_height_mm(*size))
    log("print page: %s" % page)
    log("print scaling: fill")
    return ["-o", "PageSize=" + page, "-o", "print-scaling=fill"]


def print_file(printer, path, run=subprocess.run):
    """`lp -d <printer> -o PageSize=Custom.80x<높이>mm -o print-scaling=fill <path>` 를 실행한다 (인자 배열, shell=False). 절대 throw 하지 않는다. 재사용 가능 (예: admin 재출력).
    → { "ok": bool, "returncode": int|None, "stderr": str }  — 실패 시 return code / stderr 는 server log 에도 남긴다."""
    if not printer or not PRINTER_NAME_RE.match(printer):
        return {"ok": False, "returncode": None, "stderr": "invalid printer name"}
    cmd = ["lp", "-d", printer] + lp_page_options(path) + [path]
    try:
        res = run(cmd, shell=False, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=LP_TIMEOUT_S)
    except (OSError, subprocess.SubprocessError) as e:
        log("print failed: %s: %s" % (type(e).__name__, e))
        return {"ok": False, "returncode": None, "stderr": str(e)}
    out = {"ok": res.returncode == 0, "returncode": res.returncode, "stderr": (res.stderr or "").strip()}
    if out["ok"]:
        log("print ok: printer=%s file=%s %s" % (printer, os.path.basename(path), (res.stdout or "").strip()))
    else:
        log("print failed: printer=%s rc=%s stderr=%s" % (printer, res.returncode, out["stderr"]))
    return out


def update_record(json_path, fields):
    """저장된 archive JSON 에 필드를 덧붙인다 (tmp → replace). 실패해도 기존 JSON 은 그대로. → bool"""
    tmp = json_path + ".tmp"
    try:
        with open(json_path, encoding="utf-8") as f:
            rec = json.load(f)
        rec.update(fields)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(rec, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, json_path)
        return True
    except (OSError, ValueError):
        try:
            os.unlink(tmp)
        except OSError:
            pass
        return False


PRINT_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|json)$")


def list_prints(exports_dir):
    """exports_dir 의 *.json metadata 목록 (최신순). 깨진 json 은 건너뛴다. 디렉터리가 없으면 빈 목록."""
    out = []
    try:
        names = sorted(os.listdir(exports_dir))
    except OSError:
        return out
    for name in names:
        if not name.endswith(".json") or not PRINT_NAME_RE.match(name):
            continue
        try:
            with open(os.path.join(exports_dir, name), encoding="utf-8") as f:
                rec = json.load(f)
        except (OSError, ValueError):
            continue
        if not isinstance(rec, dict):
            continue
        files = rec.get("files") if isinstance(rec.get("files"), dict) else {}
        files.setdefault("json", name)
        files.setdefault("png", name[:-5] + ".png")
        rec["files"] = files
        out.append(rec)
    out.sort(key=lambda r: str(r.get("createdAt") or ""), reverse=True)
    return out


def safe_print_path(exports_dir, name):
    """exports_dir 안의 png/json 파일 경로. 이름 규칙 위반 / 경로 이탈 / 심볼릭 링크 탈출이면 None."""
    if not PRINT_NAME_RE.match(name):
        return None
    base = os.path.realpath(exports_dir)
    path = os.path.realpath(os.path.join(base, name))
    if os.path.dirname(path) != base or not os.path.isfile(path):
        return None
    return path


def make_handler(exports_dir, db_path=DEFAULT_DB, backups_dir=DEFAULT_BACKUPS, allowed_hosts=None, printer=None, print_fn=None, auth=None):
    print_fn = print_fn or print_file
    auth = auth or Auth()
    allowed = set(allowed_hosts) if allowed_hosts is not None else set(LOCAL_HOSTS)
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=ROOT, **kwargs)

        def end_headers(self):
            self.send_header("Cache-Control", "no-cache")   # 개발 중: 이미지/스크립트 교체가 바로 보이게
            super().end_headers()

        def _json(self, status, obj):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def send_head(self):
            """정적 파일 (GET / HEAD 공통): 데이터 폴더는 정적으로 내보내지 않는다."""
            rel = os.path.relpath(self.translate_path(self.path), ROOT)
            if rel.split(os.sep)[0] in BLOCKED_STATIC:
                self.send_error(HTTPStatus.NOT_FOUND, "File not found")
                return None
            return super().send_head()

        def _host_ok(self):
            if host_name(self.headers.get("Host")) not in allowed:     # DNS rebinding 방지 (인증과 별개)
                self._json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "forbidden host"})
                return False
            return True

        def _unauthorized(self):
            body = json.dumps({"ok": False, "reason": "unauthorized", "error": "authentication required"}).encode("utf-8")
            self.send_response(HTTPStatus.UNAUTHORIZED)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("WWW-Authenticate", "Bearer")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorize(self, allowed_roles):
            """쓰기 요청의 역할 확인 → 역할 이름 | None (이미 401 / 403 응답을 보냈다). 인증이 꺼져 있으면 "open".
            401 = token 없음 / 틀림, 403 = 유효한 token 이지만 이 요청을 할 수 없는 역할."""
            if not auth.enabled:
                return "open"
            role = auth.role_of(self.headers.get("Authorization"))
            if role is None:
                self._unauthorized()
                return None
            if role not in allowed_roles:
                self._json(HTTPStatus.FORBIDDEN, {"ok": False, "reason": "forbidden", "error": "role %s may not do this" % role})
                return None
            return role

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/api/role":
                role = auth.role_of(self.headers.get("Authorization")) if auth.enabled else "open"
                if auth.enabled and self.headers.get("Authorization") and role is None:
                    return self._unauthorized()
                return self._json(HTTPStatus.OK, {"ok": True, "role": role or "viewer", "authRequired": auth.enabled})
            if path == "/api/seed-descriptions":      # 읽기는 누구나 (viewer / participant / admin 모두 같은 설명)
                try:
                    return self._json(HTTPStatus.OK, {"ok": True, "descriptions": get_descriptions(db_path)})
                except sqlite3.Error as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            if path == "/api/tree":
                try:
                    st = get_tree_state(db_path)
                except (sqlite3.Error, ValueError) as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
                return self._json(HTTPStatus.OK, dict(st, ok=True))
            if path == "/api/prints" or path.startswith("/api/prints/"):
                if self._authorize(("admin",)) is None:      # 출력 기록은 admin 만 읽는다 (viewer 401 / participant 403)
                    return
            if path == "/api/prints":
                return self._json(HTTPStatus.OK, {"ok": True, "prints": list_prints(exports_dir)})
            if path.startswith("/api/prints/"):
                fp = safe_print_path(exports_dir, unquote(path[len("/api/prints/"):]))
                if not fp:
                    return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
                with open(fp, "rb") as f:
                    body = f.read()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/png" if fp.endswith(".png") else "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            return super().do_GET()

        def _read_json_body(self, optional=False):
            """Host 검사 + body 파싱. 실패하면 응답을 보내고 None (optional=True 이면 실패 시 False, body 가 비어도 통과)."""
            fail = False if optional else None
            if host_name(self.headers.get("Host")) not in allowed:     # DNS rebinding 방지
                self._json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "forbidden host"})
                return fail
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if optional and length == 0:
                return None
            if length <= 0 or length > MAX_BODY:
                self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad content length"})
                return fail
            try:
                return json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeDecodeError) as e:
                self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad request: %s" % e})
                return fail

        def _put_description(self, seed_id):
            """PUT /api/seed-descriptions/<seedId> { description } — admin 만 (participant 403 / token 없음 401)"""
            if not self._host_ok():
                return
            if self._authorize(("admin",)) is None:
                return
            if not SEED_ID_RE.match(seed_id):
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad seed id"})
            payload = self._read_json_body()
            if payload is None:
                return
            desc = payload.get("description") if isinstance(payload, dict) else None
            if not isinstance(desc, str) or len(desc) > MAX_DESCRIPTION_LEN:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "description must be a string of at most %d characters" % MAX_DESCRIPTION_LEN})
            try:
                updated_at = put_description(db_path, seed_id, desc)
            except sqlite3.Error as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            return self._json(HTTPStatus.OK, {"ok": True, "seedId": seed_id, "updatedAt": updated_at})

        def do_PUT(self):
            route = self.path.split("?")[0]
            if route.startswith("/api/seed-descriptions/"):
                return self._put_description(unquote(route[len("/api/seed-descriptions/"):]))
            if route != "/api/tree":
                return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            if not self._host_ok():
                return
            role = self._authorize(("participant", "admin"))
            if role is None:
                return
            payload = self._read_json_body()
            if payload is None:
                return
            base, tree = (payload.get("baseVersion"), payload.get("tree")) if isinstance(payload, dict) else (None, None)
            if isinstance(base, bool) or not isinstance(base, int) or base < 0:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "baseVersion must be a non-negative integer"})
            if not (isinstance(tree, dict) and isinstance(tree.get("nodes"), list) and isinstance(tree.get("roots"), list)):
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "tree must be a PlantTree JSON object"})
            try:
                status, version, updated_at = put_tree_state(db_path, base, tree, validate_participant_change if role == "participant" else validate_new_sentence_content)
            except sqlite3.Error as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            if status == "conflict":
                return self._json(HTTPStatus.CONFLICT, {"ok": False, "reason": "version-conflict", "currentVersion": version})
            if status == "forbidden" and version == REASON_TEXT_TOO_LONG:   # 권한 문제도 충돌도 서버 장애도 아닌 입력 검증 오류 (422)
                log("participant write rejected: %s" % version)
                return self._json(HTTPStatus.UNPROCESSABLE_ENTITY, {"ok": False, "reason": "validation", "error": "sentence must be at most %d characters" % MAX_PARTICIPANT_SENTENCE_LEN})
            if status == "forbidden" and version == REASON_CONTENT_REJECTED:   # 표현 필터 (422, TREE / DB 는 그대로). 문장 내용은 log 에 남기지 않는다
                log("%s write rejected: %s" % (role or "open", version))
                return self._json(HTTPStatus.UNPROCESSABLE_ENTITY, {"ok": False, "reason": "validation", "error": REASON_CONTENT_REJECTED})
            if status == "forbidden":     # participant 가 허용되지 않은 변경 (기존 문장 수정 / 삭제 / 교체 …) — 서버 데이터는 그대로
                log("participant write rejected: %s" % version)
                return self._json(HTTPStatus.FORBIDDEN, {"ok": False, "reason": "forbidden", "error": "participant may only add one new sentence: %s" % version})
            return self._json(HTTPStatus.OK, {"ok": True, "version": version, "updatedAt": updated_at})

        def do_POST(self):
            route = self.path.split("?")[0]
            if route in ("/api/backup", "/api/restore", "/api/save-print"):
                if not self._host_ok():
                    return
                if self._authorize(("admin",) if route != "/api/save-print" else ("participant", "admin")) is None:
                    return
            if route == "/api/backup":
                payload = self._read_json_body(optional=True)
                if payload is False:
                    return
                try:
                    res = backup_current(db_path, backups_dir)
                except (sqlite3.Error, OSError, ValueError) as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "backup failed: %s" % e})
                if res is None:
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "no tree to back up"})
                return self._json(HTTPStatus.OK, {"ok": True, "file": res[0], "backup": res[1]})
            if route == "/api/restore":
                payload = self._read_json_body()
                if payload is None:
                    return
                backup = payload.get("backup") if isinstance(payload, dict) else None
                err = validate_backup(backup)
                if err:
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err})
                try:
                    version, updated_at, pre = restore_tree_state(db_path, backups_dir, backup["tree"])
                except (sqlite3.Error, OSError, ValueError) as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "restore failed (TREE unchanged): %s" % e})
                return self._json(HTTPStatus.OK, {"ok": True, "version": version, "updatedAt": updated_at, "preRestore": pre})
            if route != "/api/save-print":
                return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            if host_name(self.headers.get("Host")) not in allowed:     # DNS rebinding 방지
                return self._json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "forbidden host"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_BODY:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad content length"})
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                metadata = payload["metadata"]
                if not isinstance(metadata, dict):
                    raise ValueError("metadata must be an object")
                png_bytes = base64.b64decode(payload["png"], validate=True)
                if not png_bytes.startswith(PNG_SIGNATURE):
                    raise ValueError("not a PNG")
            except (ValueError, KeyError, TypeError, binascii.Error, UnicodeDecodeError) as e:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad request: %s" % e})
            try:
                base, png_name, json_name = save_pair(exports_dir, png_bytes, metadata)
            except OSError as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "save failed: %s" % e})
            resp = {"ok": True, "base": base, "png": png_name, "json": json_name}
            if payload.get("print") is True:       # archive 저장이 성공한 뒤에만, 요청이 있을 때만 출력한다
                resp["print"] = self._print_archive(payload, exports_dir, png_name, json_name)
            return self._json(HTTPStatus.OK, resp)

        def _print_archive(self, payload, exports_dir, png_name, json_name):
            """저장된 archive PNG (또는 요청의 printPng raster) 를 프린터로 보낸다. 실패해도 archive / TREE 는 그대로. 재시도하지 않는다."""
            if not printer:
                return {"status": "disabled"}
            tmp_path = None
            try:
                path = os.path.join(exports_dir, png_name)
                if payload.get("printPng"):
                    raster = base64.b64decode(payload["printPng"], validate=True)
                    if not raster.startswith(PNG_SIGNATURE):
                        raise ValueError("printPng is not a PNG")
                    fd, tmp_path = tempfile.mkstemp(suffix=".png", prefix="print-")
                    with os.fdopen(fd, "wb") as f:
                        f.write(raster)
                    path = tmp_path
                with open(path, "rb") as f:
                    head = f.read(24)
                if len(head) >= 24 and head[12:16] == b"IHDR":   # 출력 직전 진단: 실제로 lp 에 넘기는 PNG 의 pixel 크기
                    log("print image: %s %dx%d px (width x height)" % (os.path.basename(path), int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")))
                res = print_fn(printer, path)
            except (ValueError, KeyError, TypeError, binascii.Error, OSError) as e:
                log("print skipped: %s" % e)
                res = {"ok": False, "returncode": None, "stderr": str(e)}
            finally:
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
            status = "printed" if res["ok"] else "failed"
            update_record(os.path.join(exports_dir, json_name), {"printStatus": status, "printerName": printer})
            out = {"status": status}
            if not res["ok"]:
                out["error"] = res["stderr"] or ("lp exit %s" % res["returncode"])
            return out

    return Handler


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--participant-token", default=None, metavar="TOKEN",
                    help="전시장 작성 컴퓨터용 token (새 문장 추가 / 자동 출력만 허용). 환경변수 PLANT_TREE_PARTICIPANT_TOKEN 도 가능 (CLI 가 우선). 코드 / DB / log 에 저장하지 않는다")
    ap.add_argument("--admin-token", default=None, metavar="TOKEN",
                    help="관리자 token (수정 / 추가 / 삭제 / backup / restore 전체 쓰기). 환경변수 PLANT_TREE_ADMIN_TOKEN 도 가능. participant token 과 달라야 한다")
    ap.add_argument("--allowed-host", action="append", default=[], metavar="HOST",
                    help="쓰기 요청(PUT/POST)에 추가로 허용할 Host (예: 서버 컴퓨터의 LAN IP 172.30.1.97). 여러 번 지정 가능. 기본은 localhost / 127.0.0.1 만")
    ap.add_argument("--printer", default=None, metavar="NAME",
                    help="자동 출력에 쓸 CUPS printer 이름 (`lpstat -a` 로 확인). 지정하지 않으면 자동 출력은 꺼져 있다")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite 파일 (기본: data/plant-tree.db)")
    ap.add_argument("--backups-dir", default=DEFAULT_BACKUPS, help="TREE 백업 폴더 (기본: backups/tree)")
    ap.add_argument("--exports-dir", default=os.path.join(ROOT, "exports", "prints"))
    args = ap.parse_args(argv)
    if args.printer is not None and not PRINTER_NAME_RE.match(args.printer):
        ap.error("--printer: invalid printer name %r" % args.printer)
    try:
        auth = make_auth(args.participant_token, args.admin_token)
    except ValueError as e:
        ap.error(str(e))
    db_path = os.path.abspath(args.db)
    init_db(db_path)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(os.path.abspath(args.exports_dir), db_path, os.path.abspath(args.backups_dir), normalize_allowed_hosts(args.allowed_host), args.printer, auth=auth))
    print("serving %s on http://localhost:%d/  (prints → %s, db → %s, auto-print → %s)" % (ROOT, args.port, os.path.abspath(args.exports_dir), db_path, args.printer or "off"), flush=True)
    if auth.enabled:
        print("auth: ON (tokens configured: %s) — viewer 는 GET 만, 쓰기는 Authorization: Bearer <token> 필요" % ", ".join(auth.configured()), flush=True)
    else:
        print("auth: OFF — token 이 없으므로 누구나 쓸 수 있습니다 (개발용). 전시에서는 --participant-token / --admin-token 을 지정하세요.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
