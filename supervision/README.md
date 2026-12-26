# 独立服务监测

监测进程监听 [127.0.0.1:18733](http://127.0.0.1:18733/)，在后台并发检查主平台、各客户实例和自身。浏览器关闭或主平台退出后仍会采样。独立页只依赖本机 `provider/site/status.html`、`status.css`、`status.js` 三个文件。若监测进程或整台主机停止，停止期间没有采样，也不会补写成功记录。

## 启动与验证

从项目根目录运行，使用 Python 3.12 标准库。选用一种启动方式，避免重复占用端口。

```powershell
# 使用整套服务的配置，只启动监测进程
python -X utf8 platform_stack.py start --only monitor
python -X utf8 platform_stack.py status --only monitor
python -X utf8 platform_stack.py stop --only monitor

# 也可前台运行，按 Ctrl+C 结束
python -X utf8 -m supervision --config deploy/local.json
```

无配置文件时可直接运行 `python -X utf8 -m supervision --port 18733`。默认检查主平台 18732 和园区客户平台 18731。可用 `--provider-port` 和 `--customer-port` 修改这两个默认端口。提供 `--config` 时按文件内的服务列表探测。`--port` 和 `--db` 可分别覆盖监测端口和监测库位置。

[部署配置](../deploy/local.json) 的 `services` 支持 1 到 32 个受监测实例。启动整套服务需要一个主平台和至少一个客户平台。每个客户可有多个实例。增加实例时在数组中追加一项，例如

```json
{
  "role": "customer",
  "id": "park-west",
  "name": "西区客户平台",
  "tenantId": "LOCAL-PARK",
  "tenantName": "园区示例客户",
  "port": 18741,
  "db": "data/instances/park-west/huineng.sqlite3"
}
```

- 每个实例有唯一的端口和编号。编号限 1 至 64 位英文字母、数字、下划线或连字符。`monitor` 由监测进程保留。目标端报告的 `instanceId` 必须与配置中的 `id` 相同。
- 仅允许本机 127.0.0.1，端口范围 1 至 65535。服务项不接受 URL。监测进程固定向主平台和客户平台请求 `GET /api/service-health`，向自己请求 `GET /api/health`。不使用浏览器、环境代理或重定向，也不读取客户数据库。
- `intervalSeconds` 为 2 至 3600 的整数，默认 15 秒。`timeoutSeconds` 范围 0.2 至 5 秒，默认 2 秒。一次并发采样完成后一并写入监测库。若前一轮仍在执行，不叠加检测。
- 修改配置后重启对应进程。监测库默认使用 `data/supervision.sqlite3`。配置中的 `monitorDb` 相对项目根目录解析。备份时先停止监测或使用 SQLite 在线备份。实例的角色、编号、端口或客户编号变化后单独统计。

## 状态与统计

| 状态 | 判定 |
| --- | --- |
| `healthy` 正常 | 及时返回匹配实例的有效健康报告，各组件均正常 |
| `degraded` 降级 | 报告有效，但服务或至少一项组件异常 |
| `down` 中断 | 连接失败、超时、HTTP 非 200、内容超过 64 KiB、格式错误、报告偏离本机时间超过 60 秒或实例不匹配 |
| `unknown` 待确认 | 启动后尚未完成新一轮采样，或上次采样已超过两倍间隔加一次超时 |

- 24 小时可用率为最近 24 小时正常样本数除以实际采样数，手动检查也计入。平均响应时间只统计收到有效健康报告的检查。没有样本时指标为空。监测中断时的时间缺口不推算为正常或故障。
- 降级和中断连续计为失败。恢复正常或采样间隔超过过期阈值后重新计数。首次异常、状态切换和恢复各记录一次事件。重复失败只更新计数。
- 采样保留 25 小时。状态变化保留最近 30 天且最多 1000 条，每轮采样后清理。每个实例只保存最新一次组件详情和摘要。站点、设备和在线设备数量来自客户平台允许返回的汇总字段，未提供时保持为空。示例站为仿真采集。

## 本机接口

接口仅接受本机同源浏览器请求或本机命令行访问。主平台可通过同名接口代理状态查询和手动检查。所有时间使用 UTC ISO 8601。响应禁止缓存。

| 方法与路径 | 返回 |
| --- | --- |
| `GET /api/health` | 监测进程的 `ok`、`role`、`port` 和 `uptimeSeconds`。采样线程停止、长期未写入或监测库不可读时返回 503。其他实例故障不影响这项判定 |
| `GET /api/service-status` | 最近一致快照，包含 `generatedAt`、`intervalSeconds`、`staleAfterSeconds`、`services` 和 `events` |
| `POST /api/service-status/check` | 仅允许空请求体，无查询参数。完成一次采样后返回同样结构。检查正在执行或距离上次手动检查开始不足 3 秒时返回 429 |

服务记录含实例和客户标识、状态、检查消息、采样时间、延迟、启动时长、连续失败次数、上次健康时间、组件检查及可选摘要。`uptime24h` 单位为百分比，`avgLatency24h` 单位为毫秒，`samples24h` 为样本总数。`history` 按时间升序列出最近 24 小时内最多 60 次检查。`events` 按时间倒序返回当前实例最近 100 次变化，含 `serviceId`、`serviceName`、`at`、`fromStatus`、`toStatus` 和 `message`。

## 隔离故障演练

```powershell
python -X utf8 -m unittest -v supervision.test_supervision
```

测试使用临时数据库、随机本机端口和模拟客户接口，覆盖后台采样、连接中断、超时、格式与实例校验、重定向拒绝、降级、恢复、重启后过期保护、历史清理、独立页面、来源检查和手动节流。
