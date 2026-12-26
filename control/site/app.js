const main = document.querySelector('#main')
const profile = document.querySelector('#profile')
const dialog = document.querySelector('dialog')
const notice = document.querySelector('#notice')
let state
let page = '站点授权'
let filter = ''
let busy = false
let noticeTimer

// Render server-provided names, labels and audit details as text nodes only.
function el(tag, attributes, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attributes || {})) {
    if (value !== undefined) node.setAttribute(key, value)
  }
  node.append(...children.flat().filter(child => child != null))
  return node
}

function button(text, run, style = '') {
  const node = el('button', { type: 'button', class: style }, text)
  node.addEventListener('click', run)
  return node
}

const hint = text => el('p', null, text)
const actions = (...nodes) => el('div', { class: 'actions' }, ...nodes)
const label = (text, detail) => el('div', null, el('b', null, text), el('small', null, detail))
const status = (text, tone) => el('span', { class: 'state ' + tone }, text)
const enabled = active => active ? status('已启用', 'good') : status('已停用', 'off')
const tenantName = id => state.tenants.find(item => item.id === id)?.name || id
const modules = ids => ids.map(id => state.modules[id] || id).join('、')

function localTime(seconds) {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}

const time = seconds => localTime(seconds).replace('T', ' ')

function table(columns, rows, empty, style = '') {
  if (!rows.length) return el('div', { class: 'empty' }, empty)
  const headings = columns.map(text => el('th', { scope: 'col' }, text))
  return el('table', { class: style }, el('thead', null, el('tr', null, headings)),
    el('tbody', null, rows.map(row => el('tr', null, row.map((value, index) =>
      el('td', { 'data-label': columns[index] }, value))))))
}

function notify(message) {
  clearTimeout(noticeTimer)
  notice.textContent = message
  noticeTimer = setTimeout(() => { notice.textContent = '' }, 4000)
}

async function request(action, data) {
  const headers = {}
  if (data) {
    headers['Content-Type'] = 'application/json'
    if (state?.csrfToken) headers['X-CSRF-Token'] = state.csrfToken
  }
  let response, result
  try {
    response = await fetch('/api/control/' + action, {
      method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
      credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(12000),
    })
    result = await response.json()
  } catch {
    throw new Error(data ? '未收到操作结果，请刷新核对后再试。' : '无法连接控制中心，请检查服务并重试。')
  }
  if (!response.ok) {
    const error = new Error(result.error || '请求失败，请稍后再试。')
    error.status = response.status
    throw error
  }
  return result
}

function dismiss() {
  dialog.close()
  dialog.replaceChildren()
}

dialog.addEventListener('cancel', event => {
  event.preventDefault()
  if (!busy) dismiss()
})

// A second dialog keeps the editor intact when the operator cancels.
function confirmAction(title, detail, submit) {
  return new Promise(resolve => {
    const prompt = el('dialog', { 'aria-labelledby': 'confirm-title' })
    const cancel = button('取消', () => prompt.close())
    cancel.autofocus = true
    prompt.append(el('h2', { id: 'confirm-title' }, title), hint(detail),
      el('footer', null, cancel, button(submit, () => prompt.close('yes'), 'primary')))
    prompt.addEventListener('close', () => {
      prompt.remove()
      resolve(prompt.returnValue === 'yes')
    }, { once: true })
    document.body.append(prompt)
    prompt.showModal()
  })
}

async function perform(action, data, message) {
  if (busy) return
  busy = true
  const host = dialog.open ? dialog : main
  const error = host.querySelector('.error')
  error.replaceChildren()
  host.setAttribute('aria-busy', 'true')
  profile.inert = host.inert = true
  try {
    const result = await request(action, data)
    if (action === 'ticket') {
      // Only accept the local handoff format. The destination consumes and clears the fragment.
      const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/sso#code=([A-Za-z0-9_-]{43})$/.exec(result.url)
      if (!match || Number(match[1]) > 65535 || match[2] !== result.code) {
        throw new Error('站点登录地址无效，请联系管理员。')
      }
      window.location.assign(result.url)
      return
    }
    dismiss()
    if (state?.user?.id !== result.user?.id) {
      clearTimeout(noticeTimer)
      notice.textContent = ''
      page = '站点授权'
      filter = ''
    }
    state = result
    render()
    if (message) notify(message)
  } catch (failure) {
    if (!state) main.querySelector('p')?.remove()
    if (failure.status === 401 && state?.user) {
      dismiss()
      state = { initialized: true, user: null }
      render()
      main.querySelector('.error').textContent = '登录已失效，请重新登录。'
      return
    }
    error.textContent = failure.message
    if (!state || !failure.status || failure.status === 409 || failure.status === 403) {
      error.append(button(dialog.open ? '放弃编辑并刷新' : '刷新', refresh, 'link'))
    }
    error.scrollIntoView({ block: 'nearest' })
  } finally {
    host.removeAttribute('aria-busy')
    profile.inert = host.inert = false
    busy = false
  }
}

