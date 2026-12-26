import { modules } from './fixtures.js'
import { isLocalCustomer } from './state.js'
import { authorizationPlanLabel, authorizationStatuses, authorizationTerms, authorizedCustomers, canonicalModules,
  moduleIds, moduleNames, prepareAuthorization, quotaLabel, saveAuthorization } from './authorization-state.js'

const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const href = (page, parameters = {}) => {
  const query = new URLSearchParams(Object.entries(parameters).filter(([, value]) => value))
  return '#/' + page + (query.size ? '?' + query : '')
}
const link = (label, page, params, kind = 'button subtle') =>
  '<a class="' + kind + '" href="' + escape(href(page, params)) + '">' + label + '</a>'
const option = (value, label, selected) => '<option value="' + escape(value) + '"' +
  (value === selected ? ' selected' : '') + '>' + escape(label) + '</option>'
const statusChip = status => '<span class="chip ' + authorizationStatuses[status][1] + '"><i></i>' + authorizationStatuses[status][0] + '</span>'
const searchKey = value => value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN')
const scopeNote = '本机演示站的数据分析和电能质量随授权联动。告警运维和图形配置仅登记，原有功能照常使用。'
const row = (label, value) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>'

function resultTable(state, query, status) {
  const term = searchKey(query)
  const entries = authorizedCustomers(state).map(customer => ({ customer, terms: authorizationTerms(customer) }))
    .filter(({ customer, terms }) => (!status || terms.status === status) &&
      searchKey([customer.name, customer.id, customer.city, customer.owner, ...terms.modules.flatMap(id => [modules[id].name, modules[id].detail]),
        authorizationPlanLabel(state, customer)].join(' ')).includes(term))
  return '<p class="authorization-count" role="status">' + entries.length + ' 个客户平台</p>' +
    (entries.length ? '<table class="authorization-table" role="table" aria-label="客户授权"><thead role="rowgroup"><tr role="row">' +
      ['客户平台', '授权状态', '到期日期', '套餐与模块', '配额', '操作'].map(label =>
        '<th scope="col" role="columnheader">' + label + '</th>').join('') + '</tr></thead><tbody role="rowgroup">' +
      entries.map(({ customer, terms }) => '<tr role="row" data-authorization-customer="' + escape(customer.id) + '">' +
        '<th scope="row" role="rowheader"><strong>' + escape(customer.name) + '</strong><small>' + escape(customer.id) + '</small></th>' +
        '<td role="cell">' + statusChip(terms.status) + '</td><td role="cell"><span class="authorization-date-label">到期 </span><time datetime="' +
        escape(terms.endsAt) + '">' + escape(terms.endsAt) + '</time>' +
        (terms.startsAt ? '<small>生效 ' + escape(terms.startsAt) + '</small>' : '') + '</td>' +
        '<td role="cell"><strong>' + escape(authorizationPlanLabel(state, customer)) + '</strong><small>' + escape(moduleNames(terms.modules)) + '</small></td>' +
        '<td role="cell"><span>站点 ' + escape(quotaLabel(terms.quotas.sites)) + '</span><small>账号 ' + escape(quotaLabel(terms.quotas.users)) +
        '</small></td><td role="cell">' + link('管理授权', 'authorization', { customer: customer.id, q: query, status }) +
        '</td></tr>').join('') + '</tbody></table>' :
      '<p class="authorization-empty" role="status">没有匹配的客户平台。</p>')
}

function customerList(state, { query, status }) {
  return '<section class="panel"><div class="authorization-filters"><label class="stacked-control">搜索客户平台' +
    '<input type="search" id="authorization-search" value="' + escape(query) + '" placeholder="客户、平台编号或授权模块" maxlength="100"></label>' +
    '<label class="stacked-control">授权状态<select id="authorization-status">' + option('', '全部状态', status) +
    Object.entries(authorizationStatuses).map(([id, [name]]) => option(id, name, status)).join('') + '</select></label></div>' +
    '<div data-authorization-results>' + resultTable(state, query, status) + '</div></section>'
}

function quota(name, label, value) {
  return '<label class="stacked-control">' + label + '<input name="' + name + '" type="number" min="0" step="1" value="' +
    escape(value) + '" placeholder="未设上限"></label>'
}

