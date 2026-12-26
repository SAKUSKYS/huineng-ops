import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const site = new URL('../site/', import.meta.url)
const output = new URL('../../.qa/', import.meta.url)
const types = { js: 'application/javascript', html: 'text/html', css: 'text/css', json: 'application/json' }
const server = createServer(async (request, response) => {
  const name = new URL(request.url, 'http://127.0.0.1').pathname.slice(1) || 'index.html'
  if (!/^[a-z\d-]+\.(js|html|css|json)$/.test(name)) return response.writeHead(404).end()
  try {
    const content = await readFile(new URL(name, site))
    response.writeHead(200, { 'content-type': types[name.split('.').at(-1)] + '; charset=utf-8' }).end(content)
  } catch { response.writeHead(404).end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
  ? { executablePath: process.env.HUINENG_TEST_BROWSER } : { channel: 'msedge' })
await mkdir(output, { recursive: true })
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' })
const fixture = '/__authorization-test'
const customerId = 'LOCAL-PARK'
const errors = []
const exact = name => ({ name, exact: true })
const button = (surface, name) => surface.getByRole('button', exact(name))
const link = (surface, name) => surface.getByRole('link', exact(name))
const shot = (page, name) => page.screenshot({ path: fileURLToPath(new URL('provider-authorization-' + name + '.png', output)) })
const message = { type: 'huineng:authorization-request', version: 1, customerId }

await context.route(origin + '/**', async route => {
  const content = await fetch(route.request().url())
  return route.fulfill({ status: content.status, headers: Object.fromEntries(content.headers), body: Buffer.from(await content.arrayBuffer()) })
})
await context.route(/http:\/\/127\.0\.0\.1:(18731|19991)\/__authorization-test/, route => {
  if (new URL(route.request().url()).pathname === fixture + '/child') {
    return route.fulfill({ contentType: 'text/html', body: '<title>Sibling frame</title>' })
  }
  return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
    '<!doctype html><title>Authorization fixture</title><iframe id="bridge" sandbox="allow-scripts allow-same-origin"></iframe>' +
    '<iframe id="child" src="' + fixture + '/child"></iframe><script>' +
    'window.snapshots = []; const bridge = document.getElementById("bridge");' +
    'const origin = ' + JSON.stringify(origin) + '; bridge.src = origin + "/authorization-bridge.html";' +
    'bridge.onload = () => { window.loaded = true }; window.ask = request => bridge.contentWindow.postMessage(request, origin);' +
    'addEventListener("message", event => { if (event.origin === origin && event.source === bridge.contentWindow) window.snapshots.push(event.data) });' +
    '</script>' })
})

async function receiver(port) {
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto('http://127.0.0.1:' + port + fixture)
  await page.waitForFunction(() => window.loaded)
  assert.ok(page.frames().some(frame => frame.url() === origin + '/authorization-bridge.html'))
  return page
}

async function expectNoMessage(page) {
  await page.locator('#bridge').evaluate(element => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
  assert.equal(await page.evaluate(() => window.snapshots.length), 0)
}

async function choose(page, name, value) {
  await page.getByRole('combobox', exact(name)).click()
  await page.getByRole('option', exact(value)).click()
}

async function checkLayout(page, width) {
  const size = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth])
  assert.equal(size[0], width)
  assert.equal(size[1], size[0])
}

