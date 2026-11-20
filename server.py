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
 - WebUSB 출력: `--printer webusb` 이면 서버는 lp 를 부르지 않는다. archive 저장 뒤 "print": { "status": "webusb" } 를 돌려주고 기록에 printStatus "webusb-pending" 을 남긴다.
     실제 출력은 브라우저(Chrome WebUSB + nemonic Web SDK, src/webusb-print.js)가 하고, 결과를 POST /api/print-result { "json": "<기록 JSON 이름>", "status": "printed" | "failed", "error"? } 로 알린다.
     print-result 는 token 없이 호출할 수 있지만 printStatus 가 "webusb-pending" 인 기록만 한 번 바꿀 수 있다.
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
 - POST /api/save-print 는 token 없이 누구나 호출할 수 있다 (공개 관람객 '위치 찾기' 출력; TREE 는 건드리지 않는다). print:true 는 한 번에 하나만, 직전 출력 뒤 print_min_interval(3초) 안에는 429 { reason:"busy" } 로 거절한다.
 - 읽기 정책: GET /api/tree 와 /api/role 은 token 없이 공개.  GET /api/prints* (출력 기록 PNG / JSON: 참여자 문장과 이름)는 admin 전용 (viewer 401, participant 403).
     프로젝트 폴더를 정적 serving 하지만 data/ (SQLite) · exports/ · backups/ · .git/ 은 정적으로 내보내지 않는다 (404) — 읽으려면 위 API 를 거쳐야 한다.
 - GET /api/role : (읽기 전용) 현재 요청의 역할 { ok, role: "viewer"|"participant"|"admin"|"open", authRequired }. 틀린 token 이면 401. client 가 '권한 없음' 과 '서버 장애' 를 구분하는 데 쓴다.
 - 쓰기 endpoint 가 있으므로 기본으로 127.0.0.1 에만 bind 한다.
 - 문장 잠금(locked): 잠긴 활성 문장은 삭제 / 제거할 수 없고, 새로 삭제되는 문장 아래에 활성 문장이 남아 있어도 안 된다 (모든 PUT 에 적용, 서버 검증). 수정 · 하위 문장 추가 · 재배치는 그대로 가능.
     participant 는 locked 를 바꿀 수 없고 SEED 에 직접 첫 문장을 달 수 없다 (관리자만). 작성자 유형(authorType: admin / participant)은 서버가 요청 token 의 역할로 찍는다 (client 값 무시).
     POST /api/reset-unlocked { baseVersion, dryRun? } : admin 전용 개발 도구. 잠기지 않은 문장을 (잠긴 문장의 상위 문장은 보호하고) 백업 후 soft delete. --exhibition 이면 403.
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
import threading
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
        conn.execute("CREATE TABLE IF NOT EXISTS seed_descriptions ("     # (사용 중지) 예전 식물 설명 서랍 데이터. 코드는 더 이상 읽거나 쓰지 않지만 기존 DB 데이터 보존을 위해 테이블은 그대로 둔다
                     "seed_id TEXT PRIMARY KEY, "
                     "description TEXT NOT NULL, "
                     "updated_at TEXT NOT NULL)")
        conn.execute("CREATE TABLE IF NOT EXISTS sentence_photos ("      # 문장별 사진 1장 + 설명: TREE 와 별개의 metadata (node_id 별 한 행). 파일은 DB 옆 sentence-photos/ 폴더
                     "node_id TEXT PRIMARY KEY, "
                     "filename TEXT, "
                     "caption TEXT NOT NULL DEFAULT '', "
                     "updated_at TEXT NOT NULL)")
    finally:
        conn.close()




# ── 문장별 사진 (관리자 등록 · 수정 · 교체 · 삭제 / 읽기는 누구나) ─────────────────
#  TREE(문장 · 부모 · 잠금 · 좌표)는 건드리지 않는다. 사진 파일은 <DB 폴더>/sentence-photos/<해시>.<ext>, 메타데이터는 sentence_photos 테이블.
MAX_PHOTO_BYTES = 5 * 1024 * 1024
MAX_CAPTION_LEN = 500
PHOTO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
PHOTO_NAME_RE = re.compile(r"^[0-9a-f]{32}\.(png|jpg|webp)$")


