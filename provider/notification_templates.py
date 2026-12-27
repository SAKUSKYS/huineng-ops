"""One local notification template library per operator instance.

Only published text is shared. No contacts, delivery credentials or message queue.
"""
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import time


LIBRARY = "/api/notification-templates"
PUBLISHED = LIBRARY + "/published"
DRAFT = LIBRARY + "/draft"
PUBLISH = LIBRARY + "/publish"
HISTORY = LIBRARY + "/history"
RESTORE = LIBRARY + "/restore"
# Only the local editor can access the archive. Project sync still reads PUBLISHED.
METHODS = {LIBRARY: "GET", PUBLISHED: "GET", DRAFT: "POST", PUBLISH: "POST",
           HISTORY: "POST", RESTORE: "POST"}
PAGE_SIZE = 10
RESTORABLE = ("alarmSms", "recoverySms", "alarmEmail", "recoveryEmail")
MAX_BODY = 32 * 1024

DEFAULTS = {
    "controlSms": {"body": "{site}，{device}申请{action}，验证码 {code}，{minutes} 分钟内有效。请勿转发。",
                   "signature": "", "templateId": ""},
    "alarmSms": {"body": "{site} {device} 发生{level}告警，{message}。{time}",
                 "signature": "", "templateId": ""},
    "recoverySms": {"body": "{site} {device} 告警已恢复，{message}。{time}",
                    "signature": "", "templateId": ""},
    "alarmEmail": {"subject": "【{level}告警】{site} · {device}",
                   "body": "告警内容 {message}\n所属站点 {site}\n关联设备 {device}\n告警等级 {level}\n发生时间 {time}"},
    "recoveryEmail": {"subject": "【告警恢复】{site} · {device}",
                      "body": "已恢复 {message}\n所属站点 {site}\n关联设备 {device}\n原告警等级 {level}\n恢复时间 {time}"},
}
CONTROL_FIELDS = {"code", "minutes", "site", "device", "action"}
EVENT_FIELDS = {"site", "device", "message", "time", "level"}
VARIABLE = re.compile(r"\{([A-Za-z]+)\}")


def validate_templates(templates):
    if not isinstance(templates, dict) or templates.keys() != DEFAULTS.keys():
        raise ValueError("模板类型不完整")
    for key, default in DEFAULTS.items():
        item = templates[key]
        if not isinstance(item, dict) or item.keys() != default.keys():
            raise ValueError("模板字段不匹配")
        control = key == "controlSms"
        for field, value in item.items():
            if not isinstance(value, str) or value != value.strip():
                raise ValueError("模板字段应为文本，首尾不能留空")
            multi = field == "body" and key.endswith("Email")
            if any(not c.isprintable() and not (multi and c == "\n") for c in value):
                raise ValueError("字段含有不允许的控制字符")
            if field == "signature":
                if len(value) > 30 or re.search(r"[{}【】\[\]]", value):
                    raise ValueError("短信签名最长 30 字，请勿包含括号")
            elif field == "templateId":
                if not re.fullmatch(r"[a-zA-Z0-9._-]{0,64}", value):
                    raise ValueError("供应商模板编号仅支持字母、数字、点、短横线和下划线，最长 64 位")
            else:
                length = 100 if field == "subject" else 2000 if multi else 300
                if not 1 <= len(value) <= length:
                    raise ValueError(f"标题或正文不能为空且最长 {length} 字")
                names = set(VARIABLE.findall(value))
                if (names - (CONTROL_FIELDS if control else EVENT_FIELDS)
                        or re.search(r"[{}]", VARIABLE.sub("", value))):
                    raise ValueError("请检查变量名称和花括号")
                if field == "body":
                    required = {"code", "minutes"} if control else {"message"}
                    if not required <= names:
                        raise ValueError("正文需包含验证码和有效期" if control else "正文需包含告警内容")
    return templates


def unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("请求包含重复字段")
    return result


def decode_request(raw):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise ValueError("请提交有效的 UTF-8 JSON 对象") from None


class Conflict(Exception):
    pass


