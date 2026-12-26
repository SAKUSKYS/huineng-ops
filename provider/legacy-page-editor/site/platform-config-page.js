import fullCatalog from './customer-page-catalog.json' with { type: 'json' }
import { authorizedCustomers } from './authorization-state.js'
import { ROOM_CUSTOMER, SOLAR_CUSTOMER, STORAGE_CUSTOMER, isLocalCustomer } from './state.js'
import { deploymentInstance, shanghaiInput, updateDeployment } from './platform-deployments.js'
import { platformConfigStore, subscribePlatformConfig, validatePlatformConfiguration } from './platform-config-state.js'
import { actionLabels, activeConfig, clockLabel, configurablePages, configEditor, configSummary, currentVersion, deploymentView, escape, href, option, preview } from './platform-config-view.js'

const sameConfig = (left, right) => left?.displayName === right?.displayName && left?.templateId === right?.templateId &&
  left?.routes.join(',') === right?.routes.join(',')
const folded = value => value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN')
// This static site is served independently of the customer projects. The
// browser suite checks the allowed route sets against the four manifests.
const sharedStationPages = [
  'twin', 'points', 'my-dashboard', 'screen', 'history', 'compare', 'data-query', 'alarms', 'automation',
  'workorders', 'inspections', 'inspection-records', 'defects', 'shift-handover', 'workload', 'sites', 'devices',
  'device-groups', 'asset-management', 'device-topology', 'spare-parts', 'product-models', 'model-library',
  'accounts', 'audit-records', 'platform-authorization',
]
function customerCatalog(id) {
  if (![ROOM_CUSTOMER, SOLAR_CUSTOMER, STORAGE_CUSTOMER].includes(id)) return fullCatalog
  const room = id === ROOM_CUSTOMER
  const solar = id === SOLAR_CUSTOMER
  const enabled = new Set(room ? fullCatalog.templates.find(item => item.id === 'distribution').routeIds :
    [...sharedStationPages, ...(solar ? ['solar-monitoring', 'solar-analysis'] : ['storage', 'storage-analysis'])])
  const kind = room ? 'distribution' : 'renewable'
  const displayName = room ? '1号配电房' : solar ? '光伏电站运营平台' : '储能电站运营平台'
  const home = room ? 'twin' : solar ? 'solar-monitoring' : 'storage'
  const templates = fullCatalog.templates.filter(item => [kind, 'complete'].includes(item.id)).map(item => {
    if (!item.routeIds || room) return item
    return { ...item, name: solar ? '光伏常用菜单' : '储能常用菜单',
      routeIds: [home, ...item.routeIds.filter(id => enabled.has(id) && id !== home)] }
  })
  const pages = fullCatalog.pages.filter(page => enabled.has(page.id)).map(page => {
    if (page.id === home) return { ...page, group: 'home' }
    return page.group === 'home' ? { ...page, group: 'monitor' } : page
  })
  return { ...fullCatalog, displayName, pages, templates }
}

export function platformAuditRecords(state) {
  return authorizedCustomers(state).flatMap(customer => {
    try {
      return platformConfigStore.get(customer.id).audit.map(item => ({
        id: 'PC-' + customer.id + '-' + item.revision, customer: customer.id, action: actionLabels[item.action] || item.action,
        outcome: item.action === 'save-draft' ? '草稿已保存' : '已记录',
        description: item.version ? '配置版本 V' + item.version : '草稿修订 ' + item.revision,
        time: clockLabel(item.at).replaceAll('/', '-'), actor: item.actor, role: 'provider', kind: 'platform-config',
      }))
    } catch { return [] }
  })
}

