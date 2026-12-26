# 汇能智能服务方与监测组件

**© 2026 SAKUSKY · 保留权利**　[许可范围](LICENSE) · [非商业条款](LICENSES/HSL-NC-1.0.md) · [商业条款](LICENSES/HSL-Commercial-1.0.md) · [第三方声明](THIRD_PARTY_NOTICES.md)

协作限于已授权的项目任务。非商业使用须有明确的版本声明，商业使用须另行书面授权。

`provider/` 包含服务方主平台、运行监测页面及组件测试。`supervision/` 定期探测服务健康状态并保存历史。`control/` 包含可选控制中心的后端和部分页面。

## 还原开发目录

本仓库依赖 `huineng-platform` 的 `platform_stack.py`、`service_health.py`、`api_catalog.py` 等模块。使用同一版本的各仓库，按平台仓库的组装说明在新目录中还原。手动组装时，将 `provider/`、`control/`、`supervision/` 和 `huineng-edge` 中的 `gateway/` 按原名放在 `汇能智能/` 下，与 `platform_stack.py` 同级。保留平台提供的 `deploy/`、`scripts/`、`tests/` 等目录。各仓库的 Git 元数据和根目录说明留在各自仓库。

## 本机验证

在组装后的 `汇能智能/` 下用 Python 3.12 运行。以下示例只启动主平台和监测服务，无需原机的 `deploy/local.json` 或客户数据库。

```powershell
python -B -X utf8 platform_stack.py check --config deploy/center.example.json
python -B -X utf8 platform_stack.py start --config deploy/center.example.json
python -B -X utf8 platform_stack.py status --config deploy/center.example.json
```

打开 [服务方主平台](http://127.0.0.1:19032/) 或 [节点监测](http://127.0.0.1:19033/)。此示例没有客户站。验证结束后运行 `python -B -X utf8 platform_stack.py stop --config deploy/center.example.json`。

## 已知限制

- 原工程缺少 `control/site/app.js`，启用 `control` 时启动器会报告缺少资源。上述示例未启用该服务。
- `provider/site/fixtures.js` 提供演示档案。页面目录与设备型号目录是源码依赖。请勿提交真实客户资料、运行库或凭证。
- `provider/legacy-page-editor/` 仅保留作历史参考。组件文档中的相对链接需在组装后使用。


[六仓还原步骤与脚本](https://github.com/SAKUSKYS/huineng-platform/tree/dev-20261226.2/workspace) · 许可快照 `dev-20261226.2`
