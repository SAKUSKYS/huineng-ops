import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const site = new URL('../site/', import.meta.url)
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
await mkdir('.qa', { recursive: true })
const errors = []

const shot = (page, name) => page.screenshot({ path: '.qa/inventory-' + name + '.png' })
const title = (page, name) => page.getByRole('heading', { name, exact: true, level: 1 })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const link = (scope, name) => scope.getByRole('link', { name, exact: true })
const label = (scope, name) => scope.getByLabel(name, { exact: true })

async function choose(page, name, value, query, scope = page) {
  const combo = scope.getByRole('combobox', { name, exact: true }).and(scope.locator('[data-search-select-trigger]'))
  await combo.click()
  if (query) await page.getByRole('searchbox', { name: '搜索选项', exact: true }).fill(query)
  await page.getByRole('option', { name: value, exact: typeof value === 'string' }).click()
}

async function checkLayout(page, name) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow < 2, name + ' horizontal overflow ' + overflow)
}

try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true })
  const provider = await context.newPage()
  const client = await context.newPage()
  for (const page of [provider, client]) {
    page.setDefaultTimeout(7500)
    page.on('pageerror', error => errors.push(error.message))
  }
  await client.route(origin + '/**', async route => {
    const result = await fetch(route.request().url())
    return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()) })
  })
  await client.route(/http:\/\/127\.0\.0\.1:(18731|19991)\//, route => {
    if (new URL(route.request().url()).pathname !== '/__inventory-test') return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>台账桥测试</title>' +
      '<iframe title="只读设备台账" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe><script>' +
      'const frame = document.querySelector("iframe"); const origin = ' + JSON.stringify(origin) + ';' +
      'window.snapshots = []; window.ask = (customerId) => frame.contentWindow.postMessage({type:"huineng:inventory-request",version:1,customerId},origin);' +
      'addEventListener("message",e=>{if(e.origin===origin && e.source===frame.contentWindow && e.data.type==="huineng:inventory-snapshot") window.snapshots.push(e.data)});' +
      'frame.addEventListener("load",()=>{document.body.dataset.loaded="yes"}); frame.src=origin+"/inventory-bridge.html";</script></html>' })
  })

  await provider.goto(origin + '/#/inventory?customer=LOCAL-PARK')
  await title(provider, '项目与设备').waitFor()
  const sites = provider.getByRole('list', { name: '站点列表' })
  await sites.getByText('园区示例站', { exact: true }).waitFor()
  await sites.getByText('西区配电站', { exact: true }).waitFor()
  await link(provider, '主进线测控装置').click()
  await provider.getByText('IN1.voltage_phase_a', { exact: true }).waitFor()
  await shot(provider, 'workspace-desktop')

  await client.goto('http://127.0.0.1:18731/__inventory-test')
  await client.locator('body[data-loaded="yes"]').waitFor()
  await client.evaluate(() => window.ask('HN-2401'))
  assert.equal(await client.evaluate(() => window.snapshots.length), 0)
  await client.evaluate(() => window.ask())
  await client.waitForFunction(() => window.snapshots.some(snapshot => snapshot.catalogVersion === 1))
  const seeded = await client.evaluate(() => window.snapshots.at(-1))
  assert.equal(seeded.sites.length, 2)
  assert.equal(seeded.sites[0].devices[0].telemetryDeviceCode, 'in1')
  assert.equal(seeded.sites[1].devices.some(device => device.telemetryDeviceCode), false)
  assert.equal(JSON.stringify(seeded).includes('云栖'), false)

  await link(provider, '新增项目').click()
  const form = provider.locator('[data-inventory-form]')
  await label(form, '项目名称').fill('北区多站点演示')
  await button(form, '新增项目').click()
  await provider.waitForURL(/project=PRJ-/)
  await link(provider, '新增站点').click()
  await label(form, '站点名称').fill('北区演示站')
  await label(form, '站点地区（可选）').fill('本机演示')
  await button(form, '新增站点').click()
  await sites.getByText('北区演示站', { exact: true }).waitFor()
  await client.waitForFunction(() => window.snapshots.at(-1)?.sites.some(site => site.name === '北区演示站'))
  await link(provider, '新增区域').click()
  await label(form, '区域名称').fill('一号配电房')
  await button(form, '新增区域').click()
  await provider.waitForURL(/area=AREA-/)
  await link(provider, '新增设备').click()
  await label(form, '设备名称').fill('北区网关示例')
  await label(form, '设备编码（可选）').fill('NORTH-GW')
  await choose(provider, '台账用途', '网关', '', form)
  assert.equal(await form.locator('select[name="gatewayId"]').isDisabled(), true)
  assert.equal(await form.locator('select[name="modelId"]').isDisabled(), true)
  await button(form, '新增设备').click()
  await link(provider, '北区网关示例').waitFor()
  await provider.getByText('逻辑网关', { exact: true }).waitFor()
  assert.equal(await provider.getByRole('heading', { name: '事件模板' }).count(), 0)

  await link(provider, '新增设备').click()
  await label(form, '设备名称').fill('北区测控设备')
  await label(form, '设备编码（可选）').fill('NORTH-01')
  await choose(provider, '产品模型', /^YQK-9200B · /, '9200b', form)
  await choose(provider, '所属网关', '北区网关示例', '', form)
  await button(form, '新增设备').click()
  await client.waitForFunction(() => window.snapshots.at(-1)?.sites.some(site =>
    site.devices.some(device => device.name === '北区测控设备' && device.gatewayId &&
      site.devices.some(gateway => gateway.id === device.gatewayId && gateway.role === 'gateway' && gateway.modelId === null))))
  await provider.getByText('NORTH-01.voltage_phase_a', { exact: true }).waitFor()
  await label(provider, '搜索实例测点').fill('voltage_phase_a')
  const points = provider.getByRole('region', { name: '测点表格' })
  assert.equal(await points.locator('tbody tr').count(), 1)
  const [download] = await Promise.all([provider.waitForEvent('download'), button(provider, '导出测点 CSV').click()])
  assert.equal(download.suggestedFilename(), 'NORTH-01-测点.csv')
  assert.match(await readFile(await download.path(), 'utf8'), /"NORTH-01\.voltage_phase_a","A 相电压","kV"/)
  await label(provider, '搜索实例测点').clear()
  await shot(provider, 'configured-desktop')

  await link(provider, '编辑设备').click()
  const stableId = await form.getAttribute('data-id')
  await label(form, '设备名称').fill('北区测控设备改名')
  await button(form, '保存设备').click()
  await link(provider, '北区测控设备改名').waitFor()
  await client.waitForFunction(id => window.snapshots.at(-1)?.sites.some(site => site.devices.some(device =>
    device.id === id && device.name === '北区测控设备改名')), stableId)
  await provider.getByText('NORTH-01.voltage_phase_a', { exact: true }).waitFor()

  await link(provider, '新增站点').click()
  await label(form, '站点名称').fill('北区演示站')
  await button(form, '新增站点').click()
  await form.getByRole('alert').getByText(/同名站点/).waitFor()
  assert.equal(await label(form, '站点名称').inputValue(), '北区演示站')
  await link(form, '取消').click()

  const before = await client.evaluate(() => window.snapshots.length)
  await provider.goto(origin + '/#/inventory?customer=HN-2401')
  await title(provider, '项目与设备').waitFor()
  await link(provider, '新增项目').click()
  await label(form, '项目名称').fill('独立客户项目')
  await button(form, '新增项目').click()
  await provider.waitForURL(/project=PRJ-/)
  const projectId = new URL(provider.url()).hash.match(/project=([^&]+)/)[1]
  await provider.goto(origin + '/#/inventory?customer=HN-2401&site=HN-2401-01')
  await link(provider, '编辑站点').click()
  await choose(provider, '归属项目', '独立客户项目', '', form)
  await button(form, '保存站点').click()
  await provider.waitForURL(new RegExp('project=' + projectId))
  const fromCustomer = await provider.evaluate(async () => {
    const { readState } = await import('/state.js')
    return readState().clients[0].sites[0]
  })
  assert.equal(fromCustomer.id, 'HN-2401-01')
  assert.equal(fromCustomer.projectId, projectId)
  assert.equal(await client.evaluate(() => window.snapshots.length), before)
  assert.equal(await client.evaluate(() => JSON.stringify(window.snapshots).includes('独立客户项目')), false)

  await provider.goto(origin + '/#/product-models?model=YQK-9200B')
  await title(provider, '产品模型').waitFor()
  await provider.getByText('Modbus RTU、Modbus TCP', { exact: true }).waitFor()
  assert.equal(await provider.locator('.inventory-source').last().evaluate(el => getComputedStyle(el).whiteSpace), 'normal')
  await label(provider, '搜索型号').fill('9200b')
  assert.equal(await provider.getByRole('list', { name: '产品型号' }).getByRole('link').count(), 1)
  await provider.locator('#notice.show').waitFor({ state: 'hidden' })
  await shot(provider, 'models-desktop')
  await provider.setViewportSize({ width: 390, height: 844 })
  await checkLayout(provider, 'product library')
  await shot(provider, 'models-mobile')
  await provider.goto(origin + '/#/inventory?customer=LOCAL-PARK')
  await title(provider, '项目与设备').waitFor()
  await checkLayout(provider, 'project inventory')
  await shot(provider, 'workspace-mobile')

  const slow = await context.newPage()
  let releaseCatalogue
  const held = new Promise(resolve => { releaseCatalogue = resolve })
  await slow.route('**/yq-catalog.json', async route => { await held; await route.continue() })
  await slow.goto(origin + '/#/inventory?customer=LOCAL-PARK')
  await link(slow, '新增设备').click()
  const slowForm = slow.locator('[data-inventory-form="device"]')
  await label(slowForm, '设备名称').fill('目录加载时保留此名称')
  releaseCatalogue()
  await choose(slow, '产品模型', /^YQK-9200 · /, '9200', slowForm)
  assert.equal(await label(slowForm, '设备名称').inputValue(), '目录加载时保留此名称')
  await slow.close()

  await client.goto('http://127.0.0.1:19991/__inventory-test')
  await client.locator('body[data-loaded="yes"]').waitFor()
  await client.evaluate(() => window.ask())
  await client.locator('iframe').evaluate(el => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  }))
  assert.equal(await client.evaluate(() => window.snapshots.length), 0)
  const html = (await readFile(new URL('index.html', site), 'utf8')).replace('<!-- service-status -->',
    '<meta name="service-status" content="enabled" data-architecture="enabled">')
  const deployment = JSON.parse(await readFile(new URL('../../deploy/local.json', import.meta.url), 'utf8')).services
  // Exercise the legacy single-gateway response before restoring the second channel.
  const services = deployment.filter(service => service.id !== 'pv-west')
  for (const station of services.filter(service => service.role === 'customer')) {
    const device = { id: station.id, name: station.name, online: true, points: [
      { id: station.id + '.p', name: '有功功率', unit: 'kW', quality: 'good', value: 1, sampledAt: Date.now() },
    ] }
    station.inventory = { access: 'demo', sites: [{ id: station.id, name: station.name, devices: [device] }] }
  }
  const solar = services.find(service => service.id === 'solar')
  const pv = solar.inventory.sites[0].devices[0]
  pv.name = '光伏逆变器'
  for (let i = 1; i < 18; i++) pv.points.push({ id: 'pv1.u' + i, name: '组串电压 ' + i, unit: 'V', value: 0, quality: 'good', sampledAt: Date.now() })
  const park = services.find(service => service.id === 'customer')
  park.inventory.sites[0].devices[0].name = '一号进线'
  park.inventory.sites[0].devices.push({ id: 'in2', name: '二号进线', online: false, points: [
    { id: 'in2.p', name: '二号有功', value: 12345, quality: 'bad', sampledAt: null },
  ] })
  await provider.route(origin + '/index.html', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await provider.route(origin + '/api/architecture', route => route.fulfill({ json: { generatedAt: Date.now(), services } }))
  const runtime = origin + '/index.html#/'
  await provider.goto(runtime + 'inventory?customer=LOCAL-PARK&site=LOCAL-PARK-01&edit=site&id=LOCAL-PARK-02')
  await provider.getByText(/找不到当前范围内的站点/).waitFor()
  assert.equal(await provider.locator('[data-inventory-form]').count(), 0)
  await provider.goto(runtime + 'inventory?customer=HN-PV&customer=HN-ESS')
  await provider.getByText(/客户编号无效/).waitFor()
  assert.equal(await provider.locator('[data-managed-customer]').getAttribute('data-id'), '')
  await provider.goto(runtime + 'inventory?customer=missing')
  await provider.getByText(/客户编号无效/).waitFor()
  assert.equal(await provider.locator('.inventory-grid').count(), 0)
  await provider.goto(runtime + 'inventory?customer=HN-PV&site=ESS-01&edit=device')
  await provider.getByText(/与当前客户不匹配/).waitFor()
  assert.equal(await provider.locator('[data-inventory-form]').count(), 0)
  await link(provider, '查看该客户的全部项目').click()
  await sites.getByText('PV-01', { exact: true }).waitFor()
  for (const [code, zone, number] of [['pv1', '东区', 1], ['pv2', '西区', 2]]) {
    const row = provider.locator('[data-inventory-device="' + code + '"]')
    await row.getByText(zone + ' ' + number + ' 号逆变器', { exact: true }).waitFor()
    await row.getByText(zone + '光伏采集网关', { exact: true }).waitFor()
  }
  await checkLayout(provider, 'solar inventory')
  const live = provider.locator('[data-live-inventory]')
  const readings = live.getByRole('region', { name: '实时测点' })
  await link(provider, '实时设备').click()
  await live.getByText(/网关仿真 · 1 \/ 1 台在线 · 18 个测点/).waitFor()
  await readings.getByText('solar.p', { exact: true }).waitFor()
  assert.equal(await readings.locator('tbody tr').count(), 18)
  assert.equal(await readings.getByText('0 V', { exact: true }).count(), 17)
  assert.equal(await provider.locator('#content').getByText('待接入').count(), 0)
  await checkLayout(provider, 'solar readings')
  await shot(provider, 'live-' + provider.viewportSize().width)
  solar.inventory.access = 'restricted'
  await button(live, '刷新').click()
  await live.getByText(/未开放实时设备/).waitFor()
  assert.equal(await readings.count(), 0)
  solar.inventory.access = 'demo'
  services.push({ ...solar, id: 'solar-copy' })
  await button(live, '刷新').click()
  await live.getByText(/未能唯一匹配/).waitFor()
  assert.equal(await readings.count(), 0)
  const firstGateway = services.find(g => g.role === 'gateway' && g.customerId === solar.id)
  const second = deployment.find(service => service.id === 'pv-west') ??
    { ...firstGateway, id:'pv-west', name:'西区光伏采集网关' }
  services.push(second)
  pv.gatewayId = firstGateway.id
  solar.inventory.sites[0].devices.push({ id:'pv2', name:'西区 2 号逆变器', online:true, gatewayId:second.id,
    points:[{id:'pv2.p', name:'有功功率', unit:'kW', quality:'good', value:12, sampledAt:Date.now()}] })
  await provider.goto(runtime + 'inventory?instance=solar')
  await live.getByText(/2 个网关 · 2 \/ 2 台在线/).waitFor()
  await label(live, '搜索实时设备').fill('west')
  await readings.getByText('pv2.p', {exact:true}).waitFor()
  assert.equal(await live.locator('[data-live-index]').count(),1)
  assert.equal(await provider.locator('[data-inventory-form]').count(),0)
  await checkLayout(provider, 'multi-gateway inventory')
  solar.inventory.access = 'restricted'
  await button(live, '刷新').click()
  await live.getByText(/未开放实时设备/).waitFor()
  assert.equal(await readings.count(),0)
  solar.inventory.access = 'demo'
  services.pop()
  solar.inventory.sites[0].devices.pop()
  delete pv.gatewayId
  services.pop()
  await provider.goto(runtime + 'inventory?customer=LOCAL-PARK')
  await live.getByText('二号进线', { exact: true }).click()
  await readings.getByText('in2.p', { exact: true }).waitFor()
  assert.equal(await readings.getByText('12345').count(), 0)
  await label(live, '搜索实时设备').fill('一号')
  await readings.getByText('customer.p', { exact: true }).waitFor()
  await provider.goto(runtime + 'inventory?customer=HN-ROOM')
  await readings.getByText('room.p', { exact: true }).waitFor()
  await provider.goto(runtime + 'inventory?customer=HN-PV')
  await readings.getByText('solar.p', { exact: true }).waitFor()
  await link(provider, '查看网关与点表').click()
  const table = provider.locator('.gp tbody')
  const picker = provider.locator('#gp-customer')
  await table.getByText('solar.p').waitFor()
  assert.equal(await picker.inputValue(), 'solar')
  await checkLayout(provider, 'solar gateway')
  await button(table.locator('tr').filter({ hasText: 'solar.p' }), '编辑').click()
  await label(provider, '建议显示名').fill('光伏功率草稿')
  await button(provider, '保存草稿').click()
  await table.getByText('光伏功率草稿').waitFor()
  await provider.locator('#gp-only').check()
  await provider.locator('#gp-query').fill('solar')
  await picker.selectOption('storage')
  await table.getByText('storage.p').waitFor()
  assert.equal(await provider.locator('#gp-only').isChecked(), false)
  assert.equal(await provider.locator('#gp-query').inputValue(), '')
  assert.equal(await provider.locator('#gp-export').isDisabled(), true)
  assert.equal(await provider.locator('[data-managed-customer]').getAttribute('data-id'), 'HN-ESS')
  await provider.locator('#gp-owner a').click()
  await readings.getByText('storage.p', { exact: true }).waitFor()
  await link(provider, '工程档案').click()
  await sites.getByText('ESS-01', { exact: true }).waitFor()
  await provider.getByText('仅工程档案', { exact: true }).waitFor()
  await link(provider, '新增项目').waitFor()
  assert.equal(await live.count(), 0)
  await provider.goto(runtime + 'gateway-points?instance=solar')
  await table.getByText('光伏功率草稿').waitFor()
  await provider.goto(runtime + 'gateway-points?customer=HN-ESS&instance=solar')
  await provider.getByText(/客户或实例不匹配/).waitFor()
  assert.equal(await picker.inputValue(), '')
  assert.equal(await table.locator('tr').count(), 0)
  await provider.goto(runtime + 'gateway-points')
  await provider.getByText(/选择客户实例后/).waitFor()
  assert.equal(await table.locator('tr').count(), 0)
  await picker.selectOption('room')
  await table.getByText('room.p').waitFor()
  services.find(service => service.id === 'room').tenantId = 'LOCAL-PARK'
  await provider.locator('#gp-refresh').click()
  await provider.getByText(/客户或实例不匹配/).waitFor()
  assert.equal(await table.locator('tr').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Edge verified provider inventory, canonical sites, product models, point export, bridge restrictions and scoped gateway drafts.')
} finally {
  await browser.close()
  await new Promise(resolve => server.close(resolve))
}
