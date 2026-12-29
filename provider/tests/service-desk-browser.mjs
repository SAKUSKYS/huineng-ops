import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const origin = new URL(process.env.PROVIDER_URL || 'http://127.0.0.1:18732').origin
const browser = await chromium.launch({channel:'msedge', headless:true})
try {
  const context = await browser.newContext({viewport:{width:1366,height:820}})
  // All sample actions run in the fresh browser's demo store.
  await context.route('**/*', route => route.request().method() === 'GET' && route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const visit = route => page.goto(origin + '/#/' + route)
  const main = page.locator('#content')
  const action = name => main.getByRole('button',{name,exact:true}).click()
  const link = name => main.getByRole('link',{name,exact:true}).click()
  const confirm = name => page.getByRole('dialog').getByRole('button',{name,exact:true}).click()
  const width = async value => {
    await page.setViewportSize({width:value,height:820})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),value)
  }
  const shot = async name => {
    if (process.env.DESK_SHOTS) await page.screenshot({path:join(tmpdir(),'ess-desk-'+name+'.png')})
  }
  await visit('tickets?customer=HN-ESS')
  await main.getByText('打开客户侧提单页').waitFor()
  const ids = await page.evaluate(async () => {
    const { createTicket } = await import('/state.js')
    const ids = []
    for (const [customerId,siteId,priority,subject] of [['HN-ESS','ESS-01',1,'核对储能电池容量'],['HN-ESS','ESS-01',3,'储能柜温差读数异常'],['HN-PV','PV-01',2,'核对逆变器功率']]) {
      const row = await createTicket({customerId, siteId, subject, priority, description:'核对工单流转',type:'data'})
      ids.push(row.ticketId)
    }
    return ids
  })
  await main.locator('[data-ticket-status=todo]').click()
  await main.getByText(/按首响截止/).waitFor()
  assert.equal(await page.locator('[data-ticket-id]').count(),2)
  assert.equal(await page.locator('[data-ticket-id]').first().getAttribute('data-ticket-id'),ids[1])
  await shot('tickets')
  await page.locator('.ticket-advanced summary').click()
  for(const w of [320,390,768,1366]) { await width(w); if(w===390) await shot('mobile') }
  await main.locator('[data-ticket-id]').first().getByText('去处理').click()
  await action('接单')
  await confirm('确认接单')
  await action('回复')
  await page.locator('#ticket-dialog-form textarea').fill('已核对，等待复查。')
  await confirm('发送处理回复')
  await main.getByText('已核对，等待复查。',{exact:true}).waitFor()
  await link('查看服务记录')
  await main.getByText('服务方回复工单',{exact:true}).waitFor()
  await shot('records')
  await link('返回工单')
  await main.locator('[data-ticket-detail]').waitFor()
  await visit('ticket?id=' + ids[1] + '&customer=HN-PV')
  await main.getByText('找不到服务工单').waitFor()
  assert.equal(await main.locator('[data-ticket-detail]').count(),0)
  for(const id of ['HN-ESS','HN-PV','HN-ROOM','LOCAL-PARK']) {
    await visit('assistance-new?customer='+id)
    await main.getByText(/尚未接入协助审批/).waitFor()
    assert.equal(await page.locator('#assist-form').count(),0)
    assert.equal(await page.locator('#assistance-customer').inputValue(),id)
    await link('查看服务工单')
    await main.locator('[data-ticket-results]').waitFor()
    assert.equal(await main.locator('[data-ticket-filter=customer]').inputValue(),id)
  }
  await visit('sla?customer=HN-PV')
  await link('全部客户时效')
  await link('返回工单时效')
  await main.getByText('核对逆变器功率').waitFor()
  assert.equal(await main.locator('[data-sla-filter=customer]').inputValue(),'HN-PV')
  await visit('assistance')
  await main.locator('.assist-list').waitFor()
  await shot('assistance')
  await visit('records?customer=HN-ESS')
  await main.locator('.ticket-advanced summary').click()
  for(const w of [320,390,768,1366]) await width(w)
  await visit('customers')
  await main.locator('#customer-search').waitFor()
  const menu = page.locator('.nav-body')
  for (const w of [1366,390]) {
    await page.setViewportSize({width:w,height:420})
    if (w === 390) await page.locator('[data-action="menu"]').click()
    if (!await menu.locator('.nav-tools[open]').count()) await menu.locator('summary').click()
    const top = await menu.evaluate(node => {
      node.scrollTop = node.scrollHeight
      return node.scrollTop
    })
    assert.ok(top > 0)
    const waiting = () => menu.evaluate(node => Number(node.querySelector('.nav-count')?.textContent || 0))
    const count = await waiting()
    await page.evaluate(async width => {
      const { createTicket } = await import('/state.js')
      await createTicket({customerId:'HN-ESS',siteId:'ESS-01',priority:3,subject:'侧栏刷新 ' + width,description:'核对滚动位置',type:'data'})
    }, w)
    assert.equal(await waiting(),count + 1)
    assert.equal(await menu.evaluate(node => node.scrollTop),top, w + 'px 工单更新后保留菜单滚动位置')
  }
  assert.deepEqual(errors,[])
  console.log('Service queue, cross-customer isolation, workflow and layouts passed')
} finally { await browser.close() }
