// Starts an isolated provider instance, never writes to the running template library.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const fixture = `
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import sys
from provider.notification_templates import DRAFT, PUBLISH, PAGE_SIZE
from provider.server import ProviderServer
with TemporaryDirectory() as work, ProviderServer(0,1,template_db=Path(work)/"local.db") as app:
    library = app.template_library
    for i in range(PAGE_SIZE + 1):
        draft = library.snapshot()["templates"].copy()
        draft["alarmSms"] = dict(body="Point {device} {message}", signature=f"Site {i}", templateId=f"ALARM_{i}")
        draft["controlSms"] = dict(draft["controlSms"], templateId=f"OTP_{i}")
        draft["alarmEmail"] = dict(subject=f"Alarm {i}", body="{message}")
        draft["recoveryEmail"] = dict(subject=f"Recovery {i}", body="<b>OK</b> {message}")
        library.update(DRAFT,dict(version=2*i,templates=draft))
        library.update(PUBLISH,dict(version=2*i+1))
    Thread(target=app.serve_forever,daemon=True).start()
    print(app.server_port,flush=True)
    sys.stdin.read()
    app.shutdown()
`
const server = spawn(process.env.PYTHON || 'python',['-B','-X','utf8','-c',fixture],{
  cwd:fileURLToPath(new URL('../../',import.meta.url)), stdio:['pipe','pipe','inherit'],windowsHide:true,
})
const stopped = once(server,'exit')
const errors = []
let browser
try {
  const lines = createInterface({input:server.stdout})
  const [port] = await Promise.race([once(lines,'line'),stopped.then(() => {throw Error('Provider stopped')})])
  const origin = 'http://127.0.0.1:'+port
  browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
    ? {executablePath:process.env.HUINENG_TEST_BROWSER} : {channel:'msedge'})
  const context = await browser.newContext({viewport:{width:1440,height:900}})
  context.setDefaultTimeout(5000)
  context.on('page',p => p.on('pageerror',err => errors.push(err.message)))
  await context.route('**/*',route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const open = async () => {
    const page = await context.newPage()
    await page.goto(origin+'/#/notification-templates')
    await page.locator('[data-nt-history]:enabled').waitFor()
    return page
  }
  // An unconfigured instance offers a read-only comparison without inventing a release.
  const empty = await context.newPage()
  await empty.route('**/api/notification-templates',async route => {
    const {defaults} = await (await route.fetch()).json()
    await route.fulfill({json:{version:0,revision:0,defaults,templates:defaults,published:defaults}})
  })
  await empty.route('**/api/notification-templates/history',route =>
    route.fulfill({json:{items:[],nextBefore:null}}))
  await empty.goto(origin+'/#/notification-templates')
  await empty.locator('[data-nt-history]:enabled').click()
  await empty.locator('.nt-history:visible').waitFor()
  assert.match(await empty.locator('[data-nt-range]').innerText(),/暂无发布记录/)
  assert.equal(await empty.locator('[data-nt-restore]').isVisible(),false)
  assert.equal(await empty.locator('[data-nt-pick]').count(),0)
  assert.equal(await empty.locator('.nt-diff').count(),5)
  await empty.close()
  const page = await open()
  const read = async () => (await context.request.get(origin+'/api/notification-templates')).json()
  const start = await read()
  const newest = start.revision
  const shot = async name => {
    await page.evaluate(() => window.scrollTo(0,0))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),false)
    if (process.env.HUINENG_TEMPLATE_SHOTS)
      await page.screenshot({path:join(process.env.HUINENG_TEMPLATE_SHOTS,name+'.png'),fullPage:true})
  }
  const button = name => page.locator('[data-nt-'+name+']')
  const pick = key => page.locator('[data-nt-pick="'+key+'"]')
  const confirm = () => page.locator('dialog[open] [data-action=confirm]').click()
  const showBefore = async () => {
    await button('history').click()
    const older = page.locator('[data-nt-revision="'+(newest-1)+'"]')
    await older.click()
    assert.equal(await older.getAttribute('aria-pressed'),'true')
  }
  await showBefore()
  assert.equal(await pick('controlSms').count(),0)
  await button('only').uncheck()
  assert.equal(await page.locator('.nt-diff-row:visible').count(),13)
  assert.equal(await page.locator('.nt-diff-row b').count(),0)
  await button('only').check()
  await pick('alarmSms').check()
  await shot('history')
  await button('older').click()
  await page.locator('[data-nt-revision="1"]').waitFor()
  assert.equal(await button('restore').isDisabled(),true)
  await button('newer').click()
  await pick('recoveryEmail').check()
  const peer = await open()
  await peer.locator('[data-nt-key=alarmEmail]').click()
  await peer.locator('[data-nt-field=subject]').fill('其他编辑保存的标题')
  await peer.locator('[data-nt-save]').click()
  await peer.locator('[data-nt-publish]:enabled').waitFor()
  await button('restore').click()
  await confirm()
  await button('error').waitFor()
  assert.match(await button('error').innerText(),/重新载入/)
  await button('reload').click()
  await page.locator('[data-nt-publish]:enabled').waitFor()
  await page.locator('[data-nt-field=templateId]').fill('OTP_unsaved')
  await showBefore()
  assert.equal(await pick('alarmSms').isDisabled(),true)
  await button('back').click()
  assert.equal(await page.locator('[data-nt-field=templateId]').inputValue(),'OTP_unsaved')
  await page.locator('[data-nt-field=templateId]').fill(start.templates.controlSms.templateId)
  await page.setViewportSize({width:390,height:844})
  await showBefore()
  await pick('alarmSms').check()
  await pick('recoveryEmail').check()
  await page.evaluate(() => window.scrollTo(0,document.documentElement.scrollHeight))
  assert.ok((await button('restore').boundingBox()).y >= 0)
  await shot('mobile-history')
  await button('restore').click()
  await confirm()
  await page.locator('[data-nt-publish]:enabled').waitFor()
  const saved = await read()
  assert.equal(saved.revision,newest)
  assert.deepEqual(saved.published,start.published)
  assert.deepEqual(saved.templates.controlSms,start.templates.controlSms)
  assert.equal(saved.templates.alarmEmail.subject,'其他编辑保存的标题')
  assert.equal(saved.templates.alarmSms.templateId,'ALARM_'+(newest-2))
  assert.equal(saved.templates.recoveryEmail.subject,'Recovery '+(newest-2))
  await button('publish').click()
  await confirm()
  await page.locator('[data-nt-state]:text-is("已发布")').waitFor()
  const latest = await read()
  assert.equal(latest.revision,newest+1)
  assert.deepEqual(latest.published,saved.templates)
  assert.deepEqual(errors,[])
  console.log('Template history passed: paging, safe rendering, stale writes, unsaved edits, selective restore, explicit publish, 1440/390 px')
} finally {
  server.stdin.end()
  await browser?.close()
  await stopped
}
