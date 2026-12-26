// Real provider, monitor and two customer processes. All ports and databases are disposable.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const cwd = fileURLToPath(new URL('../../', import.meta.url))
const screenshots = join(cwd, '.qa', 'service-status')
const temp = await mkdtemp(join(tmpdir(), 'huineng-status-'))
const children = new Set()
const errors = []
let browser

async function freePorts(n) {
  const sockets = Array.from({ length: n }, () => createServer())
  try {
    for (const s of sockets) await new Promise(resolve => s.listen(0, '127.0.0.1', resolve))
    return sockets.map(s => s.address().port)
  } finally {
    for (const s of sockets) s.close()
  }
}

const origin = port => 'http://127.0.0.1:' + port
async function start(port, args, path = '/api/health') {
  const child = spawn(process.env.PYTHON || 'python', ['-B', '-X', 'utf8', ...args.map(String)], {
    cwd, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
  })
  children.add(child)
  let stderr = ''
  child.stderr.on('data', data => { stderr += data })
  for (let attempt = 0; attempt < 100 && child.exitCode == null; attempt++) {
    const response = await fetch(origin(port) + path).catch(() => null)
    if (response?.ok) {
      await response.body.cancel()
      return child
    }
    await delay(100)
  }
  throw Error('启动失败 ' + args.join(' ') + ' ' + stderr)
}
async function stop(child) {
  if (child.exitCode == null && !child.signalCode) {
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }
  children.delete(child)
}

async function screenshot(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: join(screenshots, name + '.png'), fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' 发生横向溢出')
}
const state = (page, id, status) => page.locator(`.ss-row[data-instance="${id}"] .ss-mark[data-health="${status}"]`)
const button = page => page.locator('#ss-check')
async function inspectInstances(page, name) {
  const row = page.locator('.ss-row').first()
  const next = page.locator('.ss-row').nth(1)
  const detail = page.locator('#ss-detail')
  const id = await next.getAttribute('data-instance')
  const original = page.viewportSize()
  const at = () => page.evaluate(() => window.scrollY)
  const start = await at()
  await row.click()
  assert.equal(await at(), start, '查看详情不滚动文档')
  const listRect = await page.locator('.ss-list').boundingBox()
  const detailRect = await detail.boundingBox()
  assert.ok(detailRect.x >= listRect.x + listRect.width)
  assert.equal(await row.locator(':scope > *').count(), 7)
  await page.locator('#ss-next').click()
  assert.equal(await next.getAttribute('aria-pressed'), 'true')
  assert.ok((await detail.innerText()).includes(id + ' · '))
  assert.equal(await at(), start)
  await page.setViewportSize({ width: 390, height: 740 })
  const drawer = page.getByRole('dialog', { name: '服务实例详情' })
  await row.scrollIntoViewIfNeeded()
  const mobileStart = await at()
  await row.click()
  await drawer.waitFor()
  assert.equal(await drawer.locator('#ss-prev').isDisabled(), true)
  await drawer.locator('#ss-next').click()
  assert.ok((await drawer.locator('#ss-detail').innerText()).includes(id + ' · '))
  assert.equal(await at(), mobileStart)
  assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: join(screenshots, name + '-drawer.png') })
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await at(), mobileStart)
  assert.ok(await next.evaluate(row => row === document.activeElement))
  await next.click()
  await drawer.locator('#ss-dismiss').click()
  await drawer.waitFor({ state: 'hidden' })
  await next.click()
  await drawer.waitFor()
  await page.setViewportSize(original)
  await drawer.waitFor({ state: 'hidden' })
  await page.locator('#ss-dock #ss-detail').waitFor()
  assert.equal(await next.getAttribute('aria-pressed'), 'true')
}

