import { levels } from './fixtures.js'
import { handleTicket, isLocalCustomer, ticketAssignees, ticketCustomers, ticketStatuses, ticketTypes } from './state.js'
import { firstReplyTiming, matchesReply, REPLY_STATES, REPLY_TONES, shortDuration } from './ticket-sla.js'

const statusTone = { submitted: 'amber', processing: 'blue', resolved: 'good', closed: 'muted' }
const priorityTone = { 1: 'blue', 2: 'amber', 3: 'red' }
const replyFilters = { unanswered: '全部待首响', ...REPLY_STATES, responded: '全部已首响', counted: '参与达标率' }
const steps = {
  submitted: '提交工单', accepted: '服务方接单', assigned: '分派处理人', replied: '服务方回复',
  resolved: '提交解决方案', supplemented: '客户补充', closed: '客户确认关闭', reopened: '客户退回继续',
}
const buttons = { accept: '接单', assign: '分派', reply: '回复', resolve: '提交解决方案' }
const formatting = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const textCharacters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const text = value => String(value ?? '').replace(/[&<>"']/g, char => textCharacters[char])
const time = value => formatting.format(value)
const chip = (value, tone = 'muted') => '<span class="chip ' + tone + '"><i></i>' + text(value) + '</span>'
const button = (label, action, style = '') => '<button type="button" class="button ' + style + '" data-ticket-action="' + action + '">' + label + '</button>'
const external = (customer, id, title, style = 'button subtle') =>
  '<a class="' + style + '" href="tickets.html?' + text(new URLSearchParams({ customer, ...(id ? { ticket: id } : {}) })) +
  '" target="_blank" rel="noopener">' + title + '</a>'
const heading = (title, description, action = '') => '<header class="page-heading"><div><h1>' + text(title) + '</h1><p>' +
  text(description) + '</p></div>' + action + '</header>'
const head = (title, description = '') => '<header class="panel-head"><div><h2>' + title + '</h2>' +
  (description ? '<p>' + text(description) + '</p>' : '') + '</div></header>'
const selectOptions = (items, chosen, empty) => (empty ? '<option value="">' + empty + '</option>' : '') +
  items.map(([key, value]) => '<option value="' + text(key) + '"' + (key === chosen ? ' selected' : '') + '>' + text(value) + '</option>').join('')

function path(page, values = {}) {
  const filters = new URLSearchParams(Object.entries(values).filter(([, value]) => value))
  return '#/' + page + (filters.size ? '?' + filters : '')
}

function listFilters(params) {
  const status = Object.hasOwn(ticketStatuses, params.get('status')) ? params.get('status') : ''
  return { queue: !status && params.get('queue') === 'todo' ? 'todo' : '', q: (params.get('q') || '').slice(0, 100), status,
    type: params.get('type') || '', customer: params.get('customer') || '', priority: params.get('priority') || '',
    assignee: params.get('assignee') || '', reply: params.get('reply') || '' }
}

function enriched(state) {
  const customers = new Map(ticketCustomers(state).map(customer => [customer.id, customer]))
  return state.tickets.map(ticket => {
    const customer = customers.get(ticket.customerId)
    const site = customer?.sites.find(site => site.id === ticket.siteId)
    return { ...ticket, customerName: customer?.name || ticket.customerId, siteName: site?.name || ticket.siteId }
  }).sort((left, right) => right.updatedAt - left.updatedAt || right.id.localeCompare(left.id))
}

function matchingTickets(state, filters) {
  const keyword = filters.q.trim().toLocaleLowerCase('zh-CN')
  const now = Date.now()
  return enriched(state).filter(ticket => (
    (!filters.type || ticket.type === filters.type) &&
    (!filters.customer || ticket.customerId === filters.customer) &&
    (!filters.priority || String(ticket.priority) === filters.priority) &&
    (!filters.assignee || filters.assignee === (ticket.assignee || 'unassigned')) &&
    matchesReply(firstReplyTiming(ticket, now), filters.reply) &&
    (!keyword || [ticket.id, ticket.subject, ticket.customerId, ticket.customerName, ticket.siteId, ticket.siteName, ticket.assignee].some(item =>
      item?.toLocaleLowerCase('zh-CN').includes(keyword)
    ))
  ))
}

const actionable = ticket => ['submitted', 'processing'].includes(ticket.status)
function queues(filters, matching) {
  const selected = filters.status || filters.queue
  return [['', '全部'], ['todo', '优先待办'], ...Object.entries(ticketStatuses)].map(([key, label]) => {
    const count = key === 'todo' ? matching.filter(actionable).length : key ? matching.filter(item => item.status === key).length : matching.length
    const next = { ...filters, status: key === 'todo' ? '' : key, queue: key === 'todo' ? 'todo' : '' }
    return '<a data-ticket-status="' + key + '"' + (key === selected ? ' aria-current="true"' : '') +
      ' href="' + text(path('tickets', next)) + '">' + label + '<strong>' + count + '</strong></a>'
  }).join('')
}

function ticketContext(state, id) {
  const customer = ticketCustomers(state).find(item => item.id === id)
  return (customer ? external(id, null, '查看客户侧工单') : '') +
    '<a class="button subtle" href="' + text(path('sla', { customer: id })) + '">首响时效</a>'
}

function results(state, filters, matching) {
  const now = Date.now()
  const tickets = matching.filter(ticket => (!filters.status || ticket.status === filters.status) &&
    (!filters.queue || actionable(ticket))).map(ticket => ({ ...ticket, timing: firstReplyTiming(ticket, now) }))
  if (filters.queue) tickets.sort((a, b) => {
    const due = item => item.timing.firstReplyAt == null ? item.timing.dueAt : Number.MAX_SAFE_INTEGER
    return due(a) - due(b) || b.priority - a.priority || b.updatedAt - a.updatedAt
  })
  const count = '<div class="results-caption" role="status"><strong>' + tickets.length + '</strong> 张工单' +
    (filters.queue ? ' · 待受理和处理中，按首响截止时间、优先级排序' : '') + '</div>'
  const customer = ticketCustomers(state).find(item => item.id === filters.customer)
  if (!tickets.length) {
    const filtered = Object.entries(filters).some(([key,value]) => key !== 'customer' && value)
    const reset = '<a class="button subtle" href="' + text(path('tickets',{customer:filters.customer})) + '">查看全部工单</a>'
    const next = filtered ? reset : customer?.sites.length ?
      '<a class="button primary" href="tickets.html?' + text(new URLSearchParams({customer:customer.id,new:'1'})) +
      '" target="_blank" rel="noopener">打开客户侧提单页</a>' : ''
    const reason = filters.customer && !customer ? '客户编号无效，请重新选择客户。' :
      filtered ? '没有符合筛选条件的工单。' : !customer ? '暂无服务工单。选择客户后可以打开对应的提单页。' :
      customer.sites.length ? customer.name + ' 暂无服务工单。' : '该客户尚未登记站点，请先维护站点。'
    return '<div class="empty ticket-empty"><p>' + text(reason) + '</p>' + next + '</div>'
  }
  return count + '<div class="table-scroll" role="region" tabindex="0" aria-label="服务工单清单">' +
    '<table class="ticket-summary-table"><thead><tr><th scope="col">工单 / 类型</th><th scope="col">客户 / 站点</th>' +
    '<th scope="col">优先级</th><th scope="col">状态</th><th scope="col">首响</th><th scope="col">处理人</th><th scope="col">更新</th><th scope="col">操作</th></tr></thead>' +
    '<tbody>' + tickets.map(ticket => {
      const href = text(path('ticket', { id: ticket.id, ...filters, customer: ticket.customerId, scope: filters.customer ? '' : 'all' }))
      const { timing } = ticket
      const deadline = timing.elapsed == null ? (timing.remaining <= 0 ? '超时 ' : '剩余 ') + shortDuration(timing.remaining) : shortDuration(timing.elapsed)
      return '<tr data-ticket-id="' + text(ticket.id) + '"><td><a class="table-name" href="' + href + '">' + text(ticket.subject) +
        '</a><small class="table-sub">' + text(ticket.id) + ' · ' + text(ticketTypes[ticket.type]) +
        '</small></td><td><strong>' + text(ticket.customerName) + '</strong><small class="table-sub">' + text(ticket.siteName === ticket.customerName ? ticket.siteId : ticket.siteName) +
        '</small></td><td>' + chip(levels[ticket.priority], priorityTone[ticket.priority]) +
        '</td><td>' + chip(ticketStatuses[ticket.status], statusTone[ticket.status]) + '</td><td>' +
        chip(REPLY_STATES[timing.state], REPLY_TONES[timing.state]) + '<small class="table-sub">' + text(deadline) +
        '</small></td><td>' + text(ticket.assignee || '未分派') + '</td><td class="muted-text">' + time(ticket.updatedAt) +
        '</td><td><a class="button small" href="' + href + '">' + (actionable(ticket) ? '去处理' : '查看') + '</a></td></tr>'
    }).join('') + '</tbody></table></div>'
}

function list(state, params) {
  const filters = listFilters(params)
  const matching = matchingTickets(state, filters)
  const customerChoices = ticketCustomers(state).sort((a,b) => Number(isLocalCustomer(b.id)) - Number(isLocalCustomer(a.id)))
    .map(customer => [customer.id, customer.name + ' · ' + customer.id])
  if (filters.customer && !customerChoices.some(([id]) => id === filters.customer)) customerChoices.unshift([filters.customer,'客户不可用 · ' + filters.customer])
  return '<section class="service-page ticket-page">' +
    heading('服务工单', '', '<div class="actions" data-ticket-customer>' + ticketContext(state,filters.customer) + '</div>') +
    '<section class="panel"><div class="service-filters"><label class="inline-control">客户<select data-ticket-filter="customer">' +
    selectOptions(customerChoices, filters.customer, '全部客户') + '</select></label>' +
    '<label class="search-control"><span class="sr-only">搜索服务工单</span><input type="search" maxlength="100" ' +
    'data-ticket-filter="q" value="' + text(filters.q) + '" placeholder="工单号、标题、客户或站点"></label>' +
    '<a class="text-link" href="#/tickets" title="清空所有条件并显示全部客户" data-ticket-clear' + (Object.values(filters).some(Boolean) ? '' : ' hidden') + '>清空筛选</a>' +
    '<input type="hidden" data-ticket-filter="queue" value="' + filters.queue + '">' +
    '<input type="hidden" data-ticket-filter="status" value="' + text(filters.status) + '">' +
    '<details class="ticket-advanced"' + (filters.type || filters.priority || filters.reply || filters.assignee ? ' open' : '') + '><summary>更多筛选</summary><div>' +
    '<label class="inline-control">类型<select data-ticket-filter="type">' + selectOptions(Object.entries(ticketTypes), filters.type, '全部类型') + '</select></label>' +
    '<label class="inline-control">优先级<select data-ticket-filter="priority">' +
    selectOptions([['3', levels[3]], ['2', levels[2]], ['1', levels[1]]], filters.priority, '全部级别') + '</select></label>' +
    '<label class="inline-control">首响<select data-ticket-filter="reply">' +
    selectOptions(Object.entries(replyFilters), filters.reply, '全部首响') +
    '</select></label><label class="inline-control">处理人<select data-ticket-filter="assignee">' +
    selectOptions([['unassigned', '未分派'], ...ticketAssignees.map(name => [name, name])], filters.assignee, '全部处理人') +
    '</select></label></div></details></div><nav class="service-queues" aria-label="按状态筛选工单" data-ticket-queues>' +
    queues(filters, matching) + '</nav><div data-ticket-results>' + results(state, filters, matching) + '</div></section></section>'
}

function timeline(ticket) {
  return '<ol class="ticket-timeline">' + ticket.history.map(item => '<li><div class="ticket-event-mark ' + item.role +
    '" aria-hidden="true"></div><div><div class="ticket-event-head"><strong>' + text(steps[item.action] || item.action) + '</strong>' +
    chip(item.role === 'customer' ? '客户方' : '服务方', item.role === 'customer' ? 'blue' : 'muted') +
    '<span>' + text(item.actor) + '</span><time datetime="' + new Date(item.time).toISOString() + '">' + time(item.time) + '</time></div>' +
    (item.message ? '<p>' + text(item.message) + '</p>' : '') + '</div></li>').join('') + '</ol>'
}

function manager(ticket) {
  if (ticket.status === 'submitted') return button('接单', 'accept', 'primary') + button('分派', 'assign', 'subtle')
  if (ticket.status === 'processing') return button('分派', 'assign', 'subtle') + button('回复', 'reply', 'subtle') +
    button('提交解决方案', 'resolve', 'primary')
  return '<p class="ticket-state-note">' + (ticket.status === 'resolved' ? '等待客户确认关闭或退回继续处理。' : '客户已确认，工单已关闭。') + '</p>'
}

function detail(state, params) {
  const ticket = enriched(state).find(item => item.id === params.get('id') && (!params.get('customer') || params.get('customer') === item.customerId))
  const fromSla = params.get('from') === 'sla'
  const backFilters = listFilters(params)
  if (params.get('scope') === 'all') backFilters.customer = ''
  const back = path(fromSla ? 'sla' : 'tickets', backFilters)
  const backLink = '<a class="back-link" href="' + text(back) + '">← 返回' + (fromSla ? '服务时效' : '服务工单') + '</a>'
  if (!ticket) return backLink + heading('找不到服务工单', '请从服务工单清单打开。')
  const log = path('records', { customer: ticket.customerId, kind: 'ticket', ticket: ticket.id })
  const timing = firstReplyTiming(ticket)
  return '<section class="service-page" data-ticket-detail="' + text(ticket.id) + '" data-ticket-revision="' + state.revision + '">' + backLink +
    heading(ticket.subject, ticket.id + ' · ' + ticket.customerName + ' · ' + ticket.siteName,
      external(ticket.customerId, ticket.id, '查看客户侧工单')) +
    '<div class="ticket-detail-grid"><section class="panel ticket-timeline-panel">' + head('处理时间线', ticketTypes[ticket.type]) +
    timeline(ticket) + '</section><aside class="panel ticket-summary">' + head('工单信息') +
    '<dl class="facts"><div><dt>当前状态</dt><dd>' + chip(ticketStatuses[ticket.status], statusTone[ticket.status]) +
    '</dd></div><div><dt>优先级</dt><dd>' + chip(levels[ticket.priority], priorityTone[ticket.priority]) +
    '</dd></div><div><dt>处理人</dt><dd>' + text(ticket.assignee || '未分派') + '</dd></div><div><dt>首响状态</dt><dd>' +
    chip(REPLY_STATES[timing.state], REPLY_TONES[timing.state]) + '</dd></div><div><dt>首响时效</dt><dd>' +
    (timing.elapsed === null ? '目标截止 ' + time(timing.dueAt) : shortDuration(timing.elapsed)) + '</dd></div><div><dt>最后更新</dt><dd>' +
    time(ticket.updatedAt) + '</dd></div></dl><div class="ticket-manager">' + manager(ticket) +
    '</div><div class="aside-action"><a class="text-link" href="' + text(log) + '">查看服务记录</a></div></aside></div></section>'
}

function actionContent(ticket, action) {
  if (action === 'accept') return '<p>确认受理后，工单转入处理中，客户可在客户服务页查看进展。</p>'
  if (action === 'assign') return '<form id="ticket-dialog-form"><label class="stacked-control">处理人<select name="assignee">' +
    selectOptions(ticketAssignees.map(person => [person, person]), ticket.assignee) + '</select></label></form>'
  const label = action === 'resolve' ? '解决方案' : '处理回复'
  return '<form id="ticket-dialog-form"><label class="stacked-control">' + label +
    '<textarea name="message" required maxlength="1000" rows="5"></textarea></label></form>' +
    (action === 'resolve' ? '<p>提交后由客户确认关闭或退回继续处理。</p>' : '')
}

export function createServiceWorkorders({ getState, openDialog, notice }) {
  const bound = new WeakSet()
  function openAction(root, selected) {
    const displayed = root.querySelector('[data-ticket-detail]')
    const ticket = getState().tickets.find(item => item.id === displayed?.dataset.ticketDetail)
    if (!ticket || !Object.hasOwn(buttons, selected)) return
    const dialogs = { accept: '确认接单', assign: '分派工单', reply: '发送处理回复', resolve: '交给客户确认' }
    const expectedRevision = Number(displayed.dataset.ticketRevision)
    openDialog({
      title: buttons[selected], subtitle: ticket.id + ' · ' + ticket.subject,
      content: actionContent(ticket, selected), confirm: dialogs[selected],
      validate: () => {
        const form = document.querySelector('#ticket-dialog-form')
        if (!form) return true
        const message = form.elements.message
        if (message) message.setCustomValidity(message.value.trim() ? '' : '请填写处理内容。')
        return form.reportValidity()
      },
      action: async () => {
        const form = document.querySelector('#ticket-dialog-form')
        await handleTicket({
          id: ticket.id, expectedRevision, action: selected,
          message: form?.elements.message?.value, assignee: form?.elements.assignee?.value,
        })
        notice(selected === 'resolve' ? '解决方案已交给客户确认。' : '处理进展已记录。')
      },
    })
  }

  function updateList(root) {
    const filters = Object.fromEntries([...root.querySelectorAll('[data-ticket-filter]')].map(input => [input.dataset.ticketFilter, input.value]))
    const before = new URLSearchParams(location.hash.split('?')[1]).get('customer') || ''
    history.replaceState(null, '', path('tickets', filters))
    if (before !== filters.customer) window.dispatchEvent(new CustomEvent('provider-scope', { detail: { customer: filters.customer } }))
    const state = getState()
    const matching = matchingTickets(state, filters)
    root.querySelector('[data-ticket-results]').innerHTML = results(state, filters, matching)
    if (before !== filters.customer) root.querySelector('[data-ticket-customer]').innerHTML = ticketContext(state,filters.customer)
    root.querySelector('[data-ticket-clear]').hidden = !Object.values(filters).some(Boolean)
    root.querySelector('[data-ticket-queues]').innerHTML = queues(filters, matching)
  }

  function bind(root) {
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('input', event => {
      if (event.target.matches('input[data-ticket-filter]')) updateList(root)
    })
    root.addEventListener('change', event => {
      if (event.target.matches('select[data-ticket-filter]')) updateList(root)
    })
    root.addEventListener('click', event => {
      const control = event.target.closest('[data-ticket-action]')
      if (control) openAction(root, control.dataset.ticketAction)
    })
  }

  return { bind, render: (page, params) => (page === 'tickets' ? list : detail)(getState(), params) }
}
