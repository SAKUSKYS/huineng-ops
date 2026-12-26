"""Mobile summaries share the site heartbeat and omit device or operator identity."""
from unittest import TestCase
from unittest.mock import patch

from provider.architecture import Architecture
from provider.topology import Topology, remote_view
from supervision.config import Target


class MobileTopologyTests(TestCase):
    def setUp(self):
        self.mobile = dict(apiVersion=1, configured=True, lastSeenAt=999900, version="0.11.2")
        self.remote = dict(id="remote-x", tenantId="A", tenantName="公司", name="配电站",
                           projectId="power-room", intervalSeconds=60, lastContactAt=1000000,
                           report=dict(status="healthy", mobile=self.mobile))

    def test_remote_summary_and_expired_record(self):
        for now, status in [(1000000, "online"), (1180000, "offline")]:
            view = remote_view(self.remote, now)
            self.assertEqual(view["linkStatus"], status)
            self.assertEqual(view["mobile"], self.mobile)
            self.assertIsNone(view["port"])
        del self.remote["report"]["mobile"]
        self.assertNotIn("mobile", remote_view(self.remote, 1000000))
        self.remote["report"]["mobile"] = dict(apiVersion=1, configured=False, version=None, lastSeenAt=None)
        self.assertIsNone(remote_view(self.remote, 1000000)["mobile"]["version"])

    def test_invalid_or_identifying_fields_are_never_exposed(self):
        for bad in [{"device": "private"}, {"origin": "private"}, {"version": "private"},
                    {"lastSeenAt": True}, {"lastSeenAt": 1090001}, {"configured": 1},
                    {"apiVersion": True}, {"lastSeenAt": None}]:
            self.remote["report"]["mobile"] = {**self.mobile, **bad}
            view = remote_view(self.remote, 1000000)
            self.assertNotIn("mobile", view)
            self.assertEqual(view["status"], "healthy")
            self.assertNotIn("private", str(view))

    def test_local_summary_reuses_cache_and_does_not_reach_devices(self):
        arch = Architecture([
            Target("provider", "provider", "中心", 18732),
            Target("customer", "site", "客户", 18731, "tenant", "企业"),
            Target("monitor", "monitor", "监测", 18733),
        ], 5, 2)
        topology = Topology(arch)
        with patch.object(arch, "statuses", return_value={}), patch("provider.topology.read_local") as read:
            read.return_value = dict(status="healthy", mobile=self.mobile)
            for _ in range(2):
                site, = topology.snapshot()["sites"]
                self.assertEqual(site["mobile"], self.mobile)
            read.assert_called_once()
            read.return_value = dict(status="down")
            topology._next_contact = 0
            lost, = topology.snapshot()["sites"]
            self.assertEqual(lost["linkStatus"], "offline")
            self.assertEqual(lost["mobile"], self.mobile)
            read.return_value = dict(status="healthy", mobile={**self.mobile, "userId": "private"})
            topology._next_contact = 0
            updated, = topology.snapshot()["sites"]
            self.assertNotIn("mobile", updated)
            self.assertNotIn("private", str(updated))
