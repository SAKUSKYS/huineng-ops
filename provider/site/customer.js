import { OPERATOR, channels, levels, modules } from './fixtures.js'
import { advanceExpiry, getCustomerService, respondToAssistance, respondToProposal, subscribeProviderState } from './state.js'
import { authorizationStatuses, authorizationTerms, quotaLabel } from './authorization-state.js'

const customerId = new URLSearchParams(location.search).get('customer') ?? ''
const main = document.querySelector('#content')
const identity = document.querySelector('#customer-identity')
const dialog = document.querySelector('#decision')
const form = document.querySelector('#decision-form')
const comment = document.querySelector('#comment')
const decide = document.querySelector('#decision-submit')
const error = document.querySelector('#decision-error')
const result = document.querySelector('#result')
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const requestStates = {
  pending: ['待处理', 'pending'], approved: ['已同意', 'good'], active: ['协助中', 'good'], ended: ['已结束', 'closed'],
  expired: ['已到期', 'closed'], rejected: ['已拒绝', 'error'], revoked: ['已撤销', 'error'], cancelled: ['已取消', 'closed'],
}
const proposalStates = {
  awaiting: ['待确认', 'pending'], approved: ['已生效', 'good'], rejected: ['已退回', 'error'],
  withdrawn: ['已撤回', 'closed'], stale: ['版本已变化', 'error'],
}
const auditRoles = { customer: '客户管理员', provider: '服务方', system: '系统' }
const decisions = {
  'approve-request': { title: '同意协助申请', button: '确认同意', decision: 'approve', success: '已同意协助申请。' },
  'reject-request': { title: '拒绝协助申请', button: '确认拒绝', decision: 'reject', success: '已拒绝协助申请。' },
  'revoke-request': { title: '撤销协助授权', button: '确认撤销', decision: 'revoke', success: '已撤销协助授权。' },
  'approve-proposal': { title: '确认配置生效', button: '确认生效', decision: 'approve', proposal: true, success: '演示配置已更新。' },
  'reject-proposal': { title: '退回配置草稿', button: '退回草稿', decision: 'reject', proposal: true, commentRequired: true, success: '已退回草稿。' },
}

let view
let opened
let busy = false
let resultTimer
let expiryTimer

function html(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
}

function stamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return dateTime.format(value).replaceAll('/', '-')
  return value || '—'
}

function siteFor(customer, request) {
  return customer.sites.find(site => site.id === request.siteId) ?? customer.sites[request.site]
}

function status(map, key) {
  const [label, tone] = map[key] ?? ['—', 'closed']
  return `<span class="status ${tone}">${label}</span>`
}

function formatPolicy(policy, keys, labels) {
  const selected = policy?.[keys] ?? []
  return selected.map(key => labels[key]).filter(Boolean).join('、') || '未选择'
}

function comparisonTable(rows) {
  return `<table class="comparison" aria-label="配置前后对比"><thead><tr><th scope="col">配置项</th><th scope="col">原值</th><th scope="col">新值</th></tr></thead><tbody>${rows.map(([label, oldValue, newValue]) =>
    `<tr><th scope="row">${html(label)}</th><td>${html(oldValue)}</td><td${oldValue === newValue ? '' : ' class="new"'}>${html(newValue)}</td></tr>`).join('')}</tbody></table>`
}

function comparison(before, after) {
  return comparisonTable([
    ['告警等级', formatPolicy(before, 'levels', levels), formatPolicy(after, 'levels', levels)],
    ['通知渠道', formatPolicy(before, 'channels', channels), formatPolicy(after, 'channels', channels)],
  ])
}

function showPanel(title, body, label, suffix = '') {
  return `<section class="panel ${suffix}" aria-labelledby="${label}"><header class="panel-heading"><h2 id="${label}">${title}</h2></header>${body}</section>`
}

function action(name, id, label, style = '') {
  return `<button type="button" class="button ${style}" data-decision="${name}" data-request="${html(id)}">${label}</button>`
}

