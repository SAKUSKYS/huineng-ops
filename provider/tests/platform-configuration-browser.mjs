// Regression for bookmarks from the retired page editor. All requests, including
// links opening new tabs, are intercepted in an isolated browser context.
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const site = new URL('../site/', import.meta.url)
const origin = 'http://127.0.0.1:18732'
const html = (await readFile(new URL('index.html', site),'utf8')).replace('<!-- service-status -->',
  '<meta name="service-status" content="enabled" data-architecture="enabled" data-topology="enabled">')
const retired = ['platform-config-page.css','platform-config-page.js','platform-config-view.js','platform-deployments.js']
for (const name of retired) await assert.rejects(access(new URL(name,site)),{ code:'ENOENT' })
for (const name of ['platform-config-state.js','platform-config-bridge.html','platform-config-bridge.js']) await access(new URL(name,site))

const sites = [
  ['customer','LOCAL-PARK',18731,'综合企业演示站','enterprise-demo'],
  ['room','HN-ROOM',18741,'配电房精细管理站','power-room'],
  ['solar','HN-PV',18751,'东区屋顶光伏电站','solar-station'],
  ['storage','HN-ESS',18761,'园区储能电站','storage-station'],
].map(([id,tenantId,port,name,projectId]) => ({
  id, tenantId, port, name, projectId, role:'customer', release:'1.2.3', connection:'local',
  status:'healthy', linkStatus:'online', gateway:{id:id + '-gw',mode:'simulation',status:'healthy'},
  manifest:{status:'available',projectId,release:'1.2.3',frontendVersion:'ui-2',backendVersion:'api-3',
    managementApi:'mgmt-4',schemaVersion:'schema-5',digest:'fixture-' + id},
}))
const stationUrl = site => 'http://127.0.0.1:' + site.port + '/'
const errors = []
const key = 'huineng.provider.platform-config.v1'
const marker = 'legacy-fixture-untouched'
const browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
  ? {executablePath:process.env.HUINENG_TEST_BROWSER} : {channel:'msedge'})
