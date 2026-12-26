import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { fileURLToPath } from 'node:url'

const origin = new URL(process.env.PROVIDER_URL ?? 'http://127.0.0.1:18732/').origin
const shots = fileURLToPath(new URL('../../.qa/', import.meta.url))
const id = 'HN-2401'
const otherId = 'HN-2406'
const href = `${origin}/customer.html?customer=${id}`
const customerName = '云栖智造园'
const button = (surface, name) => surface.getByRole('button', { name, exact: true })
const application = (page, requestId) => page.locator(`[data-assistance="${requestId}"]`)
const proposal = (page, requestId) => page.locator(`[data-proposal="${requestId}"]`)

function shared(page, method, options) {
  return page.evaluate(async ({ method, options }) => {
    const state = await import('/state.js')
    return state[method](options)
  }, { method, options })
}

async function ask(provider, customerId, siteId, reason) {
  await provider.goto(`${origin}/#/assistance-new?customer=${customerId}`)
  const siteName = await provider.locator('#assist-form select[name="site"] option').evaluateAll((options, id) =>
    options.find(option => option.value === id)?.textContent, siteId)
  const site = provider.locator('#assist-form').getByRole('combobox', { name: '站点', exact: true }).and(provider.locator('[data-search-select-trigger]'))
  await site.click()
  await provider.getByRole('option', { name: siteName, exact: true }).click()
  await provider.getByLabel('协助原因').fill(reason)
  await button(provider, '提交客户审批').click()
  await provider.getByText(reason, { exact: true }).waitFor()
  const { requests } = await shared(provider, 'getCustomerService', customerId)
  return requests.find(request => request.reason === reason).id
}

async function enter(provider, requestId) {
  await button(provider, '进入协助').and(provider.locator(`[data-id="${requestId}"]`)).click()
  await button(provider.getByRole('dialog'), '进入协助').click()
  await provider.getByRole('heading', { name: '告警通知策略', exact: true }).waitFor()
}

async function handoff(provider) {
  await button(provider.locator('#policy-form'), '交回客户确认').click()
  await button(provider.getByRole('dialog'), '交回客户确认').click()
}