try {
  const invalid = await receiver(19991)
  await invalid.evaluate(request => window.ask(request), message)
  await expectNoMessage(invalid)
  await invalid.close()
  const customer = await receiver(18731)
  const child = customer.frames().find(frame => frame.url().endsWith('/child'))
  await child.evaluate(({ request, origin }) => {
    window.parent.document.getElementById('bridge').contentWindow.postMessage(request, origin)
  }, { request: message, origin })
  await customer.evaluate(request => {
    window.ask({ ...request, customerId: 'HN-2401' })
    window.ask({ ...request, version: 2 })
    window.ask({ ...request, type: 'huineng:authorization-save', authorization: { status: 'suspended' } })
  }, message)
  await expectNoMessage(customer)
  await customer.evaluate(request => window.ask(request), message)
  await customer.waitForFunction(() => window.snapshots.length === 1).catch(error => {
    throw new Error(JSON.stringify({ errors, frames: customer.frames().map(frame => frame.url()) }), { cause: error })
  })
  const first = await customer.evaluate(() => window.snapshots[0])
  assert.deepEqual(first.authorization.modules, ['monitoring', 'analytics', 'operations', 'diagrams', 'power-quality'])
  assert.equal(first.authorization.status, 'active')
  assert.equal(first.authorization.usage.sites, 2)
  assert.deepEqual(Object.keys(first).sort(), ['authorization', 'customerId', 'revision', 'type', 'version'])
  assert.doesNotMatch(JSON.stringify(first), /HN-|园区|账户|audit/i)

  const provider = await context.newPage()
  provider.setDefaultTimeout(8000)
  provider.on('pageerror', error => errors.push(error.message))
  await provider.goto(origin + '/#/authorization')
  const links = provider.getByRole('navigation').getByRole('link')
  await provider.getByRole('heading', exact('平台授权')).waitFor()
  assert.equal(await links.filter({ hasText: '服务套餐' }).count(), 0)
  const rows = provider.locator('[data-authorization-customer]')
  assert.equal(await rows.count(), 12)
  for (const id of ['LOCAL-PARK', 'HN-ROOM', 'HN-PV', 'HN-ESS']) {
    assert.equal(await rows.filter({ hasText:id }).count(),1)
  }
  for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
    await provider.setViewportSize({ width, height })
    await checkLayout(provider, width)
    await shot(provider, 'list-' + width)
  }
  const expiring = await rows.filter({ hasText:'即将到期' }).count()
  await choose(provider, '授权状态', '即将到期')
  assert.equal(await rows.count(), expiring)
  await choose(provider, '授权状态', '全部状态')
  await provider.getByRole('searchbox', exact('搜索客户平台')).fill('local-park')
  assert.equal(await rows.count(), 1)
  await link(rows, '管理授权').click()
  const form = provider.locator('#authorization-form')
  await form.getByText('本机演示站的数据分析和电能质量随授权联动。告警运维和图形配置仅登记，原有功能照常使用。').waitFor()
  assert.equal(await link(provider.locator('.authorization-links'),'站点版本').getAttribute('href'),'#/releases?customer=LOCAL-PARK')
  await provider.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await shot(provider, 'edit-390')
  await form.getByRole('spinbutton', exact('站点配额')).fill('3')
  await form.getByRole('spinbutton', exact('账号配额')).fill('7')
  await form.locator('input[value="power-quality"]').uncheck()
  await button(form, '预览授权变更').click()
  const confirm = provider.getByRole('dialog')
  await confirm.getByRole('heading', exact('确认授权变更')).waitFor()
  assert.equal(await customer.evaluate(() => window.snapshots.length), 1)
  await confirm.getByRole('row', { name: /站点配额.*未设上限.*3/ }).waitFor()
  await shot(provider, 'review-390')
  await button(confirm, '返回修改').click()
  await form.getByRole('spinbutton', exact('账号配额')).waitFor()
  assert.equal(await form.getByRole('spinbutton', exact('账号配额')).inputValue(), '7')
  await provider.setViewportSize({ width: 1366, height: 768 })
  await checkLayout(provider, 1366)
  await provider.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await shot(provider, 'edit-1366')
  await button(form, '预览授权变更').click()
  await button(confirm, '保存授权').click()
  await customer.waitForFunction(() => window.snapshots.at(-1).authorization.quotas.users === 7)
  const saved = await customer.evaluate(() => window.snapshots.at(-1))
  assert.equal(saved.revision, first.revision + 1)
  assert.deepEqual(saved.authorization.quotas, { sites: 3, users: 7 })
  assert.equal(saved.authorization.modules.includes('power-quality'), false)
  assert.equal(saved.authorization.status, 'active')
  await choose(provider, '服务状态', '暂停服务')
  await button(form, '预览授权变更').click()
  await button(confirm, '保存授权').click()
  await customer.waitForFunction(() => window.snapshots.at(-1).authorization.status === 'suspended')
  await link(provider, '查看授权记录').click()
  await provider.getByRole('heading', exact('服务记录')).waitFor()
  assert.equal(new URLSearchParams(new URL(provider.url()).hash.split('?')[1]).get('customer'), customerId)
  assert.equal(await provider.getByText('更新平台授权', { exact: true }).count(), 2)
  await button(provider, '查看').first().click()
  await confirm.getByText('暂停服务', { exact: true }).last().waitFor()
  await button(confirm, '关闭').click()

  await provider.goto(origin + '/#/plans?plan=operations')
  await provider.getByRole('heading', exact('平台授权')).waitFor()
  await provider.getByRole('heading', exact('编辑套餐模板')).waitFor()
  await provider.goto(origin + '/#/authorization?customer=HN-2401')
  await form.getByRole('spinbutton', exact('账号配额')).fill('19')
  await choose(provider, '套餐模板', '基础监测')
  await button(form, '套用模板').click()
  await button(form, '预览授权变更').click()
  await button(confirm, '保存授权').click()
  await link(provider, '客户详情').click()
  const terms = provider.getByRole('heading', exact('平台授权')).locator('xpath=ancestor::section[1]')
  await terms.getByText('19', { exact: true }).waitFor()
  const audited = await customer.evaluate(() => window.snapshots.at(-1))
  assert.equal(audited.authorization.quotas.users, 7)
  const portfolio = await provider.evaluate(async () => (await import('/state.js')).readState().clients)
  assert.equal(portfolio.length, 8)
  assert.equal(portfolio.some(item => item.id === customerId), false)
  assert.deepEqual(errors, [])
  console.log('Platform authorization: responsive layouts, reviewed changes, legacy routes, customer details, and isolated read-only bridge passed.')
} finally {
  await context.close()
  await browser.close()
  await new Promise(resolve => server.close(resolve))
}
