"""Local control console and authenticated, instance-scoped customer endpoints."""

from hmac import compare_digest
from http.cookies import CookieError, SimpleCookie
import json
from pathlib import Path
import sqlite3
import time

from customer_accounts import AccountError
import service_health as health
from .store import Error, Store, SESSION_SECONDS


SITE = Path(__file__).resolve().parent / "site"
FILES = {"index.html": "text/html", "app.js": "text/javascript", "style.css": "text/css"}
API = "/api/control/"
INTERNAL = {"/internal/" + name for name in ("policy", "ack", "exchange", "logout")}


class Handler(health.LocalHandler):
    timeout = 5

    def log_message(self, *args):
        pass

    def send(self, value, status=200, mime="application/json", cookie=None):
        raw = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; "
                         "form-action 'self'; object-src 'none'; base-uri 'none'")
        if cookie is not None:
            self.send_header("Set-Cookie", f"{self.server.cookie}={cookie}; Path={API}; "
                             f"HttpOnly; SameSite=Strict; Max-Age={SESSION_SECONDS if cookie else 0}")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def body(self):
        headers = self.headers
        if (len(headers.get_all("Content-Length", [])) != 1 or
                not headers["Content-Length"].isascii() or not headers["Content-Length"].isdigit() or
                not 0 < int(headers["Content-Length"]) <= 65536):
            raise Error("请求体无效或过大。", 413)
        if headers.get_content_type() != "application/json" or len(headers.get_all("Content-Type", [])) != 1:
            raise Error("请提交 JSON。", 415)
        value = json.loads(self.rfile.read(int(headers["Content-Length"])).decode("utf-8"))
        if not isinstance(value, dict):
            raise Error("需要 JSON 对象。")
        return value

    def route(self):
        path = self.path
        headers = self.headers
        server = self.server
        if "Transfer-Encoding" in headers:
            raise Error("不支持分段请求。")
        if self.command in ("GET", "HEAD") and path in ("/", *("/" + f for f in FILES)):
            # Permit direct navigation from the provider site, never cross-origin API reads.
            if (self.client_address[0] != "127.0.0.1" or
                    headers.get_all("Host") not in ([f"127.0.0.1:{server.server_port}"], [f"localhost:{server.server_port}"])):
                raise Error("仅限本机访问。", 403)
            asset = path[1:] or "index.html"
            return self.send(health.public_file(SITE, asset).read_bytes(), mime=FILES[asset])
        if not health.local_request(self):
            raise Error("仅限本机同源访问。", 403)
        if self.command == "GET" and path == "/api/health":
            return self.send(dict(ok=True, role="control", port=server.server_port))
        if self.command == "GET" and path == "/api/service-health":
            return self.send(server.snapshot())
        action = path.rsplit("/", 1)[-1]
        if path in INTERNAL and self.command == "POST":
            if "Origin" in headers or "Sec-Fetch-Site" in headers:
                raise Error("不接受浏览器请求。", 403)
            data = self.body()
            key = data.get("instanceId")
            auth = headers.get("Authorization", "")
            if (not isinstance(key, str) or key not in server.secrets_by_id or
                    not auth.isascii() or len(headers.get_all("Authorization", [])) != 1 or
                    not compare_digest(auth, "Bearer " + server.secrets_by_id[key])):
                raise Error("实例凭据无效。", 403)
            target = server.store.target(data)
            if data.get("tenantId") != target.tenant_id:
                raise Error("实例与租户不匹配。", 403)
            return self.send(server.store.internal(action, data, target))
        if not path.startswith(API) or path != API + action:
            raise Error("接口不存在。", 404)
        if self.command != ("GET" if action == "state" else "POST"):
            raise Error("请求方法不受支持。", 405)
        if self.command == "POST" and "Origin" not in headers:
            raise Error("缺少请求来源。", 403)
        cookies = SimpleCookie(headers.get("Cookie", ""))
        token = cookies[server.cookie].value if server.cookie in cookies else ""
        data = self.body() if self.command == "POST" else {}
        result, cookie = server.store.command(action, data, token, headers.get("X-CSRF-Token", ""))
        if result.get("user") and result["user"]["administrator"]:
            result["providerPort"] = server.provider_port
        self.send(result, cookie=cookie)

    def dispatch(self):
        try:
            self.route()
        except (Error, AccountError) as exc:
            self.send({"error": str(exc)}, exc.status)
        except (ValueError, RecursionError, CookieError):
            self.send({"error": "请求格式错误。"}, 400)
        except (ConnectionError, TimeoutError):
            pass
        except (sqlite3.Error, OSError):
            self.send({"error": "控制中心存储暂时不可用。"}, 503)

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_OPTIONS = do_PATCH = dispatch


class ControlServer(health.LocalServer):
    def __init__(self, port, db, targets, *, instance_id="control", secrets_by_id, provider_port=18732):
        self.instance_id = health.validate_instance_id(instance_id)
        self.provider_port = provider_port
        self.secrets_by_id = dict(secrets_by_id)
        targets = [t for t in targets if t.role == "customer"]
        if (set(self.secrets_by_id) != {t.id for t in targets}
                or any(not isinstance(s, str) or not s.isascii() or not s.strip() for s in self.secrets_by_id.values())
                or len(set(self.secrets_by_id.values())) != len(targets)):
            raise ValueError("每个客户实例须有独立的服务凭据。")
        self.started = time.monotonic()
        super().__init__(("127.0.0.1", port), Handler)
        try:
            self.cookie = f"huineng_control_{self.server_port}"
            self.store = Store(db, targets)
        except Exception:
            self.server_close()
            raise

    def snapshot(self):
        try:
            with self.store.transaction(False) as db:
                db.execute("SELECT 1 FROM control_users LIMIT 1")
                db.execute("SELECT 1 FROM control_instances LIMIT 1")
            database = health.component("database", "healthy", "控制中心数据库可读")
        except sqlite3.Error:
            database = health.component("database", "down", "控制中心数据库不可用")
        return health.report("control", self, [health.component("api", "healthy", "控制中心接口可用"),
                                               database, health.frontend(SITE, required=FILES)])
