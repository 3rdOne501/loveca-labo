#!/usr/bin/env python3
"""Loveca ローカル配信用: JS/CSS/HTML を no-cache で返す（ES モジュールの古いキャッシュ対策）。

POST /__loveca/save-photo は PNG を macOS の写真アプリへ入れる。
"""
from __future__ import annotations

import json
import os
import re
import socketserver
import subprocess
import sys
import tempfile
import http.server


PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
MAX_PHOTO_BYTES = 40 * 1024 * 1024
_FILENAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class LovecaDevTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


class LovecaDevHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        path = self.path.split("?", 1)[0]
        if path.endswith((".js", ".css", ".html", ".json", ".webmanifest")) or path in ("/", ""):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        return

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/__loveca/save-photo":
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_PHOTO_BYTES:
            self._send_json(400, {"ok": False, "error": "画像サイズが不正です"})
            return
        data = self.rfile.read(length)
        if len(data) != length or not data.startswith(PNG_MAGIC):
            self._send_json(400, {"ok": False, "error": "PNG ではありません"})
            return
        name = os.path.basename(self.headers.get("X-Loveca-Filename") or "loveca-board.png")
        if not _FILENAME_RE.fullmatch(name) or not name.lower().endswith(".png"):
            name = "loveca-board.png"
        fd, tmp = tempfile.mkstemp(prefix="loveca-board-", suffix="-" + name)
        try:
            os.write(fd, data)
        finally:
            os.close(fd)
        try:
            if sys.platform != "darwin":
                self._send_json(501, {"ok": False, "error": "写真アプリは macOS だけで使えます"})
                return
            saved = _import_into_photos(tmp)
            if not saved["ok"]:
                self._send_json(500, saved)
                return
            self._send_json(200, {"ok": True})
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass


def _frontmost_app() -> str:
    try:
        proc = subprocess.run(
            [
                "osascript",
                "-e",
                'tell application "System Events" to get name of first application process whose frontmost is true',
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    name = (proc.stdout or "").strip()
    if not name or any(ch in name for ch in '"\\\n\r'):
        return ""
    return name


def _import_into_photos(path: str) -> dict:
    front = _frontmost_app()
    script = "\n".join(
        [
            "on run argv",
            'tell application "Photos" to import POSIX file (item 1 of argv) skip check duplicates true',
            "end run",
        ]
    )
    try:
        proc = subprocess.run(
            ["osascript", "-e", script, path],
            capture_output=True,
            text=True,
            timeout=120,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "写真アプリへの保存が時間切れになりました"}
    except OSError as exc:
        return {"ok": False, "error": str(exc)}
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip().splitlines()
        detail = err[-1] if err else "写真アプリへ保存できませんでした"
        if len(detail) > 180:
            detail = detail[:180]
        return {"ok": False, "error": detail}
    if front and front != "Photos":
        try:
            subprocess.run(
                ["osascript", "-e", f'tell application "{front}" to activate'],
                capture_output=True,
                text=True,
                timeout=5,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass
    return {"ok": True}


def main() -> None:
    if len(sys.argv) < 3:
        print("usage: loveca_dev_server.py PORT ROOT_DIR", file=sys.stderr)
        sys.exit(2)
    port = int(sys.argv[1])
    root = os.path.abspath(sys.argv[2])
    os.chdir(root)
    with LovecaDevTCPServer(("127.0.0.1", port), LovecaDevHandler) as httpd:
        httpd.serve_forever()


if __name__ == "__main__":
    main()