def photos_dir_of(db_path):
    return os.path.join(os.path.dirname(os.path.abspath(db_path)), "sentence-photos")


def sniff_photo_type(data):
    """파일 내용(magic bytes)으로 형식을 판정한다 (client 가 보낸 mime 은 믿지 않는다). → mime | None"""
    if data[:8] == PNG_SIGNATURE:
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def get_photos(db_path):
    """→ { node_id: { url, caption, updatedAt } } (사진이나 설명이 있는 문장만; 사진 없이 설명만 있으면 url 은 None)"""
    conn = db_connect(db_path)
    try:
        return {r[0]: {"url": ("/api/sentence-photos/files/" + r[1]) if r[1] else None, "caption": r[2], "updatedAt": r[3]}
                for r in conn.execute("SELECT node_id, filename, caption, updated_at FROM sentence_photos")}
    finally:
        conn.close()


def put_photo(db_path, node_id, caption=None, image=None):
    """node_id 한 개의 사진 / 설명만 바꾼다. caption=None 이면 설명 유지, image=(bytes, ext) 이면 사진 교체(이전 파일 삭제), 둘 다 None 이면 변화 없음. → 새 레코드"""
    updated_at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    pdir = photos_dir_of(db_path)
    new_name = None
    if image is not None:
        data, ext = image
        os.makedirs(pdir, exist_ok=True)
        new_name = hashlib.sha256(data).hexdigest()[:32] + "." + ext
        fp = os.path.join(pdir, new_name)
        if not os.path.exists(fp):
            tmp = fp + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, fp)
    conn = db_connect(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT filename, caption FROM sentence_photos WHERE node_id = ?", (node_id,)).fetchone()
        old_name, old_caption = (row[0], row[1]) if row else (None, "")
        name = new_name or old_name
        cap = old_caption if caption is None else caption
        conn.execute("INSERT INTO sentence_photos (node_id, filename, caption, updated_at) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT(node_id) DO UPDATE SET filename = excluded.filename, caption = excluded.caption, updated_at = excluded.updated_at",
                     (node_id, name, cap, updated_at))
        conn.execute("COMMIT")
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        conn.close()
    if new_name and old_name and old_name != new_name:
        _remove_photo_file_if_unused(db_path, old_name)
    return {"url": ("/api/sentence-photos/files/" + name) if name else None, "caption": cap, "updatedAt": updated_at}


def delete_photo(db_path, node_id):
    """사진과 설명을 모두 지운다. → 지울 것이 있었으면 True"""
    conn = db_connect(db_path)
    try:
        row = conn.execute("SELECT filename FROM sentence_photos WHERE node_id = ?", (node_id,)).fetchone()
        if not row:
            return False
        conn.execute("DELETE FROM sentence_photos WHERE node_id = ?", (node_id,))
    finally:
        conn.close()
    if row[0]:
        _remove_photo_file_if_unused(db_path, row[0])
    return True


def _remove_photo_file_if_unused(db_path, filename):
    conn = db_connect(db_path)
    try:
        if conn.execute("SELECT 1 FROM sentence_photos WHERE filename = ? LIMIT 1", (filename,)).fetchone():
            return      # 같은 파일(같은 내용)을 다른 문장이 쓰고 있다
    finally:
        conn.close()
    try:
        os.remove(os.path.join(photos_dir_of(db_path), filename))
    except OSError:
        pass


def photo_target_ok(db_path, node_id):
    """사진은 삭제되지 않은 '문장'(SEED 제외)에만 붙는다."""
    st = get_tree_state(db_path)
    for n in ((st.get("tree") or {}).get("nodes") or []):
        if isinstance(n, dict) and n.get("id") == node_id:
            return bool(n.get("parentId")) and not n.get("deleted")
    return False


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
                reason = validator(json.loads(row[1]) if row else None, tree)   # validator 는 tree 의 서버 관리 필드(authorType)를 채울 수 있다 → 직렬화는 그 뒤에
                if reason:
                    conn.execute("ROLLBACK")
                    return "forbidden", reason, None
            data = json.dumps(tree, ensure_ascii=False)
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


NODE_DOMAIN_FIELDS = ("id", "parentId", "text", "name", "seq", "deleted", "locked")     # 의미 데이터: participant 는 기존 node 의 이 값을 바꿀 수 없다 (locked / deleted 는 bool 로 비교: 없으면 False)
NODE_LAYOUT_FIELDS = ("dx", "level")                                          # layout 데이터: solver / reflow 때문에 기존 node 도 바뀔 수 있다 (유한한 숫자만)
SERVER_FIELDS = ("authorType",)                                               # 서버가 정하는 필드: client 가 보낸 값은 믿지 않고 stamp_authors 가 덮어쓴다
NODE_KNOWN_FIELDS = NODE_DOMAIN_FIELDS + NODE_LAYOUT_FIELDS + SERVER_FIELDS
BOOL_FIELDS = ("deleted", "locked")
AUTHOR_TYPES = ("admin", "participant")


def validate_new_sentence_content(old, new):
    """participant 이외(admin token / 인증 꺼짐) 의 PUT 용. 메인 화면에서 쓰는 새 문장 = 참여자 입력이므로, 이 PUT 이 새로 만든 문장(= 기존 TREE 에 없던 non-root node)의 text / name 만 표현 필터를 본다.
    기존 문장의 수정 / 삭제 (admin.html 관리 기능) 는 새 node 가 없으므로 대상이 아니다 → 권한(role)이 아니라 '요청 종류(새 문장 생성 vs 관리 편집)' 기준. → 거절 사유(str) | None"""
    if not (isinstance(new, dict) and isinstance(new.get("nodes"), list) and isinstance(new.get("roots"), list)):
        return None
    old_ids = {n.get("id") for n in (old or {}).get("nodes", []) if isinstance(n, dict)}
    for n in new["nodes"]:
        if not isinstance(n, dict) or n.get("id") in old_ids or n.get("parentId") is None or bool(n.get("deleted")):
            continue
        text, name = n.get("text"), n.get("name")
        if (isinstance(text, str) and not check_content(text)["ok"]) or (isinstance(name, str) and not check_content(name)["ok"]):
            return REASON_CONTENT_REJECTED
    return None


def validate_participant_change(old, new):
    """participant 가 PUT 한 TREE 가 '새 child 문장 1개 추가' 인지 검증한다. → 거절 사유(str) | None (허용)
    허용: 기존 node 전부 유지 (domain 필드 — locked 포함 — 동일), layout(dx / level)만 변경 가능, 새 node 정확히 1개 (기존 살아 있는 문장의 child, 잠긴 문장도 가능).
    SEED(root)에 직접 다는 첫 문장은 관리자만 쓴다. TREE 가 아직 없으면(서버가 비어 있음) 참여자는 만들 수 없다 (SEED 초기화는 관리자 / scripts/init-roots-db.js)."""
    nodes, roots = new.get("nodes"), new.get("roots")
    if not (isinstance(nodes, list) and isinstance(roots, list)) or not all(isinstance(n, dict) and isinstance(n.get("id"), str) for n in nodes):
        return "malformed tree"
    if old is None:
        return "tree is not initialized"
    ids = [n["id"] for n in nodes]
    if len(set(ids)) != len(ids):
        return "duplicate node id"
    top_keys = {k: v for k, v in new.items() if k not in ("nodes", "roots", "nextId", "nextSeq")}
    old_nodes = {n["id"]: n for n in old["nodes"]}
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
            if k in BOOL_FIELDS:
                a, b = bool(a), bool(b)
            if a != b:
                return "existing node %s changed" % k
        extra = {k for k in set(o) | set(n) if k not in NODE_KNOWN_FIELDS}
        if any(o.get(k) != n.get(k) for k in extra):
            return "existing node has changed fields"
    if len(added) != 1:
        return "exactly one new sentence is allowed (got %d)" % len(added)
    n = added[0]
    if set(n) - set(NODE_KNOWN_FIELDS):
        return "new node has unexpected fields"
    if n.get("parentId") is None or n["parentId"] not in old_nodes:
        return "new sentence must be a child of an existing node"
    if n["parentId"] in roots:
        return "first sentence of a SEED is admin only"
    if bool(old_nodes[n["parentId"]].get("deleted")):
        return "parent is deleted"
    if bool(n.get("deleted")):
        return "new sentence must not be deleted"
    if bool(n.get("locked")):
        return "new sentence must not be locked"
    if not (isinstance(n.get("text"), str) and n["text"].strip()) or len(n["text"]) > MAX_SENTENCE_LEN:
        return "invalid sentence text"
    if len(n["text"]) > MAX_PARTICIPANT_SENTENCE_LEN:
        return REASON_TEXT_TOO_LONG
    if not isinstance(n.get("name", ""), str) or len(n.get("name") or "") > MAX_NAME_LEN:
        return "invalid name"
    if not check_content(n["text"])["ok"] or not check_content(n.get("name") or "")["ok"]:   # 길이 / 형식 검증 뒤: 표현 필터 (participant 만 — admin 은 이 함수를 거치지 않는다)
        return REASON_CONTENT_REJECTED
    if not _is_int(n.get("seq")) or any(_is_int(o.get("seq")) and n["seq"] <= o["seq"] for o in old_nodes.values()):
        return "new sentence seq must be greater than existing ones"
    return None


# ── 문장 잠금 (삭제 / 초기화 보호) ──────────────────────────────────────────
# locked 는 내용 / 위치를 고정하지 않는다 (수정 · 하위 문장 추가 · 재배치 · 참여자의 자식 추가는 그대로 가능). 삭제와 '미잠금 문장 초기화' 로부터만 보호한다.
def check_lock_rules(old, new):
    """역할과 무관하게 모든 PUT 에 적용되는 삭제 보호 규칙. → 거절 사유(str) | None
    1) 잠긴 활성 문장은 삭제(soft delete) / 제거할 수 없다 (잠금 해제와 삭제를 같은 요청에서 할 수도 없다 — 기준은 저장돼 있던 상태)
    2) 새로 삭제 / 제거되는 문장 아래에 활성 문장이 남아 있으면 안 된다 (잠긴 하위 문장의 연쇄 삭제 = 연결 관계 손상)
    3) SEED(root)는 사라지거나 삭제될 수 없다"""
    if old is None or not isinstance(new, dict):
        return None
    old_nodes = {n["id"]: n for n in old.get("nodes", []) if isinstance(n, dict) and "id" in n}
    new_nodes = {n["id"]: n for n in new.get("nodes", []) if isinstance(n, dict) and "id" in n}
    for rid in old.get("roots", []):
        if rid not in new.get("roots", []) or rid not in new_nodes or bool(new_nodes[rid].get("deleted")):
            return "SEED must not be removed"
    gone = set()      # 이번 요청으로 새로 삭제 / 제거된 (이전에는 활성이던) 문장
    for i, o in old_nodes.items():
        if bool(o.get("deleted")):
            continue
        n = new_nodes.get(i)
        if n is None or bool(n.get("deleted")):
            if bool(o.get("locked")):
                return "locked sentence must not be deleted"
            gone.add(i)
    if gone:
        for i, n in new_nodes.items():
            if bool(n.get("deleted")) or i in gone:
                continue
            p, hops = n.get("parentId"), 0
            while p is not None and hops <= len(new_nodes):
                if p in gone:
                    return "sentence with remaining child sentences must not be deleted"
                p, hops = (new_nodes.get(p) or {}).get("parentId"), hops + 1
    return None


def stamp_authors(old, new, role):
    """서버가 작성자 유형을 정한다 (client 값은 무시 → 위조 불가). 기존 node 는 저장돼 있던 값 유지, 새 node(SEED 제외)는 이 요청의 역할: admin token → "admin", 그 외(participant / 인증 꺼짐) → "participant"."""
    old_nodes = {n["id"]: n for n in (old or {}).get("nodes", []) if isinstance(n, dict) and "id" in n}
    for n in new.get("nodes", []):
        if not isinstance(n, dict):
            continue
        n.pop("authorType", None)
        o = old_nodes.get(n.get("id"))
        if o is not None:
            if o.get("authorType") in AUTHOR_TYPES:
                n["authorType"] = o["authorType"]
        elif n.get("parentId") is not None:
            n["authorType"] = "admin" if role == "admin" else "participant"


def make_put_validator(role):
    """PUT /api/tree 용 검증기: 역할별 검증 → 잠금 규칙 → 작성자 stamp."""
    base = validate_participant_change if role == "participant" else validate_new_sentence_content

    def validator(old, new):
        reason = base(old, new) or check_lock_rules(old, new)
        if not reason:
            stamp_authors(old, new, role)
        return reason
    return validator


# ── 미잠금 문장 초기화 (개발용) ────────────────────────────────────────────
def plan_reset(tree):
    """잠기지 않은 활성 문장을 삭제 대상으로 계산한다. 잠긴 문장을 살리는 데 필요한 모든 상위 문장(잠기지 않았더라도)은 보호한다. SEED 는 대상이 아니다.
    → { targets: [id…], locked: n, protectedParents: n (잠기지 않았지만 잠긴 하위 문장 때문에 보호되는 상위 문장 수), active: n }"""
    nodes = {n["id"]: n for n in tree.get("nodes", [])}
    active = [n for n in nodes.values() if n.get("parentId") is not None and not n.get("deleted")]
    locked = {n["id"] for n in active if n.get("locked")}
    keep = set(locked)
    for i in locked:
        p, hops = nodes[i].get("parentId"), 0
        while p in nodes and nodes[p].get("parentId") is not None and hops <= len(nodes):   # SEED(root)는 어차피 대상이 아니다
            keep.add(p)
            p, hops = nodes[p].get("parentId"), hops + 1
    targets = [n["id"] for n in active if n["id"] not in keep]
    return {"targets": targets, "locked": len(locked), "protectedParents": len(keep - locked), "active": len(active)}


def reset_unlocked_state(db_path, backups_dir, base_version, dry_run=False):
    """한 트랜잭션(BEGIN IMMEDIATE): version 확인 → 대상 계산 → (dry_run 이면 여기서 끝) → 현재 상태를 pre-reset 파일로 백업 → 대상 soft delete + version+1.
    실패하면 ROLLBACK 하고 백업 파일도 지운다 (일부만 삭제된 상태가 남지 않는다). 좌표는 건드리지 않는다 (soft delete 정책).
    → ("conflict", currentVersion, None) | ("empty", version, plan) | ("dry", version, plan) | ("ok", newVersion, {plan, backup, updatedAt}) | ("none", 0, None)"""
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    conn = db_connect(db_path)
    backup_name = None
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            row = conn.execute("SELECT version, updated_at, data FROM tree_state WHERE id = 1").fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return "none", 0, None
            if row[0] != base_version:
                conn.execute("ROLLBACK")
                return "conflict", row[0], None
            tree = json.loads(row[2])
            plan = plan_reset(tree)
            if dry_run or not plan["targets"]:
                conn.execute("ROLLBACK")
                return ("dry" if dry_run else "empty"), row[0], plan
            new_tree = json.loads(row[2])
            targets = set(plan["targets"])
            for n in new_tree["nodes"]:
                if n.get("id") in targets:
                    n["deleted"] = True
            reason = check_lock_rules(tree, new_tree)
            if reason:                                    # 계산이 잘못되어도 잠긴 문장 / 연결 관계는 저장되지 않는다
                raise ValueError("reset plan violates lock rules: %s" % reason)
            backup_name = write_backup_file(backups_dir, "pre-reset", build_backup(row[0], row[1], tree))
            conn.execute("UPDATE tree_state SET version = ?, updated_at = ?, data = ? WHERE id = 1", (row[0] + 1, now, json.dumps(new_tree, ensure_ascii=False)))
            conn.execute("COMMIT")
        except BaseException:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            if backup_name:
                try:
                    os.unlink(os.path.join(backups_dir, backup_name))
                except OSError:
                    pass
            raise
        return "ok", row[0] + 1, {"plan": plan, "backup": backup_name, "updatedAt": now}
    finally:
        conn.close()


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
WEBUSB_PRINTER = "webusb"   # --printer webusb : 서버는 출력하지 않고 브라우저(WebUSB)가 출력한다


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


PRINT_SETTING_FILE = ".print-setting.json"   # exports_dir 안의 숨김 파일 (목록에 나오지 않는다). { "enabled": bool }. 없으면 켜짐


def read_print_enabled(exports_dir):
    try:
        with open(os.path.join(exports_dir, PRINT_SETTING_FILE), encoding="utf-8") as f:
            return json.load(f).get("enabled") is not False
    except (OSError, ValueError, AttributeError):
        return True


def write_print_enabled(exports_dir, enabled):
    os.makedirs(exports_dir, exist_ok=True)
    path = os.path.join(exports_dir, PRINT_SETTING_FILE)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"enabled": bool(enabled)}, f)
    os.replace(path + ".tmp", path)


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


