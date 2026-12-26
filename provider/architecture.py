"""Read-only view of the launcher's deployment and its local, public snapshots."""

from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime
from http.client import HTTPException
import json
import math
import re
from threading import Lock
import time

from service_health import local_response, utc


STATUS = "/api/service-status"
INVENTORY = "/api/service-inventory"
MANIFEST = "/api/management/v1/manifest"
DELIVERY = "/api/delivery"
ASSETS = ("architecture.js", "architecture.css", "architecture-flow.js", "architecture-flow.css",
          "gateway-points.js", "gateway-points.css", "topology.js", "topology.css")
LIMITS = {STATUS: 2 * 1024 * 1024, INVENTORY: 256 * 1024, MANIFEST: 4096, DELIVERY: 4096}
STATES = ("healthy", "degraded", "down", "unknown")
INVALID = (KeyError, TypeError, ValueError, OverflowError, RecursionError, OSError, HTTPException)
RATIO_UNITS = ("mm/s", "m³/h", "W/m²")


def require(valid):
    if not valid:
        raise ValueError("invalid snapshot")


def read_snapshot(port, path, timeout):
    limit = LIMITS[path]
    with local_response(port, "GET", path, timeout) as response:
        if path == MANIFEST and response.status in (404, 405, 501):
            return None
        require(response.status == 200 and response.headers.get_content_type() == "application/json")
        require(response.length is None or response.length <= limit)
        body = response.read(limit + 1)
        require(len(body) <= limit and not response.length)
    data = json.loads(body.decode("utf-8"))
    require(isinstance(data, dict))
    return data