try {
  const context = await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:820},
    storageState:{cookies:[],origins:[{origin,localStorage:[{name:key,value:marker}]}]}})
  let unavailable = false
  let topologyDown = false
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const file = url.pathname.slice(1)
    if (req.method() === 'GET') {
      if (!file && sites.some(site => stationUrl(site) === url.origin + '/')) {
        return route.fulfill({contentType:'text/html',body:'<title>Customer fixture</title>'})
      }
      if (url.origin === origin) {
        if (!file) return route.fulfill({contentType:'text/html',body:html})
        if (file === 'api/topology') return topologyDown ? route.fulfill({status:503}) :
          route.fulfill({json:{generatedAt:Date.now(),sites,infrastructure:[]}})
        if (file === 'api/architecture') {
          if (unavailable) return route.fulfill({status:503})
          return route.fulfill({json:{services:[{id:'provider',role:'provider'}, ...sites]}})
        }
        if (/^[\w-]+\.(js|css|json)$/.test(file) && !file.startsWith('platform-config') && !retired.includes(file)) {
          const type = {js:'application/javascript',css:'text/css',json:'application/json'}[file.split('.').pop()]
          return route.fulfill({contentType:type + '; charset=utf-8',body:await readFile(new URL(file,site))})
        }
      }
    }
    errors.push(req.method() + ' ' + req.url())
    await route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))
  const $ = selector => page.locator(selector)
  const verifyNoEditor = async () => {
    assert.equal(await $('a[href^="#/platform-config"], [data-platform-menu-group], #platform-customer, [data-platform-preview]').count(),0)
    assert.doesNotMatch(await $('body').innerText(),/平台配置|发布配置|客户菜单预览|平台品牌|菜单编辑|发布差异|升级计划/)
    assert.equal(await page.evaluate(key => localStorage.getItem(key),key),marker)
  }
  const openCustomer = async (link, expected) => {
    assert.equal(await link.getAttribute('href'), expected)
    assert.match(await link.getAttribute('rel'),/noopener/)
    const [tab] = await Promise.all([page.waitForEvent('popup'),link.click()])
    await tab.waitForURL(expected)
    assert.equal(await tab.title(),'Customer fixture')
    assert.equal(await tab.evaluate(() => window.opener === null),true)
    await tab.close()
  }
  await page.goto(origin + '/#/platform-config?tab=deployments')
  await $('[data-desk-sites] tbody tr').nth(3).waitFor()
  assert.equal(new URL(page.url()).hash,'#/desk')
  await verifyNoEditor()
  await page.keyboard.press('Control+k')
  await $('#service-finder input').fill('HN-PV')
  await $('#service-finder input').press('Enter')
  await page.waitForURL(origin + '/#/customer?id=HN-PV')
  await $('[data-page="releases"]').click()
  await $('[data-release-list] h2').filter({hasText:'东区屋顶光伏电站'}).waitFor()
  await $('[data-switch-customer]').click()
  await $('#service-finder input').fill('HN-ESS')
  await $('#service-finder input').press('Enter')
  await page.waitForURL(origin + '/#/releases?customer=HN-ESS')
  await $('[data-release-list] h2').filter({hasText:'园区储能电站'}).waitFor()
  assert.equal(await $('[data-page="tickets"]').getAttribute('href'),'#/tickets?customer=HN-ESS')
  await $('[data-page="desk"]').click()
  await $('[data-desk-sites] tbody tr').nth(3).waitFor()
  for (const width of [320,390,768,1024,1190,1366,1920]) {
    await page.setViewportSize({width,height:820})
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width)
    assert.ok(await $('[data-desk-sites]').evaluate(node => node.scrollWidth <= node.clientWidth))
  }
  await page.setViewportSize({width:1366,height:820})
  const injected = [
    {...sites[2],connection:'remote',name:'远程只读'},
    {...sites[2],id:'other',name:'实例不匹配'},
    {...sites[2],id:'custom',tenantId:'CUSTOM',port:20111,name:'本机独立项目'},
  ]
  sites.push(...injected)
  await $('[data-desk-refresh]').click()
  await $('[data-desk-sites] tbody tr').nth(6).waitFor()
  for (const bad of injected.slice(0,2)) {
    assert.equal(await $('[data-desk-sites] tr').filter({hasText:bad.name}).locator('a[target="_blank"]').count(),0)
  }
  assert.equal(await $('[data-desk-sites] tr').filter({hasText:'本机独立项目'}).locator('a[target="_blank"]').getAttribute('href'),'http://127.0.0.1:20111/')
  sites.splice(4)
  topologyDown = true
  await $('[data-desk-refresh]').click()
  await $('[data-desk-sites]').getByText(/中心快照不可用/).waitFor()
  assert.equal(await $('[data-metric="sites"]').innerText(),'—')
  topologyDown = false
  await $('[data-desk-refresh]').click()
  await $('[data-desk-sites] tbody tr').nth(3).waitFor()
  for (const station of sites) {
    const row = $('[data-desk-sites] tr').filter({hasText:station.tenantId})
    assert.equal(await row.locator('a[target="_blank"]').first().getAttribute('href'),stationUrl(station))
    await page.goto(origin + '/#/platform-config?tab=deployments&customer=' + station.tenantId)
    await $('[data-customer-report="' + station.port + '"]').getByText('在线',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).hash,'#/customer?id=' + station.tenantId)
    assert.equal(await $('#content h1').innerText(),station.name)
    await verifyNoEditor()
    const base = stationUrl(station)
    assert.equal(await $('.page-heading .primary').getAttribute('href'),base)
    assert.equal(await $('.page-heading .subtle').getAttribute('href'),base + '#/display')
    for (const route of ['accounts','workorders','alarms','devices','platform-authorization']) {
      assert.equal(await $('.crm-task[href="' + base + '#/' + route + '"][target="_blank"]').count(),1)
    }
    if (station.tenantId === 'HN-PV') {
      await openCustomer($('.crm-task[href$="#/devices"]'),base + '#/devices')
      await openCustomer($('.page-heading .subtle'),base + '#/display')
    }
    await $('#content a[href="#/releases?customer=' + station.tenantId + '"]').click()
    await $('[data-release-list] article').waitFor()
    assert.equal(await $('[data-release-list] article').count(),1)
    assert.equal(await $('[data-release-list] h2').innerText(),station.name)
    assert.deepEqual(await $('[data-release-list] dd').allTextContents(),[station.projectId,'1.2.3','ui-2','api-3','mgmt-4','schema-5'])
    await $('[data-release-list] summary').click()
    assert.equal(await $('[data-release-list] code').innerText(),station.manifest.digest)
    assert.equal(await $('#content form, #content input, #content select, #content button, #content textarea, #content [contenteditable]').count(),0)
    await verifyNoEditor()
    if (station.tenantId === 'HN-PV') await openCustomer($('[data-release-list] a'),base)
    await page.goBack()
    await $('[data-customer-report="' + station.port + '"]').waitFor()
    await page.goto(origin + '/#/desk')
    await $('[data-desk-sites] tbody tr').nth(3).waitFor()
  }

  await page.goto(origin + '/#/platform-config?customer=HN-2401')
  await $('.detail-kpis').waitFor()
  assert.equal(new URL(page.url()).hash,'#/customer?id=HN-2401')
  await verifyNoEditor()
  await $('#content a[href="#/releases?customer=HN-2401"]').click()
  await $('[data-release-list]').getByText(/未关联本机发布/).waitFor()
  assert.equal(await $('[data-release-list] a').count(),0)
  await $('#content a[href="#/releases"]').click()
  await $('[data-release-list] article').nth(3).waitFor()
  assert.equal(await $('[data-release-list] article').count(),4)
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({width,height:820})
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width)
  }
  unavailable = true
  await page.goto(origin + '/#/releases?customer=HN-PV')
  await $('[data-release-list]').getByText(/运行清单不可用/).waitFor()
  assert.equal(await $('[data-release-list] article').count(),0)
  await verifyNoEditor()
  assert.deepEqual(errors,[])
  console.log('Legacy bookmarks, read-only releases, tenant isolation and direct customer links passed.')
} finally {
  await browser.close()
}