function assistance(view) {
  const requests = view.requests.map(request => {
    const location = siteFor(view.customer, request)
    const choices = request.status === 'pending'
      ? action('reject-request', request.id, '拒绝申请') + action('approve-request', request.id, '同意申请', 'primary')
      : ['approved', 'active'].includes(request.status) ? action('revoke-request', request.id, '撤销授权', 'danger') : ''
    const expiry = view.session?.requestId === request.id ? view.session.endsAt : request.status === 'approved' ? request.approvedUntil : null
    const approvalDeadline = request.status === 'pending' ? request.approvalDeadline : null
    return `<article class="item" data-assistance="${html(request.id)}">
      <header class="item-header"><h3>${html(location?.name ?? '本站点')} <span class="reference">${html(request.id)}</span></h3>${status(requestStates, request.status)}</header>
      <p class="item-reason">${html(request.reason)}</p>
      <dl class="facts">
        <div><dt>申请人</dt><dd>${html(request.applicant ?? '服务方')}</dd></div>
        <div><dt>申请时间</dt><dd>${html(stamp(request.requested))}</dd></div>
        <div><dt>协助范围</dt><dd>${html(request.scope ?? '告警通知策略草稿')}</dd></div>
        <div><dt>协助时长</dt><dd>${html(request.duration ? `${request.duration} 分钟` : '—')}</dd></div>
        ${expiry || approvalDeadline ? `<div><dt>${expiry ? '授权到期' : '申请有效期'}</dt><dd>${html(stamp(expiry ?? approvalDeadline))}</dd></div>` : ''}
        ${request.reply ? `<div class="wide"><dt>处理意见</dt><dd>${html(request.reply)}</dd></div>` : ''}
      </dl>
      ${choices ? `<footer class="controls">${choices}</footer>` : ''}
    </article>`
  }).join('')
  return showPanel('协助申请', requests || '<p class="empty quiet">暂无本站点的协助申请。</p>', 'assistance-heading')
}

function proposals(view) {
  const pending = view.requests.filter(request => request.draft && proposalStates[request.draftStatus])
  const drafts = pending.map(request => {
    const location = siteFor(view.customer, request)
    const buttons = request.draftStatus === 'awaiting'
      ? action('reject-proposal', request.id, '退回草稿') + action('approve-proposal', request.id, '确认生效', 'primary') : ''
    return `<article class="item" data-proposal="${html(request.id)}">
      <header class="item-header"><h3>告警通知策略 <span class="reference">${html(request.id)}</span></h3>${status(proposalStates, request.draftStatus)}</header>
      <p class="quiet">${html(location?.name ?? '本站点')} · ${html(request.draftAuthor ?? OPERATOR)} 提交</p>
      ${comparison(request.basePolicy, request.draft)}
      ${request.draftReply ? `<p class="body-note">客户意见 · ${html(request.draftReply)}</p>` : ''}
      ${buttons ? `<footer class="controls">${buttons}</footer>` : ''}
    </article>`
  }).join('')
  return showPanel('配置草稿', drafts || '<p class="empty quiet">暂无服务方提交的草稿。</p>', 'proposal-heading')
}

function customerInfo(customer) {
  const authorization = authorizationTerms(customer)
  const capabilityList = authorization.modules.map(key => `<li><div class="station-info"><strong>${html(modules[key].name)}</strong><span class="quiet">${html(modules[key].detail)}</span></div></li>`).join('')
  const sites = customer.sites.map(site => `<li><div class="station-info"><strong>${html(site.name)}</strong>${site.syncedAt ? `<small class="quiet">最近同步 ${html(site.syncedAt)}</small>` : ''}</div><span class="station-status ${site.status === 'online' ? 'online' : site.status === 'offline' ? 'offline' : ''}">${site.status === 'online' ? '在线' : site.status === 'offline' ? '离线' : '待同步'}</span></li>`).join('')
  const terms = `<div class="panel-body"><dl class="facts">
    <div><dt>授权状态</dt><dd>${authorizationStatuses[authorization.status][0]}</dd></div>
    <div><dt>有效期</dt><dd>${html((authorization.startsAt ? authorization.startsAt + ' 至 ' : '截至 ') + authorization.endsAt)}</dd></div>
    <div><dt>站点配额</dt><dd>${html(quotaLabel(authorization.quotas.sites))}</dd></div>
    <div><dt>账号配额</dt><dd>${html(quotaLabel(authorization.quotas.users))}</dd></div>
    </dl></div>`
  return showPanel('平台授权', terms + `<ul class="service-list" aria-label="已配置模块">${capabilityList}</ul>`, 'capabilities-heading') +
    showPanel('本站点', sites ? `<ul class="service-list">${sites}</ul>` : '<p class="empty quiet">暂无站点。</p>', 'site-heading') +
    showPanel('生效中的告警通知策略', `<div class="panel-body"><dl class="facts"><div><dt>告警等级</dt><dd>${html(formatPolicy(customer.policy, 'levels', levels))}</dd></div><div><dt>通知渠道</dt><dd>${html(formatPolicy(customer.policy, 'channels', channels))}</dd></div></dl></div>`, 'current-policy-heading')
}

