import { levels } from './fixtures.js'
import {
  LOCAL_TICKET_CUSTOMER, ROOM_CUSTOMER, isLocalCustomer, localCustomerForOrigin, createTicket, getCustomerTickets, readState, respondToTicket, subscribeProviderState, ticketStatuses, ticketTypes,
} from './state.js'
import { articleMarkup, articleResults, categoryOptions, matchingArticles, publishedArticles, suggestedArticles } from './reference-articles.js'
import { LOCAL_PARK_PRIMARY_SITE } from './inventory-defaults.js'

const params = new URLSearchParams(location.search)
const customerId = params.get('customer') || ''
const frame = params.get('embed') === '1'
const readOnly = params.get('readonly') === '1'
const hostOrigins = { has: origin => localCustomerForOrigin(origin) === customerId }
const mount = document.querySelector('#tickets')
const bar = document.querySelector('#ticket-bar')
const backToService = document.querySelector('#ticket-return')
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const historyLabels = {
  submitted: '提交工单', accepted: '受理工单', assigned: '分派处理', replied: '回复工单',
  resolved: '标记已处理', supplemented: '补充说明', closed: '确认解决并关闭', reopened: '退回继续处理',
}
const statusTones = { submitted: 'pending', processing: 'working', resolved: 'good', closed: 'closed' }
const replies = {
  supplement: { title: '补充说明', field: '补充内容', button: '提交补充', required: true, success: '补充说明已记录。' },
  close: { title: '确认解决', field: '关闭意见（可选）', button: '确认关闭工单', required: false, success: '工单已关闭。', note: '确认后结束本工单。' },
  reopen: { title: '退回处理', field: '退回原因', button: '确认退回', required: true, success: '工单已退回服务方继续处理。' },
}

let view = getCustomerTickets(customerId)
let creating = !readOnly && params.get('new') === '1'
let selectedId = params.get('ticket') || ''
let statusFilter = Object.hasOwn(ticketStatuses, params.get('status')) ? params.get('status') : ''
let siteFilter = view.customer?.sites.some(site => site.id === params.get('site')) ? params.get('site') : ''
let writing = false
let activeReply
let feedback
let help
let problem = ''
let sentReady = false
let reportedHeight = 0
let draft = {
  subject: '', type: Object.hasOwn(ticketTypes, params.get('type')) ? params.get('type') : '', priority: '', description: '',
  siteId: view.customer?.sites.length === 1 ? view.customer.sites[0].id :
    view.customer?.id === LOCAL_TICKET_CUSTOMER ? LOCAL_PARK_PRIMARY_SITE : '',
}

function text(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character])
}

function setTheme(theme) {
  document.documentElement.dataset.ticketTheme = theme === 'light' ? 'light' : 'dark'
}

function getHostOrigin() {
  if (hostOrigins.has(params.get('parentOrigin'))) return params.get('parentOrigin')
  try {
    const origin = new URL(document.referrer).origin
    if (hostOrigins.has(origin)) return origin
  } catch { /* The parent may omit referrer data. */ }
  return [18731,18741,18751,18761].map(port => 'http://127.0.0.1:' + port)
    .find(origin => hostOrigins.has(origin)) || 'http://127.0.0.1:18731'
}

function postToHost(type, values = {}) {
  if (frame && window.parent !== window) window.parent.postMessage({ type, ...values }, getHostOrigin())
}

function reportHeight() {
  const height = Math.ceil(document.body.getBoundingClientRect().height)
  if (height === reportedHeight) return
  reportedHeight = height
  postToHost('huineng:customer-ticket-height', { height })
}

function stamp(value) {
  if (!Number.isFinite(value)) return '—'
  return clock.format(value).replaceAll('/', '-')
}

function stationName(ticket) {
  return view.customer?.sites.find(site => site.id === ticket.siteId)?.name ?? '未找到该站点'
}

function options(values, selected, placeholder, required = true) {
  return '<option value=""' + (required ? ' disabled' : '') + (!selected ? ' selected' : '') + '>' + text(placeholder) + '</option>' +
    values.map(([value, label]) => '<option value="' + text(value) + '"' +
      (String(value) === selected ? ' selected' : '') + '>' + text(label) + '</option>').join('')
}

function feedbackMarkup() {
  if (!feedback) return ''
  return '<p class="ticket-feedback" role="status">' + text(feedback.message) +
    (feedback.ticketId ? ' <strong>' + text(feedback.ticketId) + '</strong>' : '') + '</p>'
}

function errorMarkup() {
  return problem ? '<p id="ticket-operation-error" class="ticket-error" role="alert" tabindex="-1">' + text(problem) + '</p>' : ''
}

