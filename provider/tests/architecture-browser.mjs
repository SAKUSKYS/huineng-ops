// Exercise managed deployment discovery and isolation without relying on the default stack.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const cwd = fileURLToPath(new URL('../../', import.meta.url))
const screenshots = join(cwd, '.qa', 'architecture')
const temp = await mkdtemp(join(tmpdir(), 'huineng-architecture-'))
const config = join(temp, 'deployment.json')
const errors = []
let browser
const stack = (...args) => promisify(execFile)(process.env.PYTHON || 'python',
  ['-B', '-X', 'utf8', 'platform_stack.py', ...args, '--config', config],
  { cwd, windowsHide: true, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })

async function deployment() {
  const spec = JSON.parse(await readFile(join(cwd, 'deploy/multi-customer.example.json'), 'utf8'))
  const sockets = []
  async function port() {
    const socket = createServer()
    sockets.push(socket)
    await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
    return socket.address().port
  }
  try {
    spec.monitorPort = await port()
    spec.monitorDb = join(temp, 'monitor.sqlite3')
    spec.intervalSeconds = 2
    spec.timeoutSeconds = 1
    for (const service of spec.services) {
      service.port = await port()
      if (service.role === 'customer') service.db = join(temp, service.id, 'huineng.sqlite3')
    }
    await writeFile(config, JSON.stringify(spec))
    return spec
  } finally {
    for (const socket of sockets) socket.close()
  }
}

async function screenshot(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: join(screenshots, name + '.png'), fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' 发生横向溢出')
}

