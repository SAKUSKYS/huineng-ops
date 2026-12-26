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
METHODS = {LIBRARY: "GET", PUBLISHED: "GET", DRAFT: "POST", PUBLISH: "POST"}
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

    def update(self, route, data):
        expected = {"version", "templates"} if route == DRAFT else {"version"}
        if (route not in (DRAFT, PUBLISH) or not isinstance(data, dict) or data.keys() != expected
                or type(data["version"]) is not int or not 0 <= data["version"] < 2**53):
            raise ValueError("请核对模板版本及请求字段")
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
            if data["version"] != state["version"]:
                raise Conflict("已有新版本，请重新载入后核对修改")
            current = state["templates"]
            now = time.time_ns() // 1_000_000
            if route == DRAFT:
                if state["version"] and data["templates"] == current:
                    return state
                current = data["templates"]
            else:
                if not state["version"] or (state["revision"] and current == state["published"]):
                    raise Conflict("没有待发布的草稿")
                db.execute("INSERT INTO published VALUES(?,?,?)",
                           (state["revision"] + 1, now, json.dumps(current, ensure_ascii=False)))
            db.execute("INSERT OR REPLACE INTO draft VALUES(1,?,?,?)",
                       (state["version"] + 1, now, json.dumps(current, ensure_ascii=False)))
            return self._view(db)