def make_handler(exports_dir, db_path=DEFAULT_DB, backups_dir=DEFAULT_BACKUPS, allowed_hosts=None, printer=None, print_fn=None, auth=None, exhibition=False, print_min_interval=3.0):
    print_fn = print_fn or print_file
    print_lock = threading.Lock()      # 인쇄는 한 번에 하나만 (동시 요청 / 빠른 연타로 인한 중복 인쇄 방지)
    last_print = {"at": 0.0}
    save_lock = threading.Lock()       # 같은 runId 의 중복 요청이 기록을 두 번 만들지 않게 (check + save 를 한 번에)
    seen_runs = {}                     # runId → 처음 응답 (메모리; 재시작하면 비워진다)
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
            parts = rel.split(os.sep)
            if parts[0] in BLOCKED_STATIC or any(x.startswith(".") and x not in (".", "..") for x in parts):   # 숨김 파일(.roots.env = 관리자 token 등)은 LAN 에서도 절대 내보내지 않는다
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
            if path == "/api/print-setting":      # 읽기 전용: 프린터 출력 켜짐 / 꺼짐 (누구나 읽기, 변경은 PUT + admin)
                return self._json(HTTPStatus.OK, {"ok": True, "enabled": read_print_enabled(exports_dir)})
            if path == "/api/sentence-photos":      # 읽기는 누구나 (token 없는 관람객 화면 포함)
                try:
                    return self._json(HTTPStatus.OK, {"ok": True, "photos": get_photos(db_path)})
                except sqlite3.Error as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            if path.startswith("/api/sentence-photos/files/"):
                name = unquote(path[len("/api/sentence-photos/files/"):])
                fp = os.path.join(photos_dir_of(db_path), name)
                if not PHOTO_NAME_RE.match(name) or not os.path.isfile(fp):     # 파일명 화이트리스트 (경로 이탈 불가)
                    return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
                with open(fp, "rb") as f:
                    body = f.read()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", sniff_photo_type(body) or "application/octet-stream")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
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

        def _put_photo(self, node_id):
            """PUT /api/sentence-photos/<nodeId> { caption?, imageBase64?, mime? } — admin 만. 사진 등록 · 교체 · 설명 수정."""
            if not self._host_ok():
                return
            if self._authorize(("admin",)) is None:
                return
            payload = self._read_json_body()
            if payload is None:
                return
            if not isinstance(payload, dict):
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad request"})
            caption, b64 = payload.get("caption"), payload.get("imageBase64")
            if caption is not None and (not isinstance(caption, str) or len(caption) > MAX_CAPTION_LEN):
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "caption must be a string of at most %d characters" % MAX_CAPTION_LEN})
            image = None
            if b64 is not None:
                try:
                    data = base64.b64decode(b64, validate=True) if isinstance(b64, str) else b""
                except ValueError:
                    data = b""
                mime = sniff_photo_type(data)
                if not data or len(data) > MAX_PHOTO_BYTES or mime is None:
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "image must be PNG / JPEG / WebP of at most %d MB" % (MAX_PHOTO_BYTES // (1024 * 1024))})
                image = (data, PHOTO_TYPES[mime])
            if caption is None and image is None:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "nothing to save"})
            try:
                if not photo_target_ok(db_path, node_id):
                    return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "sentence not found"})
                rec = put_photo(db_path, node_id, caption, image)
            except (sqlite3.Error, ValueError, OSError) as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "save error: %s" % e})
            return self._json(HTTPStatus.OK, dict(rec, ok=True, nodeId=node_id))

        def do_DELETE(self):
            route = self.path.split("?")[0]
            if not route.startswith("/api/sentence-photos/"):
                return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            if not self._host_ok():
                return
            if self._authorize(("admin",)) is None:
                return
            node_id = unquote(route[len("/api/sentence-photos/"):])
            try:
                existed = delete_photo(db_path, node_id)
            except sqlite3.Error as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            return self._json(HTTPStatus.OK, {"ok": True, "nodeId": node_id, "removed": existed})

        def do_PUT(self):
            route = self.path.split("?")[0]
            if route.startswith("/api/sentence-photos/"):
                return self._put_photo(unquote(route[len("/api/sentence-photos/"):]))
            if route == "/api/print-setting":      # admin 만: { enabled: bool }. 프린터 작동만 켜고 끈다 (기록 저장 / 문장 선택은 그대로)
                if not self._host_ok() or self._authorize(("admin",)) is None:
                    return
                payload = self._read_json_body()
                if payload is None:
                    return
                if not isinstance(payload, dict) or not isinstance(payload.get("enabled"), bool):
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "enabled must be a boolean"})
                try:
                    write_print_enabled(exports_dir, payload["enabled"])
                except OSError as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "save failed: %s" % e})
                log("print setting: %s" % ("enabled" if payload["enabled"] else "disabled"))
                return self._json(HTTPStatus.OK, {"ok": True, "enabled": payload["enabled"]})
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
                status, version, updated_at = put_tree_state(db_path, base, tree, make_put_validator(role))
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
            post_role = None
            if route in ("/api/backup", "/api/restore", "/api/reset-unlocked"):
                if not self._host_ok():
                    return
                post_role = self._authorize(("admin",))
                if post_role is None:
                    return
            if route == "/api/reset-unlocked":      # 개발용 '미잠금 문장 초기화': admin 만. 전시 운영 모드(--exhibition)에서는 꺼져 있다. { baseVersion, dryRun? } → 계산 / 실행은 서버가 한다
                if exhibition:
                    return self._json(HTTPStatus.FORBIDDEN, {"ok": False, "reason": "disabled", "error": "reset is disabled in exhibition mode"})
                payload = self._read_json_body()
                if payload is None:
                    return
                base = payload.get("baseVersion") if isinstance(payload, dict) else None
                if isinstance(base, bool) or not isinstance(base, int) or base < 0:
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "baseVersion must be a non-negative integer"})
                dry = isinstance(payload, dict) and payload.get("dryRun") is True
                try:
                    status, version, info = reset_unlocked_state(db_path, backups_dir, base, dry)
                except (sqlite3.Error, OSError, ValueError) as e:
                    log("reset failed (TREE unchanged): %s" % e)
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "reset failed (TREE unchanged): %s" % e})
                if status == "conflict":
                    return self._json(HTTPStatus.CONFLICT, {"ok": False, "reason": "version-conflict", "currentVersion": version})
                if status == "none":
                    return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "no tree"})
                if status in ("dry", "empty"):
                    return self._json(HTTPStatus.OK, {"ok": True, "dryRun": status == "dry", "version": version, "deleted": 0, "targets": len(info["targets"]), "locked": info["locked"], "protectedParents": info["protectedParents"], "active": info["active"]})
                log("reset-unlocked: %d sentences soft-deleted (backup %s)" % (len(info["plan"]["targets"]), info["backup"]))
                return self._json(HTTPStatus.OK, {"ok": True, "dryRun": False, "version": version, "updatedAt": info["updatedAt"], "deleted": len(info["plan"]["targets"]), "locked": info["plan"]["locked"], "protectedParents": info["plan"]["protectedParents"], "backup": info["backup"]})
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
            if route == "/api/print-result":
                return self._print_result(exports_dir)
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
            want_print = payload.get("print") is True
            run_id = metadata.get("runId") if isinstance(metadata.get("runId"), str) and 0 < len(metadata["runId"]) <= 64 else None
            paused = want_print and not read_print_enabled(exports_dir)    # 출력 꺼짐: 기록은 그대로 저장하고 프린터만 건너뛴다
            if paused:
                want_print = False
            with save_lock:
                if run_id and run_id in seen_runs:      # 같은 실행의 중복 요청: 새 기록을 만들지 않고 처음 응답을 돌려준다
                    return self._json(HTTPStatus.OK, dict(seen_runs[run_id], duplicate=True))
                if want_print:      # 출력 중이거나 방금 출력했으면 거절한다 (아무것도 저장하지 않는다). 클라이언트는 다시 시도할 수 있다
                    if not print_lock.acquire(False):
                        return self._json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "reason": "busy", "error": "another print is in progress"})
                    if time.monotonic() - last_print["at"] < print_min_interval:
                        print_lock.release()
                        return self._json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "reason": "busy", "error": "printed just now"})
                try:
                    try:
                        base, png_name, json_name = save_pair(exports_dir, png_bytes, metadata)
                    except OSError as e:
                        return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "save failed: %s" % e})
                    resp = {"ok": True, "base": base, "png": png_name, "json": json_name}
                    if paused:
                        update_record(os.path.join(exports_dir, json_name), {"printStatus": "paused"})
                        resp["print"] = {"status": "paused"}
                    elif want_print:       # archive 저장이 성공한 뒤에만, 요청이 있을 때만 출력한다 (token 없는 관람객도 가능 — TREE 는 건드리지 않는다)
                        resp["print"] = self._print_archive(payload, exports_dir, png_name, json_name)
                        last_print["at"] = time.monotonic()
                    if run_id:
                        seen_runs[run_id] = resp
                        if len(seen_runs) > 500:
                            seen_runs.pop(next(iter(seen_runs)))
                finally:
                    if want_print:
                        print_lock.release()
            return self._json(HTTPStatus.OK, resp)

        def _print_result(self, exports_dir):
            """WebUSB 출력 결과 보고: { json, status: printed|failed, error? }. printStatus 가 webusb-pending 인 기록만 바꾼다 (한 번)."""
            if host_name(self.headers.get("Host")) not in allowed:     # DNS rebinding 방지
                return self._json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "forbidden host"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > 4096:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad content length"})
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                name, status = payload["json"], payload["status"]
                if not isinstance(name, str) or not name.endswith(".json") or status not in ("printed", "failed"):
                    raise ValueError("bad fields")
                error = payload.get("error")
                error = str(error)[:300] if error is not None else None
            except (ValueError, KeyError, TypeError, UnicodeDecodeError) as e:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad request: %s" % e})
            with save_lock:
                path = safe_print_path(exports_dir, name)
                if not path:
                    return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
                try:
                    with open(path, encoding="utf-8") as f:
                        current = json.load(f).get("printStatus")
                except (OSError, ValueError):
                    current = None
                if current != "webusb-pending":
                    return self._json(HTTPStatus.CONFLICT, {"ok": False, "error": "not pending"})
                fields = {"printStatus": status}
                if error:
                    fields["printError"] = error
                update_record(path, fields)
            log("webusb print %s: %s%s" % (status, name, (" (%s)" % error) if error else ""))
            return self._json(HTTPStatus.OK, {"ok": True})

        def _print_archive(self, payload, exports_dir, png_name, json_name):
            """저장된 archive PNG (또는 요청의 printPng raster) 를 프린터로 보낸다. 실패해도 archive / TREE 는 그대로. 재시도하지 않는다."""
            if not printer:
                return {"status": "disabled"}
            if printer == WEBUSB_PRINTER:      # 브라우저가 WebUSB 로 출력하고 /api/print-result 로 결과를 알린다
                update_record(os.path.join(exports_dir, json_name), {"printStatus": "webusb-pending", "printerName": WEBUSB_PRINTER})
                return {"status": "webusb"}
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
                    help="자동 출력에 쓸 CUPS printer 이름 (`lpstat -a` 로 확인). 'webusb' 이면 브라우저가 WebUSB 로 출력한다. 지정하지 않으면 자동 출력은 꺼져 있다")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite 파일 (기본: data/plant-tree.db)")
    ap.add_argument("--backups-dir", default=DEFAULT_BACKUPS, help="TREE 백업 폴더 (기본: backups/tree)")
    ap.add_argument("--exports-dir", default=os.path.join(ROOT, "exports", "prints"))
    ap.add_argument("--exhibition", action="store_true",
                    help="전시 운영 모드: 개발용 '미잠금 문장 초기화' API(POST /api/reset-unlocked)를 끈다 (관람객 문장이 실수로 지워지지 않게). 개발 중에는 지정하지 않는다")
    args = ap.parse_args(argv)
    if args.printer is not None and not PRINTER_NAME_RE.match(args.printer):
        ap.error("--printer: invalid printer name %r" % args.printer)
    try:
        auth = make_auth(args.participant_token, args.admin_token)
    except ValueError as e:
        ap.error(str(e))
    db_path = os.path.abspath(args.db)
    init_db(db_path)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(os.path.abspath(args.exports_dir), db_path, os.path.abspath(args.backups_dir), normalize_allowed_hosts(args.allowed_host), args.printer, auth=auth, exhibition=args.exhibition))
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