try {
  await mkdir(screenshots, { recursive: true })
  const spec = await deployment()
  const origin = port => 'http://127.0.0.1:' + port
  const url = id => origin(spec.services.find(s => s.id === id).port)
  const provider = url('lab-provider')
  await stack('start')
  browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
    ? { executablePath: process.env.HUINENG_TEST_BROWSER } : { channel: 'msedge' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  context.setDefaultTimeout(15000)
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  const allowed = [origin(spec.monitorPort), ...spec.services.map(s => origin(s.port))]
  await context.route('**/*', route => allowed.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort())
  const page = await context.newPage()
  const node = key => page.locator('.ar-node[data-key="' + key + '"]')
  const points = page.locator('.ar-page tbody')
  const refresh = page.locator('.ar-head .primary')
  const flow = page.locator('[data-layout="flow"]')
  const tree = page.locator('[data-layout="tree"]')
  const dependencies = page.locator('.af-view')
  await page.goto(provider + '/#/architecture')
  await points.getByText('in1.i', { exact: true }).waitFor()
  assert.match(await points.innerText(), /V/)
  assert.match(await points.innerText(), /良好/)
  assert.equal(await page.locator('[data-kind="tenant"]').count(), 2)
  assert.equal(await page.locator('[data-kind="instance"]').count(), 2)
  assert.equal(await page.locator('[data-kind="device"]').count(), 11)
  assert.equal(await node('pv1').count(), 1)
  assert.equal(await node('ess1').count(), 1)
  assert.ok(await page.locator('.ar-wires path').count() >= 5)
  await screenshot(page, 'desktop')
  for (const width of [1280, 1024, 960, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await screenshot(page, 'architecture-' + width)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await node('in1').press('ArrowDown')
  await points.getByText('out1.i', { exact: true }).waitFor()
  assert.equal(await node('out1').evaluate(el => el === document.activeElement), true)
  await flow.click()
  await dependencies.getByText(/park-east/).waitFor()
  assert.match(page.url(), /view=flow.*instance=park-east.*device=out1/)
  await page.reload()
  await dependencies.getByText(/park-east/).waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await screenshot(page, 'flow-desktop')
  for (const width of [800, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await screenshot(page, width === 390 ? 'flow-mobile' : 'flow-' + width)
  }
  await tree.click()
  await points.getByText('out1.i', { exact: true }).waitFor()
  await page.setViewportSize({ width: 1366, height: 768 })
  await node('out1').press('End')
  await node('park-west').click()
  await points.getByText('in1.i', { exact: true }).waitFor()
  assert.equal(await node('in1').evaluate(el => el.parentElement.scrollTop), 0)
  assert.equal(await page.locator('.ar-points a').getAttribute('href'), url('park-west') + '/#/device?device=in1')
  await flow.click()
  await dependencies.getByText(/park-west/).waitFor()
  await page.locator('.ar-scope select + button').click()
  await page.getByRole('option', { name: /生产基地实例/ }).click()
  await dependencies.getByText(/生产基地实例 · plant/).waitFor()
  assert.match(page.url(), /instance=plant/)
  await tree.click()
  assert.equal(await node('PLANT').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-kind="instance"]').count(), 1)
  assert.equal(await points.locator('a').first().getAttribute('href'), url('plant') + '/#/points?point=in1.u')
  const [customer] = await Promise.all([context.waitForEvent('page'), points.locator('a').first().click()])
  await customer.locator('[data-runtime-point="in1.u"]').waitFor()
  assert.equal(await customer.locator('[data-runtime-point]').count(), 1)
  await customer.close()
  await node('out2').click()
  assert.match(page.url(), /instance=plant&site=LOCAL-PARK-01&device=out2/)
  await page.reload()
  await points.getByText('out2.i', { exact: true }).waitFor()
  await page.locator('.ar-store a').click()
  await page.locator('.ss-row[data-instance="plant"][aria-pressed="true"]').waitFor()
  await page.goBack()
  await node('plant').waitFor()
  await points.getByText('out2.i', { exact: true }).waitFor()
  const setup = await fetch(url('plant') + '/api/session/setup', {
    method: 'POST', headers: { Origin: url('plant'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin1', name: 'private-account', password: 'fixture-password-123' }),
  })
  assert.ok(setup.ok)
  await refresh.click()
  await page.getByText(/访问受限/).waitFor()
  assert.equal(await points.count(), 0)
  assert.equal(await page.locator('.ar-collection a').count(), 0)
  assert.doesNotMatch(page.url(), /site=|device=/)
  await screenshot(page, 'restricted')
  await flow.click()
  await dependencies.getByText('访问受限').waitFor()
  await tree.click()
  await node('PARK').click()
  await stack('stop', '--only', 'park-east')
  await refresh.click()
  await node('park-east').getByText('中断').waitFor()
  await page.getByText(/无法读取该实例/).waitFor()
  assert.equal(await points.count(), 0)
  await screenshot(page, 'instance-down')
  await flow.click()
  await dependencies.getByText('读取失败').waitFor()
  await dependencies.locator('[role="table"]').getByText('中断', { exact: true }).waitFor()
  await screenshot(page, 'flow-instance-down')
  await tree.click()
  await node('park-west').click()
  await points.waitFor()
  await stack('start', '--only', 'park-east')
  await refresh.click()
  await node('park-east').getByText('正常').waitFor()
  await stack('stop', '--only', 'monitor')
  await refresh.click()
  await page.getByText('无法连接').waitFor()
  await points.waitFor()
  assert.equal(await page.locator('.ar-graph [data-state="healthy"]').count(), 0)
  await screenshot(page, 'monitor-down')
  await flow.click()
  await dependencies.getByText(/监测不可用，健康状态待确认/).waitFor()
  await dependencies.getByText('已读取').waitFor()
  assert.equal(await dependencies.locator('[role="table"] [data-state="healthy"]').count(), 0)
  await screenshot(page, 'flow-monitor-down')
  await page.goto(provider + '/#/architecture?instance=gone&site=LOCAL-PARK-01&device=out2')
  await page.getByText(/找不到指定实例/).waitFor()
  assert.equal(await points.count(), 0)
  assert.doesNotMatch(page.url(), /site=|device=/)
  await page.goto(provider + '/#/architecture?instance=park-east&site=gone&device=out2')
  await page.getByText(/找不到指定站点/).waitFor()
  assert.equal(await points.count(), 0)
  await node('LOCAL-PARK-01').click()
  await points.getByText('in1.i', { exact: true }).waitFor()

  // Additional cases cannot be produced by the single-site simulator.
  const sample = await (await fetch(provider + '/api/architecture')).json()
  const inventory = sample.services.find(s => s.id === 'park-east').inventory
  const point = { id: 'in1.i', name: '<img src=x>', unit: 'A', quality: 'bad', value: 999, sampledAt: sample.generatedAt }
  inventory.sites.push({ id: 'extra', name: '备用站点',
    devices: [{ id: 'in1', name: '备用进线', online: false, points: [point] }] })
  await page.route('**/api/architecture', route => route.fulfill({ json: sample }))
  await page.reload()
  await node('extra').click()
  await points.getByText('异常').waitFor()
  assert.doesNotMatch(await points.innerText(), /999/)
  assert.equal(await page.locator('main img').count(), 0)
  inventory.sites = []
  await refresh.click()
  await page.getByText('暂无站点').waitFor()
  assert.equal(await points.count(), 0)
  sample.services = []
  await refresh.click()
  await page.getByText(/部署清单中暂无客户实例/).waitFor()
  sample.services = null
  await refresh.click()
  await page.getByText(/架构数据暂不可用/).waitFor()
  await page.unroute('**/api/architecture')
  await refresh.click()
  await points.waitFor()
  assert.deepEqual(errors, [])
  console.log('平台架构切换、键盘、故障隔离及移动布局检查通过', screenshots)
} finally {
  await browser?.close()
  await stack('stop')
  await rm(temp, { recursive: true, force: true })
}
