# 汇能智能服务方与监测组件 · 第三方声明

`provider/tests/` 和 `provider/legacy-page-editor/tests/` 中的浏览器测试通过 `playwright-core` 调用 Chromium。依赖来自同版本 `huineng-platform` 的 `package-lock.json`，锁定版本为 1.66.0。还原后的锁文件位于 `汇能智能/` 下。

Playwright 的版权归 Microsoft Corporation，其随包 `NOTICE` 说明部分代码源自 [Puppeteer](https://github.com/puppeteer/puppeteer)。本仓库未附 Playwright 包或浏览器程序。HSL-NC 和 HSL-Commercial 不替代这些软件原有的许可。

若另行分发该测试依赖，请按 [Apache 2.0 第 4 节](https://www.apache.org/licenses/LICENSE-2.0)附上许可全文、适用声明并标明修改。安装后可在 `node_modules/playwright-core/` 查阅 `LICENSE`、`NOTICE` 和 `ThirdPartyNotices.txt`。

## 产品型号资料

`provider/site/yq-catalog.json` 收录按产品资料整理的设备型号和参数索引。对应商标、产品名称和原始说明书归各自权利人所有。软件许可不包含对原始说明书、商标或厂商资质的再许可。
