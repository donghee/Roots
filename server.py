#!/usr/bin/env python3
"""
plant-tree-design 로컬 서버 (표준 라이브러리만 사용).

  python3 server.py [--port 8000] [--host 127.0.0.1] [--exports-dir exports/prints]

 - 기존 `python3 -m http.server 8000` 처럼 프로젝트 폴더를 정적으로 serving 한다 (http://localhost:8000/).
 - POST /api/save-print : 출력 기록(PNG + 같은 basename 의 JSON)을 exports/prints/ 에 한 쌍으로 저장한다.
     요청 JSON : { "png": "<base64 PNG>", "metadata": { ..., "seedId": "seed-ragweed", ... } }
     응답 JSON : { "ok": true, "base": "2026-10-08_143012_ragweed", "png": "...png", "json": "...json" }
 - 파일명: YYYY-MM-DD_HHmmss_<seed 영문 slug>.png / .json. 같은 이름이 있으면 _2, _3 … 을 붙인다 (덮어쓰지 않는다).
 - 쓰기 endpoint 가 있으므로 기본으로 127.0.0.1 에만 bind 한다.
"""
import argparse
import base64
import binascii
import json
import os
import re
import sys
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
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


def make_handler(exports_dir):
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
    ap.add_argument("--exports-dir", default=os.path.join(ROOT, "exports", "prints"))
    args = ap.parse_args(argv)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(os.path.abspath(args.exports_dir)))
    print("serving %s on http://localhost:%d/  (prints → %s)" % (ROOT, args.port, os.path.abspath(args.exports_dir)), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