function records(view) {
  const events = view.audit.map(event => {
    const changes = Array.isArray(event.detail) ? event.detail.filter(row => Array.isArray(row) && row.length === 3) : []
    const diff = event.before && event.after ? comparison(event.before, event.after) : changes.length ? comparisonTable(changes) : ''
    return `<li><details data-record="${html(event.id)}"><summary>
    <time>${html(stamp(event.time))}</time><strong class="record-action">${html(event.action)}</strong>
    <span class="operator">${html(auditRoles[event.role] ?? '服务记录')} · ${html(event.actor ?? '—')}</span><span class="reference">${html(event.outcome)}</span>
    </summary><div class="record-detail">${event.description ? `<p class="quiet">${html(event.description)}</p>` : ''}${diff}</div></details></li>`
  }).join('')
  return showPanel('服务记录', events ? `<ul class="record-list" aria-label="本客户服务记录">${events}</ul>` : '<p class="empty quiet">暂无本站点的服务记录。</p>', 'records-heading', 'records-panel')
}

function render(next) {
  if (view?.revision === next.revision && view?.customer?.id === next.customer?.id) return
  const active = document.activeElement
  const activeRequest = active?.dataset.request
  const activeDecision = active?.dataset.decision
  const expanded = new Set([...main.querySelectorAll('details[open]')].map(element => element.dataset.record))
  view = next
  const customer = view.customer
  if (!customer) {
    identity.hidden = true
    identity.replaceChildren()
    main.innerHTML = `<header class="service-heading"><div><h1>找不到演示客户</h1><p class="service-subtitle">${customerId ? '此客户编号没有对应的演示服务。' : '链接缺少客户编号。'}请使用收到的完整链接访问。</p></div></header>`
    return
  }

  identity.innerHTML = `<strong>${html(customer.owner ?? customer.name)}</strong><small>客户管理员</small>`
  identity.hidden = false
  document.title = `${customer.name} · 我的服务 · 汇能智能`
  const ending = Date.parse(`${customer.until}T23:59:59+08:00`)
  const updated = Number.isFinite(ending) && ending < Date.now()
  const ticketHref = 'tickets.html?' + new URLSearchParams({ customer: customer.id })
  const helpHref = 'help.html?' + new URLSearchParams({ customer: customer.id })
  main.innerHTML = `<header class="service-heading"><div><h1>我的服务</h1><p class="service-subtitle">${html(customer.name)}${customer.city ? ` · ${html(customer.city)}` : ''}</p></div><div class="controls"><span class="reference">${html(customer.id)}</span><a class="button ticket-nav-button" href="${html(helpHref)}">自助帮助</a><a class="button primary ticket-nav-button" href="${html(ticketHref)}">客户服务工单</a></div></header>
    <dl class="summary" aria-label="平台服务概况"><div><dt>服务版本</dt><dd>V${html(customer.version)}</dd></div><div><dt>授权到期</dt><dd>${html(customer.until ?? '—')}${updated ? ' <small class="status closed">已到期</small>' : ''}</dd></div><div><dt>站点数</dt><dd>${customer.sites.length} 个</dd></div></dl>
    <div class="layout"><div class="column">${assistance(view)}${proposals(view)}</div><div class="column">${customerInfo(customer)}</div>${records(view)}</div>
    <p class="body-note footer-note">同意、撤销或确认配置仅更新此浏览器内的演示状态。</p>`

  for (const record of main.querySelectorAll('details[data-record]')) record.open = expanded.has(record.dataset.record)
  if (activeRequest && activeDecision && !dialog.open) {
    [...main.querySelectorAll('[data-decision]')].find(element => element.dataset.request === activeRequest && element.dataset.decision === activeDecision)?.focus({ preventScroll: true })
  }
}

