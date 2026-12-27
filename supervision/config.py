"""Shared, local-only deployment targets."""

from dataclasses import dataclass
import json
from pathlib import Path

from service_health import validate_instance_id


@dataclass(frozen=True)
class Target:
    role: str
    id: str
    name: str
    port: int
    tenant_id: str | None = None
    tenant_name: str | None = None
    customer_id: str | None = None
    mode: str | None = None

    @property
    def key(self):
        suffix = f":{self.customer_id}:{self.mode}" if self.role == "gateway" else ""
        return f"{self.role}:{self.id}:{self.port}:{self.tenant_id or ''}" + suffix

    def public(self):
        result = dict(role=self.role, id=self.id, name=self.name, port=self.port,
                      tenantId=self.tenant_id, tenantName=self.tenant_name)
        if self.role == "gateway":
            result.update(customerId=self.customer_id, mode=self.mode)
        return result


def label(value):
    if not isinstance(value, str) or not value.strip() or not value.isprintable() or len(value) > 80:
        raise ValueError("服务和客户名称需要 1 至 80 个可打印字符")
    return value.strip()


def configuration(port=None, provider_port=18732, customer_port=18731, config=None):
    if config is None:
        config = {"services": [
            dict(role="provider", id="provider", name="运维主平台", port=provider_port),
            dict(role="customer", id="customer", name="园区客户平台", port=customer_port,
                 tenantId="LOCAL-PARK", tenantName="园区示例客户"),
        ]}
    elif isinstance(config, (str, Path)):
        config = json.loads(Path(config).read_text(encoding="utf-8-sig"))
    if not isinstance(config, dict):
        raise ValueError("请指定监测配置对象")
    deployment_mode = config.get("deploymentMode", "local")
    if deployment_mode not in ("local", "standalone", "center"):
        raise ValueError("deploymentMode 须为 local、standalone 或 center")
    interval = config.get("intervalSeconds", 15)
    timeout = config.get("timeoutSeconds", 2)
    if type(interval) is not int or not 2 <= interval <= 3600:
        raise ValueError("间隔 intervalSeconds 需要 2 到 3600 的整数")
    if type(timeout) not in (int, float) or not 0.2 <= timeout <= 5:
        raise ValueError("超时 timeoutSeconds 需要 0.2 到 5 秒")
    services = config.get("services")
    if not isinstance(services, list) or not 1 <= len(services) <= 32:
        raise ValueError("请在 services 中配置 1 到 32 个实例")
    targets = []
    for item in services:
        if not isinstance(item, dict) or item.get("role") not in ("provider", "customer", "gateway", "control", "website"):
            raise ValueError("服务角色仅支持 provider、customer、gateway、website 或 control")
        if item.get("host", "127.0.0.1") != "127.0.0.1" or "url" in item:
            raise ValueError("只支持本机 127.0.0.1 端口，禁止指定 URL")
        if item["role"] == "gateway":
            continue
        targets.append(Target(
            item["role"], validate_instance_id(item.get("id")), label(item.get("name")), item.get("port"),
            validate_instance_id(item["tenantId"]) if item.get("tenantId") is not None else None,
            label(item["tenantName"]) if item.get("tenantName") is not None else None,
        ))
    for role in ("control", "website"):
        if sum(t.role == role for t in targets) > 1:
            raise ValueError(f"同一部署只能有一个 {role} 服务")
    customers = {t.id: t for t in targets if t.role == "customer"}
    bound = {}
    project_by_id = {item["id"]: item["projectId"] for item in services
                     if item["role"] == "customer" and item.get("projectId")}
    for item in services:
        if "enterpriseAccess" not in item:
            continue
        grant = item["enterpriseAccess"]
        if (item["role"] != "customer" or not isinstance(grant, dict)
                or not {"instance", "project", "scopes"} <= grant.keys()
                or grant.keys() - {"instance", "project", "scopes", "enabled", "expiresAt"}
                or not isinstance(grant["instance"], str) or not isinstance(grant["project"], str)
                or item["id"] not in project_by_id or item["id"] == grant["instance"]
                or project_by_id.get(grant["instance"]) != grant["project"]
                or customers[grant["instance"]].tenant_id != item.get("tenantId")
                or not isinstance(grant["scopes"], list) or not grant["scopes"]
                or any(s not in ("summary", "notifications") for s in grant["scopes"])
                or len(set(grant["scopes"])) != len(grant["scopes"])):
            raise ValueError("企业站授权须绑定同一租户的指定实例、项目与操作范围")
        expires = grant.get("expiresAt")
        if (type(grant.get("enabled", True)) is not bool
                or (expires is not None and (type(expires) is not int or not 0 < expires <= 253402300799))):
            raise ValueError("企业站授权 enabled 须为布尔值，expiresAt 须为 Unix 秒时间戳或空值")
    for item in services:
        if item["role"] != "gateway":
            continue
        owner = validate_instance_id(item.get("customerId"))
        mode = item.get("mode", "simulation")
        if owner not in customers or mode not in ("simulation", "ingest"):
            raise ValueError("网关须绑定有效的客户实例，模式为 simulation 或 ingest")
        if owner in bound and (owner not in project_by_id or bound[owner] != mode or mode != "simulation"):
            raise ValueError("多网关须由独立项目清单绑定，当前仅支持仿真模式")
        customer = customers[owner]
        if item.get("tenantId", customer.tenant_id) != customer.tenant_id:
            raise ValueError("网关与客户实例的租户不一致")
        bound[owner] = mode
        targets.append(Target("gateway", validate_instance_id(item.get("id")), label(item.get("name")),
                              item.get("port"), customer.tenant_id, customer.tenant_name, owner, mode))
    remote = [item for item in services if "fieldChannels" in item]
    if remote:
        if (deployment_mode != "standalone" or len(services) != 1
                or remote[0]["role"] != "customer" or not remote[0].get("projectId")):
            raise ValueError("现场通道仅适用于独立客户项目，不能同时运行本机网关。")
        ids = set()
        rows = remote[0]["fieldChannels"]
        if not isinstance(rows, list) or not 1 <= len(rows) <= 64:
            raise ValueError("现场通道数量须为 1 至 64。")
        for row in rows:
            if (not isinstance(row, dict) or set(row) != {"id", "port"}
                    or type(row["port"]) is not int or not 0 < row["port"] <= 65535):
                raise ValueError("现场通道请仅填写 id 和现场监听端口 port。")
            code = validate_instance_id(row["id"]).casefold()
            if code in ids or len(code) > 32:
                raise ValueError("现场网关编号须唯一且不超过 32 位。")
            ids.add(code)
    if deployment_mode == "standalone":
        roles = {"customer"} if remote else {"customer", "gateway"}
        if len(customers) != 1 or {s.role for s in targets} != roles:
            raise ValueError("standalone 需要一个客户实例和至少一个绑定网关")
        if port is not None or "monitorPort" in config or "monitorDb" in config:
            raise ValueError("standalone 不使用监测端口或监测库")
    else:
        if deployment_mode == "center" and (
                sum(s.role == "provider" for s in targets) != 1
                or any(s.role not in ("provider", "website") for s in targets)):
            raise ValueError("center 需要一个服务方主平台，可另配一个官网")
        if port is None:
            port = config.get("monitorPort", 18733)
        targets.append(Target("monitor", "monitor", "汇能节点状态", port))
    if any(type(t.port) is not int or not 1 <= t.port <= 65535 for t in targets):
        raise ValueError("端口需要 1 至 65535 的整数")
    if (len({t.id for t in targets}) != len(targets) or len({t.port for t in targets}) != len(targets)
            or any(t.id.casefold() == "monitor" and t.role != "monitor" for t in targets)):
        raise ValueError("实例编号和端口均须唯一，编号 monitor 由监测服务占用")
    return targets, interval, timeout
