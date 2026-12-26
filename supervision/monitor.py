"""Bounded parallel probes. No URL, credentials, redirects or proxy settings from HTTP input."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from http.client import HTTPException
import json
import logging
import sqlite3
from threading import Event, Lock, Thread
import time

from service_health import local_response


@dataclass
class Result:
    at: float
    status: str
    latency: float
    message: str
    details: dict


def require(condition):
    if not condition:
        raise ValueError("invalid health response")


def timestamp(value):
    require(isinstance(value, str) and value.isascii() and value.endswith(("Z", "+00:00")))
    return datetime.fromisoformat(value).timestamp()


def count(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def validate(target, data):
    require(isinstance(data, dict) and data["role"] == target.role)
    if target.role == "monitor":
        require(data["port"] == target.port and data["ok"] is True)
        return "healthy", "采样线程与监测库正常", dict(
            uptimeSeconds=data["uptimeSeconds"], summary=None, components=[
                dict(key="api", status="healthy", message="本机接口及采样线程正常"),
                dict(key="database", status="healthy", message="监测记录可读"),
            ])
    require(data["instanceId"] == target.id and data["status"] in ("healthy", "degraded"))
    require(count(data["uptimeSeconds"]) and abs(time.time() - timestamp(data["checkedAt"])) <= 60)
    checks = data["components"]
    require(isinstance(checks, list) and 1 <= len(checks) <= 4)
    components = {}
    for check in checks:
        key, status, message = check["key"], check["status"], check["message"]
        require(key in ("api", "frontend", "database", "collector") and key not in components)
        require(status in ("healthy", "degraded", "down", "unknown"))
        require(isinstance(message, str) and 0 < len(message) <= 160 and message.isprintable())
        components[key] = dict(key=key, status=status, message=message)
    summary = data["summary"]
    if summary is not None:
        require(isinstance(summary, dict) and isinstance(summary["simulated"], bool))
        summary = {k: summary[k] for k in ("sites", "devices", "onlineDevices", "lastSampleAt", "simulated")}
        for key in ("sites", "devices", "onlineDevices"):
            require(summary[key] is None or count(summary[key]))
        if summary["devices"] is not None and summary["onlineDevices"] is not None:
            require(summary["onlineDevices"] <= summary["devices"])
        if summary["lastSampleAt"] is not None:
            timestamp(summary["lastSampleAt"])
    issues = [c["message"] for c in components.values() if c["status"] != "healthy"]
    degraded = issues or data["status"] == "degraded"
    return ("degraded" if degraded else "healthy",
            issues[0] if issues else ("部分功能异常" if degraded else "服务正常"),
            dict(uptimeSeconds=data["uptimeSeconds"], components=list(components.values()), summary=summary))


def probe(target, timeout):
    started = time.perf_counter()
    status, details = "down", dict(components=[], summary=None, uptimeSeconds=None)
    path = "/api/health" if target.role == "monitor" else "/api/service-health"
    try:
        with local_response(target.port, "GET", path, timeout) as response:
            if response.status == 200:
                require(response.headers.get_content_type() == "application/json")
                body = response.read(65537)
                require(len(body) <= 65536 and not response.length)
        if response.status == 200:
            status, message, details = validate(target, json.loads(body.decode("utf-8")))
        else:
            message = f"健康检查返回 HTTP {response.status}"
    except TimeoutError:
        message = "健康检查超时"
    except (OSError, HTTPException):
        message = "无法连接或连接已中断"
    except (KeyError, ValueError, TypeError, RecursionError, OverflowError):
        message = "健康数据过期、格式错误或实例不匹配"
    elapsed = time.perf_counter() - started
    return Result(time.time(), status, round(1000 * elapsed, 1), message, details)


class Monitor:
    def __init__(self, history, targets, interval, timeout):
        self.history, self.targets = history, targets
        self.interval, self.timeout = interval, timeout
        self.stale_after = interval * 2 + timeout
        self.started, self.boot = time.time(), time.monotonic()
        self.last_commit, self.last_manual = self.boot, float("-inf")
        self.lock, self.stopping = Lock(), Event()
        self.thread = Thread(target=self.run, name="service-monitor", daemon=True)

    def start(self):
        self.thread.start()

    def stop(self):
        self.stopping.set()
        self.thread.join()
        with self.lock:
            pass  # Wait for any manual round to leave its transaction.

    def ready(self):
        if not self.thread.is_alive() or time.monotonic() - self.last_commit > self.stale_after:
            return False
        try:
            with closing(self.history.connect()) as db:
                db.execute("SELECT 1 FROM service_samples LIMIT 1").fetchone()
            return True
        except sqlite3.Error:
            return False

    def run(self):
        while not self.stopping.is_set():
            started = time.monotonic()
            try:
                self.check()
            except Exception:
                logging.exception("服务采样失败")
            self.stopping.wait(max(0.2, self.interval - (time.monotonic() - started)))

    def check(self, manual=False):
        if not self.lock.acquire(blocking=False):
            return False
        try:
            if self.stopping.is_set():
                return False
            if manual:
                if time.monotonic() - self.last_manual < 3:
                    return False
                self.last_manual = time.monotonic()
            with ThreadPoolExecutor(max_workers=len(self.targets)) as workers:
                results = list(workers.map(lambda t: probe(t, self.timeout), self.targets))
            self.history.record(zip(self.targets, results), self.stale_after)
            self.last_commit = time.monotonic()
            return True
        finally:
            self.lock.release()

    def snapshot(self):
        return self.history.snapshot(self.targets, self.interval, self.stale_after, self.started)
