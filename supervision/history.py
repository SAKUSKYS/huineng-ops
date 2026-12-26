"""The sampler commits each round together. HTTP readers see a single consistent round."""

from contextlib import closing
from datetime import UTC, datetime
import json
from pathlib import Path
import sqlite3
import time

DAY = 86400


def iso(stamp):
    if stamp is None:
        return None
    return datetime.fromtimestamp(stamp, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class History:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            own_tables = {"service_samples", "service_details", "service_events", "sqlite_sequence"}
            if names and ("service_samples" not in names or names - own_tables):
                raise ValueError("请为服务监测指定独立的 SQLite 文件")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS service_samples (
                    seq INTEGER PRIMARY KEY, target TEXT, at REAL, status TEXT, latency REAL,
                    failures INTEGER, last_success REAL
                );
                CREATE INDEX IF NOT EXISTS sample_target ON service_samples(target, seq);
                CREATE INDEX IF NOT EXISTS sample_age ON service_samples(at);
                CREATE TABLE IF NOT EXISTS service_details (
                    target TEXT PRIMARY KEY, message TEXT, details TEXT
                );
                CREATE TABLE IF NOT EXISTS service_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT, at REAL,
                    previous TEXT, status TEXT, message TEXT
                );
            """)

    def connect(self):
        db = sqlite3.connect(self.path, timeout=2)
        db.row_factory = sqlite3.Row
        return db

    @staticmethod
    def latest(db, key):
        return db.execute(
            "SELECT * FROM service_samples WHERE target=? ORDER BY seq DESC LIMIT 1", (key,)
        ).fetchone()

    def record(self, results, stale_after):
        now = time.time()
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            for target, result in results:
                key, at, status = target.key, result.at, result.status
                old = self.latest(db, key)
                success = old["last_success"] if old else None
                failures = 0
                if status == "healthy":
                    success = at
                else:
                    failures = 1
                    if old and 0 <= at - old["at"] <= stale_after:
                        failures += old["failures"]
                db.execute("INSERT INTO service_samples VALUES(NULL,?,?,?,?,?,?)",
                           (key, at, status, result.latency, failures, success))
                db.execute("INSERT OR REPLACE INTO service_details VALUES(?,?,?)",
                           (key, result.message, json.dumps(result.details, ensure_ascii=False)))
                previous = old["status"] if old else "unknown"
                if previous != status and (old or status != "healthy"):
                    db.execute("INSERT INTO service_events VALUES(NULL,?,?,?,?,?)",
                               (key, at, previous, status, result.message))
            db.execute("DELETE FROM service_samples WHERE at < ? OR at > ?", (now - DAY - 3600, now))
            db.execute("DELETE FROM service_events WHERE at < ? OR at > ?", (now - 30 * DAY, now))
            db.execute("DELETE FROM service_events WHERE id <= (SELECT MAX(id)-1000 FROM service_events)")
            db.execute("""DELETE FROM service_details WHERE NOT EXISTS
                          (SELECT 1 FROM service_samples WHERE service_samples.target=service_details.target)""")

    def snapshot(self, targets, interval, stale_after, started):
        by_key = {target.key: target for target in targets}
        with closing(self.connect()) as db:
            db.execute("BEGIN")
            now = time.time()
            services = [self.service(db, t, now, stale_after, started) for t in targets]
            events = []
            for row in db.execute("SELECT * FROM service_events WHERE at BETWEEN ? AND ? ORDER BY at DESC,id DESC",
                                  (now - 30 * DAY, now)):
                if target := by_key.get(row["target"]):
                    events.append(dict(id=row["id"], serviceId=target.id, serviceName=target.name,
                                       at=iso(row["at"]), fromStatus=row["previous"],
                                       toStatus=row["status"], message=row["message"]))
                    if len(events) >= 100:
                        break
        return dict(generatedAt=iso(now), intervalSeconds=interval, staleAfterSeconds=stale_after,
                    services=services, events=events)

    def service(self, db, target, now, stale_after, started):
        key = target.key
        latest = self.latest(db, key)
        fresh = latest and started <= latest["at"] <= now and now - latest["at"] <= stale_after
        count, uptime, average = db.execute("""
            SELECT COUNT(*), ROUND(AVG(status='healthy')*100,2),
                   ROUND(AVG(CASE WHEN status!='down' THEN latency END),1)
            FROM service_samples WHERE target=? AND at BETWEEN ? AND ?
        """, (key, now - DAY, now)).fetchone()
        rows = db.execute("""
            SELECT at, status, latency FROM service_samples
            WHERE target=? AND at BETWEEN ? AND ? ORDER BY seq DESC LIMIT 60
        """, (key, now - DAY, now)).fetchall()
        sample = dict(status="unknown", message="采样已过期" if latest else "等待首次采样",
                      checkedAt=iso(latest["at"]) if latest else None, latencyMs=None, consecutiveFailures=0)
        if fresh:
            message, details = db.execute("SELECT message, details FROM service_details WHERE target=?",
                                          (key,)).fetchone()
            sample.update(status=latest["status"], message=message, latencyMs=latest["latency"],
                          consecutiveFailures=latest["failures"], **json.loads(details))
        else:
            sample.update(components=[], summary=None, uptimeSeconds=None)
        return dict(**target.public(), **sample, samples24h=count, uptime24h=uptime, avgLatency24h=average,
                    lastSuccessAt=iso(latest["last_success"]) if latest else None,
                    history=[dict(checkedAt=iso(r["at"]), status=r["status"], latencyMs=r["latency"])
                             for r in reversed(rows)])
