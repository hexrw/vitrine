"""Vitrine web server: the UI, a small JSON API and the stored files.

Standard library only. Idle cost is nil: sessions are re-read from disk when
the UI asks, at most once every few seconds.
"""
import json
import mimetypes
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

from . import sessions, store

UI_DIR = os.path.join(store.ROOT, "ui")
SYNC_EVERY = 4.0
_sync_lock = threading.Lock()
_last_sync = [0.0]


def maybe_sync(conn):
    with _sync_lock:
        if time.time() - _last_sync[0] < SYNC_EVERY:
            return
        _last_sync[0] = time.time()
        try:
            sessions.sync_live(conn)
        except Exception as exc:  # the board still works from what is stored
            print("sync failed: %s" % exc, flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "vitrine"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def handle(self):
        try:
            BaseHTTPRequestHandler.handle(self)
        except (ConnectionResetError, BrokenPipeError):
            pass  # the browser dropped an idle connection

    # ------------------------------------------------------------ helpers

    def send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status, message):
        self.send_json({"error": message}, status)

    def send_file(self, path, cache="no-cache", download_name=None, stored=False):
        try:
            size = os.path.getsize(path)
            fh = open(path, "rb")
        except OSError:
            return self.send_error_json(404, "not found")
        mime = store.guess_mime(path)
        if mime.startswith("text/") or mime in ("application/json", "application/javascript"):
            mime += "; charset=utf-8"
        start, end, status = 0, size - 1, 200
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
        if m and (m.group(1) or m.group(2)) and size:
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            if start > end:
                fh.close()
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            status = 206
        length = end - start + 1 if size else 0
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        if stored and mime.startswith(("text/html", "image/svg")):
            # stored pages may run their own scripts but never as this site
            self.send_header("Content-Security-Policy", "sandbox allow-scripts")
        if status == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        if download_name:
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % download_name)
        self.end_headers()
        if self.command != "HEAD":
            fh.seek(start)
            left = length
            try:
                while left > 0:
                    chunk = fh.read(min(1 << 16, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass
        fh.close()

    def same_origin(self):
        """Refuse writes that another website's page tries to make."""
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return urlparse(origin).netloc == self.headers.get("Host")

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    # ------------------------------------------------------------- routes

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        url = urlparse(self.path)
        path = unquote(url.path)
        if path.startswith("/api/"):
            return self.api_get(path)
        if path.startswith("/files/"):
            target = store.object_path(path[len("/files/"):])
            if not target:
                return self.send_error_json(404, "not found")
            name = os.path.basename(target) if "download=1" in (url.query or "") else None
            return self.send_file(target, cache="private, max-age=3600", download_name=name,
                                  stored=True)
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        target = os.path.realpath(os.path.join(UI_DIR, rel))
        if not target.startswith(os.path.realpath(UI_DIR) + os.sep) or not os.path.isfile(target):
            return self.send_error_json(404, "not found")
        self.send_file(target)

    def api_get(self, path):
        conn = store.connect()
        try:
            if path == "/api/sessions":
                maybe_sync(conn)
                return self.send_json({
                    "host": store.HOST, "now": store.now_ms(),
                    "sessions": store.list_sessions(conn)})
            m = re.match(r"/api/sessions/([\w.-]+)$", path)
            if m:
                maybe_sync(conn)
                row = conn.execute("SELECT * FROM sessions WHERE id=?", (m.group(1),)).fetchone()
                if row is None:
                    return self.send_error_json(404, "no such session")
                return self.send_json({
                    "session": dict(row), "items": store.session_items(conn, m.group(1)),
                    "now": store.now_ms()})
            return self.send_error_json(404, "not found")
        finally:
            conn.close()

    def do_POST(self):
        if not self.same_origin():
            return self.send_error_json(403, "cross-origin write refused")
        data = self.read_json()
        m = re.match(r"/api/sessions/([\w.-]+)$", urlparse(self.path).path)
        if not m:
            return self.send_error_json(404, "not found")
        conn = store.connect()
        try:
            fields = {k: data[k] for k in ("archived", "summary", "ticket", "pr_url", "name")
                      if k in data}
            if "archived" in fields:
                fields["archived"] = 1 if fields["archived"] else 0
            store.set_session(conn, m.group(1), **fields)
            self.send_json({"ok": True})
        finally:
            conn.close()

    def do_DELETE(self):
        if not self.same_origin():
            return self.send_error_json(403, "cross-origin write refused")
        m = re.match(r"/api/items/(\d+)$", urlparse(self.path).path)
        if not m:
            return self.send_error_json(404, "not found")
        conn = store.connect()
        try:
            self.send_json({"ok": store.delete_item(conn, int(m.group(1)))})
        finally:
            conn.close()


def config():
    """Settings written by install.sh; the environment wins over the file."""
    try:
        with open(os.path.join(store.home(), "config.json")) as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def default_port():
    return int(os.environ.get("VITRINE_PORT") or config().get("port") or 4747)


def default_host():
    return os.environ.get("VITRINE_HOST") or config().get("host") or "127.0.0.1"


def base_url():
    explicit = os.environ.get("VITRINE_URL") or config().get("url")
    if explicit:
        return explicit.rstrip("/")
    host = default_host()
    return "http://%s:%d" % ("localhost" if host in ("127.0.0.1", "0.0.0.0") else host,
                             default_port())


def serve(host=None, port=None):
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("video/webm", ".webm")
    host, port = host or default_host(), port or default_port()
    store.connect().close()
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    print("vitrine on http://%s:%d  data: %s" % (host, port, store.home()), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
