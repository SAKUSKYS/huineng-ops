"""Isolated operator HTTP tests, without a delivery transport."""
from copy import deepcopy
import http.client
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from provider.notification_templates import DEFAULTS, LIBRARY, DRAFT, PUBLISH, PUBLISHED, validate_templates
from provider.server import ProviderServer


class TemplatesTest(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(TemporaryDirectory())
        self.path = Path(root) / "notifications.sqlite3"
        self.app = self.start()

    def start(self):
        app = ProviderServer(0, 1, template_db=self.path)
        self.addCleanup(app.server_close)
        self.addCleanup(app.shutdown)
        Thread(target=app.serve_forever, kwargs={"poll_interval": .05}, daemon=True).start()
        return app

    def fetch(self, url, data=None, want=200, origin=True, **extra):
        headers = {}
        if data is not None:
            headers.update({"Content-Type": "application/json", "X-Template-Editor": "1"})
            if origin:
                headers["Origin"] = f"http://127.0.0.1:{self.app.server_port}"
        headers.update(extra)
        raw = data if isinstance(data, bytes) else (json.dumps(data).encode() if data is not None else None)
        conn = http.client.HTTPConnection("127.0.0.1", self.app.server_port, timeout=3)
        try:
            conn.request("POST" if data is not None else "GET", url, body=raw, headers=headers)
            response = conn.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, want, result)
            return result
        finally:
            conn.close()

    def test_save_and_publish_are_distinct_and_survive_restart(self):
        original = self.fetch(PUBLISHED)
        self.assertEqual(original, {"revision": 0, "templates": DEFAULTS})
        self.fetch(PUBLISH, {"version": 0}, 409)
        current = self.fetch(LIBRARY)
        draft = current["templates"]
        draft["controlSms"]["templateId"] = "OTP-02"
        draft["alarmEmail"]["subject"] = "{site} · {level}"
        payload = dict(version=0, templates=draft)
        saved = self.fetch(DRAFT, payload)
        self.assertEqual(saved["version"], 1)
        self.assertEqual(self.fetch(PUBLISHED), original)
        self.fetch(DRAFT, payload, 409)
        self.fetch(PUBLISH, {"version": 0}, 409)
        self.assertEqual(self.fetch(PUBLISH, {"version": 1})["revision"], 1)
        self.app.shutdown()
        self.app = self.start()
        self.assertEqual(self.fetch(PUBLISHED), {"revision": 1, "templates": draft})
        self.fetch(PUBLISH, {"version": 2}, 409)
        self.fetch(DRAFT, {"version": 2, "templates": DEFAULTS})
        self.assertEqual(self.fetch(PUBLISHED)["templates"], draft)
        self.assertEqual(self.fetch(PUBLISH, {"version": 3})["revision"], 2)

    def test_same_origin_only_and_strict_request_shape(self):
        data = dict(version=0, templates=DEFAULTS)
        self.fetch(DRAFT, data, 403, origin=False)
        self.fetch(DRAFT, data, 403, Origin="http://other")
        self.fetch(DRAFT, data, 403, **{"X-Template-Editor":""})
        self.fetch(DRAFT, data, 403, **{"Sec-Fetch-Site":"cross-site"})
        self.fetch(PUBLISHED, want=403, Origin="http://other")
        self.fetch(PUBLISHED, data, 405)
        self.fetch(PUBLISH, want=405)
        self.fetch(DRAFT, b'{"version":0,"version":0}', 400)
        self.fetch(DRAFT, data, 400, **{"Content-Type":"text/plain"})
        self.fetch(DRAFT, dict(data, version=True), 400)
        self.fetch(DRAFT, dict(data, unexpected=True), 400)
        self.fetch(DRAFT, b"x"*33000, 400)
        self.assertEqual(self.fetch(PUBLISHED)["revision"], 0)

    def test_invalid_fields_and_placeholders(self):
        validate_templates(DEFAULTS)
        for key, field, invalid in [
            ("alarmEmail", "subject", "{code}"), ("alarmEmail", "subject", "A\r\nBcc: x"),
            ("controlSms", "body", "{code}"), ("controlSms", "body", "{minutes}"),
            ("alarmSms", "body", "{{message}}"), ("recoveryEmail", "body", "缺少告警内容"),
            ("recoverySms", "signature", "【签名】"), ("alarmSms", "templateId", "id\n"),
            ("controlSms", "templateId", "x" * 65), ("alarmEmail", "body", "{message}" + "字"*2000),
            ("alarmSms", "unexpected", "x"), ("alarmSms", "body", None),
        ]:
            with self.subTest(key=key, field=field):
                items = deepcopy(DEFAULTS)
                items[key][field] = invalid
                self.fetch(DRAFT, dict(version=0, templates=items), 400)
        self.assertEqual(self.fetch(LIBRARY)["version"], 0)