try {
  await mkdir(screenshots, { recursive: true })
  const [provider, monitor, first, second, demo, third] = await freePorts(6)
  const customer = (port, id) => start(port, ['server.py', '--instance-id', id, '--port', port, '--db', join(temp, id + '.sqlite3')])
  const config = join(temp, 'services.json')
  await writeFile(config, JSON.stringify({ intervalSeconds: 2, timeoutSeconds: 1, monitorPort: monitor, services: [
    { role: 'provider', id: 'provider', name: '运维主平台', port: provider },
    { role: 'customer', id: 'park', name: '园区客户平台', tenantName: '示例园区', tenantId: 'PARK', port: first },
    { role: 'customer', id: 'plant-east', name: '东区客户平台', tenantName: '示例工厂', tenantId: 'PLANT', port: third },
    { role: 'customer', id: 'plant', name: '工厂客户平台', tenantName: '示例工厂', tenantId: 'PLANT', port: second },
  ] }))
  const providerProcess = await start(provider, ['-m', 'provider', '--port', provider, '--monitor-port', monitor])
  await customer(first, 'park')
  await customer(third, 'plant-east')
  await start(demo, ['-m', 'http.server', demo, '--bind', '127.0.0.1', '--directory', 'provider/site'], '/')
  const monitorProcess = await start(monitor, ['-m', 'supervision', '--config', config, '--db', join(temp, 'monitor.sqlite3')])

  browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
    ? { executablePath: process.env.HUINENG_TEST_BROWSER } : { channel: 'msedge' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  context.setDefaultTimeout(12000)
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  let staticRequests = 0
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin(demo) && url.pathname.startsWith('/api/')) staticRequests++
    return [origin(provider), origin(monitor), origin(demo)].includes(url.origin) ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  await page.goto(origin(demo))
  await page.locator('#chart').waitFor()
  assert.equal(await page.locator('[href="#/service-status"]').count(), 0)
  assert.equal(staticRequests, 0)
  await page.goto(origin(provider))
  await page.locator('[data-status-summary]').getByText('4/5 正常').waitFor()
  await screenshot(page, 'overview')
  await page.getByRole('link', { name: '服务状态', exact: true }).click()
  await state(page, 'plant', 'down').waitFor()
  assert.equal(await page.locator('.ss-row').count(), 5)
  assert.equal(await page.getByText('虚构数据').count(), 0)
  await screenshot(page, 'failure')
  await inspectInstances(page, 'provider')

  await page.locator('[data-view="tree"]').click()
  assert.equal(await page.locator('.ss-branch').count(), 2)
  assert.equal(await page.locator('.ss-node').count(), 5)
  assert.match(await page.locator('.ss-tree').innerText(), /1 \/ 2 平台正常/)
  await page.locator('.ss-node[data-instance="park"]').click()
  await screenshot(page, 'hierarchy')
  await page.setViewportSize({ width: 390, height: 844 })
  await screenshot(page, 'hierarchy-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('[data-view="list"]').click()
  await page.locator('#ss-tenant + button').click()
  await page.getByRole('option', { name: '示例园区' }).click()
  assert.equal(await page.locator('.ss-row').count(), 1)
  assert.match(await page.locator('#ss-detail').innerText(), /模拟采集/)
  assert.match(await page.locator('#ss-detail').innerText(), /存储/)
  await page.locator('#ss-role + button').click()
  await page.getByRole('option', { name: '运维层' }).click()
  assert.equal(await page.locator('.ss-row').count(), 1)
  await page.locator('#ss-search').fill('missing')
  await page.getByText('清除筛选').click()
  await page.locator('[data-filter="down"]').click()
  assert.equal(await page.locator('.ss-row').count(), 1)
  await page.locator('[data-filter="all"]').click()
  await customer(second, 'plant')
  await state(page, 'plant', 'healthy').waitFor()
  await page.locator('.ss-event').filter({ hasText: '恢复' }).first().click()
  assert.match(await page.locator('#ss-detail').innerText(), /工厂客户平台/)
  await page.locator('#ss-auto').uncheck()
  await button(page).click()
  await page.locator('#ss-message').filter({ hasText: /检测完成|操作过快/ }).waitFor()
  if ((await page.locator('#ss-message').textContent()).includes('操作过快')) {
    await delay(500)
    await button(page).click()
  }
  await page.getByText('检测完成', { exact: true }).waitFor()
  await button(page).click()
  await page.getByText(/操作过快/).waitFor()
  await page.locator('#ss-auto').check()
  await page.locator('#ss-message:empty').waitFor({ state: 'attached' })
  await page.locator('.ss-row[data-instance="park"]').click()
  await page.locator('#ss-trend circle').nth(4).waitFor({ state: 'attached' })
  await page.locator('[data-view="tree"]').click()
  await screenshot(page, 'hierarchy-recovered')
  await page.locator('[data-view="list"]').click()
  await screenshot(page, 'provider')
  for (const width of [960, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await screenshot(page, 'provider-' + width)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  const [independent] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: '独立监测' }).click()])
  assert.equal(new URL(independent.url()).origin, origin(monitor))
  await state(independent, 'park', 'healthy').waitFor()
  await screenshot(independent, 'independent')
  await inspectInstances(independent, 'independent')
  await independent.locator('#ss-auto').uncheck()
  await independent.getByText(/采样已过期，请重新检测/).first().waitFor()
  assert.equal(await independent.locator('.ss-row .ss-mark[data-health="healthy"]').count(), 0)
  await screenshot(independent, 'expired')
  await independent.locator('#ss-auto').check()

  // Test unavailable/malformed responses without modifying any live database.
  const sample = await (await fetch(origin(monitor) + '/api/service-status')).json()
  let payload = { ...sample, services: [], events: [] }
  await page.route('**/api/service-status', route => route.fulfill({ json: payload }))
  await page.reload()
  await page.getByText('暂无监测实例').waitFor()
  payload = { ...sample, services: null }
  await page.reload()
  await page.getByText(/监测服务不可用/).waitFor()
  payload = { ...sample, generatedAt: new Date().toISOString(), services: [{
    ...sample.services[1], name: '<img src=x>', summary: null, checkedAt: new Date().toISOString(),
  }], events: [] }
  await page.reload()
  await page.getByText(/未提供/).waitFor()
  assert.equal(await page.locator('main img').count(), 0)
  payload.services[0].status = 'degraded'
  payload.services[0].summary = { sites: 1, devices: 0, onlineDevices: null, lastSampleAt: null, simulated: false }
  payload.services[0].components = [{ key: 'collector', status: 'down', message: '采集异常' }]
  await page.reload()
  await state(page, 'park', 'degraded').waitFor()
  await page.locator('#ss-detail').getByText('采集异常').waitFor()
  assert.deepEqual(await page.locator('.ss-assets + dl dd').allTextContents(), ['1', '0', '未提供'])
  const point = { checkedAt: payload.generatedAt, latencyMs: 10, status: 'healthy' }
  payload.services[0].history = [point]
  await page.reload()
  await page.getByText(/单点采样/).waitFor()
  const prior = seconds => new Date(Date.parse(point.checkedAt) - seconds * 1000).toISOString()
  payload.services[0].history = [
    { ...point, checkedAt: prior(4) }, { ...point, checkedAt: prior(2), status: 'down', latencyMs: null }, point,
  ]
  await page.reload()
  await page.locator('#ss-trend path').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#ss-trend circle').count(), 2)
  assert.doesNotMatch(await page.locator('#ss-trend path').getAttribute('d'), /C/)
  await page.unroute('**/api/service-status')
  await page.reload()
  await state(page, 'provider', 'healthy').waitFor()
  await stop(providerProcess)
  await independent.bringToFront()
  await state(independent, 'provider', 'down').waitFor()
  await screenshot(independent, 'provider-down')
  await start(provider, ['-m', 'provider', '--port', provider, '--monitor-port', monitor])
  await state(independent, 'provider', 'healthy').waitFor()
  await page.bringToFront()
  await page.goto(origin(provider) + '/#/service-status')
  await state(page, 'provider', 'healthy').waitFor()
  await stop(monitorProcess)
  await page.getByText(/监测服务不可用/).waitFor()
  assert.equal(await page.locator('.ss-row').count(), 0)
  await screenshot(page, 'monitor-down')
  assert.deepEqual(errors, [])
  console.log('服务状态双入口、故障恢复、过期、筛选、移动布局及静态隔离检查通过', screenshots)
} finally {
  await browser?.close()
  await Promise.all([...children].map(stop))
  await rm(temp, { recursive: true, force: true })
}
