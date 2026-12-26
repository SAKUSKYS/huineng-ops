"""Persistent, deployment-bound control plane. No reads or writes to customer databases."""

from collections import deque
from contextlib import closing, contextmanager
from hashlib import sha256
from hmac import compare_digest
import json
from pathlib import Path
import re
from secrets import token_bytes, token_urlsafe
import sqlite3
from time import time
from uuid import uuid4

from customer_accounts import (AccountError, DUMMY_SALT, password_hash, username, validate_password)
from service_health import utc, validate_instance_id


MODULES = {
    "monitor": "运行总览", "devices": "设备测点", "analysis": "历史分析", "alarms": "告警",
    "workorders": "工单", "inspections": "巡检", "drawings": "图形组态", "notifications": "通知",
}
SESSION_SECONDS = 8 * 3600
TICKET_SECONDS = 60

SCHEMA = """
CREATE TABLE IF NOT EXISTS control_tenants (
    id TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS control_instances (
    id TEXT PRIMARY KEY COLLATE NOCASE, tenant TEXT NOT NULL REFERENCES control_tenants,
    managed INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
    modules TEXT NOT NULL, expiry INTEGER, published INTEGER, acknowledged INTEGER
);
CREATE TABLE IF NOT EXISTS control_users (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL,
    admin INTEGER NOT NULL, enabled INTEGER NOT NULL, salt BLOB NOT NULL, digest BLOB NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS control_memberships (
    user TEXT REFERENCES control_users, tenant TEXT REFERENCES control_tenants,
    PRIMARY KEY(user,tenant)
);
CREATE TABLE IF NOT EXISTS control_sessions (
    digest TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES control_users, expiry INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS control_grants (
    digest TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES control_sessions ON DELETE CASCADE,
    instance TEXT NOT NULL REFERENCES control_instances, expiry INTEGER NOT NULL, ticket INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS control_audit (
    id INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, actor TEXT NOT NULL,
    action TEXT NOT NULL, detail TEXT NOT NULL
);
"""
TABLES = set(re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)", SCHEMA))


def validate_database(path):
    path = Path(path).resolve()
    if not path.exists():
        return
    if not path.is_file() or path.stat().st_nlink > 1:
        raise ValueError("控制中心需要独立的数据库文件。")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if tables and tables != TABLES:
            raise ValueError("控制中心不可接管其他应用的数据库。")