function suggestedLinks() {
  const articles = publishedArticles(readState())
  const matches = suggestedArticles(articles, draft.subject, draft.type)
  const items = matches.length ? matches : articles.slice(0, 3)
  const trying = Boolean(draft.subject.trim() || draft.type)
  const note = !trying ? '' : !matches.length ? '暂未找到匹配文章，可搜索帮助或直接提交工单。' : ''
  return '<header class="panel-heading"><h2 id="ticket-suggestion-title">' + (matches.length ? '相关文章' : '常见问题') + '</h2>' +
    '<button type="button" class="reference-link" data-ticket-action="help">搜索帮助</button></header>' +
    (note ? '<p class="ticket-suggestion-note">' + note + '</p>' : '') + articleResults(items)
}

function updateSuggestions() {
  const region = mount.querySelector('[data-ticket-suggestions]')
  if (!region) return
  region.innerHTML = suggestedLinks()
}

function newForm() {
  const sites = view.customer.sites.map(site => [site.id, site.name])
  const typeOptions = Object.entries(ticketTypes)
  const priorities = Object.entries(levels)
  return '<div class="ticket-create-layout"><section class="panel ticket-create" aria-labelledby="create-ticket-title">' +
    '<header class="panel-heading"><h2 id="create-ticket-title" tabindex="-1">填写工单</h2></header>' +
    '<form id="create-ticket" class="ticket-form">'
    + '<label class="ticket-field"><span>标题</span><input name="subject" id="ticket-subject" maxlength="80" required autocomplete="off" value="' + text(draft.subject) + '"></label>'
    + '<div class="ticket-fields"><label class="ticket-field"><span>对应站点</span><select id="ticket-site" name="siteId" aria-label="对应站点" required>'
    + options(sites, draft.siteId, '请选择站点') + '</select></label><label class="ticket-field"><span>问题分类</span>'
    + '<select name="type" id="ticket-type" aria-label="问题分类" required>' + options(typeOptions, draft.type, '请选择分类') + '</select></label>'
    + '<label class="ticket-field"><span>紧急程度</span><select name="priority" id="ticket-priority" aria-label="紧急程度" required>'
    + options(priorities, draft.priority, '请选择等级') + '</select></label></div>'
    + '<label class="ticket-field"><span>问题描述</span><textarea id="ticket-description" name="description" maxlength="1000" rows="5" required '
    + 'placeholder="说明问题、出现时间，以及希望服务方协助的事项。">' + text(draft.description) + '</textarea>'
    + '<small>最多 1000 字，请勿填写真实账号、联系方式或密码。</small></label>'
    + errorMarkup() + '<footer class="controls">'
    + '<button class="button" type="button" data-ticket-action="list"' + (writing ? ' disabled' : '') + '>取消</button>'
    + '<button class="button primary" type="submit"' + (writing ? ' disabled' : '') + '>' + (writing ? '提交中…' : '提交工单') + '</button>'
    + '</footer></form></section>'
    + '<aside data-ticket-suggestions class="panel ticket-suggestion-panel" aria-labelledby="ticket-suggestion-title"></aside></div>'
}

function helpResults() {
  return articleResults(matchingArticles(publishedArticles(readState()), help.query, help.category))
}

function helpView() {
  const article = help.id && publishedArticles(readState()).find(item => item.id === help.id)
  const canCreate = !readOnly && view.customer.sites.length > 0
  return '<header class="service-heading ticket-heading"><div><h1 class="ticket-help-title" id="ticket-help-title" tabindex="-1">' +
    text(article?.title || '自助帮助') + '</h1><p class="service-subtitle">本机演示 · 无外发</p></div><div class="controls">' +
    (help.id ? '<button type="button" class="button" data-ticket-action="help-list">自助帮助目录</button>' : '') +
    '<button type="button" class="button" data-ticket-action="help-return">' + (creating ? '返回提单' : '返回工单') + '</button></div></header>' +
    '<section class="panel reference-help">' + (help.id ? '<div class="panel-body">' +
    (article ? articleMarkup(article) : '<p class="quiet">此文章当前无法查看，请返回目录。</p>') + '</div>'
      : '<div class="reference-filters"><label class="reference-field">搜索文章<input type="search" id="ticket-help-search" maxlength="100" ' +
        'placeholder="输入关键词" value="' + text(help.query) + '"></label><label class="reference-field">主题<select id="ticket-help-filter" aria-label="主题">' +
        categoryOptions(help.category) + '</select></label></div><div data-ticket-help-results>' + helpResults() + '</div>') +
    (canCreate ? '<footer class="controls panel-body"><button type="button" class="button primary" data-ticket-action="help-use"' +
      (article ? ' data-ticket-type="' + text(article.type) + '"' : '') + '>仍需帮助，继续提单</button></footer>' : '') + '</section>'
}

