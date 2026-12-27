"""Gateway summaries consume the centre cache without exposing the local status body."""
from unittest import TestCase

from provider.topology import gateway_view, remote_view


class GatewayDiagnosticTests(TestCase):
    def setUp(self):
        self.queue = dict(pending=2, oldestAt=950000, lastReplayAt=900000, replayed=10, retries=2,
                          expired=0, bytes=4096, healthy=True, paused=False)
        self.table = dict(version=7, conflict=False, acknowledgedVersion=6)
        self.summary = dict(intervalMs=2000, lastAttemptAt=999000, attempts=10, delivered=8, failures=2,
                            pointTable=self.table, outbox=self.queue)
        self.gateway = dict(id="gw", mode="simulation", status="healthy", lastDeliveredAt=990000,
                            diagnostics=self.summary, field={"url": "private"})

    def test_remote_preserves_only_summary_when_link_expires(self):
        site = dict(id="remote", name="配电房", tenantId="tenant", tenantName="企业", projectId="power-room",
                    intervalSeconds=60, lastContactAt=1000000, report=dict(gateway=self.gateway))
        for instant, status in ((1000000, "healthy"), (1180000, "unknown")):
            state = remote_view(site, instant)["gateway"]
            self.assertEqual(state["status"], status)
            self.assertEqual(state["diagnostics"], self.summary)
            self.assertNotIn("private", str(state))
            state["diagnostics"]["pointTable"]["version"] = 4
            self.assertEqual(self.table["version"], 7)

    def test_missing_or_invalid_diagnostics_never_affect_health(self):
        for diagnostics in (None, dict(self.summary, credentials="private"),
                            dict(self.summary, pointTable=dict(self.table, actor="private")),
                            dict(self.summary, outbox=dict(self.queue, error="private")),
                            dict(self.summary, lastAttemptAt=1090001)):
            state = gateway_view(dict(self.gateway, diagnostics=diagnostics), now=1000000)
            self.assertEqual(state["status"], "healthy")
            self.assertNotIn("diagnostics", state)
            self.assertNotIn("private", str(state))
        state = gateway_view(dict(self.gateway, mode="ingest"), now=1000000)
        self.assertNotIn("diagnostics", state)
        self.assertEqual(gateway_view(dict(id="gw", mode="ingest")),
                         dict(id="gw", mode="ingest", lastDeliveredAt=None, status="unknown"))
