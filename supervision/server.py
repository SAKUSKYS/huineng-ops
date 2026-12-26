"""python -m supervision"""

import json
from pathlib import Path
import sqlite3
import time

from service_health import LocalHandler, LocalServer, local_request, public_file

from .history import History
from .monitor import Monitor

ROOT = Path(__file__).resolve().parents[1]
STATIC = {
    "/": ("status.html", "text/html"),
    "/status.html": ("status.html", "text/html"),
    "/status.js": ("status.js", "text/javascript"),
    "/status.css": ("status.css", "text/css"),
}


class Handler(LocalHandler):
    timeout = 5

    def log_message(self, *args):
        pass

    def send(self, status, payload, mime="application/json"):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "base-uri 'none'; frame-ancestors 'none'; object-src 'none'")
        self.end_headers()
        try:
            self.wfile.write(payload)
        except ConnectionError:
            pass

    def do_GET(self):
        monitor = self.server.monitor
        path = self.path.partition("?")[0]
        if path in STATIC:
            filename, mime = STATIC[path]
            try:
                return self.send(200, public_file(ROOT / "provider" / "site", filename).read_bytes(), mime)
            except (OSError, RuntimeError, ValueError):
                return self.send(404, {"error": "监测页面资源未安装"})
        if not local_request(self):
            return self.send(403, {"error": "仅限本机同源访问"})
        if self.path == "/api/health":
            ready = monitor.ready()
            return self.send(200 if ready else 503, dict(ok=ready, role="monitor", port=self.server.server_port,
                                                      uptimeSeconds=int(time.monotonic() - monitor.boot)))
        if self.path == "/api/service-status":
            return self.snapshot()
        self.send(404, {"error": "接口不存在"})

    def snapshot(self):
        try:
            response = self.server.monitor.snapshot()
        except sqlite3.Error:
            return self.send(503, {"error": "监测记录不可用"})
        self.send(200, response)

    def do_POST(self):
        if not local_request(self):
            return self.send(403, {"error": "仅限本机同源访问"})
        if self.path != "/api/service-status/check":
            return self.send(404, {"error": "接口不存在"})
        if self.headers.get_all("Content-Length", []) not in ([], ["0"]) or "Transfer-Encoding" in self.headers:
            return self.send(400, {"error": "检查不接受参数"})
        try:
            checked = self.server.monitor.check(manual=True)
        except sqlite3.Error:
            return self.send(503, {"error": "监测记录不可用"})
        if not checked:
            return self.send(429, {"error": "检查正在进行或操作过快，请稍后再试"})
        self.snapshot()


class MonitorServer(LocalServer):
    def __init__(self, targets, interval, timeout, db_path):
        path = Path(db_path).resolve()
        if path.suffix.lower() not in (".db", ".sqlite", ".sqlite3"):
            raise ValueError("请为服务监测指定 .sqlite3、.sqlite 或 .db 文件")
        if any(path.is_relative_to(root.resolve()) for root in (ROOT / "dist", ROOT / "provider" / "site")):
            raise ValueError("监测库不能放入公开的前端目录")
        super().__init__(("127.0.0.1", targets[-1].port), Handler)
        try:
            self.monitor = Monitor(History(path), targets, interval, timeout)
        except Exception:
            self.server_close()
            raise

    def serve_forever(self, poll_interval=0.2):
        self.monitor.start()
        try:
            super().serve_forever(poll_interval)
        finally:
            self.monitor.stop()