function statusBadge(status) {
  return '<span class="ticket-state" data-tone="' + (statusTones[status] ?? 'closed') + '">' + text(ticketStatuses[status] || '未知状态') + '</span>'
}

function priorityBadge(priority) {
  return '<span class="ticket-priority" data-priority="' + text(priority) + '">' + text(levels[priority] || '普通') + '</span>'
}

function ticketList() {
  const sites = view.customer.sites.map(site => [site.id, site.name])
  const items = view.tickets.filter(item => (!statusFilter || item.status === statusFilter) && (!siteFilter || item.siteId === siteFilter))
  return '<section class="panel ticket-list-panel" aria-labelledby="ticket-list-title"><header class="panel-heading"><h2 id="ticket-list-title" tabindex="-1">'
    + '我的工单</h2><span class="reference">' + items.length + ' 条</span></header>'
    + '<div class="ticket-filters"><label for="ticket-filter-status">状态</label><select id="ticket-filter-status">'
    + options(Object.entries(ticketStatuses), statusFilter, '全部状态', false) + '</select>'
    + '<label for="ticket-filter-site">站点</label><select id="ticket-filter-site">' + options(sites, siteFilter, '全部站点', false)
    + '</select></div>' + (items.length ? '<ul class="ticket-list">' + items.map(ticket =>
      '<li><button type="button" id="ticket-list-' + text(ticket.id) + '" class="ticket-entry" data-open-ticket="' + text(ticket.id) + '"' +
      (ticket.id === selectedId ? ' aria-current="true"' : '') + '><span class="ticket-entry-title"><strong>' + text(ticket.subject) + '</strong>' +
      statusBadge(ticket.status) + '</span><span class="ticket-entry-meta"><span>' + text(ticket.id) + ' · ' + text(stationName(ticket)) +
      '</span><time>' + text(stamp(ticket.updatedAt)) + '</time></span></button></li>').join('') + '</ul>'
      : '<p class="empty quiet">' + (view.tickets.length ? '没有符合当前筛选条件的工单。' : '当前没有服务工单。') + '</p>') + '</section>'
}

function canReply(ticket, action) {
  if (readOnly || !ticket || ticket.status === 'closed') return false
  return action === 'supplement' || (ticket.status === 'resolved' && ['close', 'reopen'].includes(action))
}

function responsePanel(ticket) {
  if (ticket.id === activeReply?.id && canReply(ticket, activeReply.action)) {
    const choice = replies[activeReply.action]
    return '<form class="ticket-form ticket-response" id="reply-ticket"><h3 id="ticket-response-title" tabindex="-1">' + choice.title + '</h3>'
      + (choice.note ? '<p class="body-note">' + choice.note + '</p>' : '')
      + '<label class="ticket-field"><span>' + choice.field + '</span><textarea id="ticket-reply-text" name="message" maxlength="500" rows="3"'
      + (choice.required ? ' required' : '') + '>' + text(activeReply.message) + '</textarea></label>'
      + errorMarkup() + '<footer class="controls"><button type="button" class="button" data-ticket-action="cancel-reply"'
      + (writing ? ' disabled' : '') + '>取消</button><button type="submit" class="button primary"'
      + (writing ? ' disabled' : '') + '>' + (writing ? '保存中…' : choice.button) + '</button></footer></form>'
  }
  if (!canReply(ticket, 'supplement')) return ''
  return '<footer class="ticket-detail-actions controls">'
    + '<button type="button" class="button" data-ticket-action="supplement">补充说明</button>'
    + (canReply(ticket, 'close') ? '<button type="button" class="button" data-ticket-action="reopen">退回处理</button>'
      + '<button type="button" class="button primary" data-ticket-action="close">确认解决</button>' : '') + '</footer>'
}

function info(key, value) {
  return '<div><dt>' + key + '</dt><dd>' + value + '</dd></div>'
}

