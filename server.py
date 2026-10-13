#!/usr/bin/env python3
"""
plant-tree-design 로컬 서버 (표준 라이브러리만 사용).

  python3 server.py [--port 8000] [--host 127.0.0.1] [--exports-dir exports/prints]

 - 기존 `python3 -m http.server 8000` 처럼 프로젝트 폴더를 정적으로 serving 한다 (http://localhost:8000/).
 - POST /api/save-print : 출력 기록(PNG + 같은 basename 의 JSON)을 exports/prints/ 에 한 쌍으로 저장한다.
     요청 JSON : { "png": "<base64 PNG>", "metadata": { ..., "seedId": "seed-ragweed", ... } }
     응답 JSON : { "ok": true, "base": "2026-10-08_143012_ragweed", "png": "...png", "json": "...json" }
 - 파일명: YYYY-MM-DD_HHmmss_<seed 영문 slug>.png / .json. 같은 이름이 있으면 _2, _3 … 을 붙인다 (덮어쓰지 않는다).
 - GET /api/prints : (관리자용, read-only) exports/prints/ 의 JSON metadata 목록 { "ok": true, "prints": [ {...metadata, "files": {...}}, ... ] } (최신순)
 - GET /api/prints/<name>.png|.json : exports/prints/ 안의 파일 한 개 (파일명 화이트리스트 + 경로 이탈 방지)
 - GET /api/tree : 서버 TREE 상태 { "ok": true, "version": N, "updatedAt": "...", "tree": {...} }  (아직 없으면 version 0, tree null)
 - PUT /api/tree : { "baseVersion": N, "tree": {...} } → 서버 version 이 N 일 때만 저장하고 version+1 (아니면 409 { ok:false, reason:"version-conflict", currentVersion }; 서버 데이터는 그대로)
     저장소: SQLite (data/plant-tree.db, 표준 sqlite3). 테이블 tree_state(id=1 한 행: version, updated_at, data=tree JSON 문자열)
 - 쓰기 endpoint 가 있으므로 기본으로 127.0.0.1 에만 bind 한다.
"""
import argparse
import base64
import binascii
import json
import os
import re
import sqlite3
import sys
import time
from urllib.parse import unquote
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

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
    finally:
        conn.close()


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


def put_tree_state(db_path, base_version, tree):
    """base_version 이 현재 version 과 같을 때만 저장한다 (BEGIN IMMEDIATE 로 check-and-set 이 원자적).
    → ("ok", newVersion, updatedAt) | ("conflict", currentVersion, None)"""
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    data = json.dumps(tree, ensure_ascii=False)
    conn = db_connect(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            row = conn.execute("SELECT version FROM tree_state WHERE id = 1").fetchone()
            current = row[0] if row else 0
            if current != base_version:
                conn.execute("ROLLBACK")
                return "conflict", current, None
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


def make_handler(exports_dir, db_path=DEFAULT_DB):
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

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/api/tree":
                try:
                    st = get_tree_state(db_path)
                except (sqlite3.Error, ValueError) as e:
                    return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
                return self._json(HTTPStatus.OK, dict(st, ok=True))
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

        def _read_json_body(self):
            """Host 검사 + body 파싱. 실패하면 응답을 보내고 None."""
            host = (self.headers.get("Host") or "").split(":")[0]
            if host not in ("localhost", "127.0.0.1", "[::1]"):     # DNS rebinding 방지
                self._json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "forbidden host"})
                return None
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_BODY:
                self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad content length"})
                return None
            try:
                return json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeDecodeError) as e:
                self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "bad request: %s" % e})
                return None

        def do_PUT(self):
            if self.path.split("?")[0] != "/api/tree":
                return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            payload = self._read_json_body()
            if payload is None:
                return
            base, tree = (payload.get("baseVersion"), payload.get("tree")) if isinstance(payload, dict) else (None, None)
            if isinstance(base, bool) or not isinstance(base, int) or base < 0:
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "baseVersion must be a non-negative integer"})
            if not (isinstance(tree, dict) and isinstance(tree.get("nodes"), list) and isinstance(tree.get("roots"), list)):
                return self._json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "tree must be a PlantTree JSON object"})
            try:
                status, version, updated_at = put_tree_state(db_path, base, tree)
            except sqlite3.Error as e:
                return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "db error: %s" % e})
            if status == "conflict":
                return self._json(HTTPStatus.CONFLICT, {"ok": False, "reason": "version-conflict", "currentVersion": version})
            return self._json(HTTPStatus.OK, {"ok": True, "version": version, "updatedAt": updated_at})

        def do_POST(self):
            if self.path.split("?")[0] != "/api/save-print":
                return self._json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            host = (self.headers.get("Host") or "").split(":")[0]
            if host not in ("localhost", "127.0.0.1", "[::1]"):     # DNS rebinding 방지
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
            return self._json(HTTPStatus.OK, {"ok": True, "base": base, "png": png_name, "json": json_name})

    return Handler


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite 파일 (기본: data/plant-tree.db)")
    ap.add_argument("--exports-dir", default=os.path.join(ROOT, "exports", "prints"))
    args = ap.parse_args(argv)
    db_path = os.path.abspath(args.db)
    init_db(db_path)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(os.path.abspath(args.exports_dir), db_path))
    print("serving %s on http://localhost:%d/  (prints → %s, db → %s)" % (ROOT, args.port, os.path.abspath(args.exports_dir), db_path), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
