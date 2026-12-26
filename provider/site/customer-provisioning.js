import { modules } from './fixtures.js'
import { allocateSiteId, appendAudit, dateAfter, today } from './state.js'
import { authorizationPlanLabel, authorizedCustomers, canonicalModules } from './authorization-state.js'

const moduleIds = Object.keys(modules)
const baseModule = 'monitoring'
const textEscapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const text = value => String(value ?? '').replace(/[&<>"']/g, character => textEscapes[character])
const normalizeName = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN')
const moduleLabel = ids => ids.map(id => modules[id]?.name).filter(Boolean).join('、') || '—'
const fallback = value => value || '—'
const href = (page, values = {}) => '#/' + page + (Object.keys(values).length ? '?' + new URLSearchParams(values) : '')
const stationStatus = {
  online: ['在线', 'good'],
  offline: ['离线', 'amber'],
  pending: ['待接入', 'muted'],
}
const actions = (label, cancel) => '<footer class="form-foot">' + cancel +
  '<button type="submit" class="button primary">' + label + '</button></footer>'
const formError = '<p class="provision-error" role="alert" data-provision-error hidden></p>'
const outlinedLink = (page, args, label) => '<a class="button subtle" href="' + text(href(page, args)) + '">' + label + '</a>'
const pageHeader = (title, description, button = '') => '<header class="page-heading provision-heading"><div><h1>' + text(title) +
  '</h1><p>' + text(description) + '</p></div>' + button + '</header>'
const panelHeader = (title, description = '', button = '') => '<header class="panel-head"><div><h2>' + text(title) + '</h2>' +
  (description ? '<p>' + text(description) + '</p>' : '') + '</div>' + button + '</header>'
const field = (label, key, value, maximum, optional = false) => '<label class="stacked-control">' + label +
  '<input type="text" name="' + key + '" value="' + text(value) + '" maxlength="' + maximum + '"' +
  (optional ? '' : ' required') + ' autocomplete="off"></label>'
const serviceDateField = value => '<label class="stacked-control">服务有效期至<input name="until" type="date" min="' +
  today() + '" max="9999-12-31" value="' + text(value) + '" required></label>'
const facts = items => '<dl class="provision-facts">' + items.map(([label, value]) =>
  '<div><dt>' + text(label) + '</dt><dd>' + text(fallback(value)) + '</dd></div>').join('') + '</dl>'
const formOpen = (mode, revision, extras = '') => '<form class="panel provision-form" data-provision-form="' +
  mode + '" data-revision="' + revision + '"' + extras + '>'
const customerFields = customer => field('企业名称', 'name', customer.name, 64) + field('地区', 'city', customer.city, 40) +
  field('负责人（可选）', 'owner', customer.owner, 40, true)
const audit = (draft, customer, action, description, detail) =>
  appendAudit(draft, { kind: 'provisioning', customer, action, outcome: '模拟已记录', description, detail })
const equal = (prior, next) => JSON.stringify(prior) === JSON.stringify(next)

function nextCustomerId(clients) {
  const latest = clients.reduce((max, item) => {
    const match = /^HN-(\d+)$/.exec(item.id)
    return match ? Math.max(max, Number(match[1])) : max
  }, 2400)
  return 'HN-' + (latest + 1)
}

function packageLabel(plan, capabilities) {
  if (!plan) return '自定义授权'
  const adjusted = !equal(canonicalModules(capabilities), canonicalModules(plan.capabilities))
  return plan.name + (adjusted ? ' · 模块已调整' : '')
}

function moduleChoices(capabilities, title = '授权模块') {
  return '<fieldset class="provision-modules"><legend>' + text(title) + '</legend>' +
    moduleIds.map(id => '<label><input type="checkbox" name="capability" value="' + id + '"' +
      (capabilities.includes(id) || id === baseModule ? ' checked' : '') + (id === baseModule ? ' disabled' : '') +
      '><span><strong>' + text(modules[id].name) + (id === baseModule ? '<small class="provision-required">必含</small>' : '') +
      '</strong><small>' + text(modules[id].detail) + '</small></span></label>').join('') + '</fieldset>'
}

function packageCards(plans, selected) {
  return '<fieldset class="provision-packages"><legend>服务套餐</legend><div class="provision-package-options">' +
    plans.map(plan => '<label class="provision-package-option"><input type="radio" name="planId" value="' + text(plan.id) + '"' +
      (selected === plan.id ? ' checked' : '') + '><span><strong>' + text(plan.name) + '</strong><small>' +
      text(moduleLabel(plan.capabilities)) + '</small></span></label>').join('') +
    '<label class="provision-package-option"><input type="radio" name="planId" value=""><span><strong>自定义授权</strong>' +
    '<small>手工选择所需模块</small></span></label></div></fieldset>'
}

function diffRows(items) {
  return '<div class="table-scroll"><table class="diff"><thead><tr><th scope="col">项目</th><th scope="col">当前值</th>' +
    '<th scope="col">确认后</th></tr></thead><tbody>' + items.map(([label, prior, next]) => '<tr><th scope="row">' +
      text(label) + '</th><td>' + text(fallback(prior)) + '</td><td><strong>' + text(fallback(next)) +
      '</strong></td></tr>').join('') + '</tbody></table></div>'
}

function validation(message, fieldName) {
  const error = new Error(message)
  error.fieldName = fieldName
  return error
}

function inputText(data, key, label, max, optional = false) {
  const value = String(data.get(key) ?? '').trim().replace(/\s+/g, ' ')
  if (!value && !optional) throw validation('请输入' + label + '。', key)
  if (value.length > max || /\p{C}/u.test(value)) throw validation(label + '最多 ' + max + ' 字，且须为可显示字符。', key)
  return value
}

function profile(data) {
  return {
    name: inputText(data, 'name', '企业名称', 64),
    city: inputText(data, 'city', '地区', 40),
    owner: inputText(data, 'owner', '负责人', 40, true),
  }
}

function validateDate(data) {
  const until = String(data.get('until') || '')
  const parsed = new Date(until + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== until || until < today()) {
    throw validation('请选择今天或之后的有效日期。', 'until')
  }
  return until
}

function service(data, state) {
  const planId = String(data.get('planId') || '')
  const plan = state.plans.find(item => item.id === planId)
  if (!plan && planId) throw validation('请选择有效的服务套餐。', 'planId')
  return {
    planId: plan?.id ?? '', planName: plan?.name ?? '', planModules: plan?.capabilities ?? [],
    capabilities: canonicalModules(data.getAll('capability')), until: validateDate(data),
  }
}

function requireUniqueClient(state, name, currentId) {
  if (authorizedCustomers(state).some(item => item.id !== currentId && normalizeName(item.name) === normalizeName(name))) {
    throw validation('客户名称已存在，请在客户清单中查找或改用其他名称。', 'name')
  }
}

function requireUniqueSite(customer, name, currentId) {
  if (customer.sites.some(item => item.id !== currentId && normalizeName(item.name) === normalizeName(name))) {
    throw validation('该客户已有同名站点。', 'siteName')
  }
}

function stationRows(customer) {
  if (!customer.sites.length) return '<p class="provision-empty">还没有站点，添加后将显示为待接入。</p>'
  return '<div class="table-scroll" tabindex="0" role="region" aria-label="纳管站点表格"><table><thead><tr>' +
    '<th scope="col">站点 / 编号</th><th scope="col">地区</th><th scope="col">状态</th><th scope="col">最近同步</th>' +
    '<th scope="col">操作</th></tr></thead><tbody>' + customer.sites.map(site => {
      const [label, tone] = stationStatus[site.status] ?? stationStatus.pending
      return '<tr><td><strong>' + text(site.name) + '</strong><small class="table-sub">' + text(site.id) + '</small></td>' +
        '<td>' + text(site.city || customer.city) + '</td><td><span class="chip ' + tone + '"><i></i>' + label + '</span></td>' +
        '<td class="muted-text">' + text(site.status === 'pending' ? '—' : fallback(site.syncedAt)) + '</td><td>' +
        outlinedLink('sites', { customer: customer.id, site: site.id }, '编辑') + '</td></tr>'
    }).join('') + '</tbody></table></div>'
}

function newView(state) {
  const plan = state.plans[0]
  if (!plan) return pageHeader('新建演示客户', '先建立服务套餐模板，再继续开通。', outlinedLink('plans', {}, '查看套餐'))
  const until = dateAfter(plan.days)
  return '<div class="provision-area">' + pageHeader('新建演示客户', '仅在当前浏览器登记档案，不会部署客户站或创建登录账号。', outlinedLink('customers', {}, '返回客户清单')) +
    '<div class="provision-layout">' + formOpen('create', state.revision) +
    panelHeader('客户与首站') +
    '<div class="provision-body"><div class="provision-fields">' + customerFields({}) +
    field('首站名称', 'siteName', '', 64) + '</div>' + packageCards(state.plans, plan.id) +
    '<details class="provision-custom"><summary>调整套餐内的授权模块</summary>' + moduleChoices(plan.capabilities) + '</details>' +
    serviceDateField(until) + formError + '</div>' +
    actions('预览开通', outlinedLink('customers', {}, '取消')) + '</form><aside class="panel provision-aside">' +
    panelHeader('登记预览') + '<div class="provision-summary" data-provision-summary>' + facts([
      ['企业名称',''],['首站名称',''],
      ['服务套餐', plan.name], ['开通模块', moduleLabel(plan.capabilities)], ['有效期至', until], ['首站状态', '待接入'],
    ]) + '</div><p class="provision-note">确认后将生成唯一编号，可在演示档案中维护站点、管理授权或练习协助审批。</p>' +
    '</aside></div></div>'
}

function sitesView(state, params) {
  const local = authorizedCustomers(state).find(item => item.id === params.get('customer') && !state.clients.some(entry => entry.id === item.id))
  if (local) return pageHeader(local.name,'本机站点的账号和设备由对应客户站管理。',outlinedLink('customer',{id:local.id},'进入管理'))
  const customer = state.clients.find(item => item.id === params.get('customer'))
  if (!customer) return pageHeader('找不到客户平台', '从客户清单打开对应实例。', outlinedLink('customers', {}, '客户清单'))
  const edit = params.get('site')
  const site = customer.sites.find(item => item.id === edit)
  const editStation = edit === 'new' || Boolean(site)
  const customerAttribute = ' data-customer="' + text(customer.id) + '"'
  const back = outlinedLink('customer', { id: customer.id }, '返回客户详情')
  const stationEditor = editStation ? formOpen('site', state.revision, customerAttribute + (site ? ' data-site="' + text(site.id) + '"' : '')) +
    '<div class="provision-body"><h3>' + (site ? '编辑站点' : '新增站点') + '</h3><div class="provision-fields">' +
    field('站点名称', 'siteName', site?.name, 64) + field('站点地区（可选）', 'siteCity', site?.city, 40, true) +
    '</div><p class="provision-note">' + (site ? '站点编号及同步状态沿用现值。' : '新增站点以“待接入”登记。') +
    '</p>' + formError + '</div>' + actions(site ? '保存站点' : '新增站点', outlinedLink('sites', { customer: customer.id }, '取消')) + '</form>' : ''
  const stations = '<section class="panel provision-stations">' + panelHeader('纳管站点', customer.sites.length + ' 个站点',
    editStation ? '' : outlinedLink('sites', { customer: customer.id, site: 'new' }, '新增站点')) +
    stationEditor + stationRows(customer) + '</section>'
  return '<div class="provision-area">' + pageHeader(customer.name, customer.id + ' · 演示档案，仅保存在当前浏览器', back) +
    '<div class="provision-maintenance">' + stations + formOpen('profile', state.revision, customerAttribute) + panelHeader('平台资料') +
    '<div class="provision-body"><div class="provision-fields">' + customerFields(customer) + '</div>' + formError + '</div>' +
    actions('保存资料', '') + '</form>' +
    '<section class="panel">' + panelHeader('平台授权', authorizationPlanLabel(state, customer),
      outlinedLink('authorization', { customer: customer.id }, '管理授权')) + '</section></div></div>'
}

function plansView(state, params) {
  const id = params.get('plan')
  const current = state.plans.find(plan => plan.id === id)
  const editor = current ? formOpen('plan', state.revision, ' data-plan="' + text(current.id) + '"') +
    panelHeader('编辑套餐模板', current.name) + '<div class="provision-body"><div class="provision-fields">' +
    field('套餐名称', 'name', current.name, 32) + '<label class="stacked-control">默认服务天数' +
    '<input type="number" name="days" value="' + text(current.days) + '" min="1" max="7300" required></label>' +
    '</div>' + field('套餐用途', 'description', current.description, 120, true) + moduleChoices(current.capabilities, '模板包含模块') +
    '<p class="provision-note">已开通客户的模块和有效期保留。新开通或手工载入时使用更新后的模板。</p>' +
    formError + '</div>' + actions('预览模板变更', outlinedLink('authorization', { tab: 'plans' }, '取消')) + '</form>' : ''
  const plans = state.plans.map(plan => {
    const users = state.clients.filter(customer => customer.planId === plan.id).length
    return '<article class="panel provision-plan-card">' + panelHeader(plan.name, fallback(plan.description)) +
      '<div class="provision-body"><ul>' + canonicalModules(plan.capabilities).map(id => '<li><strong>' +
        text(modules[id].name) + '</strong><small>' + text(modules[id].detail) + '</small></li>').join('') +
      '</ul></div><footer class="form-foot"><span class="muted-text">' + text(plan.days) + ' 天 · ' +
      users + ' 家登记客户使用</span>' + outlinedLink('authorization', { tab: 'plans', plan: plan.id }, '编辑模板') + '</footer></article>'
  }).join('')
  return '<div class="provision-area">' + editor + '<div class="provision-plan-grid">' + plans + '</div></div>'
}

function showError(form, error) {
  const slot = form.querySelector('[data-provision-error]')
  slot.textContent = error instanceof Error ? error.message : '操作未完成，请稍后重试。'
  slot.hidden = false
  const field = error?.fieldName && form.elements.namedItem(error.fieldName)
  if (field instanceof HTMLElement) {
    field.setAttribute('aria-invalid', 'true')
    field.focus()
  }
}

function clearError(form) {
  form.querySelector('[data-provision-error]').hidden = true
  form.querySelectorAll('[aria-invalid]').forEach(control => control.removeAttribute('aria-invalid'))
}

function updateSummary(form, state) {
  const data = new FormData(form)
  const plan = state.plans.find(option => option.id === data.get('planId'))
  const modules = canonicalModules(data.getAll('capability'))
  form.closest('.provision-layout').querySelector('[data-provision-summary]').innerHTML = facts([
    ['企业名称',data.get('name')], ['首站名称',data.get('siteName')],
    ['服务套餐', packageLabel(plan, modules)], ['开通模块', moduleLabel(modules)],
    ['有效期至', data.get('until')], ['首站状态', '待接入'],
  ])
}

function loadModules(form, plan) {
  const chosen = canonicalModules(plan.capabilities)
  form.querySelectorAll('input[name="capability"]').forEach(input => { input.checked = chosen.includes(input.value) })
}

export function createProvisioning({ getState, commit, go, notice, openDialog }) {
  const roots = new WeakSet()

  function render(page, params) {
    const state = getState()
    if (page === 'provision') return newView(state)
    if (page === 'sites') return sitesView(state, params)
    if (page === 'plans') return plansView(state, params)
    return ''
  }

  function createPlatform(data, state, revision) {
    const info = profile(data)
    const firstStation = inputText(data, 'siteName', '首站名称', 64)
    const authorization = service(data, state)
    const plan = state.plans.find(item => item.id === authorization.planId)
    requireUniqueClient(state, info.name)
    openDialog({
      title: '确认开通演示客户', subtitle: info.name,
      content: facts([
        ['企业名称', info.name], ['地区', info.city], ['负责人', info.owner], ['首站名称', firstStation],
        ['首站状态', '待接入'], ['服务套餐', packageLabel(plan, authorization.capabilities)],
        ['开通模块', moduleLabel(authorization.capabilities)], ['有效期至', authorization.until],
      ]) + '<p class="provision-note">此操作只创建浏览器内的演示档案，不会部署系统。</p>',
      confirm: '确认开通',
      action: async () => {
        let customerId
        await commit(revision, draft => {
          requireUniqueClient(draft, info.name)
          const id = nextCustomerId(draft.clients)
          customerId = id
          draft.clients.push({
            id, ...info, ...authorization, authorizationStartsAt: today(), version: '', createdOn: today(),
            sites: [{ id: id + '-01', name: firstStation, city: '', status: 'pending', syncedAt: null }],
            policy: { levels: [3, 2], channels: ['popup'] }, policyVersion: 1,
          })
          audit(draft, id, '开通客户平台', '首站“' + firstStation + '”已登记，等待接入。', [
            ['服务套餐', '—', packageLabel(plan, authorization.capabilities)], ['开通模块', '—', moduleLabel(authorization.capabilities)],
            ['有效期至', '—', authorization.until],
          ])
        })
        go('customer', { id: customerId, scope:'demo' })
        notice('演示客户已登记。')
      },
    })
  }

  async function saveProfile(data, state, revision, customer) {
    const changes = profile(data)
    requireUniqueClient(state, changes.name, customer.id)
    const detail = [
      ['企业名称', customer.name, changes.name], ['地区', customer.city, changes.city], ['负责人', customer.owner, changes.owner],
    ].filter(row => !equal(row[1] ?? '', row[2]))
    if (!detail.length) return notice('平台资料没有变化。')
    await commit(revision, draft => {
      requireUniqueClient(draft, changes.name, customer.id)
      Object.assign(draft.clients.find(item => item.id === customer.id), changes)
      audit(draft, customer.id, '更新平台资料', '客户基本资料已更新。', detail)
    })
    go('sites', { customer: customer.id })
    notice('平台资料已保存。')
  }

  async function saveStation(form, data, revision, customer) {
    const previous = customer.sites.find(site => site.id === form.dataset.site)
    const name = inputText(data, 'siteName', '站点名称', 64)
    const city = inputText(data, 'siteCity', '站点地区', 40, true)
    requireUniqueSite(customer, name, previous?.id)
    if (previous && previous.name === name && (previous.city || '') === city) return notice('站点资料没有变化。')
    await commit(revision, draft => {
      const current = draft.clients.find(item => item.id === customer.id)
      requireUniqueSite(current, name, previous?.id)
      if (previous) {
        Object.assign(current.sites.find(site => site.id === previous.id), { name, city })
        audit(draft, customer.id, '更新站点资料', '站点编号 ' + previous.id + ' 保持不变。', [
          ['站点名称', previous.name, name], ['地区', previous.city || customer.city, city || customer.city],
        ])
      } else {
        const newId = allocateSiteId(current)
        current.sites.push({ id: newId, name, city, status: 'pending', syncedAt: null })
        audit(draft, customer.id, '纳管新增站点', name + ' · ' + newId + ' · 待接入。')
      }
    })
    go('sites', { customer: customer.id })
    notice(previous ? '站点资料已保存。' : '站点已添加，等待接入。')
  }

  function reviewPlan(form, data, state, revision) {
    const current = state.plans.find(plan => plan.id === form.dataset.plan)
    if (!current) throw validation('套餐模板已变更，请重新打开。')
    const next = {
      name: inputText(data, 'name', '套餐名称', 32),
      description: inputText(data, 'description', '套餐用途', 120, true),
      days: Number(data.get('days')),
      capabilities: canonicalModules(data.getAll('capability')),
    }
    if (!Number.isInteger(next.days) || next.days < 1 || next.days > 7300) {
      throw validation('默认有效期须为 1 至 7300 天。', 'days')
    }
    if (state.plans.some(plan => plan.id !== current.id && normalizeName(plan.name) === normalizeName(next.name))) {
      throw validation('已有同名的服务套餐。', 'name')
    }
    const detail = [
      ['套餐名称', current.name, next.name], ['套餐用途', current.description, next.description],
      ['默认有效期', current.days + ' 天', next.days + ' 天'],
      ['包含模块', moduleLabel(current.capabilities), moduleLabel(next.capabilities)],
    ].filter(row => !equal(row[1], row[2]))
    if (!detail.length) return notice('套餐模板没有变化。')
    openDialog({
      title: '确认更新套餐模板', subtitle: current.name,
      content: diffRows(detail) + '<p class="provision-note">现有客户的已开通模块和有效期仍按保存时的授权生效。</p>',
      confirm: '保存套餐模板',
      action: async () => {
        await commit(revision, draft => {
          Object.assign(draft.plans.find(plan => plan.id === current.id), next)
          audit(draft, null, '更新服务套餐模板', '只影响后续套餐载入。', detail)
        })
        go('authorization', { tab: 'plans' })
        notice('套餐模板已更新。')
      },
    })
  }

  async function submit(form) {
    if (form.dataset.saving === 'true') return
    clearError(form)
    const state = getState()
    const revision = Number(form.dataset.revision)
    if (revision !== state.revision) return showError(form, validation('演示数据已更新，请先载入最新内容。'))
    const mode = form.dataset.provisionForm
    const data = new FormData(form)
    const customer = state.clients.find(item => item.id === form.dataset.customer)
    if (!customer && ['profile', 'site'].includes(mode)) return showError(form, validation('客户平台已变更，请重新打开。'))
    form.dataset.saving = 'true'
    try {
      if (mode === 'create') createPlatform(data, state, revision)
      else if (mode === 'profile') await saveProfile(data, state, revision, customer)
      else if (mode === 'site') await saveStation(form, data, revision, customer)
      else if (mode === 'plan') reviewPlan(form, data, state, revision)
    } catch (error) {
      showError(form, error)
    } finally {
      delete form.dataset.saving
    }
  }

  function bind(root) {
    if (roots.has(root)) return
    roots.add(root)
    root.addEventListener('submit', event => {
      const form = event.target.closest('[data-provision-form]')
      if (!form) return
      event.preventDefault()
      event.stopPropagation()
      void submit(form)
    })
    root.addEventListener('input', event => {
      const form = event.target.closest('[data-provision-form]')
      if (form) {
        form.dataset.dirty = 'true'
        clearError(form)
        if (form.dataset.provisionForm === 'create') updateSummary(form,getState())
      }
    })
    root.addEventListener('change', event => {
      const form = event.target.closest('[data-provision-form]')
      if (!form) return
      form.dataset.dirty = 'true'
      const state = getState()
      if (form.dataset.provisionForm !== 'create') return
      if (event.target.name === 'planId') {
        const plan = state.plans.find(item => item.id === event.target.value)
        form.querySelector('.provision-custom').open = !plan
        if (plan) {
          loadModules(form, plan)
          if (!form.elements.until.dataset.edited) form.elements.until.value = dateAfter(plan.days)
        }
      }
      if (event.target.name === 'until') form.elements.until.dataset.edited = 'true'
      updateSummary(form, state)
    })
  }

  return { render, bind }
}