const refresh = () => perform('state')
const alertBox = () => el('div', { class: 'error', role: 'alert' })

function field(title, name, attributes = {}, note) {
  return el('label', null, title, el('input', { name, required: '', ...attributes }),
    note ? el('small', null, note) : null)
}

function check(title, name, value, checked, locked = false) {
  const box = el('input', { type: 'checkbox', name, value })
  box.checked = checked
  box.disabled = locked
  return el('label', { class: 'check' }, box, title)
}

const toggle = (text, active) => check(text, 'enabled', 'yes', active)
const displayName = value => field('显示名称', 'displayName', { value, maxlength: 80 })
const username = value => field('登录名', 'username', {
  value, readonly: value ? '' : undefined, maxlength: 40, autocapitalize: 'none', spellcheck: 'false',
})
const password = (title, name = 'password', optional = false, note) => field(title, name, {
  type: 'password', autocomplete: 'off', required: optional ? undefined : '',
}, note)

function newPassword(name, optional = false) {
  return [
    password(optional ? '重设密码' : '新密码', name, optional,
      (optional ? '留空保留原密码。' : '') + '密码须为 12 至 128 个可显示字符。'),
    password('确认密码', 'confirmPassword', optional),
  ]
}

function form(title, fields, submit, save, login = false) {
  const error = alertBox()
  const node = el('form', { method: 'post', autocomplete: 'off', class: login ? 'signin' : '' },
    el(login ? 'h1' : 'h2', { id: login ? 'loginTitle' : 'dialogTitle' }, title),
    fields, error, el('footer', null, login ? null : button('取消', dismiss),
      el('button', { type: 'submit', class: 'primary' }, submit)))
  node.addEventListener('submit', async event => {
    event.preventDefault()
    if (busy) return
    error.replaceChildren()
    const values = new FormData(node)
    if (values.has('confirmPassword') &&
        values.get('confirmPassword') !== values.get(values.has('newPassword') ? 'newPassword' : 'password')) {
      error.textContent = '两次输入的密码不一致。'
      node.elements.namedItem('confirmPassword').focus()
      return
    }
    await save(values)
  })
  if (login) return node
  dialog.replaceChildren(node)
  dialog.showModal()
}

function signIn() {
  const first = !state.initialized
  return form(first ? '初始化控制中心' : '登录控制中心', [
    first ? hint('创建首个管理员，用于管理租户、账号与站点授权。') : null,
    username(), first ? displayName() : null,
    ...(first ? newPassword('password') : [password('密码')]),
  ], first ? '创建管理员' : '登录', async values => {
    const data = { username: values.get('username').trim(), password: values.get('password') }
    if (first) {
      data.displayName = values.get('displayName').trim()
      if (!await confirmAction('创建首个管理员', '将使用登录名“' + data.username + '”管理此部署。', '确认创建')) return
    }
    await perform(first ? 'bootstrap' : 'login', data)
  }, true)
}

function changePassword() {
  form('修改密码', [password('当前密码'), ...newPassword('newPassword')], '修改密码', async values => {
    if (!await confirmAction('确认修改密码', '所有登录会话都将失效，请使用新密码重新登录。', '确认修改')) return
    await perform('password', { password: values.get('password'), newPassword: values.get('newPassword') },
      '密码已修改，请重新登录。')
  })
}

function editTenant(tenant) {
  form(tenant ? '编辑租户' : '新增租户', [
    field('租户编号', 'id', { value: tenant?.id, maxlength: 64, readonly: tenant ? '' : undefined },
      tenant ? '编号与部署清单绑定，不能修改。' : '使用英文字母、数字、短横线或下划线。'),
    field('租户名称', 'name', { value: tenant?.name, maxlength: 80 }),
    toggle('启用租户', tenant?.enabled ?? true),
  ], '保存租户', async values => {
    const data = { id: values.get('id').trim(), name: values.get('name').trim(), enabled: values.has('enabled') }
    if (tenant) data.revision = tenant.revision
    else data.create = true
    const detail = data.name + ' · ' + data.id + (data.enabled ? ' · 启用' : ' · 停用')
    const impact = tenant && tenant.enabled !== data.enabled ? '。该租户所有站点的授权版本将更新，已签发的访问凭证将失效。' : ''
    if (await confirmAction('保存租户', detail + impact, '确认保存')) await perform('tenant', data, '租户已保存。')
  })
}

