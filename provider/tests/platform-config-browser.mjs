import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const provider = 'http://127.0.0.1:18732'
const customer = 'http://127.0.0.1:18731'
const viaLocalhost = 'http://localhost:18731'
const invalidOrigin = 'http://127.0.0.1:19992'
const scope = 'LOCAL-PARK'
const request = { type: 'huineng:platform-config-request', version: 1, customerId: scope }
const types = { html: 'text/html', js: 'text/javascript', json: 'application/json', css: 'text/css' }
const site = new URL('../site/', import.meta.url)
const browser = await chromium.launch(process.env.HUINENG_TEST_BROWSER
  ? { executablePath: process.env.HUINENG_TEST_BROWSER } : { channel: 'msedge' })
const context = await browser.newContext()
const errors = []
context.on('page', page => page.on('pageerror', error => errors.push(error.message)))

await context.route('**/*', async route => {
  const url = new URL(route.request().url())
  if (url.origin === provider) {
    if (url.pathname === '/test-store') return route.fulfill({ contentType: 'text/html', body: '<title>Isolated provider test</title>' })
    const name = url.pathname.slice(1)
    if (!/^[a-z\d-]+\.(html|js|json|css)$/.test(name)) return route.fulfill({ status: 404, body: '' })
    try {
      return await route.fulfill({
        contentType: types[name.split('.').at(-1)] + '; charset=utf-8',
        body: await readFile(new URL(name, site)),
      })
    } catch { return route.fulfill({ status: 404, body: '' }) }
  }
  if ([customer, viaLocalhost, invalidOrigin].includes(url.origin) && url.pathname === '/test-bridge') {
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <title>Isolated customer bridge test</title>
      <iframe id="bridge" sandbox="allow-scripts allow-same-origin"></iframe>
      <iframe id="child" src="/test-child"></iframe>
      <script>
        const origin = ${JSON.stringify(provider)};
        const bridge = document.getElementById('bridge');
        window.snapshots = [];
        window.ask = payload => bridge.contentWindow.postMessage(payload, origin);
        addEventListener('message', event => {
          if (event.origin === origin && event.source === bridge.contentWindow) snapshots.push(event.data);
        });
        bridge.onload = () => { window.bridgeReady = true };
        bridge.src = origin + '/platform-config-bridge.html';
      </script>` })
  }
  if ([customer, viaLocalhost, invalidOrigin].includes(url.origin) && url.pathname === '/test-child') {
    return route.fulfill({ contentType: 'text/html', body: '<title>Wrong-source frame</title>' })
  }
  return route.abort()
})

async function receiver(origin) {
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  await page.goto(origin + '/test-bridge')
  await page.waitForFunction(() => window.bridgeReady)
  return page
}

async function expectCount(page, count) {
  await page.locator('#bridge').evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
  assert.equal(await page.evaluate(() => window.snapshots.length), count)
}

try {
  const parent = await receiver(customer)
  const wrongOrigin = await receiver(invalidOrigin)
  const localhostParent = await receiver(viaLocalhost)
  const admin = await context.newPage()
  await admin.goto(provider + '/test-store')
  const initializeAdmin = page => page.evaluate(async () => {
    const { platformConfigStore, PLATFORM_CONFIG_KEY } = await import('/platform-config-state.js')
    window.platformConfigStore = platformConfigStore
    window.platformConfigKey = PLATFORM_CONFIG_KEY
  })
  await initializeAdmin(admin)
  const secondTab = await context.newPage()
  await secondTab.goto(provider + '/test-store')
  await initializeAdmin(secondTab)

  const sibling = parent.frames().find(frame => frame.url().endsWith('/test-child'))
  await expectCount(parent, 0)
  await wrongOrigin.evaluate(payload => window.ask(payload), request)
  await sibling.evaluate(({ payload, origin }) => {
    window.parent.document.getElementById('bridge').contentWindow.postMessage(payload, origin)
  }, { payload: request, origin: provider })
  await parent.evaluate(payload => window.ask({ ...payload, customerId: 'HN-2401' }), request)
  await parent.evaluate(payload => window.ask({ ...payload, version: 2 }), request)
  await parent.evaluate(payload => window.ask({ ...payload, type: 'huineng:platform-config-publish' }), request)
  await expectCount(wrongOrigin, 0)
  await expectCount(parent, 0)

  await parent.evaluate(payload => window.ask(payload), request)
  const initial = await parent.waitForFunction(() => window.snapshots[0]).then(result => result.jsonValue())
  assert.deepEqual(initial, { type: 'huineng:platform-config-snapshot', version: 1, customerId: scope, revision: 0, publication: null })
  const localhostBridge = localhostParent.frames().find(frame => frame.url() === provider + '/platform-config-bridge.html')
  const localhostCanRead = await localhostBridge.evaluate(() => {
    try { void localStorage.getItem('huineng.provider.platform-config.v1'); return true } catch (error) {
      if (error.name !== 'SecurityError') throw error
      return false
    }
  })
  await localhostParent.evaluate(payload => window.ask(payload), request)
  if (localhostCanRead) await localhostParent.waitForFunction(() => window.snapshots.length === 1)
  else await expectCount(localhostParent, 0)
  const localDraft = { displayName: '本机验收平台', routes: ['overview', 'storage'], templateId: null }
  const privateDraft = { displayName: '另一个演示客户', routes: ['overview'], templateId: null }
  await admin.evaluate(async ({ scope, localDraft, privateDraft }) => {
    const store = window.platformConfigStore
    await store.saveDraft(scope, localDraft, 0, '隔离验收')
    await store.saveDraft('HN-2401', privateDraft, 0, '隔离验收')
    await store.publish('HN-2401', 1, '隔离验收')
  }, { scope, localDraft, privateDraft })
  await expectCount(parent, 1)
  await admin.evaluate(scope => window.platformConfigStore.publish(scope, 1, '隔离验收'), scope)
  const published = await parent.waitForFunction(() => window.snapshots[1]).then(result => result.jsonValue())
  assert.equal(published.revision, 1)
  assert.deepEqual(Object.keys(published.publication).sort(), ['configuration', 'publishedAt', 'version'])
  assert.deepEqual(published.publication.configuration, localDraft)
  assert.deepEqual(Object.keys(published.publication.configuration).sort(), ['displayName', 'routes', 'templateId'])

  const write = (page, suffix) => page.evaluate(async ({ scope, localDraft, suffix }) => {
    try {
      await window.platformConfigStore.saveDraft(scope, { ...localDraft, displayName: suffix }, 2, '并发验收')
      return 'saved'
    } catch (error) { return error.code }
  }, { scope, localDraft, suffix })
  assert.deepEqual((await Promise.all([write(admin, '窗口甲'), write(secondTab, '窗口乙')])).sort(), ['conflict', 'saved'])
  await expectCount(parent, 2)
  const deniedWrite = await admin.evaluate(async scope => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = () => { throw new DOMException('Storage quota exceeded', 'QuotaExceededError') }
    try {
      await window.platformConfigStore.withdraw(scope, 3, '隔离验收')
      return null
    } catch (error) { return error.code } finally { Storage.prototype.setItem = original }
  }, scope)
  assert.equal(deniedWrite, 'storage-unavailable')
  await expectCount(parent, 2)

  await secondTab.evaluate(scope => window.platformConfigStore.withdraw(scope, 3, '隔离验收'), scope)
  const withdrawn = await parent.waitForFunction(() => window.snapshots[2]).then(result => result.jsonValue())
  assert.equal(withdrawn.revision, 2)
  assert.equal(withdrawn.publication.configuration, null)
  await admin.evaluate(() => window.platformConfigStore.reset())
  const cleared = await parent.waitForFunction(() => window.snapshots[3]).then(result => result.jsonValue())
  assert.equal(cleared.revision, 3)
  assert.equal(cleared.publication.configuration, null)
  await expectCount(wrongOrigin, 0)

  await admin.evaluate(() => localStorage.setItem(window.platformConfigKey, '{damaged isolated fixture'))
  await admin.goto(provider + '/index.html#/customers')
  await admin.locator('#content h1').waitFor()
  assert.match(await admin.locator('#content').innerText(), /客户/)
  await expectCount(parent, 4)
  await secondTab.evaluate(() => localStorage.removeItem(window.platformConfigKey))
  const noConfiguration = await parent.waitForFunction(() => window.snapshots[4]).then(result => result.jsonValue())
  assert.deepEqual(noConfiguration, initial)
  assert.deepEqual(errors, [])
  console.log('Edge isolated provider bridge passed: trusted origin/source and tenant, live published versions only, concurrent edits, storage denial and legacy page startup')
} finally {
  await context.close()
  await browser.close()
}