function ticketDetails(ticket) {
  const chronology = ticket.history.map(item => '<li><div class="ticket-event-heading"><strong>' + text(historyLabels[item.action] || '处理记录') +
    '</strong><span>' + (item.role === 'provider' ? '服务方' : '客户') + '</span><time>' + text(stamp(item.time)) + '</time></div>' +
    (item.message && (item.action !== 'submitted' || item.message !== ticket.description) ? '<p>' + text(item.message) + '</p>' : '') + '</li>').join('')
  return '<section class="panel ticket-detail-panel" aria-labelledby="ticket-detail-title">'
    + '<header class="panel-heading"><div><h2 id="ticket-detail-title" tabindex="-1">' + text(ticket.subject) + '</h2>'
    + '<p class="reference">' + text(ticket.id) + '</p></div>' + statusBadge(ticket.status) + '</header>'
    + '<div class="ticket-detail-body"><dl class="facts">'
    + info('站点', text(stationName(ticket))) + info('分类', text(ticketTypes[ticket.type] || '其他'))
    + info('紧急程度', priorityBadge(ticket.priority)) + info('提交时间', text(stamp(ticket.createdAt)))
    + '</dl><div class="ticket-description"><h3>问题描述</h3><p>' + text(ticket.description) + '</p></div>'
    + '<div class="ticket-history"><h3>处理进度</h3><ol aria-label="工单时间线">' + chronology + '</ol></div></div>'
    + responsePanel(ticket) + '</section>'
}

function updateUrl() {
  const next = new URL(location.href)
  const values = { new: creating ? '1' : '', ticket: selectedId, status: statusFilter, site: siteFilter }
  for (const [key, value] of Object.entries(values)) {
    if (value) next.searchParams.set(key, value)
    else next.searchParams.delete(key)
  }
  history.replaceState(null, '', next)
}

function render(focusOn) {
  const active = document.activeElement
  const activeId = active?.id
  const selection = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement && active.type === 'text'
    ? [active.selectionStart, active.selectionEnd] : null
  const customer = view.customer
  const h1Class = frame ? 'ticket-embedded-title' : ''
  if (!customer) {
    backToService.hidden = true
    mount.innerHTML = '<header class="service-heading"><div><h1 class="' + h1Class +
      '">客户服务工单</h1><p class="service-subtitle">本机演示 · 无外发</p></div></header>'
      + '<p class="panel panel-body ticket-error" role="alert">此链接没有可访问的演示客户，请使用对应的客户服务入口。</p>'
    return
  }

  const ticket = !creating && view.tickets.find(item => item.id === selectedId)
  const noAccess = !creating && selectedId && !ticket
  if (!frame && !isLocalCustomer(customerId)) {
    backToService.href = 'customer.html?' + new URLSearchParams({ customer: customerId })
    backToService.hidden = false
  }
  const siteLabel = isLocalCustomer(customerId) ? customer.sites[0]?.name || customer.name : customer.name
  mount.innerHTML = help ? helpView() : '<header class="service-heading ticket-heading"><div><h1 class="' +
    h1Class + '">客户服务工单</h1><p class="service-subtitle">'
    + text(siteLabel) + ' · 本机演示 · 无外发' + (readOnly ? ' · 只读' : '') + '</p></div><div class="controls">'
    + '<button type="button" class="button" data-ticket-action="help">自助帮助</button>'
    + (creating || ticket || noAccess ? '<button type="button" class="button" data-ticket-action="list">返回工单列表</button>' : '')
    + (!creating && !readOnly && customer.sites.length ? '<button type="button" class="button primary" data-ticket-action="new">新建服务工单</button>' : '')
    + '</div></header>' + feedbackMarkup()
    + (noAccess ? '<p class="ticket-error" role="alert">找不到当前客户的这张工单。</p>' : '')
    + (creating ? newForm() : '<div class="ticket-layout"' + (ticket ? ' data-selected-ticket' : '') + '>'
      + ticketList() + (ticket ? ticketDetails(ticket) : '') + '</div>')
  if (creating && !help) updateSuggestions()
  const target = (focusOn || activeId) && document.getElementById(focusOn || activeId)
  if (target instanceof HTMLElement && mount.contains(target)) {
    target.focus({ preventScroll: !focusOn })
    if (!focusOn && selection && typeof target.setSelectionRange === 'function') target.setSelectionRange(...selection)
  }
  if (!sentReady) {
    sentReady = true
    postToHost('huineng:customer-ticket-ready')
  }
  reportHeight()
}

function beginReply(action) {
  const ticket = view.tickets.find(item => item.id === selectedId)
  if (!canReply(ticket, action)) return
  activeReply = { id: ticket.id, action, message: '' }
  problem = ''
  render('ticket-reply-text')
}

function switchView(action, id = '') {
  if (writing) return
  creating = action === 'new' && !readOnly
  selectedId = action === 'detail' ? id : ''
  activeReply = undefined
  feedback = undefined
  problem = ''
  help = undefined
  updateUrl()
  render(creating ? 'ticket-subject' : selectedId ? 'ticket-detail-title' : 'ticket-list-title')
}