class Error(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def digest(token):
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        return ""
    return sha256(token.encode("ascii")).hexdigest()


def csrf(token):
    return sha256(("csrf:" + token).encode("ascii")).hexdigest()


def label(name):
    if not isinstance(name, str) or not name.strip() or len(name) > 80 or not name.isprintable():
        raise Error("名称须为 1 至 80 个可显示字符。")
    return name.strip()


def enabled(data):
    if type(data.get("enabled")) is not bool:
        raise Error("请选择启用状态。")
    return data["enabled"]


def identity(row):
    return dict(id=row["id"], username=row["username"], displayName=row["name"])


def check_revision(row, data):
    # The enclosing BEGIN IMMEDIATE also protects the membership and session changes.
    if type(data.get("revision")) is not int or data["revision"] != row["revision"]:
        raise Error("记录已更新，请刷新后重试。", 409)


def audit(db, actor, action, detail):
    db.execute("INSERT INTO control_audit(stamp,actor,action,detail) VALUES (?,?,?,?)",
               (int(time()), actor, action, detail))


def policy(db, target):
    row = db.execute("""SELECT i.*, t.enabled AS active FROM control_instances i
                        JOIN control_tenants t ON t.id=i.tenant WHERE i.id=? AND t.id=?""",
                     (target.id, target.tenant_id)).fetchone()
    if not row:
        raise Error("实例未绑定该租户。", 403)
    return dict(instanceId=target.id, tenantId=target.tenant_id, version=row["version"],
                managed=bool(row["managed"] or not row["active"]), enabled=bool(row["active"] and row["enabled"]),
                expiresAt=row["expiry"], modules=json.loads(row["modules"]), user=None)


def available(policy):
    return policy["enabled"] and (policy["expiresAt"] is None or policy["expiresAt"] > time())


def session(db, token):
    return db.execute("""SELECT u.*,s.expiry FROM control_sessions s JOIN control_users u ON u.id=s.user
                         WHERE s.digest=? AND s.expiry>? AND u.enabled""", (digest(token), time())).fetchone()


class Store:
    def __init__(self, path, targets):
        self.path = Path(path).resolve()
        self.targets = {t.id: t for t in targets if t.role == "customer"}
        self.failures = deque()
        validate_database(self.path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA)
            for table in ("control_tenants", "control_users"):
                if not any(col[1] == "revision" for col in db.execute(f"PRAGMA table_info({table})")):
                    db.execute(f"ALTER TABLE {table} ADD COLUMN revision INTEGER NOT NULL DEFAULT 0")
            for t in self.targets.values():
                validate_instance_id(t.tenant_id)
                db.execute("INSERT OR IGNORE INTO control_tenants(id,name) VALUES(?,?)",
                           (t.tenant_id, label(t.tenant_name)))
                tenant = db.execute("SELECT id,enabled FROM control_tenants WHERE id=?", (t.tenant_id,)).fetchone()
                db.execute("""INSERT OR IGNORE INTO control_instances(id,tenant,modules,version,published)
                              VALUES(?,?,?,?,?)""", (t.id, t.tenant_id, json.dumps(list(MODULES)),
                                                    int(not tenant[1]), None if tenant[1] else int(time())))
                binding = db.execute("SELECT id,tenant FROM control_instances WHERE id=?", (t.id,)).fetchone()
                if tenant[0] != t.tenant_id or binding != (t.id, t.tenant_id):
                    raise ValueError(f"{t.id} 控制中心实例或租户编号冲突，禁止变更已有绑定。")

    @contextmanager
    def transaction(self, write=True):
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=rw", uri=True)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db

    def state(self, db, token):
        user = session(db, token)
        if not user:
            return dict(initialized=bool(db.execute("SELECT 1 FROM control_users LIMIT 1").fetchone()), user=None)
        admin = bool(user["admin"])
        tenants = [dict(id=r["id"], name=r["name"], enabled=bool(r["enabled"]), revision=r["revision"]) for r in db.execute("""
            SELECT * FROM control_tenants WHERE ? OR (enabled AND id IN
                (SELECT tenant FROM control_memberships WHERE user=?)) ORDER BY name""", (admin, user["id"]))]
        data = dict(initialized=True, user=dict(**identity(user), administrator=admin),
                    csrfToken=csrf(token), modules=MODULES, tenants=tenants, instances=[])
        visible = {t["id"] for t in tenants}
        for t in self.targets.values():
            if t.tenant_id not in visible:
                continue
            item = policy(db, t)
            item.update(name=t.name, available=available(item))
            if admin:
                row = db.execute("SELECT * FROM control_instances WHERE id=?", (t.id,)).fetchone()
                item.update(instanceManaged=bool(row["managed"]), publishedAt=row["published"], acknowledgedAt=row["acknowledged"],
                            instanceEnabled=bool(row["enabled"]), port=t.port)
            data["instances"].append(item)
        if admin:
            members = {}
            for row in db.execute("SELECT * FROM control_memberships ORDER BY tenant"):
                members.setdefault(row["user"], []).append(row["tenant"])
            data["users"] = [dict(**identity(r), administrator=bool(r["admin"]), enabled=bool(r["enabled"]),
                                  tenantIds=members.get(r["id"], []), revision=r["revision"])
                             for r in db.execute("SELECT * FROM control_users ORDER BY admin DESC,username")]
            data["audit"] = [dict(r) for r in db.execute("SELECT * FROM control_audit ORDER BY id DESC LIMIT 100")]
        return data

    def authenticate(self, db, data, bootstrap):
        now = int(time())
        while self.failures and self.failures[0][0] <= now - 60:
            self.failures.popleft()
        login = username(data.get("username"))
        if len(self.failures) >= 30 or sum(name == login.lower() for _, name in self.failures) >= 5:
            raise Error("登录尝试过多，请在一分钟后重试。", 429)
        password = data.get("password")
        validate_password(password)
        if bootstrap:
            if db.execute("SELECT 1 FROM control_users LIMIT 1").fetchone():
                raise Error("管理员已创建，请登录。", 409)
            user_id, salt = uuid4().hex, token_bytes(16)
            db.execute("INSERT INTO control_users(id,username,name,admin,enabled,salt,digest) VALUES(?,?,?,1,1,?,?)",
                       (user_id, login, label(data.get("displayName")), salt, password_hash(password, salt)))
            audit(db, login, "初始化管理员", login)
        else:
            row = db.execute("SELECT * FROM control_users WHERE username=?", (login,)).fetchone()
            check = password_hash(password, row["salt"] if row else DUMMY_SALT)
            if not row or not compare_digest(check, row["digest"]) or not row["enabled"]:
                self.failures.append((now, login.lower()))
                audit(db, row["username"] if row else "未知账号", "登录失败", "凭据无效或账号停用")
                db.commit()
                raise Error("登录名或密码错误，或账号已停用。", 401)
            user_id = row["id"]
        token = token_urlsafe(32)
        db.execute("DELETE FROM control_sessions WHERE expiry<=?", (now,))
        db.execute("INSERT INTO control_sessions VALUES(?,?,?)", (digest(token), user_id, now + SESSION_SECONDS))
        audit(db, login, "登录", "统一身份")
        return token

    def change_tenant(self, db, data, actor):
        try:
            key = validate_instance_id(data.get("id"))
        except ValueError:
            raise Error("租户编号仅允许 1 至 64 位英文字母、数字、下划线或短横线。")
        name, active = label(data.get("name")), enabled(data)
        old = db.execute("SELECT * FROM control_tenants WHERE id=?", (key,)).fetchone()
        if old:
            if old["id"] != key or data.get("create"):
                raise Error("租户编号已存在。", 409)
            check_revision(old, data)
            db.execute("UPDATE control_tenants SET name=?,enabled=?,revision=revision+1 WHERE id=?", (name, active, key))
            if active != old["enabled"]:
                db.execute("""UPDATE control_instances SET version=version+1,published=?,acknowledged=NULL
                              WHERE tenant=?""", (int(time()), key))
                db.execute("""DELETE FROM control_grants WHERE instance IN
                              (SELECT id FROM control_instances WHERE tenant=?)""", (key,))
        else:
            if data.get("create") is not True:
                raise Error("租户不存在，请刷新后重试。", 409)
            db.execute("INSERT INTO control_tenants(id,name,enabled) VALUES(?,?,?)", (key, name, active))
        audit(db, actor, "修改租户" if old else "新增租户", f"{key} · {name} · {'启用' if active else '停用'}")

    def change_user(self, db, data, actor):
        user_id = data.get("id")
        tenants = data.get("tenantIds")
        if not isinstance(tenants, list) or not all(isinstance(t, str) for t in tenants):
            raise Error("请指定可访问的租户。")
        valid = {r[0] for r in db.execute("SELECT id FROM control_tenants")}
        if not set(tenants) <= valid:
            raise Error("租户不存在。")
        name, active = label(data.get("displayName")), enabled(data)
        password = data.get("password")
        if not user_id or password:
            validate_password(password)
            salt = token_bytes(16)
            hashed = password_hash(password, salt)
        if user_id:
            if not isinstance(user_id, str):
                raise Error("账号无效。")
            row = db.execute("SELECT * FROM control_users WHERE id=? AND NOT admin", (user_id,)).fetchone()
            if not row:
                raise Error("未找到可编辑的统一账号。", 404)
            check_revision(row, data)
            login = row["username"]
            if not password:
                salt, hashed = row["salt"], row["digest"]
            db.execute("UPDATE control_users SET name=?,enabled=?,salt=?,digest=?,revision=revision+1 WHERE id=?",
                       (name, active, salt, hashed, user_id))
            db.execute("DELETE FROM control_sessions WHERE user=?", (user_id,))
            db.execute("DELETE FROM control_memberships WHERE user=?", (user_id,))
            action = "修改统一账号并重设密码" if password else "修改统一账号"
        else:
            login = username(data.get("username"))
            if db.execute("SELECT 1 FROM control_users WHERE username=?", (login,)).fetchone():
                raise Error("登录名已存在。", 409)
            user_id = uuid4().hex
            db.execute("INSERT INTO control_users(id,username,name,admin,enabled,salt,digest) VALUES(?,?,?,0,?,?,?)",
                       (user_id, login, name, active, salt, hashed))
            action = "新增统一账号"
        db.executemany("INSERT INTO control_memberships VALUES(?,?)", [(user_id, t) for t in sorted(set(tenants))])
        audit(db, actor, action, f"{login} · {'启用' if active else '停用'} · {'、'.join(tenants) or '未分配'}")

    def target(self, data):
        key = data.get("instanceId")
        if not isinstance(key, str) or key not in self.targets:
            raise Error("未找到部署实例。", 404)
        return self.targets[key]

    def publish(self, db, data, actor, restore):
        target = self.target(data)
        row = db.execute("""SELECT i.*,t.enabled AS active FROM control_instances i
                            JOIN control_tenants t ON t.id=i.tenant WHERE i.id=?""", (target.id,)).fetchone()
        if type(data.get("version")) is not int or row["version"] != data["version"]:
            raise Error("授权已更新，请刷新后重试。", 409)
        if not row["active"]:
            raise Error("请先启用租户。", 409)
        if restore:
            if not row["managed"]:
                raise Error("实例已处于未托管状态。", 409)
            modules, active, expiry = list(MODULES), True, None
        else:
            modules, active, expiry = data.get("modules"), enabled(data), data.get("expiresAt")
            if (not isinstance(modules, list) or "monitor" not in modules or
                    not all(isinstance(m, str) and m in MODULES for m in modules)):
                raise Error("请选择有效的授权模块，运行总览必选。")
            modules = [m for m in MODULES if m in modules]
            if expiry is not None and (type(expiry) is not int or not time() < expiry <= 253402300799):
                raise Error("到期时间须晚于当前时间。")
        version = row["version"] + 1
        db.execute("""UPDATE control_instances SET managed=?,version=?,enabled=?,modules=?,expiry=?,
                      published=?,acknowledged=NULL WHERE id=?""",
                   (not restore, version, active, json.dumps(modules), expiry, int(time()), target.id))
        if not active or restore or (row["expiry"] is not None and row["expiry"] <= time()):
            db.execute("DELETE FROM control_grants WHERE instance=?", (target.id,))
        detail = f"{target.id} · v{version} · {'启用' if active else '停用'} · " + "、".join(MODULES[m] for m in modules)
        audit(db, actor, "恢复未托管" if restore else "发布授权", detail + " · " + (utc(expiry) if expiry else "长期"))

    def ticket(self, db, data, user, token):
        target = self.target(data)
        if not db.execute("SELECT 1 FROM control_memberships WHERE user=? AND tenant=?",
                          (user["id"], target.tenant_id)).fetchone() or not available(policy(db, target)):
            raise Error("没有该实例的访问权限或授权已失效。", 403)
        code = token_urlsafe(32)
        db.execute("DELETE FROM control_grants WHERE expiry<=?", (time(),))
        db.execute("INSERT INTO control_grants VALUES(?,?,?,?,1)",
                   (digest(code), digest(token), target.id, int(time()) + TICKET_SECONDS))
        audit(db, user["username"], "签发单点登录凭证", target.id)
        return dict(code=code, url=f"http://127.0.0.1:{target.port}/sso#code={code}")

    def command(self, action, data, token, proof):
        with self.transaction(action != "state") as db:
            if action == "state":
                return self.state(db, token), None
            user = session(db, token)
            if action in ("bootstrap", "login"):
                if user:
                    raise Error("请先退出当前账号。", 409)
                new = self.authenticate(db, data, action == "bootstrap")
                return self.state(db, new), new
            if not user:
                raise Error("请重新登录。", 401)
            if not proof.isascii() or not compare_digest(proof, csrf(token)):
                raise Error("请求校验失败，请刷新。", 403)
            actor = user["username"]
            if action == "logout":
                db.execute("DELETE FROM control_sessions WHERE digest=?", (digest(token),))
                audit(db, actor, "退出", "注销本次登录及关联客户会话")
                return self.state(db, ""), ""
            if action == "password":
                new = data.get("newPassword")
                validate_password(new)
                validate_password(data.get("password"))
                if not compare_digest(password_hash(data["password"], user["salt"]), user["digest"]):
                    raise Error("当前密码不正确。", 403)
                salt = token_bytes(16)
                db.execute("UPDATE control_users SET digest=?,salt=?,revision=revision+1 WHERE id=?",
                           (password_hash(new, salt), salt, user["id"]))
                db.execute("DELETE FROM control_sessions WHERE user=?", (user["id"],))
                audit(db, actor, "变更密码", "已注销全部会话")
                return self.state(db, ""), ""
            if action == "ticket" and not user["admin"]:
                return self.ticket(db, data, user, token), None
            if not user["admin"] or action == "ticket":
                raise Error("当前账号无此权限。", 403)
            if action == "tenant":
                self.change_tenant(db, data, actor)
            elif action == "user":
                self.change_user(db, data, actor)
            elif action in ("publish", "restore"):
                self.publish(db, data, actor, action == "restore")
            else:
                raise Error("接口不存在。", 404)
            return self.state(db, token), None

    def internal(self, action, data, target):
        with self.transaction(action != "policy") as db:
            result = policy(db, target)
            if action == "ack":
                if type(data.get("version")) is not int or data["version"] != result["version"]:
                    raise Error("客户实例版本已落后。", 409)
                changed = db.execute("""UPDATE control_instances SET acknowledged=?
                                        WHERE id=? AND acknowledged IS NULL""", (int(time()), target.id))
                if changed.rowcount:
                    audit(db, target.id, "实例回执", f"v{result['version']}")
                return {"ok": True}
            if action == "policy" and "sessionToken" not in data:
                return result
            exchange = action == "exchange"
            key = digest(data.get("code" if exchange else "sessionToken"))
            if action == "logout":
                db.execute("DELETE FROM control_grants WHERE digest=? AND instance=? AND NOT ticket", (key, target.id))
                return {"ok": True}
            now = time()
            user = db.execute("""SELECT u.*, s.expiry AS until_at FROM control_grants g
                JOIN control_sessions s ON s.digest=g.session JOIN control_users u ON u.id=s.user
                JOIN control_memberships m ON m.user=u.id WHERE g.digest=? AND g.instance=?
                AND g.ticket=? AND g.expiry>? AND s.expiry>? AND m.tenant=? AND u.enabled AND NOT u.admin""",
                              (key, target.id, exchange, now, now, target.tenant_id)).fetchone()
            if not user or not available(result):
                raise Error("凭证无效或已过期。", 401)
            result.update(user=identity(user), sessionExpiresAt=user["until_at"])
            if exchange:
                session_token = token_urlsafe(32)
                db.execute("UPDATE control_grants SET digest=?,expiry=?,ticket=0 WHERE digest=?",
                           (digest(session_token), user["until_at"], key))
                result["sessionToken"] = session_token
                audit(db, user["username"], "单点登录", target.id)
            return result

