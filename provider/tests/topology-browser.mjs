// Browser-only fixture. Do not connect to the operator's deployment.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const site = fileURLToPath(new URL('../site/', import.meta.url))
const output = process.env.HUINENG_TOPOLOGY_OUTPUT || fileURLToPath(new URL('../../.qa/topology/', import.meta.url))
await mkdir(output, { recursive:true })
const origin = 'http://127.0.0.1:18732'
const now = Date.now()
const infrastructure = [
  ['provider','服务方主平台',18732], ['website','汇能智能官网',18730], ['monitor','汇能节点状态',18733],
].map(([role,name,port]) => ({ id:role, role, name, port, checkedAt:now, latencyMs:8, status:'healthy' }))
const station = (id, name, linkStatus, port = null) => ({
  id, name, port, tenantId:({18731:'LOCAL-PARK',18741:'HN-ROOM',18751:'HN-PV',18761:'HN-ESS'})[port] || 'tenant-' + id,
  tenantName:port ? name : '远程示例客户',
  projectId:id === 'customer' ? 'enterprise-demo' : 'power-room', release:id === 'customer' ? '0.6.1' : '1.0.1',
  connection:port ? 'local' : 'remote', linkStatus, intervalSeconds:60, status:'healthy',
  lastContactAt:linkStatus === 'pending' ? null : now - (linkStatus === 'offline' ? 190000 : 1000),
  devices:9, onlineDevices:9, lastSampleAt:now - 3000,
  gateway:{ id:id === 'customer' ? 'gateway' : id + '-gateway',
    name:port ? (id === 'customer' ? '综合站采集网关' : '配电房采集网关') : null, mode:port ? 'simulation' : 'ingest',
    status:'healthy', lastDeliveredAt:now - 2000 },
})
const snapshot = { generatedAt:now, refreshSeconds:5, infrastructure, sites:[
  station('customer','综合能源管理站','online',18731), station('room','配电房精细管理站','online',18741),
] }
const html = (await readFile(join(site,'index.html'),'utf8')).replace('<!-- service-status -->',
  '<meta name="service-status" content="enabled" data-architecture="enabled" data-topology="enabled">')
