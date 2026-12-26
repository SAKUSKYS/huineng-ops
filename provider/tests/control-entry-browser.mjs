// Run against disposable loopback services, without a deployed stack or user credentials.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const source = `
from contextlib import ExitStack
from pathlib import Path
from secrets import token_urlsafe
from tempfile import TemporaryDirectory
from threading import Thread
from control.server import ControlServer
from provider.architecture import Architecture
from provider.server import ProviderServer
from supervision.config import Target
import sys

with ExitStack() as stack:
    root = Path(stack.enter_context(TemporaryDirectory()))
    stations = [Target('customer', f'site{i}', f'Site {i}', 7000+i, f'tenant{i}', f'Company {i}') for i in range(4)]
    monitor = Target('monitor', 'monitor', 'Monitor', 1)
    control = stack.enter_context(ControlServer(0, root/'test.db', stations,
        secrets_by_id={t.id: token_urlsafe(32) for t in stations}))
    target = Target('control', 'operator', 'Local control', control.server_port)
    def provider(extra):
        architecture = Architecture([*stations, *extra, monitor], 5, 1)
        return stack.enter_context(ProviderServer(0, monitor.port, architecture=architecture))
    services = [control, provider([]), provider([target])]
    for service in services:
        Thread(target=service.serve_forever, args=(0.05,), daemon=True).start()
        stack.callback(service.shutdown)
    print(*(s.server_port for s in services), flush=True)
    sys.stdin.readline()
`
const worker = spawn(process.env.PYTHON || 'python', ['-B', '-X', 'utf8', '-c', source], {
  cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
})
const closed = once(worker, 'exit')
let browser
try {
  const [ports] = await Promise.race([once(worker.stdout, 'data'), closed.then(() => { throw Error('临时服务未启动') })])
  const [control, plain, managed] = ports.toString().trim().split(' ').map(port => 'http://127.0.0.1:' + port + '/')
  browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
    ? { executablePath: process.env.HUINENG_TEST_BROWSER } : { channel: 'msedge' })
  for (const url of [plain, managed]) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(6000)
    const enabled = url === managed
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const checkedAt = new Date().toISOString()
    const check = { checkedAt, latencyMs: 8, status: 'healthy' }
    const summary = { simulated: true, lastSampleAt: null, sites: 1, devices: 1, onlineDevices: 0 }
    await page.route('**/api/service-status', route => route.fulfill({ json: {
      generatedAt: checkedAt, intervalSeconds: 10, staleAfterSeconds: 60, events: [],
      services: [{ ...check, id: 'site0', role: 'customer', name: '站点', summary, history: [check] }],
    } }))
    await page.goto(url + '#/service-status')
    await page.locator('#ss-detail .ss-assets').getByText('网关生成 · 暂无采样').waitFor()
    assert.match(await page.locator('.ss-row .ss-stat').last().innerText(), /\d\d:\d\d:\d\d/)
    assert.match(await page.locator('.ss-band i[title]').getAttribute('title'), /\d\d:\d\d:\d\d/)
    summary.lastSampleAt = checkedAt
    await page.reload()
    await page.locator('#ss-detail .ss-assets').getByText(/网关生成 · .*\d\d:\d\d:\d\d/).waitFor()
    const link = page.locator('#sidebar').getByRole('link', { name: '控制中心', exact: true })
    assert.equal(await link.count(), Number(enabled))
    if (enabled) {
      assert.equal(await link.getAttribute('href'), control)
      const [target] = await Promise.all([page.waitForEvent('popup'), link.click()])
      await target.waitForURL(control)
      assert.match(await target.title(), /控制中心/)
      assert.equal(await target.evaluate(() => window.opener), null)
      await target.close()
    }
    await page.keyboard.press('Control+k')
    await page.locator('#service-finder input').fill('控制中心')
    const result = page.locator('#service-finder a').filter({ hasText: '控制中心' })
    assert.equal(await result.count(), Number(enabled))
    if (enabled) assert.equal(await result.getAttribute('href'), control)
    assert.deepEqual(errors, [])
    await page.close()
    console.log(enabled ? '控制中心入口、跳转与搜索通过' : '四站无控制中心时入口隐藏，采样与检测时间独立')
  }
} finally {
  worker.stdin.end()
  await browser?.close()
  await closed
}