async function resolve(page, card, label, final, note) {
  await button(card, label).click()
  const dialog = page.getByRole('dialog')
  if (note) await dialog.getByLabel('意见').fill(note)
  await button(dialog, final).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function screenshot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${shots}${name}`, animations: 'disabled' })
}

async function verifyDesktopLayout(page, viewport) {
  await page.setViewportSize(viewport)
  const geometry = await page.evaluate(() => {
    const bounds = selector => document.querySelector(selector).getBoundingClientRect()
    const summary = bounds('.summary')
    const assistance = bounds('[aria-labelledby="assistance-heading"]')
    const proposal = bounds('[aria-labelledby="proposal-heading"]')
    const modules = bounds('[aria-labelledby="capabilities-heading"]')
    const records = bounds('[aria-labelledby="records-heading"]')
    const width = document.documentElement.clientWidth
    return {
      left: summary.left, right: width - summary.right,
      topAligned: Math.abs(proposal.top - assistance.top) < 1 && Math.abs(modules.top - proposal.top) < 1,
      ordered: proposal.left > assistance.left && modules.left > proposal.left,
      recordsGap: records.top - Math.max(assistance.bottom, proposal.bottom),
      overflow: document.documentElement.scrollWidth > width,
    }
  })
  assert.deepEqual([geometry.left, geometry.right], [16, 16], `${viewport.width}px 工作区应贴合两侧边距`)
  assert.ok(geometry.topAligned && geometry.ordered, `${viewport.width}px 协助、草稿与服务信息应并列对齐`)
  assert.ok(Math.abs(geometry.recordsGap - 16) < 1, `${viewport.width}px 服务记录应紧跟审批工作区`)
  assert.equal(geometry.overflow, false)
}

await mkdir(shots, { recursive: true })
const edge = process.env.EDGE_PATH ? { executablePath: process.env.EDGE_PATH } : { channel: 'msedge' }
const browser = await chromium.launch({ ...edge, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const provider = await context.newPage()
  const customer = await context.newPage()
  const second = await context.newPage()
  const errors = []
  const otherOrigins = []
  for (const page of [provider, customer, second]) {
    page.setDefaultTimeout(6500)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => { if (new URL(request.url()).origin !== origin) otherOrigins.push(request.url()) })
  }

  await provider.goto(`${origin}/#/assistance?customer=${id}`)
  const customerLink = provider.getByRole('link', { name: '查看客户侧', exact: true }).first()
  assert.equal(await customerLink.getAttribute('href'), `customer.html?customer=${id}`)
  assert.equal(await customerLink.getAttribute('target'), '_blank')
  await customer.goto(href)
  await customer.getByRole('heading', { name: '我的服务' }).waitFor()
  await customer.getByText(new RegExp(customerName)).waitFor()
  assert.equal(await customer.getByRole('navigation').count(), 0)
  assert.equal(await customer.getByText('锦澄数据中心', { exact: true }).count(), 0)
  await second.goto(`${origin}/customer.html?customer=missing`)
  await second.getByRole('heading', { name: '找不到演示客户' }).waitFor()
  assert.equal(await second.getByText(customerName).count(), 0)
  await second.goto(`${origin}/customer.html`)
  await second.getByText(/链接缺少客户编号/).waitFor()

  const initial = 'AS-018'
  const initialCard = application(customer, initial)
  await resolve(customer, initialCard, '同意申请', '确认同意', '同意本次通知规则核对。')
  await initialCard.getByText('已同意', { exact: true }).waitFor()
  const approved = await shared(provider, 'getCustomerService', id)
  assert.equal(approved.requests.find(request => request.id === initial).status, 'approved')
  await enter(provider, initial)
  await initialCard.getByText('协助中', { exact: true }).waitFor()
  const original = approved.customer.policy
  const providerForm = provider.locator('#policy-form')
  await providerForm.getByRole('checkbox', { name: '严重', exact: true }).uncheck()
  await providerForm.getByRole('checkbox', { name: '邮件', exact: true }).uncheck()
  await providerForm.getByRole('checkbox', { name: '本机声音', exact: true }).check()
  await button(providerForm, '保存草稿').click()
  await provider.getByText('草稿已保存', { exact: true }).waitFor()
  const privateView = await shared(customer, 'getCustomerService', id)
  assert.equal(privateView.requests.find(request => request.id === initial).draft, undefined)
  assert.equal(privateView.audit.some(entry => entry.action === '保存通知策略草稿'), false)
  assert.equal(await proposal(customer, initial).count(), 0, '服务方未交回的草稿不应进入客户视图')
  await handoff(provider)
  const review = proposal(customer, initial)
  await review.getByText('待确认', { exact: true }).waitFor()
  await review.getByRole('columnheader', { name: '原值' }).waitFor()
  await review.getByRole('columnheader', { name: '新值' }).waitFor()
  assert.deepEqual((await shared(provider, 'getCustomerService', id)).customer.policy, original)
  await verifyDesktopLayout(customer, { width: 2136, height: 1033 })
  await screenshot(customer, 'provider-customer-review-2136x1033.png')
  await verifyDesktopLayout(customer, { width: 1366, height: 768 })
  await screenshot(customer, 'provider-customer-review-1366x768.png')
  await customer.setViewportSize({ width: 1440, height: 900 })
  await screenshot(customer, 'provider-customer-review.png')

  await resolve(customer, review, '退回草稿', '退回草稿', '请保留严重告警的站内提醒。')
  await review.getByText('已退回', { exact: true }).waitFor()
  const returned = await shared(provider, 'getCustomerService', id)
  assert.equal(returned.requests.find(request => request.id === initial).draftReply, '请保留严重告警的站内提醒。')
  assert.deepEqual(returned.customer.policy, original)
  await provider.getByText('请保留严重告警的站内提醒。', { exact: true }).waitFor()
  const secondDraft = { levels: [3, 2], channels: ['popup', 'sound'] }
  await providerForm.getByRole('checkbox', { name: '严重', exact: true }).check()
  await handoff(provider)
  await resolve(customer, review, '确认生效', '确认生效', '确认两级站内通知。')
  await review.getByText('已生效', { exact: true }).waitFor()
  const committed = await shared(provider, 'getCustomerService', id)
  assert.deepEqual(committed.customer.policy, secondDraft)
  assert.equal(committed.customer.policyVersion, approved.customer.policyVersion + 1)
  const audit = committed.audit.find(entry => entry.action === '客户确认通知策略')
  assert.equal(audit.role, 'customer')
  assert.deepEqual(audit.before, original)
  assert.deepEqual(audit.after, secondDraft)
  const auditRow = customer.locator('[data-record]').filter({ hasText: '客户确认通知策略' }).first()
  await auditRow.locator('summary').click()
  await auditRow.getByRole('table', { name: '配置前后对比' }).waitFor()
  await auditRow.scrollIntoViewIfNeeded()
  await screenshot(customer, 'provider-customer-audit.png')
  await resolve(customer, initialCard, '撤销授权', '确认撤销', '核对工作已完成。')
  assert.equal((await shared(provider, 'getCustomerService', id)).session, null)
  await initialCard.getByText('已撤销', { exact: true }).waitFor()
  await provider.getByRole('heading', { name: '协助未授权', exact: true }).waitFor()

  const separateReason = '另一客户的站点请求仅用于权限回归。'
  await ask(provider, otherId, `${otherId}-02`, separateReason)
  assert.equal(await customer.getByText(separateReason).count(), 0)

  const conflicted = await ask(provider, id, `${id}-01`, '核对东区临时接收范围。')
  await second.goto(href)
  const competingCard = application(second, conflicted)
  await button(competingCard, '同意申请').click()
  await customer.bringToFront()
  await resolve(customer, application(customer, conflicted), '拒绝申请', '确认拒绝', '由客户自行复查。')
  await second.bringToFront()
  const openDialog = second.getByRole('dialog')
  await button(openDialog, '确认同意').click()
  await openDialog.getByRole('alert').filter({ hasText: /另一端更新/ }).waitFor()
  assert.equal(await button(openDialog, '确认同意').isDisabled(), true)
  assert.equal((await shared(provider, 'getCustomerService', id)).requests.find(request => request.id === conflicted).status, 'rejected')
  await button(openDialog, '关闭').click()

  const expiring = await ask(provider, id, `${id}-03`, '核对研发楼临时协助到期。')
  await customer.bringToFront()
  await resolve(customer, application(customer, expiring), '同意申请', '确认同意')
  await enter(provider, expiring)
  await application(customer, expiring).getByText('协助中', { exact: true }).waitFor()
  await customer.clock.install()
  await customer.clock.fastForward(15 * 60_000 + 2000)
  await application(customer, expiring).getByText('已到期', { exact: true }).waitFor()
  assert.equal((await shared(provider, 'getCustomerService', id)).session, null)
  await provider.getByRole('heading', { name: '协助未授权', exact: true }).waitFor()

  await customer.setViewportSize({ width: 390, height: 844 })
  await customer.evaluate(() => window.scrollTo(0, 0))
  assert.equal(await customer.evaluate(() => document.documentElement.scrollWidth), 390)
  await screenshot(customer, 'provider-customer-mobile.png')
  assert.deepEqual(otherOrigins, [])
  assert.deepEqual(errors, [])
  console.log('通过 Edge 同源多标签客户协助、草稿、撤销、超时、冲突及客户隔离回归。')
} finally {
  await browser.close()
}