export function createPlatformConfiguration({ getState, notice, openDialog, redraw }) {
  const bound = new WeakSet()
  const edits = new Map()
  let view
  let catalog, menuPages
  let working = false
  const selections = new Map()
  const contextualDialog = (title, content, confirm, action, validate) => openDialog({
    title, subtitle: view.customer.name + ' · ' + view.customer.id,
    content, confirm, action, validate,
  })

  subscribePlatformConfig(() => { if (!working) redraw() })

  function render(params) {
    const state = getState()
    const customers = authorizedCustomers(state)
    const id = params.get('customer') || ''
    catalog = customerCatalog(id)
    menuPages = configurablePages(catalog)
    const customer = customers.find(item => item.id === id)
    const tab = params.get('tab') === 'deployments' ? 'deployments' : 'configuration'
    const records = new Map()
    let storageMessage = ''
    for (const item of customers) {
      try { records.set(item.id, platformConfigStore.get(item.id)) }
      catch (error) { storageMessage = error.message }
    }
    const record = records.get(id)
    let editor = edits.get(id)
    if (record && (!editor || (!editor.dirty && editor.revision !== record.revision))) {
      editor = { configuration: structuredClone(record.draft?.configuration || activeConfig(catalog, record.head)),
        revision: record.revision, dirty: false, search: editor?.search || '' }
      edits.set(id, editor)
    }
    const copySources = customers.filter(item => item.id !== id && records.get(item.id)?.head?.configuration)
      .map(item => ({ ...item, head: records.get(item.id).head }))
    if (!selections.has(id)) selections.set(id, { panel: 'edit', group: 'monitor' })
    view = { customer, record, editor, copySources, tab, selected: selections.get(id) }
    const heading = '<header class="page-heading"><h1>平台配置</h1><nav class="platform-tabs" aria-label="平台配置视图">' +
      '<a href="' + escape(href(id)) + '"' + (tab === 'configuration' ? ' aria-current="page"' : '') + '>平台配置</a>' +
      '<a href="' + escape(href(id, 'deployments')) + '"' + (tab === 'deployments' ? ' aria-current="page"' : '') + '>版本与部署</a></nav></header>'
    const scope = '<div class="platform-toolbar"><label>选择客户<select id="platform-customer" aria-label="客户平台" data-native-select>' +
      (customer ? '' : option('', '选择客户', '')) + customers.map(item =>
        option(item.id, item.name + ' · ' + item.id, customer?.id)).join('') + '</select></label>' +
      (customer ? '<div class="platform-header-status"><span>' + (isLocalCustomer(id) ? '本机客户侧联动' : '演示配置登记') +
      '</span><span>生效版本 <strong>' + (record ? currentVersion(record.head) : '—') + '</strong></span></div>' : '') + '</div>'
    if (!id) {
      const list = local => customers.filter(c => isLocalCustomer(c.id) === local).map(c => {
        const record = records.get(c.id)
        return '<a href="' + escape(href(c.id,tab)) + '"><span><b>' + escape(c.name) +
          '</b><small>' + escape(c.id) + '</small></span><span>' +
          (record ? currentVersion(record.head) + (record.draft ? ' · 有草稿' : '') : '不可用') +
          '</span><strong>' + (tab === 'deployments' ? '查看部署' : '配置菜单') + ' ›</strong></a>'
      }).join('')
      return '<div class="platform-config" data-platform-config>' + heading + scope +
        '<section class="panel platform-select-list"><header class="panel-head"><h2>本机站点</h2></header>' + list(true) +
        '</section><details class="panel platform-select-list"><summary>演示档案</summary>' + list(false) + '</details></div>'
    }
    const conflict = editor?.dirty && editor.revision !== record?.revision
    const warning = conflict ? '<div class="sync-warning"><span>另一窗口已更新配置。请核对差异后继续。</span>' +
      '<button type="button" class="button subtle" data-platform-rebase>采用最新基线</button>' +
      '<button type="button" class="button subtle" data-platform-reload>载入已保存</button></div>' : ''
    return '<div class="platform-config" data-platform-config>' + heading + scope + (!customer ? '<section class="panel platform-unavailable">找不到指定的客户平台，请重新选择。</section>' :
        tab === 'deployments' ? deploymentView(state, customer, customers, records) : !record ?
          '<section class="panel platform-unavailable" role="alert">' + escape(storageMessage || '配置暂不可用。') + '</section>' :
          warning + configEditor({ catalog, ...view })) + '</div>'
  }

  function refreshEditor(root) {
    const form = root.querySelector('#platform-config-form')
    if (!form || view.tab !== 'configuration') return
    const { editor, customer, record } = view
    const config = editor.configuration
    const filter = folded(editor.search)
    for (const button of root.querySelectorAll('[data-platform-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.platformView === view.selected.panel))
    }
    for (const panel of root.querySelectorAll('[data-platform-panel]')) panel.hidden = panel.dataset.platformPanel !== view.selected.panel
    const groups = []
    for (const group of form.querySelectorAll('[data-platform-menu-group]')) {
      const id = group.dataset.platformMenuGroup
      const button = form.querySelector('[data-platform-switch="' + id + '"]')
      const groupMatches = filter && folded(group.querySelector('legend').textContent).includes(filter)
      const controls = [...group.querySelectorAll('input[name="route"]')]
      const matched = []
      for (const input of controls) {
        const label = input.closest('label')
        input.checked = config.routes.includes(input.value)
        label.hidden = !(groupMatches || folded(label.dataset.platformMenuPage).includes(filter))
        if (!label.hidden) matched.push(input)
      }
      const checked = matched.filter(input => input.checked).length
      const toggle = group.querySelector('[data-platform-group]')
      toggle.checked = checked === matched.length
      toggle.indeterminate = checked > 0 && checked < matched.length
      toggle.nextElementSibling.textContent = matched.length === controls.length ? '全选本组' : '全选匹配项'
      toggle.setAttribute('aria-label', '全选' + group.querySelector('legend').textContent + (matched.length === controls.length ? '' : '匹配项'))
      button.querySelector('[data-platform-group-count]').textContent = checked + ' / ' + matched.length
      group.hidden = true
      button.hidden = !matched.length
      button.setAttribute('aria-pressed', 'false')
      if (matched.length) groups.push({ id, group, button })
    }
    const active = groups.find(group => group.id === view.selected.group) || groups[0]
    if (active) {
      active.group.hidden = false
      active.button.setAttribute('aria-pressed', 'true')
    }
    form.querySelector('[data-platform-no-matches]').hidden = Boolean(active)
    form.querySelector('[data-platform-total]').textContent = '已选 ' + menuPages.filter(page => config.routes.includes(page.id)).length + ' / ' + menuPages.length
    const template = form.querySelector('[data-platform-template]')
    if (template.value !== (config.templateId || '')) template.value = config.templateId || ''
    const status = root.querySelector('[data-platform-edit-status]')
    status.textContent = editor.dirty ? '修改未保存' : record.draft ? '草稿已保存，待发布' : record.head?.configuration ? '已发布' : '使用默认配置'
    status.classList.toggle('has-changes', editor.dirty || Boolean(record.draft))
    root.querySelector('[data-platform-reset-edit]').hidden = !editor.dirty
    root.querySelector('[data-platform-publish]').disabled = Boolean(record.head?.configuration && !record.draft &&
      sameConfig(config, record.head.configuration))
    if (editor.dirty) form.dataset.dirty = 'true'
    else delete form.dataset.dirty
    if (view.selected.panel === 'preview') root.querySelector('[data-platform-preview]').innerHTML = preview(catalog, customer, config)
    if (view.selected.panel === 'diff') root.querySelector('[data-platform-diff]').innerHTML = configSummary(catalog, config, activeConfig(catalog, record.head))
  }

  function setError(root, message = '') {
    const target = root.querySelector('[data-platform-error]')
    if (!target) return
    target.textContent = message
    target.hidden = !message
  }

  function updateEditor(root, next) {
    const { editor, record } = view
    editor.configuration = { ...editor.configuration, ...next }
    editor.dirty = !sameConfig(editor.configuration, record.draft?.configuration || activeConfig(catalog, record.head))
    setError(root)
    refreshEditor(root)
  }

  function candidate(form) {
    if (!form.checkValidity()) {
      view.selected.panel = 'edit'
      refreshEditor(form.closest('[data-platform-config]'))
      form.reportValidity()
      return null
    }
    if (view.editor.revision !== view.record.revision) throw new Error('请先核对变化并采用最新基线。')
    return validatePlatformConfiguration(view.editor.configuration, catalog)
  }

  async function operate(id, change, message, keepEditor = false) {
    if (working) return
    working = true
    try {
      const latest = await change()
      const edit = edits.get(id)
      if (keepEditor && edit?.dirty) edit.revision = latest.revision
      else edits.delete(id)
      notice(message)
    } finally {
      working = false
      redraw()
    }
  }

  function beginPublish(root) {
    const { customer, record } = view
    const form = root.querySelector('#platform-config-form')
    const config = candidate(form)
    if (!config) return
    const current = activeConfig(catalog, record.head)
    if (record.head?.configuration && !record.draft && sameConfig(config, current)) return notice('配置没有变化。')
    const draftNeeded = !sameConfig(config, record.draft?.configuration) || record.draft.baseVersion !== (record.head?.version ?? 0)
    const summary = '<p>平台品牌 · ' + escape(config.displayName) + '</p><p>发布 ' + config.routes.length + ' 个菜单页面</p>' +
      (config.routes.length ? '' : '<p class="platform-error">将隐藏所有菜单页面。</p>')
    contextualDialog('确认发布配置', summary + configSummary(catalog, config, current) + '<p>' +
      (isLocalCustomer(customer.id) ? '发布后更新本机演示客户站菜单。' : '发布后生成该客户的演示配置版本。') + '</p>',
    '确认发布', () => operate(customer.id, async () => {
      const latest = draftNeeded ? await platformConfigStore.saveDraft(customer.id, config, record.revision) : record
      return platformConfigStore.publish(customer.id, latest.revision)
    }, '平台配置已发布。'))
  }

  function reviewHistory(version) {
    const { customer, record } = view
    const source = record.history.find(item => item.version === version)
    if (version && !source) return
    const next = activeConfig(catalog, source)
    const title = source ? '回滚到 V' + version : '恢复默认配置'
    contextualDialog(title, configSummary(catalog, next, activeConfig(catalog, record.head)) + '<p>确认后生成新版本。</p>',
      source ? '确认回滚' : '确认恢复', () => operate(customer.id, () => source ?
        platformConfigStore.rollback(customer.id, version, record.revision) : platformConfigStore.withdraw(customer.id, record.revision),
      source ? '已生成回滚版本。' : '已恢复默认配置。', true))
  }

  function deploymentCommand(type) {
    const { customer } = view
    const state = getState()
    const instance = deploymentInstance(state, customer)
    if (type === 'plan') {
      const current = instance.plan
      const earliest = shanghaiInput(Date.now() + 60_000)
      const content = '<form id="platform-plan-form" class="platform-plan-form"><label>目标版本<input name="version" required maxlength="40"' +
        ' placeholder="例如 0.7.0" value="' + escape(current?.version || '') + '"></label><label>计划时间（北京时间）' +
        '<input type="datetime-local" name="date" required min="' + earliest + '" value="' + (current ? shanghaiInput(current.when) : '') +
        '"></label></form><p class="platform-note">仅记录 · 部署未接入</p>'
      const form = () => document.querySelector('#platform-plan-form')
      contextualDialog(current ? '修改升级计划' : '记录升级计划', content, '保存计划',
        () => updateDeployment(customer.id, state.revision, { type, version: form().elements.version.value, date: form().elements.date.value })
          .then(() => notice('升级计划已记录。')), () => form().reportValidity())
      return
    }
    const title = type === 'cancel' ? '取消升级计划' : instance.lock ? '解除版本锁定' : '锁定软件版本'
    contextualDialog(title, '<p>' + (type === 'cancel' ? '取消目标版本 V' + escape(instance.plan?.version) + ' 的计划。' :
      '软件登记版本 V' + escape(instance.software) + ' · 部署未接入') + '</p>', title,
    () => updateDeployment(customer.id, state.revision, { type }).then(() => notice(title + '已记录。')))
  }

  function bind(root) {
    refreshEditor(root)
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('input', event => {
      if (event.target.id === 'platform-menu-search') {
        view.editor.search = event.target.value
        refreshEditor(root)
      } else if (event.target.name === 'displayName' && event.target.form?.id === 'platform-config-form') {
        updateEditor(root, { displayName: event.target.value })
      }
    })
    root.addEventListener('change', event => {
      const control = event.target
      if (control.id === 'platform-customer' && control.value) location.hash = href(control.value, view.tab)
      if (control.form?.id !== 'platform-config-form') return
      if (control.matches('[data-platform-template]')) {
        const template = catalog.templates.find(item => item.id === control.value)
        updateEditor(root, { templateId: template?.id ?? null, ...(template ? { routes: [...(template.routeIds || menuPages.map(page => page.id))] } : {}) })
      } else if (control.matches('[data-platform-copy]')) {
        const source = view.copySources.find(item => item.id === control.value)
        if (!source) return
        try {
          const head = platformConfigStore.get(source.id).head
          if (!head?.configuration || head.version !== source.head.version) {
            redraw()
            throw new Error('来源客户的发布版本已变更，请重新选择。')
          }
          const routes = head.configuration.routes.filter(id => menuPages.some(page => page.id === id))
          const skipped = head.configuration.routes.length - routes.length
          updateEditor(root, { routes, templateId: null })
          notice(skipped ? '已复用 ' + routes.length + ' 项，跳过本项目没有的 ' + skipped + ' 项。' : '已复用菜单组合。')
        } catch (error) { setError(root, error.message) }
        control.value = ''
      } else if (control.name === 'route' || control.matches('[data-platform-group]')) {
        const routes = new Set(view.editor.configuration.routes)
        const ids = control.name === 'route' ? [control.value] :
          [...control.closest('fieldset').querySelectorAll('label:not([hidden]) input[name="route"]')].map(input => input.value)
        ids.forEach(id => control.checked ? routes.add(id) : routes.delete(id))
        const previous = view.record.draft?.configuration || activeConfig(catalog, view.record.head)
        const restored = previous.routes.length === routes.size && previous.routes.every(id => routes.has(id))
        updateEditor(root, restored ? { routes: previous.routes, templateId: previous.templateId } :
          { routes: menuPages.filter(page => routes.has(page.id)).map(page => page.id), templateId: null })
      }
    })
    root.addEventListener('submit', async event => {
      const form = event.target
      if (!['platform-config-form', 'platform-deployment-type'].includes(form.id)) return
      event.preventDefault()
      try {
        const { customer, record } = view
        if (form.id === 'platform-deployment-type') {
          await updateDeployment(customer.id, getState().revision, { type: 'register', value: form.elements.type.value })
          notice('部署类型已保存。')
          return
        }
        const config = candidate(form)
        if (!config) return
        await operate(customer.id, () => platformConfigStore.saveDraft(customer.id, config, record.revision), '配置草稿已保存。')
      } catch (error) {
        if (form.id === 'platform-config-form') setError(root, error.message)
        else notice(error.message)
      }
    })
    root.addEventListener('click', event => {
      const control = event.target.closest('button')
      if (!control?.closest('[data-platform-config]')) return
      try {
        if (control.matches('[data-platform-reset-edit]')) {
          const { customer, record } = view
          contextualDialog('撤销未保存的修改', '<p>' + (record.draft ? '将恢复上次保存的草稿。' : '将恢复当前生效配置。') + '</p>',
            '确认撤销', () => { edits.delete(customer.id); redraw() })
        } else if (control.matches('[data-platform-switch]')) {
          view.selected.group = control.dataset.platformSwitch
          refreshEditor(root)
        } else if (control.matches('[data-platform-view]')) {
          view.selected.panel = control.dataset.platformView
          refreshEditor(root)
        } else if (control.matches('[data-platform-publish]')) beginPublish(root)
        else if (control.matches('[data-platform-rollback]')) reviewHistory(Number(control.dataset.platformRollback))
        else if (control.matches('[data-platform-withdraw]')) reviewHistory(0)
        else if (control.matches('[data-platform-lock]')) deploymentCommand('lock')
        else if (control.matches('[data-platform-plan]')) deploymentCommand('plan')
        else if (control.matches('[data-platform-cancel]')) deploymentCommand('cancel')
        else if (control.matches('[data-platform-rebase], [data-platform-reload]')) {
          if (control.matches('[data-platform-rebase]')) view.editor.revision = view.record.revision
          else edits.delete(view.customer.id)
          redraw()
        }
      } catch (error) { setError(root, error.message) }
    })
  }

  return { render, bind, reset: () => { edits.clear(); selections.clear() } }
}