class TemplateLibrary:
    def __init__(self, path):
        self.path = Path(path).resolve()

    def snapshot(self, *, published_only=False):
        if not self.path.exists():
            return self._view(None, published_only)
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
            db.execute("BEGIN")
            return self._view(db, published_only)

    @staticmethod
    def _view(db, published_only=False):
        row = db.execute("SELECT revision,created,payload FROM published ORDER BY revision DESC LIMIT 1").fetchone() if db else None
        revision, published_at, published = (row[0], row[1], validate_templates(json.loads(row[2]))) if row else (0, None, DEFAULTS)
        if published_only:
            return dict(revision=revision, templates=published)
        row = db.execute("SELECT version,updated,payload FROM draft WHERE id=1").fetchone() if db else None
        version, updated_at, draft = (row[0], row[1], validate_templates(json.loads(row[2]))) if row else (0, None, DEFAULTS)
        return dict(version=version, revision=revision, publishedAt=published_at, updatedAt=updated_at,
                    published=published, templates=draft, defaults=DEFAULTS)

    @staticmethod
    def _check_version(state, expected):
        if expected != state["version"]:
            raise Conflict("已有新版本，请重新载入后核对修改")

    def _history(self, expected, before):
        if type(before) is not int or not 0 <= before < 2**53:
            raise ValueError("请核对历史版本范围")
        if not self.path.exists():
            self._check_version({"version": 0}, expected)
            return dict(items=[], nextBefore=None)
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
            db.execute("BEGIN")
            state = self._view(db)
            self._check_version(state, expected)
            rows = db.execute(
                "SELECT revision,created,payload FROM published WHERE revision < ? ORDER BY revision DESC LIMIT ?",
                (before or state["revision"] + 1, PAGE_SIZE + 1),
            ).fetchall()
            items = [dict(revision=rev, publishedAt=at, templates=validate_templates(json.loads(payload)))
                     for rev, at, payload in rows[:PAGE_SIZE]]
            return dict(items=items, nextBefore=items[-1]["revision"] if len(rows) > PAGE_SIZE else None)

    def update(self, route, data):
        expected = {DRAFT: {"version", "templates"}, PUBLISH: {"version"},
                    HISTORY: {"version", "before"}, RESTORE: {"version", "revision", "keys"}}
        if (route not in expected or not isinstance(data, dict) or data.keys() != expected[route]
                or type(data["version"]) is not int or not 0 <= data["version"] < 2**53):
            raise ValueError("请核对模板版本及请求字段")
        if route == HISTORY:
            return self._history(data["version"], data["before"])
        if route == RESTORE:
            keys = data["keys"]
            if (type(data["revision"]) is not int or not 0 < data["revision"] < 2**53
                    or not isinstance(keys, list) or not 1 <= len(keys) <= len(RESTORABLE)
                    or any(k not in RESTORABLE for k in keys) or len(set(keys)) != len(keys)):
                raise ValueError("请选择已发布版本中的告警或恢复模板，每项限选一次")
            if not self.path.exists():
                raise Conflict("未找到该发布版本，请重新载入")
        if route == DRAFT:
            validate_templates(data["templates"])
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=3)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS draft (
                id INTEGER PRIMARY KEY CHECK (id=1), version INTEGER NOT NULL,
                updated INTEGER NOT NULL, payload TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS published (
                revision INTEGER PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL)""")
            db.execute("BEGIN IMMEDIATE")
            state = self._view(db)
            self._check_version(state, data["version"])
            current = state["templates"]
            now = time.time_ns() // 1_000_000
            if route == DRAFT:
                if state["version"] and data["templates"] == current:
                    return state
                current = data["templates"]
            elif route == RESTORE:
                row = db.execute("SELECT payload FROM published WHERE revision=?", (data["revision"],)).fetchone()
                if not row:
                    raise Conflict("未找到该发布版本，请重新载入")
                archived = validate_templates(json.loads(row[0]))
                # Merge inside the same write transaction. Never trust a client-supplied snapshot.
                merged = {**current, **{key: archived[key] for key in keys}}
                if merged == current:
                    raise Conflict("所选模板与草稿一致，无需恢复")
                current = merged
            else:
                if not state["version"] or (state["revision"] and current == state["published"]):
                    raise Conflict("没有待发布的草稿")
                db.execute("INSERT INTO published VALUES(?,?,?)",
                           (state["revision"] + 1, now, json.dumps(current, ensure_ascii=False)))
            db.execute("INSERT OR REPLACE INTO draft VALUES(1,?,?,?)",
                       (state["version"] + 1, now, json.dumps(current, ensure_ascii=False)))
            return self._view(db)
