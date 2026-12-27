"""Isolated operator HTTP tests, without a delivery transport."""
from copy import deepcopy
import http.client
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from provider.notification_templates import (
    DEFAULTS, LIBRARY, DRAFT, PUBLISH, PUBLISHED, HISTORY, RESTORE, PAGE_SIZE, validate_templates,
)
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

    def test_archive_pages_are_stable_read_only_and_exclude_drafts(self):
        self.assertEqual(self.fetch(HISTORY, dict(version=0, before=0)), dict(items=[], nextBefore=None))
        self.assertFalse(self.path.exists())
        revision = PAGE_SIZE + 2
        for index in range(revision):
            item = deepcopy(DEFAULTS)
            item["alarmSms"]["signature"] = f"通知{index + 1}"
            self.fetch(DRAFT, dict(version=2 * index, templates=item))
            self.fetch(PUBLISH, dict(version=2 * index + 1))
        item["alarmSms"]["signature"] = "未发布"
        state = self.fetch(DRAFT, dict(version=2 * revision, templates=item))
        version = state["version"]
        page = self.fetch(HISTORY, dict(version=version, before=0))
        self.assertEqual([row["revision"] for row in page["items"]], list(range(revision, 2, -1)))
        self.assertEqual(page["nextBefore"], 3)
        self.assertEqual(page["items"][0]["templates"], state["published"])
        self.assertEqual(page["items"][0]["publishedAt"], state["publishedAt"])
        older = self.fetch(HISTORY, dict(version=version, before=page["nextBefore"]))
        self.assertEqual([row["revision"] for row in older["items"]], [2, 1])
        self.assertIsNone(older["nextBefore"])
        self.assertEqual(self.fetch(LIBRARY), state)
        self.fetch(HISTORY, dict(version=version-1, before=0), 409)

    def test_selective_restore_only_updates_draft_and_preserves_concurrent_edits(self):
        self.fetch(DRAFT, dict(version=0, templates=DEFAULTS))
        self.fetch(PUBLISH, dict(version=1))
        changed = deepcopy(DEFAULTS)
        changed["alarmSms"]["templateId"] = "ALARM_02"
        changed["recoveryEmail"]["subject"] = "站点恢复"
        changed["controlSms"]["templateId"] = "OTP_02"
        self.fetch(DRAFT, dict(version=2, templates=changed))
        self.fetch(PUBLISH, dict(version=3))
        saved = self.fetch(PUBLISHED)
        changed["alarmEmail"]["subject"] = "保留未发布的字段"
        current = self.fetch(DRAFT, dict(version=4, templates=changed))
        payload = dict(version=4, revision=1, keys=["alarmSms", "recoveryEmail"])
        self.fetch(RESTORE, payload, 409)
        self.assertEqual(self.fetch(LIBRARY), current)
        restored = self.fetch(RESTORE, dict(payload, version=5))
        self.assertEqual((restored["version"], restored["revision"]), (6, 2))
        self.assertEqual(self.fetch(PUBLISHED), saved)
        for key in DEFAULTS:
            expected = DEFAULTS if key in payload["keys"] else changed
            self.assertEqual(restored["templates"][key], expected[key])
        self.fetch(RESTORE, dict(payload, version=6), 409)  # already matches
        self.fetch(PUBLISH, dict(version=5), 409)
        self.assertEqual(self.fetch(PUBLISH, dict(version=6))["revision"], 3)
        self.assertEqual(self.fetch(PUBLISHED)["templates"], restored["templates"])
        archive = self.fetch(HISTORY, dict(version=7, before=0))["items"]
        self.assertEqual(archive[1]["templates"], saved["templates"])
        self.assertEqual(archive[2]["templates"], DEFAULTS)

    def test_archive_only_accepts_editor_requests_and_supported_recovery_keys(self):
        restore = dict(version=0, revision=1, keys=["alarmSms"])
        for route, data in ((RESTORE, restore), (HISTORY, dict(version=0, before=0))):
            self.fetch(route, want=405)
            self.fetch(route, data, 403, origin=False)
            self.fetch(route, data, 403, **{"X-Template-Editor": ""})
            self.fetch(route, data, 403, Origin="https://example.org")
            self.fetch(route, dict(data, templates=DEFAULTS), 400)
            self.fetch(route, dict(data, version=False), 400)
        for invalid in (-1, 1.5, True, "1", None, 2**53):
            self.fetch(HISTORY, dict(version=0, before=invalid), 400)
            self.fetch(RESTORE, dict(restore, revision=invalid), 400)
        for keys in ([], "alarmSms", ["controlSms"], ["alarmEmail", "controlSms"], ["unknown"],
                     ["alarmSms", "alarmSms"], [{}], [None]):
            self.fetch(RESTORE, dict(restore, keys=keys), 400)
        self.fetch(RESTORE, dict(restore, revision=0), 400)
        self.fetch(RESTORE, restore, 409)
        self.assertFalse(self.path.exists())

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
