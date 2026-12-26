"""Run from project root with python -m unittest supervision.test_supervision."""

from contextlib import closing, contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import socket
import sqlite3
from tempfile import TemporaryDirectory
from threading import Thread
import time
import unittest

from .config import configuration
from .history import History, iso
from .monitor import Monitor, Result, probe
from .server import MonitorServer


def port():
    with closing(socket.socket()) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def serving(server):
    with server:
        thread = Thread(target=server.serve_forever, args=(0.05,))
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join(5)
            assert not thread.is_alive()


class FakeCustomer(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        mode = self.server.mode
        self.server.paths.append(self.path)
        if mode == "delay":
            time.sleep(0.6)
            return
        status = "degraded" if mode == "degraded" else "healthy"
        body = json.dumps(dict(
            status=status, role="customer", instanceId="wrong" if mode == "wrong" else "customer",
            checkedAt=iso(time.time() - (120 if mode == "old" else 0)), uptimeSeconds=1, secret="hidden",
            components=[dict(key="api", message="示例", status=status, secret="hidden")],
            summary=dict(sites=1, devices=4, onlineDevices=3, simulated=True, lastSampleAt=None, secret="hidden"),
        )).encode()
        if mode == "invalid":
            body = b"{"
        if mode == "large":
            body += b" " * 65536
        self.send_response(302 if mode == "redirect" else 200)
        self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/unexpected")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def request(server, path="/api/service-status", method="GET", headers=None, body=None):
    with closing(HTTPConnection("127.0.0.1", server.server_port, timeout=3)) as conn:
        conn.request(method, path, headers=headers or {}, body=body)
        with conn.getresponse() as response:
            data = response.read()
            return response.status, json.loads(data) if response.headers.get_content_type() == "application/json" else data


class TestSupervision(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "test.sqlite3"
        self.fake = self.enterContext(serving(ThreadingHTTPServer(("127.0.0.1", 0), FakeCustomer)))
        self.fake.paths, self.fake.mode = [], "healthy"
        self.targets, *_ = configuration(port(), port(), self.fake.server_port)

    def test_parallel_background_monitor_and_request_rules(self):
        with serving(MonitorServer(self.targets, 2, 0.3, self.db)) as server:
            deadline = time.monotonic() + 6
            while True:
                code, status = request(server)
                if status["services"][0]["samples24h"] >= 2 or time.monotonic() > deadline:
                    break
                time.sleep(0.05)
            self.assertEqual(code, 200)
            provider, customer, monitor = status["services"]
            self.assertGreaterEqual(provider["samples24h"], 2)
            self.assertEqual(provider["status"], "down")
            self.assertEqual(provider["samples24h"], provider["consecutiveFailures"])
            self.assertEqual(provider["uptime24h"], 0)
            self.assertEqual(customer["summary"]["onlineDevices"], 3)
            self.assertEqual(customer["uptime24h"], 100)
            self.assertEqual(monitor["status"], "healthy")
            self.assertEqual(len(status["events"]), 1)
            self.assertNotIn("hidden", json.dumps(status))
            self.assertTrue(request(server, "/api/health")[1]["ok"])
            for path in ("/", "/status.js", "/status.css"):
                self.assertEqual(request(server, path)[0], 200)
            check = (server, "/api/service-status/check", "POST")
            for headers in ({"Host": "elsewhere"}, {"Origin": "null"}, {"Sec-Fetch-Site": "cross-site"},
                            {"X-Forwarded-For": "127.0.0.1"}):
                self.assertEqual(request(*check, headers=headers)[0], 403)
            self.assertEqual(request(*check, body=b"{}")[0], 400)
            self.assertEqual(request(server, "/api/service-status?url=bad")[0], 404)
            self.assertEqual(request(server, "/../index.html")[0], 404)
            self.fake.mode = "degraded"
            code, update = request(*check, headers={"Origin": f"http://127.0.0.1:{server.server_port}"})
            self.assertEqual(code, 200)
            self.assertEqual(update["services"][1]["status"], "degraded")
            self.assertEqual(request(*check)[0], 429)
        self.assertFalse(server.monitor.thread.is_alive())

    def test_probe_rejects_malformed_stale_wrong_redirect_slow(self):
        for mode in ("invalid", "large", "old", "wrong", "redirect", "delay"):
            with self.subTest(mode=mode):
                self.fake.mode = mode
                result = probe(self.targets[1], 0.2)
                self.assertEqual(result.status, "down")
                self.assertIsNone(result.details["summary"])
                if mode == "delay":
                    self.assertIn("超时", result.message)
        self.assertEqual(self.fake.paths, ["/api/service-health"] * 6)

    def test_recovery_restart_expiry_and_retention(self):
        store = History(self.db)
        customer = self.targets[1]
        started = time.time() - 100
        for mode in ("healthy", "degraded", "invalid", "invalid"):
            self.fake.mode = mode
            store.record([(customer, probe(customer, 1))], 30)
        status = store.snapshot([customer], 15, 30, started)
        self.assertEqual(status["services"][0]["consecutiveFailures"], 3)
        self.assertEqual(status["services"][0]["uptime24h"], 25)
        self.assertEqual(len(status["events"]), 2)
        time.sleep(0.01)
        monitor = Monitor(History(self.db), [customer], 15, 1)
        old = monitor.snapshot()["services"][0]
        self.assertEqual(old["status"], "unknown")
        self.assertEqual(old["samples24h"], 4)
        self.fake.mode = "healthy"
        monitor.check()
        recovered = monitor.snapshot()
        self.assertEqual(recovered["services"][0]["consecutiveFailures"], 0)
        self.assertEqual(recovered["events"][0]["toStatus"], "healthy")
        self.assertEqual(recovered["events"][0]["fromStatus"], "down")
        with closing(store.connect()) as db, db:
            db.execute("UPDATE service_samples SET at=at-90")
        expired = store.snapshot([customer], 15, 30, started)["services"][0]
        self.assertEqual(expired["status"], "unknown")
        self.assertIsNone(expired["summary"])
        now = time.time()
        store.record([(self.targets[0], Result(now - 26 * 3600, "down", 2, "失败", {}))], 30)
        with closing(store.connect()) as db:
            self.assertIsNone(store.latest(db, self.targets[0].key))

    def test_local_config_and_database_isolation(self):
        first = dict(role="customer", name="甲", id="first", port=12341, tenantId="A", db="unused")
        second = dict(first, name="乙", id="second", port=12342, tenantId="B")
        cfg = dict(services=[first, second], monitorPort=12343)
        path = self.db.with_suffix(".json")
        path.write_text(json.dumps(cfg))
        targets, *_ = configuration(config=path)
        self.assertEqual([t.port for t in targets], [12341, 12342, 12343])
        self.assertEqual(targets[1].tenant_id, "B")
        for change in (dict(port=True), dict(port=12341), dict(port=70000), dict(id="first"), dict(id="monitor"),
                       dict(host="example.invalid"), dict(url="http://127.0.0.1"), dict(role="other")):
            with self.subTest(change=change), self.assertRaises(ValueError):
                configuration(config=dict(services=[first, dict(second, **change)]))
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("CREATE TABLE published(doc TEXT)")
        before = self.db.read_bytes()
        with self.assertRaises(ValueError):
            History(self.db)
        self.assertEqual(before, self.db.read_bytes())


if __name__ == "__main__":
    unittest.main()
