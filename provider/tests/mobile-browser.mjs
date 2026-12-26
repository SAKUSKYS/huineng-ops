// Same-origin fixture only. No requests to live projects or remote devices.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const site = fileURLToPath(new URL('../site/',import.meta.url))
const output = fileURLToPath(new URL('../.qa/mobile/',import.meta.url))
const html = (await readFile(join(site,'index.html'),'utf8')).replace('<!-- service-status -->',
  '<meta name="service-status" content="enabled" data-architecture="enabled" data-topology="enabled">')
const origin = 'http://127.0.0.1:18732'
const now = Date.now()
const mobile = {apiVersion:1,configured:true,lastSeenAt:now-20000,version:'0.11.2'}
const remote = (id,name,extra) => ({id,name,connection:'remote',linkStatus:'online',status:'healthy',
  tenantName:'园区能源公司',tenantId:'factory',lastContactAt:now-30000,projectId:id,...extra})
const local = (id,name,port,tenantId,extra) => remote(id,name,{connection:'local',port,tenantId,...extra})
const sites = [
  local('room','配电室',18741,'HN-ROOM',{mobile}),
  local('customer','综合能源管理站',18731,'LOCAL-PARK',{mobile:{...mobile,configured:false,lastSeenAt:null,version:null}}),
  local('storage','储能管理站',18761,'HN-ESS'),
  remote('remote-pv','远程光伏站',{mobile,linkStatus:'offline',lastContactAt:now-190000,status:'unknown'}),
  remote('remote-new','远程新站',{linkStatus:'pending',lastContactAt:null}),
  remote('remote-q','远程生产车间',{mobile:{...mobile,version:'0.12.1'},port:18741,tenantId:'HN-ROOM'}),
  remote('legacy','未上报项目'),
]
const browser = await chromium.launch(process.env.EDGE_PATH ? {executablePath:process.env.EDGE_PATH} : {channel:'msedge'})
try {
  let failed = false, count = 0
  const errors = []
  const page = await browser.newPage({viewport:{width:1376,height:879}})
  page.setDefaultTimeout(5000)
  page.on('pageerror',error => errors.push(error.message))
  const $ = selector => page.locator(selector)
  await page.route('**/*',async route => {
    const req = route.request(), url = new URL(req.url())
    const file = url.pathname.slice(1)
    if (url.origin === origin && req.method() === 'GET') {
      if (!file) return route.fulfill({body:html,contentType:'text/html'})
      if (file === 'api/topology') {
        count++
        return failed ? route.fulfill({status:503}) : route.fulfill({json:{generatedAt:now,sites}})
      }
      if (/^[\w-]+\.(css|js|json)$/.test(file)) return route.fulfill({path:join(site,file)})
    }
    errors.push(req.url())
    await route.abort()
  })
  await page.goto(origin+'/#/mobile')
  const rows = $('.ma-list tbody tr')
  const row = id => $('.ma-list [data-instance="'+id+'"]')
  const filter = state => $('[data-ma-state="'+state+'"]')
  const input = $('.mobile-monitor input')
  const reload = async () => {
    await Promise.all([page.waitForResponse('**/api/topology'),$('.ma-refresh').click()])
    await $('.ma-list[aria-busy=false]').waitFor()
  }
  await row('room').waitFor()
  assert.equal(await $('nav a[aria-current]').getAttribute('data-page'),'mobile')
  assert.equal(await rows.count(),7)
  assert.equal(await filter('configured').locator('strong').textContent(),'2')
  assert.equal(await $('.ma-list a[target=_blank]').count(),2)
  assert.equal(await row('room').locator('a[target=_blank]').getAttribute('href'),'http://127.0.0.1:18741/#/settings?tab=mobile')
  assert.match(await row('room').textContent(),/已配置v10\.11\.2/)
  assert.match(await row('storage').textContent(),/未支持/)
  assert.match(await row('customer').textContent(),/未配置.*暂无记录/)
  assert.match(await row('remote-pv').textContent(),/状态过期.*上次已配置.*0\.11\.2/)
  assert.match(await row('remote-new').textContent(),/待联络/)
  assert.match(await row('legacy').textContent(),/未上报/)
  assert.equal(await row('remote-q').locator('a[target=_blank]').count(),0)
  assert.equal(await row('remote-q').locator('.text-link').getAttribute('href'),'#/topology?instance=remote-q')
  for (const width of [1376,1150,902,768,550,390,320]) {
    await page.setViewportSize({width,height:879})
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.mobile-monitor,.mobile-monitor *')]
      .filter(el=>el.clientWidth>1 && el.scrollWidth>el.clientWidth+1 && !el.closest('thead') && !el.matches('input'))
      .map(el=>el.className || el.tagName))
    assert.deepEqual(overflow,[],width+'px '+overflow.join(' '))
    if (process.argv.includes('--capture')) {
      await mkdir(output,{recursive:true})
      await page.screenshot({path:join(output,'mobile-'+width+'.png')})
    }
  }
  await filter('configured').click()
  assert.equal(await rows.count(),2)
  await input.fill('0.12.1')
  await reload()
  assert.equal(await rows.count(),1)
  assert.equal(await row('remote-q').locator('mark').textContent(),'0.12.1')
  await input.fill('不存在')
  assert.equal(await rows.count(),0)
  await input.fill('')
  await filter('all').click()
  await page.setViewportSize({width:1376,height:879})
  failed = true
  await reload()
  assert.equal(await filter('configured').locator('strong').textContent(),'0')
  assert.equal(await $('.ma-list a[target=_blank]').count(),0)
  assert.match(await row('room').innerText(),/状态过期/)
  assert.match(await $('.ma-error').innerText(),/保留上次记录/)
  failed = false
  sites.push(local('wrong','冲突项目',18741,'HN-ROOM',{mobile}))
  sites.push(remote('markup','<img src=x onerror=alert(1)>',{mobile}))
  await reload()
  assert.equal(await $('.ma-list a[target=_blank]').count(),2)
  assert.equal(await row('markup').locator('img').count(),0)
  assert.equal(await $('.ma-error').isVisible(),false)
  sites.push(...Array.from({length:14},(_,n)=>remote('remote-'+n,'新增站'+n)))
  await reload()
  assert.equal(await rows.count(),16)
  await $('.ma-next').click()
  assert.equal(await rows.count(),7)
  await input.fill('配电室')
  assert.equal(await rows.count(),1)
  assert.equal(await $('.ma-next').isVisible(),false)
  await $('nav a[data-page=mobile]').click()
  assert.ok(count>=5)
  assert.deepEqual(errors,[])
  console.log('Mobile monitoring passed: local links, remote summaries, stale data, filters, paging and 320–1376px layouts')
} finally {
  await browser.close()
}