const browser = await chromium.launch(process.env.EDGE_PATH ? { executablePath:process.env.EDGE_PATH } : { channel:'msedge' })
try {
  const page = await browser.newPage({ viewport:{ width:1366,height:820 } })
  page.setDefaultTimeout(5000)
  let failed = false, reads = 0
  const errors = []
  const $ = selector => page.locator(selector)
  const navigate = async name => {
    const link = $('nav a[data-page="' + name + '"]')
    const collapsed = $('nav details:not([open])').filter({has:page.locator('a[data-page="' + name + '"]')})
    if (await collapsed.count()) await collapsed.locator('summary').click()
    await link.click()
  }
  const shot = name => page.screenshot({path:join(output,name+'.png'),fullPage:true})
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack) })
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url())
    const file = url.pathname.slice(1)
    if (url.origin === origin && req.method() === 'GET') {
      if (!file) return route.fulfill({ body:html, contentType:'text/html' })
      if (file === 'api/topology') {
        reads++
        return failed ? route.fulfill({ status:503 }) : route.fulfill({ json:snapshot })
      }
      if (file === 'api/architecture') {
        const services = snapshot.sites.filter(site => site.connection === 'local').map(site => ({
          id:site.id, role:'customer', tenantId:site.tenantId, name:site.name, port:site.port,
          manifest:{status:'available',projectId:site.projectId,release:site.release},
        }))
        return route.fulfill({json:{services}})
      }
      if (/^[\w-]+\.(css|js|json)$/.test(file)) return route.fulfill({ path:join(site,file) })
    }
    errors.push(req.url())
    await route.abort()
  })
  await page.goto(origin)
  assert.equal(await $('nav a').first().getAttribute('href'),'#/desk')
  await navigate('topology')
  await $('.tp-stage .tp-node').first().waitFor()
  assert.equal(await $('nav a[aria-current]').getAttribute('data-page'),'topology')
  assert.equal(await $('.tp-lines path').count(),5)
  assert.equal(await $('.tp-independent .tp-node').count(),2)
  await shot('desktop')
  await $('[data-node="gateway:room"]').click()
  assert.match(await $('.tp-details').innerText(), /room-gateway/)
  assert.match(await $('.tp-details').innerText(), /配电房采集网关/)
  const reload = async () => {
    await Promise.all([page.waitForResponse('**/api/topology'), $('.tp-refresh').click()])
    await $('.tp-refresh:not([aria-disabled])').waitFor()
  }
  const room = snapshot.sites[1]
  const diagnostics = {
    intervalMs:2000, lastAttemptAt:now-2500, attempts:200, delivered:190, failures:10,
    pointTable:{version:8, acknowledgedVersion:7, conflict:false},
    outbox:{pending:12, replayed:145, expired:2, retries:6, bytes:10240, oldestAt:now-16000,
      lastReplayAt:now-18000, paused:false, healthy:true},
  }
  room.gateway.diagnostics = diagnostics
  await reload()
  assert.match(await $('.tp-details .tp-diagnostics').innerText(), /V8 \/ V7.*待回读.*190 \/ 200.*12 \/ 145 帧/s)
  assert.match(await $('[data-node="gateway:room"]').innerText(), /待传 12/)
  assert.ok(await $('.tp-details').evaluate(d=>d.getBoundingClientRect().bottom<=innerHeight))
  assert.ok(await $('[data-node="gateway:room"]').evaluate(d=>d.getBoundingClientRect().bottom<=innerHeight))
  await shot('gateway-diagnostics')
  diagnostics.pointTable.conflict = true
  await reload()
  assert.match(await $('.tp-details .tp-diagnostics').innerText(), /模型冲突/)
  assert.match(await $('[data-node="gateway:room"]').innerText(), /点表冲突/)
  diagnostics.pointTable.conflict = false
  diagnostics.pointTable.acknowledgedVersion = 8
  await reload()
  assert.match(await $('.tp-details .tp-diagnostics').innerText(), /回读一致/)
  delete room.gateway.diagnostics
  room.gateways = [room.gateway, { ...room.gateway, id:'room-west', name:'西区采集网关', status:'down' }]
  await reload()
  assert.equal(await $('.tp-legend small').innerText(), '2 个项目 · 3 个网关')
  assert.equal(await $('.tp-send').count(), 3)
  await $('[data-node="gateway:room:room-west"]').click()
  assert.match(await $('.tp-details').innerText(), /room-west/)
  assert.doesNotMatch(await $('.tp-details').innerText(), /room-gateway/)
  await $('.tp-filters input').fill('room-west')
  await $('.tp-state').selectOption('gateway')
  assert.equal(await $('.tp-pair').count(), 1)
  assert.equal(await $('.tp-pair [data-type="gateway"]').count(), 2)
  await shot('two-gateways')
  await navigate('desk')
  await $('[data-desk-time]').filter({hasText:'更新于'}).waitFor()
  assert.match(await $('[data-metric="gateways"]').textContent(), /2\s*\/\s*3/)
  assert.match(await $('[data-desk-sites]').innerText(), /1 \/ 2 正常/)
  assert.match(await $('[data-desk-tasks]').innerText(), /西区采集网关/)
  delete room.gateways
  await navigate('topology')
  await $('.tp-stage .tp-node').first().waitFor()
  for (const [id, name, port, gateway] of [['solar','东区屋顶光伏电站',18751,'光伏采集网关'],
      ['storage','园区储能电站',18761,'储能采集网关']]) {
    const item = station(id, name, 'online', port)
    item.projectId = id + '-station'
    item.tenantName = name
    item.gateway.name = gateway
    snapshot.sites.push(item)
  }
  await reload()
  for (const [instance,id] of [['customer','LOCAL-PARK'],['room','HN-ROOM'],['storage','HN-ESS'],['solar','HN-PV']]) {
    await $('[data-node="site:' + instance + '"]').click()
    const base = 'http://127.0.0.1:' + snapshot.sites.find(site => site.id === instance).port + '/'
    assert.equal(await $('.tp-details .tp-customer .primary').getAttribute('href'),base)
    assert.equal(await $('.tp-details .tp-customer .subtle').getAttribute('href'),base + '#/display')
    for (const action of ['releases','authorization','tickets']) {
      assert.equal(await $('.tp-details .customer-tools a[href="#/' + action + '?customer=' + id + '"]').count(),1)
      assert.equal(await $('.nav-body a[data-page="' + action + '"]').getAttribute('href'),'#/' + action + '?customer=' + id)
    }
  }
  await shot('local-sites')
  await $('.tp-details .customer-tools').getByRole('link',{ name:'站点版本' }).click()
  await page.waitForURL(origin + '/#/releases?customer=HN-PV')
  await $('#content h1').filter({hasText:'站点版本'}).waitFor()
  await $('[data-release-list] h2').filter({hasText:'东区屋顶光伏电站'}).waitFor()
  assert.equal(await $('[data-release-list] article').count(),1)
  assert.equal(await $('[data-release-list]').getByRole('link',{name:'进入客户平台'}).getAttribute('href'),'http://127.0.0.1:18751/')
  await page.goBack()
  await $('[data-node="site:solar"][aria-pressed="true"]').waitFor()
  await $('.tp-details .customer-tools').getByRole('link',{ name:'平台授权' }).click()
  assert.equal(await $('#authorization-form').getAttribute('data-customer'),'HN-PV')
  assert.match(await $('#authorization-form').innerText(), /东区屋顶光伏电站/)
  assert.equal(await $('.authorization-links a[href="#/releases?customer=HN-PV"]').innerText(),'站点版本')
  snapshot.sites[0].gateway.status = 'down'
  snapshot.sites[1].linkStatus = 'offline'
  await navigate('customers')
  await $('.crm-caption').filter({ hasText:'状态更新于' }).waitFor()
  assert.equal(await $('[data-local-customer]').count(),4)
  assert.equal(await $('.crm-row[role="listitem"]').count(),4)
  assert.equal(await $('[data-local-customer="LOCAL-PARK"] .table-name').innerText(),'综合能源管理站')
  for (const [id, port] of [['LOCAL-PARK',18731],['HN-ROOM',18741],['HN-PV',18751],['HN-ESS',18761]]) {
    const open = $('[data-local-customer="' + id + '"] .crm-controls [target="_blank"]')
    assert.equal(await open.getAttribute('href'),'http://127.0.0.1:' + port + '/')
    assert.equal(await open.getAttribute('target'),'_blank')
  }
  assert.match(await $('[data-local-customer="LOCAL-PARK"]').innerText(),/网关中断/)
  assert.match(await $('[data-local-customer="HN-ROOM"]').innerText(),/管理失联/)
  await $('#customer-status').selectOption('gateway')
  assert.equal(await $('[data-local-customer]').count(),1)
  assert.equal(await $('[data-local-customer="LOCAL-PARK"]').count(),1)
  await $('#customer-status').selectOption('offline')
  assert.equal(await $('[data-local-customer]').count(),1)
  assert.equal(await $('[data-local-customer="HN-ROOM"]').count(),1)
  await $('#customer-status').selectOption('')
  await shot('customers')
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({ width, height:820 })
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    if (width === 390) await shot('customers-mobile')
  }
  await $('[data-customer-scope="all"]').click()
  assert.equal(await $('.crm-row[role="listitem"]').count(),12)
  await $('#customer-search').fill('云栖')
  assert.equal(await $('.crm-row[role="listitem"]').count(),1)
  assert.match(await $('.crm-row[role="listitem"]').innerText(),/本机档案/)
  await $('#content a[href="#/provision"]').click()
  const create = $('form[data-provision-form="create"]')
  await create.locator('[name="name"]').fill('云栖智造园')
  await create.locator('[name="city"]').fill('杭州')
  await create.locator('[name="siteName"]').fill('隔离站点')
  await create.locator('[type="submit"]').click()
  await $('[data-provision-error]:visible').waitFor()
  await create.locator('[name="name"]').fill('隔离演示客户')
  assert.match(await $('[data-provision-summary]').innerText(),/隔离演示客户/)
  await shot('customer-new')
  await create.locator('[type="submit"]').click()
  await $('[data-action="confirm"]').click()
  await $('.detail-kpis').getByText('未部署').waitFor()
  assert.match(await $('#content').innerText(),/隔离站点/)
  assert.equal(await $('#content a[href="#/releases?customer=HN-2409"]').innerText(),'站点版本')
  await $('#content a[href="#/releases?customer=HN-2409"]').click()
  await $('[data-release-list]').getByText('该客户未关联本机发布').waitFor()
  assert.equal(await $('[data-release-list] a[target="_blank"]').count(),0)
  await page.goBack()
  await $('#content a[href^="#/assistance-new?customer="]').click()
  assert.equal(await $('#assist-form').getAttribute('data-customer'),'HN-2409')
  failed = true
  await navigate('customers')
  await $('.crm-caption').filter({ hasText:'中心快照暂不可用' }).waitFor()
  assert.match(await $('[data-local-customer="HN-PV"]').innerText(),/待确认/)
  failed = false
  snapshot.sites[0].gateway.status = 'healthy'
  snapshot.sites[1].linkStatus = 'online'
  await $('#customer-search').fill('18761')
  assert.equal(await $('[data-local-customer]').count(),1)
  await $('[data-local-customer="HN-ESS"] .crm-controls a[href^="#/customer?"]').click()
  await $('[data-customer-report="18761"]').getByText('在线',{exact:true}).waitFor()
  assert.match(await $('[data-customer-report="18761"]').innerText(),/网关生成/)
  for (const route of ['devices','alarms','workorders','accounts','platform-authorization']) {
    const direct = $('.crm-task[href="http://127.0.0.1:18761/#/' + route + '"]')
    assert.equal(await direct.getAttribute('target'),'_blank')
    assert.match(await direct.getAttribute('rel'),/noopener/)
  }
  assert.equal(await $('.page-heading a[href="http://127.0.0.1:18761/#/display"]').count(),1)
  assert.equal(await $('.crm-task[href^="#/"]').count(),0)
  assert.equal(await $('#content a[href="#/releases?customer=HN-ESS"]').innerText(),'站点版本')
  assert.equal(await $('.crm-detail a[href="#/topology?instance=storage"]').count(),1)
  await shot('customer-detail')
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({ width, height:820 })
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  await $('#content .back-link').click()
  assert.equal(await $('#customer-search').inputValue(),'18761')
  await page.evaluate(async () => {
    const { createTicket } = await import('/state.js')
    for (const [customerId,siteId] of [['HN-ESS','ESS-01'],['HN-PV','PV-01']]) {
      await createTicket({ customerId, siteId, subject:'测试工单 ' + customerId, description:'测试工单分类过滤', type:'data', priority:1 })
    }
  })
  await $('[data-local-customer="HN-ESS"] .crm-controls a[href^="#/customer?"]').click()
  await $('#content a[href="#/tickets?customer=HN-ESS"]').click()
  await $('[data-ticket-customer] a[href="tickets.html?customer=HN-ESS"]').waitFor({timeout:2000}).catch(async e => {
    console.error(page.url(), await $('#content').innerText())
    throw e
  })
  assert.equal(await $('[data-ticket-status="submitted"] strong').innerText(),'1')
  assert.equal(await $('[data-ticket-id]').count(),1)
  await shot('tickets')
  await $('[data-ticket-clear]').click()
  await $('[data-ticket-id]').nth(1).waitFor()
  assert.equal(await $('[data-ticket-status="submitted"] strong').innerText(),'2')
  await $('[data-ticket-filter="q"]').fill('HN-ESS')
  assert.equal(await $('[data-ticket-status="submitted"] strong').innerText(),'1')
  await $('.ticket-advanced summary').click()
  await $('.ticket-advanced[open]').waitFor()
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({ width, height:820 })
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  snapshot.sites.splice(2)
  await navigate('topology')
  await $('.tp-stage .tp-node').first().waitFor()
  snapshot.sites.push(station('feeder','西区高压进线站','offline'), station('north','北区厂房','delayed'),
    { ...station('pending','等待联络站','pending'), gateway:null })
  snapshot.sites[2].gateway.diagnostics = { ...diagnostics, pointTable:null }
  snapshot.sites[0].gateway.status = 'down'
  await reload()
  await $('[data-node="site:feeder"]').click()
  assert.match(await $('.tp-details').innerText(),/失联/)
  assert.doesNotMatch(await $('.tp-details').innerText(),/正常|中断/)
  assert.equal(await $('.tp-details a').count(),0)
  await shot('states')
  await $('[data-node="gateway:feeder"]').click()
  assert.match(await $('.tp-details .tp-diagnostics').innerText(), /上次记录.*12 \/ 145 帧/s)
  assert.doesNotMatch(await $('.tp-details').innerText(), /正常|中断|版本核对/)
  assert.doesNotMatch(await $('[data-node="gateway:feeder"]').innerText(), /待传/)
  await $('.tp-location').selectOption('remote')
  assert.equal(await $('.tp-pair').count(),3)
  await $('.tp-filters input').fill('north-gateway')
  assert.equal(await $('.tp-pair').count(),1)
  await $('.tp-filters input').fill('')
  await $('.tp-location').selectOption('')
  await $('.tp-state').selectOption('gateway')
  assert.equal(await $('.tp-pair').count(),1)
  await $('.tp-state').selectOption('')
  failed = true
  await reload()
  await $('.tp-warning').getByText(/已过期/).waitFor()
  assert.equal(await $('.tp-pair').count(),5)
  await shot('stale')
  failed = false
  snapshot.sites.splice(2)
  room.gateway.diagnostics = diagnostics
  await reload()
  await $('.tp-warning').waitFor({ state:'hidden' })
  await page.setViewportSize({width:390,height:844})
  await shot('mobile')
  await $('[data-node="gateway:room"]').click()
  await $('.tp dialog[open] .tp-diagnostics').waitFor()
  assert.ok(await $('.tp dialog').evaluate(d=>d.scrollWidth<=d.clientWidth))
  await shot('gateway-diagnostics-mobile')
  await page.keyboard.press('Escape')
  await $('[data-node="site:room"]').click()
  await $('.tp dialog[open]').waitFor()
  await page.keyboard.press('Escape')
  for (let i=0;i<11;i++) snapshot.sites.push(station('r'+i,'联合制造园区高低压配电总降压站'.repeat(5), 'online'))
  await reload()
  await $('[data-step="1"]').click()
  assert.equal(await $('.tp-pair').count(),6)
  for (const width of [320,390,680,800,1024,1240,1366,1920]) {
    await page.setViewportSize({width,height:880})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    assert.equal(await $('.tp-node').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth)),true)
  }
  const before = reads
  await page.waitForResponse('**/api/topology', {timeout:6500})
  assert.equal(reads,before+1)
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{ configurable:true, value:true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(5100)
  assert.equal(reads,before+1)
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await $('.tp-refresh:not([aria-disabled])').waitFor()
  assert.equal(reads,before+2)
  assert.deepEqual(errors,[])
  console.log('客户清单、站点管理、演示开通、协助与工单、实时拓扑、网关状态、筛选、分页、过期及移动端检查通过')
} finally {
  await browser.close()
}
