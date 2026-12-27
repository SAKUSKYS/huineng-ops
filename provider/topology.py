"""Live operations view. Remote sites never receive a request from this service."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime
from threading import Lock
import time

from .architecture import INVALID


REFRESH = 5
CONTACT = 60


def milliseconds():
    return time.time_ns() // 1_000_000


def checked_at(sample):
    if sample and sample.get("checkedAt"):
        return int(datetime.fromisoformat(sample["checkedAt"]).timestamp() * 1000)
    return None


def mobile_summary(data, now):
    """Only show verified, aggregate mobile fields. Older installations omit them."""
    info = data.get("mobile")
    if not isinstance(info, dict):
        return {}
    try:
        from site_link import validate_mobile
        validate_mobile(info, now)
    except (ImportError, ValueError):
        return {}
    return {"mobile": {key: info[key] for key in ("apiVersion", "configured", "lastSeenAt", "version")}}


def remote_view(site, now):
    """Measure loss of contact on the centre clock. Never infer a field outage."""
    received = site["lastContactAt"]
    interval = site["intervalSeconds"]
    if received is None:
        link = "pending"
    else:
        age = now - received
        link = ("offline" if age < -1000 or age >= 3000 * interval else
                "delayed" if age >= 2000 * interval else "online")
    data = site.get("report") or {}
    current = link in ("online", "delayed")
    gateway = data.get("gateway") or site.get("gateway")
    return dict(id=site["id"], name=site["name"], tenantId=site["tenantId"],
                tenantName=site["tenantName"], projectId=site["projectId"], port=None,
                connection="remote", intervalSeconds=interval, lastContactAt=received, linkStatus=link,
                status=data.get("status", "unknown") if current else "unknown",
                release=data.get("release"), devices=data.get("devices"),
                onlineDevices=data.get("onlineDevices"), lastSampleAt=data.get("lastSampleAt"),
                gateway=gateway_view(gateway, current, now), **mobile_summary(data, now))


def gateway_view(info, current=True, now=None):
    if info is None:
        return None
    result = dict(id=info["id"], mode=info["mode"], lastDeliveredAt=info.get("lastDeliveredAt"),
                  status=info.get("status", "unknown") if current else "unknown")
    if "diagnostics" in info:
        try:
            from site_link import validate_gateway_diagnostics
            summary = validate_gateway_diagnostics(info["diagnostics"], now or milliseconds(), info["mode"])
        except (ImportError, ValueError):
            return result
        result["diagnostics"] = deepcopy(summary)
    return result


def read_local(customer, gateway, timeout):
    from site_link import probe
    return probe(customer, gateway, timeout)


def read_gateway(customer, gateway, timeout):
    from site_link import gateway_report
    try:
        return gateway_report(customer.public(), gateway.public(), timeout)
    except INVALID:
        # A failed identity check on one endpoint must not invalidate its neighbours.
        return dict(id=gateway.id, mode=gateway.mode, status="unknown")


class Topology:
    """Cache loopback metadata once per minute, sharing work across all viewers.

    The local monitor already collects service health; reuse its recent observations.
    The detailed inventory and raw telemetry endpoints are deliberately never read.
    """
    def __init__(self, architecture, config=None, projects=None):
        self.arch = architecture
        self.receiver = None
        if config is not None and config.exists():
            from site_link import Receiver
            self.receiver = Receiver(config, {t.id for t in architecture.targets})
        self.projects = dict(projects or {})
        self.hosts = [t for t in architecture.targets if t.role not in ("customer", "gateway")]
        self.customers = [t for t in architecture.targets if t.role == "customer"]
        self.gateways = {}
        for target in architecture.targets:
            if target.role == "gateway":
                self.gateways.setdefault(target.customer_id, []).append(target)
        self._lock = Lock()
        self._observed = {}
        self._local = {}
        self._next_check = self._next_contact = 0

    def _read_one(self, customer):
        group = self.gateways.get(customer.id, ())
        gateway = group[0] if len(group) == 1 else None
        try:
            report = read_local(dict(**customer.public(), projectId=self.projects.get(customer.id)),
                                gateway.public() if gateway else None, self.arch.timeout)
        except INVALID:
            report = {"status": "unknown"}
        return customer.id, milliseconds(), report

    def _refresh(self):
        # Do not send a heartbeat or full inventory request for every tab/refresh.
        clock = time.monotonic()
        if self.customers and clock >= self._next_contact:
            with ThreadPoolExecutor(max_workers=min(16, len(self.arch.targets))) as pool:
                # Poll the customer only once, irrespective of the number of gateways.
                probes = {customer.id: [pool.submit(read_gateway, customer, g, self.arch.timeout) for g in group]
                          for customer in self.customers if len(group := self.gateways.get(customer.id, ())) > 1}
                for key, at, data in pool.map(self._read_one, self.customers):
                    if key in probes:
                        data = dict(data, gateways=[probe.result() for probe in probes[key]])
                    success = data.get("status") in ("healthy", "degraded")
                    previous = self._local.get(key, {})
                    self._local[key] = dict(checked=at, received=at if success else previous.get("received"),
                                            report=data if success else previous.get("report", {}),
                                            reached=success, state=data.get("status", "unknown"))
            self._next_contact = time.monotonic() + CONTACT
        if time.monotonic() >= self._next_check:
            self._observed = self.arch.statuses(include_summary=True) or {}
            self._next_check = time.monotonic() + REFRESH

    def _infrastructure(self, item):
        observed = self._observed.get(item.id) or {}
        return dict(id=item.id, name=item.name, role=item.role, port=item.port,
                    checkedAt=checked_at(observed), status=observed.get("status", "unknown"),
                    latencyMs=observed.get("latencyMs"))

    def _local_site(self, target):
        stored = self._local[target.id]
        data = stored["report"]
        received, state, reached = stored["received"], stored["state"], stored["reached"]
        sample = self._observed.get(target.id) or {}
        when = checked_at(sample)
        # Independently dated health observations can detect an outage between
        # contacts. A failed identity check must not be overridden by a green port.
        if state != "unknown" and when is not None and when >= stored["checked"]:
            state = sample["status"]
            current = state in ("healthy", "degraded")
            if current:
                if not reached:
                    received = when
                data.update(sample.get("summary") or {})
            reached = current
            stored.update(received=received, reached=reached, state=state)
        reports = {g["id"]: g for g in data.get("gateways", ())}
        if data.get("gateway"):
            reports[data["gateway"]["id"]] = data["gateway"]
        views = []
        for gateway in self.gateways.get(target.id, ()):
            view = gateway_view(reports.get(gateway.id) or gateway.public(), current=state != "unknown")
            view["name"] = gateway.name
            recent = self._observed.get(gateway.id) or {}
            if state != "unknown" and (checked_at(recent) or 0) >= stored["checked"]:
                view["status"] = recent["status"]
            views.append(view)
        return dict(id=target.id, name=target.name, tenantId=target.tenant_id, tenantName=target.tenant_name,
                    port=target.port, connection="local", projectId=self.projects.get(target.id) or data.get("projectId"),
                    release=data.get("release"), intervalSeconds=CONTACT, lastContactAt=received,
                    linkStatus="online" if reached else "offline", status=state, devices=data.get("devices"),
                    onlineDevices=data.get("onlineDevices"), lastSampleAt=data.get("lastSampleAt"),
                    gateway=views[0] if views else None, gateways=views,
                    **mobile_summary(data, milliseconds()))

    def snapshot(self):
        with self._lock:
            self._refresh()
            infrastructure = [self._infrastructure(t) for t in self.hosts]
            sites = [self._local_site(t) for t in self.customers]
        remote = self.receiver.snapshot() if self.receiver else ()
        now = milliseconds()
        sites.extend(remote_view(site, now) for site in remote)
        return dict(generatedAt=now, refreshSeconds=REFRESH, infrastructure=infrastructure, sites=sites)