function date(name, label, value, required = false) {
  return '<label class="stacked-control">' + label + '<input name="' + name + '" type="date" value="' +
    escape(value) + '"' + (required ? ' required' : '') + '></label>'
}

function customerEditor(state, customer, filters) {
  const current = authorizationTerms(customer)
  const local = isLocalCustomer(customer.id)
  const title = customer.name
  return '<div class="authorization-editor"><form class="panel" id="authorization-form" data-revision="' + state.revision +
    '" data-customer="' + escape(customer.id) + '"><header class="panel-head"><div><h2>编辑授权</h2><p>' + escape(title + ' · ' + customer.id) +
    '</p></div></header><div class="authorization-form-body"><div class="authorization-fields">' +
    '<label class="stacked-control">服务状态<select name="serviceStatus">' + option('active', '正常服务', customer.authorizationSuspended ? 'suspended' : 'active') +
    option('suspended', '暂停服务', customer.authorizationSuspended ? 'suspended' : 'active') + '</select></label>' +
    date('startsAt', '生效日期', current.startsAt, local) + date('until', '到期日期', current.endsAt, true) + '</div>' +
    '<div class="authorization-template"><label class="stacked-control">套餐模板<select name="planId">' +
    option('', '自定义授权', customer.planId ?? '') + state.plans.map(plan => option(plan.id, plan.name, customer.planId)).join('') +
    '</select></label><button type="button" class="button subtle" data-authorization-load>套用模板</button></div>' +
    '<fieldset class="option-group"><legend>授权模块</legend><div class="authorization-module-options">' +
    moduleIds.map(id => '<label class="choice"><input name="module" type="checkbox" value="' + id + '"' +
      (current.modules.includes(id) ? ' checked' : '') + (id === 'monitoring' ? ' disabled' : '') + '><span><strong>' +
      modules[id].name + '</strong><small>' + modules[id].detail + '</small></span>' +
      (id === 'monitoring' ? '<span class="helper">必含</span>' : local && ['operations', 'diagrams'].includes(id) ? '<span class="helper">登记</span>' : '') +
      '</label>').join('') + '</div></fieldset>' +
    (local ? '<p class="authorization-note">' + scopeNote + '</p>' : '') +
    '<div class="authorization-fields authorization-quotas">' + quota('siteQuota', '站点配额', current.quotas.sites) +
    quota('userQuota', '账号配额', current.quotas.users) + '</div>' +
    '<p class="authorization-note">配额留空表示未设上限。保存后记录到平台授权。</p>' +
    '<p class="authorization-error" role="alert" data-authorization-error hidden></p></div>' +
    '<footer class="form-foot">' + link('返回客户授权', 'authorization', { q: filters.query, status: filters.status }) +
    '<button type="submit" class="button primary">预览授权变更</button></footer></form>' +
    '<section class="panel authorization-current"><header class="panel-head"><div><h2>当前授权</h2></div>' + statusChip(current.status) +
    '</header><dl class="facts">' + row('套餐', escape(authorizationPlanLabel(state, customer))) +
    row('有效期', escape((current.startsAt ? current.startsAt + ' 至 ' : '截至 ') + current.endsAt)) +
    row('授权模块', escape(moduleNames(current.modules))) +
    row('纳管站点 / 配额', customer.sites.length + ' / ' + escape(quotaLabel(current.quotas.sites))) +
    row('账号配额', escape(quotaLabel(current.quotas.users))) + '</dl><div class="authorization-links">' +
    link('站点版本', 'releases', { customer: customer.id }) +
    link('查看授权记录', 'records', { customer: customer.id, kind: 'authorization' }) +
    (local ? '' : link('客户详情', 'customer', { id: customer.id })) + '</div></section></div>'
}

function compareChanges(changes) {
  return '<div class="table-scroll"><table class="diff authorization-diff"><thead><tr><th scope="col">项目</th>' +
    '<th scope="col">当前授权</th><th scope="col">保存后</th></tr></thead><tbody>' +
    changes.map(([label, before, after]) => '<tr><th scope="row">' + escape(label) + '</th><td>' + escape(before) +
      '</td><td><strong>' + escape(after) + '</strong></td></tr>').join('') + '</tbody></table></div>'
}