function openDecision(key, id) {
  const choice = decisions[key]
  const request = view?.requests.find(entry => entry.id === id)
  if (!choice || !request) return
  opened = { choice, id, expectedRevision: view.revision }
  document.querySelector('#decision-title').textContent = choice.title
  const context = document.querySelector('#decision-content')
  const site = siteFor(view.customer, request)
  let details = ''
  if (choice.proposal) details = comparison(request.basePolicy, request.draft)
  else if (key === 'revoke-request') details = '<p>撤销后服务方将失去此次协助权限，尚未确认的草稿也会撤回。</p>'
  else details = `<p>${html(request.reason)}</p><p class="body-note">${html(request.scope ?? '告警通知策略草稿')}${request.duration ? ` · ${request.duration} 分钟` : ''}</p>`
  context.innerHTML = `<p class="quiet">${html(view.customer.name)} · ${html(site?.name ?? '本站点')} · ${html(id)}</p>${details}`
  comment.required = Boolean(choice.commentRequired)
  comment.placeholder = choice.commentRequired ? '说明需要服务方调整的内容' : '可选'
  form.reset()
  error.hidden = true
  decide.disabled = false
  decide.textContent = choice.button
  dialog.showModal()
}

function announce(message) {
  result.textContent = message
  result.hidden = false
  window.clearTimeout(resultTimer)
  resultTimer = window.setTimeout(() => { result.hidden = true }, 4000)
}

function refresh() {
  render(getCustomerService(customerId))
}

main.addEventListener('click', event => {
  const button = event.target.closest('button[data-decision]')
  if (button) openDecision(button.dataset.decision, button.dataset.request)
})
for (const selector of ['#decision-cancel', '#decision-close']) {
  document.querySelector(selector).addEventListener('click', () => { if (!busy) dialog.close() })
}
dialog.addEventListener('cancel', event => { if (busy) event.preventDefault() })
dialog.addEventListener('close', () => { opened = undefined })

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (!opened || busy) return
  const { choice, id, expectedRevision } = opened
  const note = comment.value.trim()
  if (choice.commentRequired && !note) {
    error.textContent = '请填写退回意见。'
    error.hidden = false
    return
  }
  busy = true
  decide.disabled = true
  error.hidden = true
  try {
    const respond = choice.proposal ? respondToProposal : respondToAssistance
    const next = await respond({ customerId, id, expectedRevision, decision: choice.decision, comment: note })
    dialog.close()
    render(next)
    announce(choice.success)
  } catch (cause) {
    error.textContent = cause instanceof Error ? cause.message : '操作未完成，请重新打开后再试。'
    error.hidden = false
    refresh()
    decide.disabled = view.revision !== expectedRevision
  } finally {
    busy = false
  }
})

function checkExpiry() {
  if (!view?.customer || document.hidden) return
  const now = Date.now()
  const due = value => typeof value === 'number' && value <= now
  if (due(view.session?.endsAt) || view.requests.some(request => request.status === 'pending' && due(request.approvalDeadline) ||
    ['approved', 'active'].includes(request.status) && due(request.approvedUntil))) {
    void advanceExpiry().then(refresh).catch(() => { /* Shared state is rechecked on the next tick. */ })
  }
}

refresh()
const unsubscribe = subscribeProviderState(refresh)
expiryTimer = window.setInterval(checkExpiry, 1000)
document.addEventListener('visibilitychange', checkExpiry)
window.addEventListener('pagehide', event => {
  if (event.persisted) return
  unsubscribe()
  window.clearInterval(expiryTimer)
  window.clearTimeout(resultTimer)
  document.removeEventListener('visibilitychange', checkExpiry)
})
