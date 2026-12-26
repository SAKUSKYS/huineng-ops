"""Local operator site and fixed, same-origin gateway to the supervision process."""

from http.client import HTTPException
import json
import mimetypes
from pathlib import Path
import sqlite3
import time
from urllib.parse import unquote

import service_health as health
from api_catalog import ApiUsage, CATALOG, catalog
from .architecture import ASSETS, STATUS
from . import notification_templates as templates
from .topology import Topology
from site_link import PATH as HEARTBEAT


HOST = "127.0.0.1"
SITE = Path(__file__).resolve().parent / "site"
# This file lives outside the web root and the customer/server export lists.
ARCHIVE = SITE.parents[2] / "内部资料" / "汇能智能-平台关系图.html"
CHECK = STATUS + "/check"
ARCHITECTURE = "/api/architecture"
TOPOLOGY = "/api/topology"
ROUTES = {CATALOG: "GET", "/api/health": "GET", "/api/service-health": "GET", STATUS: "GET", CHECK: "POST", ARCHITECTURE: "GET",
          TOPOLOGY: "GET", HEARTBEAT: "POST", **templates.METHODS}
LIMIT = 2 * 1024 * 1024
TIMEOUT = 8


class Handler(health.LocalHandler):
    timeout = 10

    def log_request(self, *args):
        pass

    def send(self, status, body, mime="application/json; charset=utf-8", *, allow=None):
        self.server.api_usage.response(self.path, self.command, status, self._api_start)
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if allow:
            self.send_header("Allow", allow)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, status, data, **kwargs):
        self.send(status, json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"), **kwargs)

    def dispatch(self):
        self._api_start = time.perf_counter()
        try:
            if self.path.startswith("/api/") or self.path == "/api" or self.path == HEARTBEAT:
                self.api()
            elif self.command in ("GET", "HEAD"):
                self.static()
            else:
                self.json(405, {"error": "页面仅供读取。"}, allow="GET, HEAD")
        except (ConnectionError, TimeoutError):
            pass

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = dispatch

    def api(self):
        if not health.local_request(self):
            return self.json(403, {"error": "仅限本机同源访问。"})
        method = ROUTES.get(self.path)
        if not method:
            return self.json(404, {"error": "接口不存在。"})
        if self.command != method:
            return self.json(405, {"error": "请求方法不受支持。"}, allow=method)
        if self.path in templates.METHODS:
            return self.notification_templates()
        if self.path == HEARTBEAT:
            # Only this POST path may be forwarded by a dedicated HTTPS ingress.
            # The existing loopback host/origin validation remains mandatory.
            receiver = self.server.topology.receiver if self.server.topology else None
            if receiver is None:
                return self.json(404, {"error": "未配置远程节点。"})
            return self.json(*receiver.receive(self.headers, self.rfile))
        if self.headers.get_all("Content-Length", []) not in ([], ["0"]) or "Transfer-Encoding" in self.headers:
            return self.json(400, {"error": "此接口不接受请求体。"})
        if self.path == CATALOG:
            routes = {path: (method,) for path, method in ROUTES.items()}
            return self.json(200, catalog("provider", "汇能智能服务平台", "本机服务", routes, usage=self.server.api_usage))
        if self.path == "/api/health":
            return self.json(200, {"ok": True, "role": "provider", "port": self.server.server_port})
        if self.path == "/api/service-health":
            required = ("status.js", "status.css", "status.html")
            if self.server.architecture is not None:
                required += ASSETS
            components = [
                health.component("api", "healthy", "主平台接口可用"),
                health.frontend(self.server.site, required=required),
            ]
            return self.json(200, health.report("provider", self.server, components))
        if self.path == TOPOLOGY:
            if self.server.topology is None:
                return self.json(503, {"error": "主平台尚未加载部署清单。"})
            return self.json(200, self.server.topology.snapshot())
        if self.path == ARCHITECTURE:
            if self.server.architecture is None:
                return self.json(503, {"error": "主平台尚未加载部署清单。"})
            return self.json(200, self.server.architecture.snapshot())
        self.proxy_monitor()

    def notification_templates(self):
        library = self.server.template_library
        lengths = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or "Content-Encoding" in self.headers:
            return self.json(400, {"error": "请求编码无效。"})
        try:
            if self.command == "GET":
                if lengths not in ([], ["0"]):
                    return self.json(400, {"error": "读取模板时不接受请求体。"})
                return self.json(200, library.snapshot(published_only=self.path == templates.PUBLISHED))
            # local_request already validated the single Host and Origin values.
            # A missing Origin is acceptable for local GET consumers only.
            if "Origin" not in self.headers or self.headers.get_all("X-Template-Editor", []) != ["1"]:
                return self.json(403, {"error": "请在服务平台内编辑模板。"})
            if (len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit()
                    or len(lengths[0]) > 6 or not 0 < int(lengths[0]) <= templates.MAX_BODY
                    or len(self.headers.get_all("Content-Type", [])) != 1
                    or self.headers.get_content_type() != "application/json"):
                return self.json(400, {"error": "请提交不超过 32 KiB 的 JSON 请求。"})
            raw = self.rfile.read(int(lengths[0]))
            if len(raw) != int(lengths[0]):
                return self.json(400, {"error": "请求体不完整。"})
            return self.json(200, library.update(self.path, templates.decode_request(raw)))
        except templates.Conflict as exc:
            return self.json(409, {"error": str(exc)})
        except ValueError as exc:
            return self.json(400, {"error": str(exc)})
        except (OSError, sqlite3.Error):
            return self.json(503, {"error": "通知模板存储暂不可用。"})

    def proxy_monitor(self):
        # No forwarded request headers, cookies, URL parameters, redirects or environment proxies.
        path = CHECK if self.command == "POST" else STATUS
        try:
            with health.local_response(self.server.monitor_port, self.command, path, TIMEOUT) as response:
                if response.status == 429:
                    return self.json(429, {"error": "检查正在进行或操作过快，请稍后再试。"})
                if response.status == 503:
                    return self.json(503, {"error": "监测服务暂时不可用。"})
                if response.status != 200 or response.headers.get_content_type() != "application/json":
                    raise ValueError
                raw = response.read(LIMIT + 1)
                if len(raw) > LIMIT or response.length:
                    raise ValueError
                data = json.loads(raw.decode("utf-8"))
                if not isinstance(data, dict) or not all(isinstance(data.get(k), list) for k in ("services", "events")):
                    raise ValueError
                body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except TimeoutError:
            return self.json(504, {"error": "监测服务响应超时。"})
        except (OSError, HTTPException, ValueError, RecursionError):
            return self.json(502, {"error": "无法取得监测数据，请检查本机监测服务。"})
        self.send(200, body)

    def static(self):
        try:
            path = unquote(self.path.partition("?")[0], errors="strict")
            if path == "/archives.html":
                if not health.local_request(self):
                    return self.json(403, {"error": "内部档案仅限本机服务平台访问。"})
                if not self.server.has_archive():
                    return self.json(404, {"error": "此服务平台未安装内部档案。"})
                return self.send(200, ARCHIVE.read_bytes(), "text/html; charset=utf-8")
            target = health.public_file(self.server.site, "index.html" if path == "/" else path)
            body = target.read_bytes()
        except (OSError, RuntimeError, ValueError):
            return self.json(404, {"error": "页面不存在。"})
        if target == self.server.site / "index.html":
            architecture = ' data-architecture="enabled" data-topology="enabled"' if self.server.architecture is not None else ""
            archive = ' data-archives="enabled"' if self.server.has_archive() else ""
            control = f' data-control-port="{self.server.control_port}"' if self.server.control_port else ""
            meta = (f'<meta name="service-status" content="enabled" '
                    f'data-port="{self.server.monitor_port}"{architecture}{archive}{control}>')
            body = body.replace(b"<!-- service-status -->", meta.encode("ascii"))
        mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix in {".js", ".mjs"}:
            mime = "text/javascript"
        if mime.startswith("text/"):
            mime += "; charset=utf-8"
        self.send(200, body, mime)


class ProviderServer(health.LocalServer):
    def has_archive(self):
        return self.site == SITE and ARCHIVE.is_file() and ARCHIVE.resolve() == ARCHIVE

    def __init__(self, port, monitor_port, *, instance_id="provider", site=SITE, architecture=None,
                 topology_config=None, topology_projects=None, template_db=None):
        if not 0 <= port <= 65535 or not 1 <= monitor_port <= 65535 or port == monitor_port:
            raise ValueError("请为主平台与监测服务指定不同的有效端口。")
        self.instance_id = health.validate_instance_id(instance_id)
        self.api_usage = ApiUsage({path: (method,) for path, method in ROUTES.items()})
        self.monitor_port = monitor_port
        self.architecture = architecture
        # Only validated loopback deployment targets can supply the control link.
        # Do not derive it from remote topology, monitoring payloads or demo data.
        self.control_port = next((t.port for t in architecture.targets if t.role == "control"
                                  and type(t.port) is int and 1 <= t.port <= 65535), None) if architecture else None
        self.topology = Topology(architecture, topology_config, topology_projects) if architecture else None
        self.site = Path(site).resolve()
        template_db = Path(template_db or SITE.parents[1] / "data" / self.instance_id / "notification-templates.sqlite3").resolve()
        if template_db.is_relative_to(self.site) or template_db.is_relative_to(SITE):
            raise ValueError("通知模板库不能放在站点公开目录。")
        self.template_library = templates.TemplateLibrary(template_db)
        self.started = time.monotonic()
        super().__init__((HOST, port), Handler)
        if self.server_port == monitor_port:
            self.server_close()
            raise ValueError("主平台端口不可与监测服务相同。")