function editUser(user) {
  const choices = state.tenants.map(t => check(t.name + ' · ' + t.id + (t.enabled ? '' : '（停用）'),
    'tenantIds', t.id, user?.tenantIds.includes(t.id) ?? false))
  form(user ? '编辑账号' : '新增账号', [
    username(user?.username), displayName(user?.displayName), ...newPassword('password', !!user),
    el('fieldset', null, el('legend', null, '可访问的租户'),
      choices.length ? el('div', { class: 'choices' }, choices) : hint('暂无租户，可稍后分配。')),
    toggle('启用账号', user?.enabled ?? true),
  ], '保存账号', async values => {
    const data = { displayName: values.get('displayName').trim(), enabled: values.has('enabled'),
      tenantIds: values.getAll('tenantIds') }
    if (user) Object.assign(data, { id: user.id, revision: user.revision })
    else data.username = values.get('username').trim()
    if (values.get('password')) data.password = values.get('password')
    const detail = (user?.username || data.username) + (data.enabled ? ' · 启用' : ' · 停用') + ' · ' +
      (data.tenantIds.join('、') || '未分配租户') + (user && data.password ? '。将重设密码' : '') +
      (user ? '。该账号的全部会话将失效。' : '')
    if (await confirmAction('保存统一账号', detail, '确认保存')) await perform('user', data, '账号已保存。')
  })
}

function editPolicy(site) {
  const identity = { instanceId: site.instanceId, version: site.version }
  const choices = Object.entries(state.modules).map(([id, text]) =>
    check(id === 'monitor' ? text + '（必选）' : text, 'modules', id, site.modules.includes(id), id === 'monitor'))
  const restore = button('恢复未托管', async () => {
    if (await confirmAction('恢复未托管', site.name + ' 将启用全部模块、清除期限，并撤销本站已签发的访问凭证。' +
      '操作会生成新版本，不会恢复历史配置。', '确认恢复')) {
      await perform('restore', identity, '已恢复未托管状态。')
    }
  }, 'link warn')
  form('编辑授权', [
    label(site.name, site.instanceId + ' · ' + tenantName(site.tenantId) + ' · v' + site.version),
    toggle('启用站点授权', site.instanceEnabled),
    el('fieldset', null, el('legend', null, '授权模块'), el('div', { class: 'choices' }, choices)),
    field('到期时间', 'expiresAt', { type: 'datetime-local', step: 1, required: undefined,
      value: localTime(site.expiresAt) }, '按当前设备时区填写，留空表示长期有效。'),
    site.instanceManaged ? actions(restore) : null,
  ], '发布授权', async values => {
    const until = values.get('expiresAt')
    const data = { ...identity, enabled: values.has('enabled'), modules: ['monitor', ...values.getAll('modules')],
      expiresAt: until ? new Date(until).getTime() / 1000 : null }
    if (until && (!Number.isInteger(data.expiresAt) || data.expiresAt * 1000 <= Date.now())) {
      dialog.querySelector('.error').textContent = '到期时间须晚于当前时间。'
      return
    }
    const summary = site.name + ' · v' + site.version + ' → v' + (site.version + 1) +
      (data.enabled ? ' · 启用' : ' · 停用并撤销本站访问凭证') + ' · ' +
      (until ? time(data.expiresAt) + ' 到期' : '长期有效') + '。授权模块为' + modules(data.modules) + '。'
    if (await confirmAction('发布站点授权', summary, '确认发布')) await perform('publish', data, '授权已发布，刷新可查看回执。')
  })
}

function tenantFilter() {
  const select = el('select', { 'aria-label': '筛选租户' },
    el('option', { value: '' }, '全部租户'),
    state.tenants.map(t => el('option', { value: t.id }, t.name + ' · ' + t.id)))
  select.value = filter
  select.addEventListener('change', () => {
    filter = select.value
    render()
  })
  return select
}

function policyStatus(site) {
  if (!state.tenants.find(t => t.id === site.tenantId)?.enabled) return status('租户停用', 'off')
  if (!site.enabled) return status('授权停用', 'off')
  if (!site.available) return status('已到期', 'warn')
  return site.managed ? status('已授权', 'good') : status('未托管', 'muted')
}