export function createAuthorization({ getState, notice, openDialog, renderPlans }) {
  const bound = new WeakSet()
  let filters

  function render(page, params) {
    const state = getState()
    const plans = page === 'plans' || params.get('tab') === 'plans'
    filters = { query: params.get('q') || '', status: Object.hasOwn(authorizationStatuses, params.get('status')) ? params.get('status') : '' }
    const customer = authorizedCustomers(state).find(item => item.id === params.get('customer'))
    const tabs = '<nav class="authorization-tabs" aria-label="授权管理">' +
      '<a href="#/authorization"' + (!plans ? ' aria-current="page"' : '') + '>客户授权</a>' +
      '<a href="#/authorization?tab=plans"' + (plans ? ' aria-current="page"' : '') + '>套餐模板</a></nav>'
    const records = link('全部授权记录', 'records', { kind: 'authorization' })
    return '<div class="authorization-page"><header class="page-heading"><div><h1>平台授权</h1>' +
      '<p>管理演示客户的服务期限、授权模块和配额。</p></div>' + records + '</header>' + tabs +
      (plans ? renderPlans(params) : customer ? customerEditor(state, customer, filters) : customerList(state, filters)) + '</div>'
  }

  function updateList(root) {
    root.querySelector('[data-authorization-results]').innerHTML = resultTable(getState(), filters.query, filters.status)
    history.replaceState(null, '', href('authorization', { q: filters.query, status: filters.status }))
  }

  function error(form, message) {
    const slot = form.querySelector('[data-authorization-error]')
    slot.textContent = message
    slot.hidden = !message
  }

  function review(form) {
    error(form, '')
    const revision = Number(form.dataset.revision)
    const state = getState()
    if (revision !== state.revision) return error(form, '演示数据已更新。请载入最新内容后重试。')
    const data = new FormData(form)
    const readQuota = name => data.get(name) === '' ? null : Number(data.get(name))
    const next = { planId: data.get('planId'), startsAt: data.get('startsAt'), until: data.get('until'),
      capabilities: data.getAll('module'), suspended: data.get('serviceStatus') === 'suspended',
      quotas: { sites: readQuota('siteQuota'), users: readQuota('userQuota') },
      refreshTemplate: form.dataset.loadedTemplate === data.get('planId') }
    try {
      const { customer, changes } = prepareAuthorization(state, form.dataset.customer, next)
      if (!changes.length) return notice('平台授权没有变化。')
      openDialog({
        title: '确认授权变更', subtitle: customer.name + ' · ' + customer.id,
        content: compareChanges(changes) + (isLocalCustomer(customer.id) ? '<p class="authorization-note">' + scopeNote + '</p>' : ''),
        confirm: '保存授权',
        action: async () => {
          await saveAuthorization({ customerId: customer.id, expectedRevision: revision, next })
          notice('平台授权已保存。')
        },
      })
    } catch (problem) { error(form, problem.message) }
  }

  function bind(root) {
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('input', event => {
      if (event.target.id !== 'authorization-search') return
      filters.query = event.target.value
      updateList(root)
    })
    root.addEventListener('change', event => {
      if (event.target.id === 'authorization-status') {
        filters.status = event.target.value
        updateList(root)
      }
      const form = event.target.closest('#authorization-form')
      if (form) {
        error(form, '')
        form.dataset.dirty = 'true'
      }
    })
    root.addEventListener('click', event => {
      const form = event.target.closest('[data-authorization-load]')?.form
      if (!form) return
      const plan = getState().plans.find(item => item.id === form.elements.planId.value)
      if (!plan) return error(form, '请选择一个套餐模板。')
      const chosen = canonicalModules(plan.capabilities)
      form.querySelectorAll('input[name="module"]').forEach(control => { control.checked = chosen.includes(control.value) })
      form.dataset.loadedTemplate = plan.id
      form.dataset.dirty = 'true'
      error(form, '')
      notice('已套用套餐模块，可继续调整后预览。')
    })
    root.addEventListener('submit', event => {
      if (event.target.id !== 'authorization-form') return
      event.preventDefault()
      review(event.target)
    })
  }

  return { render, bind }
}