def manifest(target, data):
    """Validate the running customer's v1 contract independently of its source tree."""
    if data is None:
        return dict(status="unsupported")
    require(data["role"] == "customer" and data["instanceId"] == target.id and data["managementApi"] == "v1")
    capabilities = data["capabilities"]
    require(isinstance(capabilities, list) and all(isinstance(c, str) for c in capabilities))
    result = dict(status="available", managementApi="v1", mode=data["mode"],
                  capabilities=[c for c in ("service-health", "service-inventory") if c in capabilities])
    if data["mode"] == "workspace":
        return result
    require(data["mode"] == "release")
    if "routes" in data:
        options = {"device": ("device", "devices"), "point": ("history", "points"), "display": ("display",)}
        require(isinstance(data["routes"], dict))
        result["routes"] = {k: v for k, v in data["routes"].items() if v in options.get(k, ())}
    require(re.fullmatch(r"[a-z][a-z0-9-]{0,47}", data["projectId"]))
    require(re.fullmatch(r"[1-9][0-9]{0,7}", data["schemaVersion"]))
    require(re.fullmatch(r"[0-9a-f]{64}", data["digest"]))
    result.update(projectId=data["projectId"], schemaVersion=data["schemaVersion"], digest=data["digest"])
    for key in ("release", "frontendVersion", "backendVersion"):
        value = data[key]
        require(isinstance(value, str) and len(value) <= 32 and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", value))
        result[key] = value
    return result


def timestamp(value, max_age=60):
    require(isinstance(value, str) and re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)", value, re.ASCII))
    age = time.time() - datetime.fromisoformat(value).timestamp()
    require(-1 <= age <= max_age)
    return value


def text(value, *, empty=False):
    require(isinstance(value, str) and value.isprintable() and len(value) <= 80 and (empty or value.strip()))
    require("\\" not in value and "/" not in value)
    return value


def items(rows, limit):
    require(isinstance(rows, list) and len(rows) <= limit)
    seen = set()
    for row in rows:
        identifier = row["id"]
        require(isinstance(identifier, str) and re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}", identifier))
        require(identifier not in seen)
        seen.add(identifier)
        yield row, dict(id=identifier, name=text(row["name"]))


def inventory(target, data):
    require(data["role"] == "customer" and data["instanceId"] == target.id
            and type(data["port"]) is int and data["port"] == target.port)
    generated = timestamp(data["generatedAt"])
    access = data["access"]
    require(access in ("restricted", "demo"))
    sites = []
    result = dict(access=access, generatedAt=generated, sites=sites)
    if access == "restricted":
        return result  # Never copy any nested data from a protected instance.

    devices_left, points_left = 128, 1024
    for site, public_site in items(data["sites"], 16):
        sites.append(public_site)
        public_site["devices"] = []
        for device, public_device in items(site["devices"], devices_left):
            devices_left -= 1
            require(isinstance(device["online"], bool))
            public_device.update(online=device["online"], points=[])
            if "gatewayId" in device:
                require(isinstance(device["gatewayId"], str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", device["gatewayId"]))
                public_device["gatewayId"] = device["gatewayId"]
            public_site["devices"].append(public_device)
            for point, public_point in items(device["points"], points_left):
                points_left -= 1
                quality, value = point["quality"], point["value"]
                require(quality in ("good", "bad", "unknown"))
                if isinstance(value, str):
                    text(value, empty=True)
                elif value is not None:
                    require(type(value) in (bool, int, float) and math.isfinite(value))
                # Offline devices retain the timestamp of their last sample.
                sampled = point["sampledAt"]
                if sampled is not None or quality != "bad":
                    sampled = timestamp(sampled, 60 if quality == "good" else math.inf)
                # Only known engineering units may contain a slash.
                unit = point["unit"]
                public_point.update(unit=unit if unit in RATIO_UNITS else text(unit, empty=True), quality=quality,
                                    value=value if quality == "good" else None, sampledAt=sampled)
                public_device["points"].append(public_point)
    return result


def sample(row, target, stale_after):
    require(row["role"] == target.role and row["tenantId"] == target.tenant_id
            and type(row["port"]) is int and row["port"] == target.port)
    status, latency = row["status"], row["latencyMs"]
    require(status in STATES)
    if status == "unknown":
        return None
    checked = timestamp(row["checkedAt"], stale_after)
    require(latency is None or (type(latency) in (int, float) and math.isfinite(latency) and latency >= 0))
    checks = row["components"]
    require(isinstance(checks, list) and len(checks) <= 4)
    components = {}
    for check in checks:
        key = check["key"]
        require(key in ("api", "collector", "database", "frontend") and key not in components)
        require(check["status"] in STATES)
        components[key] = dict(key=key, status=check["status"])
    return dict(status=status, checkedAt=checked, latencyMs=latency, components=list(components.values()))


class Architecture:
    def __init__(self, targets, interval, timeout):
        # Deployment already validated these immutable targets. Do not retain the
        # deployment object, database paths, launch records or browser credentials.
        self.targets = tuple(targets)
        self.monitor = self.targets[-1]
        self.interval = interval
        self.timeout = timeout
        self.lock = Lock()
        self.pending = None

    def snapshot(self):
        # Coalesce simultaneous reads, but never reuse a previous inventory after
        # an account configuration change.
        with self.lock:
            pending = self.pending
            if pending is None:
                self.pending = future = Future()
        if pending is not None:
            return pending.result()
        try:
            result = self.collect()
            future.set_result(result)
            return result
        except Exception as error:
            future.set_exception(error)
            raise
        finally:
            with self.lock:
                self.pending = None

    def statuses(self, *, include_summary=False):
        try:
            data = read_snapshot(self.monitor.port, STATUS, self.timeout)
            # Same expiry window as supervision.monitor.Monitor, computed from
            # the local deployment rather than trusting a remote expiry setting.
            stale_after = self.interval * 2 + self.timeout
            timestamp(data["generatedAt"], stale_after)
            rows = data["services"]
            require(isinstance(rows, list) and len(rows) <= 33)
            by_id = {row["id"]: row for row in rows}
            require(len(by_id) == len(rows))
            statuses = {self.monitor.id: sample(by_id[self.monitor.id], self.monitor, stale_after)}
        except INVALID:
            return None
        for target in self.targets[:-1]:
            try:
                row = by_id[target.id]
                status = sample(row, target, stale_after)
                statuses[target.id] = status
                summary = row.get("summary")
                if include_summary and status and target.role == "customer" and isinstance(summary, dict):
                    devices, online = summary.get("devices"), summary.get("onlineDevices")
                    if type(devices) is int and type(online) is int and 0 <= online <= devices < 2**53:
                        values = dict(devices=devices, onlineDevices=online, lastSampleAt=None)
                        if summary.get("lastSampleAt") is not None:
                            at = timestamp(summary["lastSampleAt"], math.inf)
                            values["lastSampleAt"] = int(datetime.fromisoformat(at).timestamp() * 1000)
                        status["summary"] = values
            except INVALID:
                continue
        return statuses

    def customer(self, target):
        try:
            return inventory(target, read_snapshot(target.port, INVENTORY, self.timeout))
        except INVALID:
            return dict(access="unavailable", generatedAt=None, sites=[])

    def management(self, target):
        try:
            return manifest(target, read_snapshot(target.port, MANIFEST, self.timeout))
        except (OSError, HTTPException):
            return dict(status="unavailable")
        except INVALID:
            return dict(status="invalid")

    def delivery(self, target):
        try:
            raw = read_snapshot(target.port, DELIVERY, self.timeout)
            require(raw["gatewayId"] == target.id and raw["customerId"] == target.customer_id
                    and raw["mode"] == target.mode and type(raw["connected"]) is bool)
            info = {"connected": raw["connected"]}
            for key in ("intervalMs", "delivered", "attempts", "failures", "lastDeliveredAt"):
                value = raw[key]
                require((key == "lastDeliveredAt" and value is None)
                        or (type(value) is int and 0 <= value <= 2**53 - 1))
                info[key] = value
            return info
        except INVALID:
            return None

    def collect(self):
        # One monitor request, one per gateway and two independent reads per customer.
        with ThreadPoolExecutor(max_workers=64) as pool:
            monitor = pool.submit(self.statuses)
            customers = {t.id: pool.submit(self.customer, t) for t in self.targets if t.role == "customer"}
            manifests = {t.id: pool.submit(self.management, t) for t in self.targets if t.role == "customer"}
            deliveries = {t.id: pool.submit(self.delivery, t) for t in self.targets if t.role == "gateway"}
        statuses = monitor.result()
        services = []
        for target in self.targets:
            state = (statuses or {}).get(target.id)
            if not state:
                state = dict(status="unknown", checkedAt=None, latencyMs=None, components=[])
            detail = customers[target.id].result() if target.role == "customer" else None
            public = dict(**target.public(), **state, inventory=detail)
            if target.role == "customer":
                public["manifest"] = manifests[target.id].result()
            if target.role == "gateway":
                public["delivery"] = deliveries[target.id].result()
            services.append(public)
        return dict(generatedAt=utc(time.time()), intervalSeconds=self.interval,
                    monitorAvailable=statuses is not None, services=services)