function sitesView(admin) {
  const sites = state.instances.filter(site => !filter || site.tenantId === filter)
  const rows = sites.map(site => {
    const cells = [
      label(site.name, site.instanceId + (admin ? ' · 端口 ' + site.port : '')),
      label(tenantName(site.tenantId), site.tenantId),
      el('div', null, policyStatus(site), el('small', null, site.expiresAt ? time(site.expiresAt) + ' 到期' : '长期')),
      el('div', { class: 'module-list' }, site.modules.map(id => el('span', null, state.modules[id] || id))),
    ]
    if (!admin) {
      const enter = button('进入站点', () => perform('ticket', { instanceId: site.instanceId }), 'primary')
      enter.disabled = !site.available
      return [...cells, enter]
    }
    const edit = button('编辑授权', () => editPolicy(site), 'link')
    edit.disabled = !state.tenants.find(t => t.id === site.tenantId)?.enabled
    const receipt = site.acknowledgedAt ? '已回执 ' + time(site.acknowledgedAt) : site.publishedAt ? '待回执' : '尚未发布'
    return [...cells, label('v' + site.version + (site.publishedAt ? ' · ' + time(site.publishedAt) : ''), receipt), edit]
  })
  return table(['站点', '租户', '授权状态', '模块', ...(admin ? ['版本与回执'] : []), '操作'], rows,
    admin ? '当前范围内没有部署站点。' : '暂无可访问的站点，请联系管理员分配租户。')
}

function tenantsView() {
  return table(['租户', '状态', '部署站点', '统一账号', '操作'], state.tenants.map(t => [
    label(t.name, t.id), enabled(t.enabled), String(state.instances.filter(s => s.tenantId === t.id).length),
    String(state.users.filter(u => u.tenantIds.includes(t.id)).length), button('编辑租户', () => editTenant(t), 'link'),
  ]), '暂无租户。')
}

function accountsView() {
  const users = state.users.filter(u => !filter || u.tenantIds.includes(filter))
  return table(['账号', '身份', '状态', '可访问的租户', '操作'], users.map(user => [
    label(user.displayName, user.username), user.administrator ? '管理员' : '统一账号', enabled(user.enabled),
    user.administrator ? '管理全部租户' : user.tenantIds.map(tenantName).join('、') || '未分配',
    user.administrator ? '—' : button('编辑账号', () => editUser(user), 'link'),
  ]), '当前范围内没有账号。')
}

function auditView() {
  return table(['时间', '操作人', '操作', '详情'], state.audit.map(entry =>
    [time(entry.stamp), entry.actor, entry.action, entry.detail]), '暂无操作记录。', 'audit')
}

async function logout() {
  if (await confirmAction('退出控制中心', '本次登录及关联的客户站会话将结束。', '确认退出')) {
    await perform('logout', {}, '已退出登录。')
  }
}

function render() {
  profile.replaceChildren()
  main.replaceChildren()
  const user = state.user
  if (!user) {
    main.append(signIn())
    return
  }
  const admin = user.administrator
  if (admin && Number.isInteger(state.providerPort) && state.providerPort > 0 && state.providerPort <= 65535) {
    profile.append(el('a', { href: 'http://127.0.0.1:' + state.providerPort + '/', target: '_blank',
      rel: 'noopener noreferrer' }, '服务方主平台'))
  }
  profile.append(el('span', { title: user.username }, user.displayName),
    button('修改密码', changePassword), button('退出登录', logout))
  const tools = actions()
  let title = '我的站点'
  let subtitle = '使用统一账号以只读方式进入已获授权的站点。'
  let content
  if (admin) {
    const tabs = ['站点授权', '租户管理', '统一账号', '审计记录'].map(name => {
      const tab = button(name, () => {
        page = name
        filter = ''
        render()
      })
      if (page === name) tab.setAttribute('aria-current', 'page')
      return tab
    })
    main.append(el('nav', { 'aria-label': '控制中心' }, tabs))
    title = page
    if (page === '租户管理') {
      subtitle = '共 ' + state.tenants.length + ' 个租户。站点归属由部署清单指定。'
      tools.append(button('新增租户', () => editTenant(), 'primary'))
      content = tenantsView()
    } else if (page === '统一账号') {
      subtitle = '统一账号按租户分配站点访问权限。'
      tools.append(tenantFilter(), button('新增账号', () => editUser(), 'primary'))
      content = accountsView()
    } else if (page === '审计记录') {
      subtitle = '按时间倒序显示最近 100 条操作，时间以当前设备时区为准。'
      content = auditView()
    } else {
      const pending = state.instances.filter(s => s.publishedAt && !s.acknowledgedAt).length
      subtitle = state.instances.length + ' 个部署站点 · ' + pending + ' 个待回执'
    }
  }
  if (!content) {
    tools.append(tenantFilter())
    content = sitesView(admin)
  }
  tools.prepend(button('刷新', refresh))
  main.append(el('div', { class: 'heading' }, el('div', null, el('h1', null, title), hint(subtitle)), tools),
    alertBox(), content)
}

main.append(alertBox())
refresh()
window.addEventListener('pageshow', event => {
  if (event.persisted) refresh()
})
window.addEventListener('pagehide', () => {
  for (const input of document.querySelectorAll('input[type="password"]')) input.value = ''
})
