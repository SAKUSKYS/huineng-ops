import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.PROVIDER_URL || 'http://127.0.0.1:18732').origin
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const title = '汇能智能档案'
try {
  for (const mode of ['live', 'enabled', 'disabled', 'static']) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' })
    const errors = []
    let archiveStatus
    context.on('response', response => {
      if (response.url() === origin + '/archives.html') archiveStatus = response.status()
    })
    context.setDefaultTimeout(6000)
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin || request.method() !== 'GET') return route.abort()
      if (mode === 'enabled' && url.pathname === '/archives.html') {
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Archive navigation test</title>' })
      }
      if (mode === 'live' || url.pathname !== '/') return route.continue()
      const response = await route.fetch()
      const tag = mode === 'static' ? '' : '<meta name="service-status" content="enabled" data-architecture="enabled" data-topology="enabled"' +
        (mode === 'enabled' ? ' data-archives="enabled"' : '') + '>'
      const body = (await response.text()).replace(/<meta name="service-status"[^>]*>|<!-- service-status -->/, tag)
      return route.fulfill({ response, body })
    })
    await page.goto(origin + '/')
    await page.locator('#sidebar nav').waitFor()
    const enabled = await page.locator('meta[name="service-status"][data-archives="enabled"]').count() > 0
    if (mode === 'live' && process.env.EXPECT_ARCHIVES === '1') assert.ok(enabled, '服务端尚未启用档案入口')
    if (mode !== 'live') assert.equal(enabled, mode === 'enabled')
    const link = page.locator('#sidebar').getByRole('link', { name: title, exact: true })
    if (!enabled) assert.equal(await link.count(), 0)
    else {
      for (const width of [1366, 820, 390]) {
        await page.setViewportSize({ width, height: 768 })
        if (width === 390) await page.getByRole('button', { name: '切换导航' }).click()
        await link.waitFor()
        await page.waitForFunction(() => {
          const bounds = document.querySelector('#sidebar a[href="/archives.html"]').getBoundingClientRect()
          return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight && bounds.height > 0
        })
        assert.equal(await link.getAttribute('href'), '/archives.html')
        assert.equal(await link.getAttribute('target'), '_blank')
        assert.equal(await link.getAttribute('rel'), 'noopener')
      }
      const before = page.url()
      const [target] = await Promise.all([context.waitForEvent('page'), link.click()])
      await target.waitForURL(origin + '/archives.html')
      assert.equal(await target.evaluate(() => window.opener), null)
      assert.equal(page.url(), before)
      assert.equal(archiveStatus, 200)
      if (mode === 'live') assert.ok((await target.title()).includes('汇能智能'))
      await target.close()
      assert.equal(await page.getByRole('button', { name: '切换导航' }).getAttribute('aria-expanded'), 'false')
    }
    await page.keyboard.press('Control+k')
    await page.locator('#service-finder input').fill(title)
    const found = page.locator('#service-finder a[href="/archives.html"]')
    assert.equal(await found.count(), Number(enabled))
    if (enabled) {
      assert.equal(await found.getAttribute('target'), '_blank')
      assert.equal(await found.getAttribute('rel'), 'noopener')
    }
    assert.deepEqual(errors, [])
    console.log(mode, enabled ? 'archive entry enabled' : 'archive entry hidden')
    await context.close()
  }
} finally { await browser.close() }
