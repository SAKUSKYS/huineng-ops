import { levels } from './fixtures.js'
import { setReplyTargets, ticketAssignees, ticketCustomers } from './state.js'
import { firstReplyTiming, matchesReply, REPLY_STATES, REPLY_TONES, shortDuration, summarizeReplies } from './ticket-sla.js'

const escapedCharacters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const text = value => String(value ?? '').replace(/[&<>"']/g, char => escapedCharacters[char])
const clock = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const time = value => clock.format(value)
const filters = { unanswered: '全部待首响', soon: '临期', overdue: '已超时', counted: '参与达标率', responded: '已首响',
  waiting: '尚未临期', met: '按期首响', missed: '超时后首响' }
const chip = (value, tone) => '<span class="chip ' + tone + '"><i></i>' + text(value) + '</span>'

function path(values = {}, page = 'sla') {
  const filled = Object.entries(values).filter(([, value]) => value)
  return '#/' + page + (filled.length ? '?' + new URLSearchParams(filled) : '')
}

function query(params) {
  return {
    customer: params.get('customer') || '', assignee: params.get('assignee') || '', reply: params.get('reply') || '',
    returnCustomer: params.get('returnCustomer') || '', demo: params.get('demo') === '1' ? '1' : '', sample: params.get('sample') || '',
  }
}

function options(items, selected, all) {
  return '<option value="">' + all + '</option>' + items.map(([id, value]) =>
    '<option value="' + text(id) + '"' + (id === selected ? ' selected' : '') + '>' + text(value) + '</option>').join('')
}

function examples(now) {
  return [
    ['SLA-01', '西区点表回读失败', '样例客户 · 北辰园区', 3, 48, null, '站控支持 · 宋帆'],
    ['SLA-02', '值班通知收件设置咨询', '样例客户 · 澄河产业园', 3, 25, null, '平台支持 · 郑岚'],
    ['SLA-03', '申请开通历史数据模块', '样例客户 · 澄河产业园', 1, 65, null, null],
    ['SLA-04', '查询晨间尖峰记录', '样例客户 · 北辰园区', 2, 146, 38, '站控支持 · 宋帆'],
    ['SLA-05', '浏览器入口提示失效', '样例客户 · 澄河产业园', 3, 92, 52, '平台支持 · 郑岚'],
    ['SLA-06', '咨询一次图权限', '样例客户 · 北辰园区', 1, 385, 57, '平台支持 · 郑岚'],
  ].map(([id, subject, name, priority, age, response, assignee]) => {
    const createdAt = now - age * 60_000
    return { id, subject, priority, customerName: name, customerId: name, assignee, createdAt,
      history: response === null ? [] : [{ role: 'provider', action: 'replied', time: createdAt + response * 60_000 }] }
  })
}

function source(state, demo, now) {
  if (demo) return examples(now)
  const customers = new Map(ticketCustomers(state).map(customer => [customer.id, customer.name]))
  return state.tickets.map(ticket => ({ ...ticket, customerName: customers.get(ticket.customerId) || ticket.customerId }))
}

function readings(state, values, now) {
  return source(state, values.demo, now)
    .filter(ticket => (!values.customer || values.customer === ticket.customerId) &&
      (!values.assignee || values.assignee === (ticket.assignee || 'unassigned')))
    .map(ticket => ({ ...ticket, timing: firstReplyTiming(ticket, now) }))
}

function metrics(rows, values) {
  const summary = summarizeReplies(rows.map(row => row.timing))
  const items = [
    ['待首响', summary.unanswered, '尚未收到人工回复', 'unanswered', 'blue'],
    ['临期', summary.soon, '接近本单目标', 'soon', 'amber'],
    ['已超时', summary.overdue, '已到期且未回复', 'overdue', 'red'],
    ['首响达标率', summary.rate === null ? '—' : (100 * summary.rate).toFixed(0) + '%',
      summary.met + ' / ' + summary.counted + ' 张纳入统计', 'counted', 'good'],
    ['平均首次响应', shortDuration(summary.average), summary.responded + ' 张已回复', 'responded', ''],
  ]
  return items.map(([label, value, caption, filter, tone]) => '<a class="ticket-metric ' + tone + '"' +
    (values.reply === filter ? ' aria-current="true"' : '') + ' href="' + text(path({ ...values, reply: values.reply === filter ? '' : filter, sample: '' })) +
    '"><span>' + label + '</span><strong>' + value + '</strong><small class="sla-kpi-caption">' + caption + '</small></a>').join('')
}

function queue(rows, values) {
  const selected = rows.filter(row => matchesReply(row.timing, values.reply)).sort((left, right) =>
    (left.timing.firstReplyAt !== null) - (right.timing.firstReplyAt !== null) || left.timing.dueAt - right.timing.dueAt)
  if (!selected.length) return '<div class="empty ticket-empty"><p>当前范围暂无首响记录。</p>' +
    (values.assignee || values.reply ? '<a class="button subtle" href="' + text(path({ ...values, assignee:'', reply:'' })) + '">重置筛选</a>' :
      values.demo ? '' : '<a class="button subtle" href="' + text(path({customer:values.customer}, 'tickets')) + '">查看服务工单</a>') + '</div>'
  return '<div class="results-caption"><strong>' + selected.length + '</strong> 张工单</div>' +
    '<div class="table-scroll" role="region" tabindex="0" aria-label="首响队列"><table><thead><tr><th scope="col">工单</th><th scope="col">客户</th>' +
    '<th scope="col">处理人</th><th scope="col">首响状态</th><th scope="col">目标截止</th><th scope="col">时效</th><th scope="col">操作</th>' +
    '</tr></thead><tbody>' + selected.map(ticket => {
      const { timing } = ticket
      const duration = timing.elapsed !== null ? shortDuration(timing.elapsed) + ' 首响' :
        (timing.remaining <= 0 ? '超时 ' : '剩余 ') + shortDuration(timing.remaining)
      const address = values.demo ? path({ ...values, sample: ticket.id }) : path({ id: ticket.id, from: 'sla', ...values, customer:ticket.customerId, scope:values.customer ? '' : 'all' }, 'ticket')
      return '<tr><td><strong>' + text(ticket.subject) + '</strong><small class="table-sub">' + text(ticket.id) + ' · ' +
        text(levels[ticket.priority]) + '</small></td><td>' + text(ticket.customerName) + '</td><td>' + text(ticket.assignee || '未分派') +
        '</td><td>' + chip(REPLY_STATES[timing.state], REPLY_TONES[timing.state]) + '</td><td>' + time(timing.dueAt) + '</td><td>' +
        duration + '</td><td><a class="text-link" href="' + text(address) + '">' + (values.demo ? '查看样例' : '打开工单') + '</a></td></tr>'
    }).join('') + '</tbody></table></div>'
}

function sampleCard(ticket) {
  if (!ticket) return ''
  return '<section class="panel sla-sample-detail"><header class="panel-head"><div><h2>' + text(ticket.subject) +
    '</h2><p>只读时效样例 · ' + text(ticket.id) + '</p></div></header><dl class="facts"><div><dt>模拟提交时间</dt><dd>' +
    time(ticket.createdAt) + '</dd></div><div><dt>模拟首响时间</dt><dd>' +
    (ticket.timing.firstReplyAt === null ? '尚未首响' : time(ticket.timing.firstReplyAt)) + '</dd></div><div><dt>目标截止</dt><dd>' +
    time(ticket.timing.dueAt) + '</dd></div></dl></section>'
}

export function createServiceSla({ getState, openDialog, notice }) {
  const bound = new WeakSet()
  function render(params) {
    const state = getState()
    const values = query(params)
    const now = Date.now()
    const rows = readings(state, values, now)
    const customers = values.demo ? [...new Set(examples(now).map(ticket => ticket.customerName))].map(name => [name, name]) :
      ticketCustomers(state).map(customer => [customer.id, customer.name + ' · ' + customer.id])
    if (values.customer && !customers.some(([id]) => id === values.customer)) customers.unshift([values.customer, '客户不可用 · ' + values.customer])
    return '<section class="service-page" data-sla-root data-sla-revision="' + state.revision + '"><header class="page-heading"><div><h1>服务时效</h1>' +
      '<p>首响使用 24×7 自然时间，自客户提单起计时。</p></div><div class="actions">' +
      '<a class="button subtle" href="' + text(path(values.demo ? {customer:values.returnCustomer} : { demo:'1', returnCustomer:values.customer })) + '">' + (values.demo ? '返回工单时效' : '查看时效样例') +
      '</a><button type="button" class="button primary" data-sla-goals>配置首响目标</button></div></header>' +
      (values.demo ? '<p class="sample-sla">模拟样例 · 用于演示首响、临期、超时和达标率计算。</p>' : '') +
      '<section class="ticket-metrics sla-metrics" aria-label="首响指标" data-sla-metrics>' + metrics(rows, values) + '</section>' +
      (values.demo && values.sample ? sampleCard(readings(state, { demo: '1' }, now).find(item => item.id === values.sample)) : '') +
      '<section class="panel"><div class="service-filters"><label class="inline-control">客户<select data-sla-filter="customer">' +
      options(customers, values.customer, '全部客户') + '</select></label><label class="inline-control">处理人<select data-sla-filter="assignee">' +
      options([['unassigned', '未分派'], ...ticketAssignees.map(name => [name, name])], values.assignee, '全部处理人') +
      '</select></label><label class="inline-control">首响状态<select data-sla-filter="reply">' +
      options(Object.entries(filters), values.reply, '全部状态') + '</select></label></div><div data-sla-queue>' + queue(rows, values) +
      '</div><p class="sla-note">人工回复和提交解决方案计入首响，接单和分派仅记录处理进展。达标率以已首响或已超时的工单为分母。</p></section></section>'
  }

  function goals(root) {
    const state = getState()
    const expectedRevision = Number(root.querySelector('[data-sla-root]').dataset.slaRevision)
    openDialog({
      title: '配置首响目标', subtitle: '全平台设置 · 对所有客户的新工单生效',
      content: '<form id="sla-target-form" class="sla-goals">' + [3, 2, 1].map(priority =>
        '<label><span>' + levels[priority] + '</span><input name="priority-' + priority + '" type="number" step="1" min="1" max="10080" required value="' +
        state.replyTargets[priority] + '"><span>分钟</span></label>').join('') +
        '</form><p>现有工单沿用提单时的首响目标。</p>', confirm: '保存首响目标',
      validate: () => document.querySelector('#sla-target-form').reportValidity(),
      action: async () => {
        const data = new FormData(document.querySelector('#sla-target-form'))
        await setReplyTargets(expectedRevision, Object.fromEntries([3, 2, 1].map(priority => [priority, Number(data.get('priority-' + priority))])))
        notice('首响目标已保存。')
      },
    })
  }

  function tick(root) {
    if (!root.querySelector('[data-sla-root]') || document.activeElement?.closest('[data-sla-queue], [data-sla-metrics]')) return
    const values = query(new URLSearchParams(location.hash.split('?')[1]))
    const rows = readings(getState(), values, Date.now())
    root.querySelector('[data-sla-metrics]').innerHTML = metrics(rows, values)
    root.querySelector('[data-sla-queue]').innerHTML = queue(rows, values)
  }

  function bind(root) {
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('click', event => { if (event.target.closest('[data-sla-goals]')) goals(root) })
    root.addEventListener('change', event => {
      const key = event.target.dataset.slaFilter
      if (!key) return
      const values = query(new URLSearchParams(location.hash.split('?')[1]))
      location.hash = path({ ...values, [key]: event.target.value, sample: '' })
    })
  }

  return { render, bind, tick }
}