mount.addEventListener('click', event => {
  const article = event.target.closest('[data-help-article]')
  if (article && !writing) {
    help = { query: help?.query || '', category: help?.category || '', id: article.dataset.helpArticle }
    return render('ticket-help-title')
  }
  const item = event.target.closest('[data-open-ticket]')
  if (item) return switchView('detail', item.dataset.openTicket)
  const button = event.target.closest('[data-ticket-action]')
  const action = button?.dataset.ticketAction
  if (!action || writing) return
  if (action === 'list' || action === 'new') switchView(action)
  else if (action === 'help' || action === 'help-list') {
    help = { query: help?.query || '', category: help?.category || '' }
    render('ticket-help-title')
  } else if (action === 'help-return') {
    help = undefined
    render(creating ? 'ticket-subject' : selectedId ? 'ticket-detail-title' : 'ticket-list-title')
  } else if (action === 'help-use' && !readOnly) {
    const type = button.dataset.ticketType
    if (Object.hasOwn(ticketTypes, type)) draft.type = type
    switchView('new')
  }
  else if (action === 'cancel-reply') {
    activeReply = undefined
    problem = ''
    render('ticket-detail-title')
  } else if (Object.hasOwn(replies, action)) beginReply(action)
})

mount.addEventListener('input', event => {
  const { target } = event
  if (target.form?.id === 'create-ticket' && Object.hasOwn(draft, target.name)) {
    draft[target.name] = target.value
    if (target.name === 'subject' || target.name === 'type') updateSuggestions()
  }
  if (target.id === 'ticket-reply-text' && activeReply) activeReply.message = target.value
  if (target.id === 'ticket-help-search' && help) {
    help.query = target.value
    mount.querySelector('[data-ticket-help-results]').innerHTML = helpResults()
  }
})
mount.addEventListener('change', event => {
  if (event.target.id === 'ticket-filter-status') statusFilter = event.target.value
  else if (event.target.id === 'ticket-filter-site') siteFilter = event.target.value
  else if (event.target.id === 'ticket-help-filter' && help) {
    help.category = event.target.value
    mount.querySelector('[data-ticket-help-results]').innerHTML = helpResults()
    return
  }
  else return
  updateUrl()
  render()
})

async function submit(form) {
  if (readOnly || writing || !view.customer) return
  const expectedRevision = view.revision
  const values = Object.fromEntries(new FormData(form))
  const action = form.id === 'create-ticket' ? 'create' : activeReply?.action
  const ticketId = activeReply?.id
  const ticket = view.tickets.find(item => item.id === ticketId)
  if (action !== 'create' && !canReply(ticket, action)) return
  writing = true
  problem = ''
  feedback = undefined
  render()
  try {
    if (action === 'create') {
      const next = await createTicket({ customerId, ...values, priority: Number(values.priority), expectedRevision })
      view = next
      selectedId = next.ticketId
      draft = { ...draft, siteId: values.siteId, subject: '', type: '', priority: '', description: '' }
      siteFilter = statusFilter = ''
      creating = false
      feedback = { message: '工单已提交，单号', ticketId: selectedId }
    } else {
      view = await respondToTicket({ customerId, id: ticketId, action, message: values.message, expectedRevision })
      activeReply = undefined
      feedback = { message: replies[action].success }
    }
    updateUrl()
  } catch (cause) {
    view = getCustomerTickets(customerId)
    problem = cause instanceof Error ? cause.message : '暂时无法保存，请重试。'
    if (action !== 'create' && !canReply(view.tickets.find(item => item.id === ticketId), action)) feedback = { message: problem }
  } finally {
    writing = false
    render(problem ? 'ticket-operation-error' : 'ticket-detail-title')
  }
}

mount.addEventListener('submit', event => {
  if (!['create-ticket', 'reply-ticket'].includes(event.target.id)) return
  event.preventDefault()
  void submit(event.target)
})

setTheme(params.get('theme'))
document.documentElement.dataset.ticketFrame = String(frame)
bar.hidden = frame
if (frame && window.parent !== window) {
  window.addEventListener('message', event => {
    if (!hostOrigins.has(event.origin) || event.source !== window.parent || event.data?.type !== 'huineng:customer-ticket-theme') return
    if (['dark', 'light'].includes(event.data.theme)) setTheme(event.data.theme)
  })
  new ResizeObserver(reportHeight).observe(document.body)
}

render()
subscribeProviderState(() => {
  view = getCustomerTickets(customerId)
  if (!writing) render()
})
