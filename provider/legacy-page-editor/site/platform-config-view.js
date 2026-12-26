import { authorizationTerms } from './authorization-state.js'
import { isLocalCustomer } from './state.js'
import { deploymentInstance, deploymentTypes } from './platform-deployments.js'

export const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
export const href = (customer, tab = 'configuration') => '#/platform-config?' + new URLSearchParams({
  ...(tab === 'deployments' ? { tab } : {}), ...(customer ? { customer } : {}),
})
export const option = (id, label, selected) => '<option value="' + escape(id) + '"' + (selected === id ? ' selected' : '') + '>' + escape(label) + '</option>'
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const clockLabel = value => Number.isFinite(value) ? time.format(value) : '—'
export const configurablePages = catalog => catalog.pages.filter(page => !page.legacy)
export const defaultConfig = catalog => ({ displayName: catalog.displayName || '汇能智能', routes: configurablePages(catalog).map(page => page.id), templateId: 'complete' })
export const activeConfig = (catalog, head) => head?.configuration || defaultConfig(catalog)
export const currentVersion = head => head?.configuration ? 'V' + head.version : '默认配置'
export const actionLabels = { 'save-draft': '保存配置草稿', publish: '发布平台配置', rollback: '回滚平台配置', withdraw: '恢复默认配置', reset: '重置平台配置' }
const publishedVersion = item => 'V' + item.version
const displaySoftware = value => value ? 'V' + value.replace(/^v/i, '') : '未采集'
const stat = (label, value) => '<div><span>' + label + '</span><strong>' + escape(value) + '</strong></div>'
const chip = (label, tone = 'muted') => '<span class="chip ' + tone + '"><i></i>' + escape(label) + '</span>'
const panelHead = (title, action = '') => '<header class="panel-head"><h2>' + title + '</h2>' + action + '</header>'
const statusByCustomer = (customer, page) => {
  if (!page.module) return ''
  const authorization = authorizationTerms(customer)
  if (authorization.status === 'expired' || authorization.status === 'suspended' || authorization.status === 'pending') return '平台授权未生效'
  if (!authorization.modules.includes(page.module)) return '模块未授权'
  return ''
}

export function configSummary(catalog, config, current) {
  const pages = new Map(configurablePages(catalog).map(page => [page.id, page.displayName]))
  const name = id => pages.get(id)
  const candidateRoutes = config.routes.filter(id => pages.has(id))
  const currentRoutes = current.routes.filter(id => pages.has(id))
  const added = candidateRoutes.filter(id => !currentRoutes.includes(id))
  const removed = currentRoutes.filter(id => !candidateRoutes.includes(id))
  const sameRoutes = !added.length && !removed.length
  const brand = config.displayName !== current.displayName
  const template = config.templateId !== current.templateId
  const renamed = id => catalog.templates.find(item => item.id === id)?.name || '自定义'
  const changes = []
  if (brand) changes.push(['品牌', current.displayName + ' → ' + config.displayName])
  if (template) changes.push(['菜单模板', renamed(current.templateId) + ' → ' + renamed(config.templateId)])
  if (added.length) changes.push(['新增 ' + added.length, added.map(name).join('、')])
  if (removed.length) changes.push(['隐藏 ' + removed.length, removed.map(name).join('、')])
  if (sameRoutes && candidateRoutes.join(',') !== currentRoutes.join(',')) changes.push(['页面顺序', candidateRoutes.map(name).join('、')])
  return changes.length ? '<dl class="platform-changes">' + changes.map(([label, value]) => '<div><dt>' + escape(label) +
    '</dt><dd>' + escape(value) + '</dd></div>').join('') + '</dl>' : '<p class="platform-muted">与当前生效配置一致</p>'
}

export function preview(catalog, customer, config) {
  const pagesToShow = new Map(configurablePages(catalog).map(page => [page.id, page]))
  const configured = config.routes.map(id => pagesToShow.get(id)).filter(Boolean)
  const reachable = configured.filter(page => !statusByCustomer(customer, page)).length
  return '<div class="platform-preview-brand"><strong>' + escape(config.displayName || customer.name) + '</strong><span>' +
    reachable + ' / ' + configured.length + ' 项授权可用</span></div>' +
    '<div class="platform-preview-list">' + (configured.length ? catalog.groups.map(group => {
      const pages = configured.filter(page => page.group === group.id)
      if (!pages.length) return ''
      return '<section><h3>' + escape(group.label) + '</h3><ul>' + pages.map(page => {
        const restriction = statusByCustomer(customer, page)
        return '<li' + (restriction ? ' class="is-restricted"' : '') + '>' + escape(page.displayName) +
          (restriction ? '<span>' + restriction + '</span>' : '') + '</li>'
      }).join('') + '</ul></section>'
    }).join('') : '<p class="platform-muted">尚未组合页面</p>') + '</div>' +
    '<p class="platform-note">账号权限与站点范围继续生效</p>'
}

function menuOptions(catalog, configuration, customer) {
  const groups = catalog.groups.map(group => ({ ...group, pages: configurablePages(catalog).filter(page => page.group === group.id) }))
    .filter(group => group.pages.length)
  const navigation = groups.map(group =>
    '<button type="button" data-platform-switch="' + escape(group.id) + '" aria-label="' + escape(group.label) + '" aria-controls="platform-group-' + escape(group.id) + '">' +
    '<span>' + escape(group.label) + '</span><small data-platform-group-count></small></button>').join('')
  const fields = groups.map(group =>
    '<fieldset data-platform-menu-group="' + escape(group.id) + '" id="platform-group-' + escape(group.id) + '" hidden>' +
    '<legend class="sr-only">' + escape(group.label) + '</legend><div class="platform-group-title"><h3>' + escape(group.label) + '</h3>' +
    '<label class="platform-group-check"><input type="checkbox" data-platform-group value="' + escape(group.id) + '" aria-label="全选' + escape(group.label) +
    '"><span>全选本组</span></label></div><div class="platform-options">' +
    group.pages.map(page => {
      const restriction = statusByCustomer(customer, page)
      return '<label data-platform-menu-page="' + escape(page.displayName + ' ' + page.id) + '">' +
        '<input type="checkbox" name="route" value="' + escape(page.id) + '" aria-label="' + escape(page.displayName) + '"' +
        (configuration.routes.includes(page.id) ? ' checked' : '') + '><span>' + escape(page.displayName) + '</span>' +
        (restriction ? '<small>' + escape(restriction) + '</small>' : '') + '</label>'
    }).join('') + '</div></fieldset>').join('')
  return '<div class="platform-menu-options"><div class="platform-group-list" role="group" aria-label="菜单分组">' + navigation +
    '</div><div class="platform-group-pages">' + fields + '<p class="platform-muted" data-platform-no-matches hidden>暂无匹配页面</p></div></div>'
}

function versionHistory(record) {
  if (!record.history.length) return '<p class="platform-muted">暂无发布记录</p>'
  return '<ul class="platform-history">' + record.history.map(item => {
    const current = record.head?.version === item.version
    return '<li><div><strong>' + publishedVersion(item) + '</strong> ' + (current ? chip('当前', 'good') : '') +
      '<span class="platform-history-action">' + escape(actionLabels[item.action]) + (item.rollbackOf ? ' · V' + item.rollbackOf : '') +
      '</span><small>' + escape(clockLabel(item.publishedAt) + ' · ' + item.actor) + '</small></div>' + (!current ?
        '<button type="button" class="button small" data-platform-rollback="' + item.version + '" aria-label="回滚到 V' + item.version + '">回滚</button>' : '') + '</li>'
  }).join('') + '</ul>'
}

export function configEditor({ catalog, customer, record, editor, copySources }) {
  const next = editor.configuration
  const stale = record.draft && record.draft.baseVersion !== (record.head?.version ?? 0)
  const tabs = [['edit', '品牌与菜单'], ['preview', '客户菜单预览'], ['diff', '发布差异'], ['history', '发布历史']]
  const actions = '<div class="platform-actions"><span class="platform-edit-status" data-platform-edit-status role="status"></span>' +
    '<button type="button" class="platform-reset-edit" data-platform-reset-edit hidden>撤销修改</button>' +
    '<button type="submit" form="platform-config-form" class="button subtle" title="仅保存为草稿，客户菜单不变">保存草稿</button>' +
    '<button type="button" class="button primary" data-platform-publish title="核对变更并确认发布">发布配置</button></div>'
  const picker = '<form class="platform-edit-form" id="platform-config-form" data-platform-panel="edit" novalidate>' +
    '<div class="platform-fields"><label>平台品牌<input name="displayName" required maxlength="80" value="' + escape(next.displayName) + '"></label>' +
    '<label>行业模板<select aria-label="行业模板" data-native-select data-platform-template>' + option('', '自定义', next.templateId || '') +
    catalog.templates.map(item => option(item.id, item.name, next.templateId)).join('') + '</select></label>' +
    '<label>复用已发布菜单<select aria-label="复用已发布菜单" data-native-select data-platform-copy' + (!copySources.length ? ' disabled' : '') + '>' +
    option('', copySources.length ? '选择来源客户' : '暂无可复用的菜单', '') +
    copySources.map(item => option(item.id, item.name + ' · V' + item.head.version, '')).join('') + '</select></label></div>' +
    '<div class="platform-picker-head"><h2>选择菜单 <span data-platform-total></span></h2>' +
    '<label class="sr-only" for="platform-menu-search">筛选页面</label>' +
    '<input type="search" id="platform-menu-search" value="' + escape(editor.search) + '" placeholder="搜索所有分组"></div>' +
    menuOptions(catalog, next, customer) + '</form>'
  return '<section class="panel platform-editor">' +
    '<div class="platform-edit-bar"><div class="platform-views" role="group" aria-label="配置内容">' +
    tabs.map(([id, label]) => '<button type="button" data-platform-view="' + id + '">' + label + '</button>').join('') +
    '</div>' + actions + '</div>' +
    '<p class="platform-error" role="alert" data-platform-error hidden></p>' +
    (stale ? '<p class="platform-note">发布版本已变更，请核对并重新保存草稿。</p>' : '') +
    picker +
    '<section class="platform-preview" data-platform-panel="preview" hidden><div data-platform-preview></div></section>' +
    '<section class="platform-diff" data-platform-panel="diff" hidden>' + panelHead('待发布的变更', '<span class="platform-muted">对比 ' +
    currentVersion(record.head) + '</span>') + '<div data-platform-diff></div></section>' +
    '<section class="platform-versions" data-platform-panel="history" hidden>' + panelHead('版本记录', '<div class="actions"><a class="text-link" href="#/records?customer=' +
      encodeURIComponent(customer.id) + '&amp;kind=platform-config">配置审计</a>' + (record.head?.configuration ?
      '<button type="button" class="button small" data-platform-withdraw>恢复默认</button>' : '') + '</div>') + versionHistory(record) + '</section></section>'
}

const deploymentLabel = value => deploymentTypes[value] || '未登记'

export function deploymentView(state, customer, customers, records) {
  const instance = deploymentInstance(state, customer)
  const head = records.get(customer.id)?.head
  const currentPlan = instance.plan
  const instances = '<section class="panel platform-instances">' + panelHead('客户实例', chip('演示登记', 'blue')) + '<div class="table-scroll"><table>' +
    '<thead><tr><th scope="col">客户平台</th><th scope="col">部署类型</th><th scope="col">软件版本</th><th scope="col">配置版本</th><th scope="col">升级计划</th></tr></thead><tbody>' +
    customers.map(client => {
      const entry = deploymentInstance(state, client)
      const selected = client.id === customer.id
      return '<tr' + (selected ? ' class="is-current"' : '') + '><th scope="row"><a class="text-link" href="' + escape(href(client.id, 'deployments')) + '"' +
        (selected ? ' aria-current="page"' : '') + '>' + escape(client.name) + '</a><small class="table-sub">' + escape(client.id) + '</small></th><td>' +
        deploymentLabel(entry.type) + '</td><td>' + escape(displaySoftware(entry.software)) + (entry.lock ? '<small class="table-sub">已锁定</small>' : '') +
        '</td><td>' + (records.has(client.id) ? currentVersion(records.get(client.id).head) : '暂不可读') + '</td><td>' +
        (entry.plan ? escape(displaySoftware(entry.plan.version)) : '—') + '</td></tr>'
    }).join('') + '</tbody></table></div></section>'
  return '<section class="panel platform-instance">' + panelHead(escape(customer.name) + ' · 实例设置',
    '<a class="text-link" href="#/records?customer=' + encodeURIComponent(customer.id) + '&amp;kind=deployment">部署审计</a>') +
    '<div class="platform-instance-content"><div class="platform-kpis">' + stat('软件登记版本', displaySoftware(instance.software)) +
    stat('配置发布版本', records.has(customer.id) ? currentVersion(head) : '暂不可读') + stat('已锁定软件', instance.lock ? displaySoftware(instance.lock.version) : '未锁定') +
    '</div><div class="platform-instance-actions">' + (isLocalCustomer(customer.id) ? '<p>部署类型 · 本机演示</p>' :
      '<form id="platform-deployment-type"><label>部署类型<select name="type" aria-label="部署类型" data-native-select required>' + option('', '未登记', instance.type) +
      Object.entries(deploymentTypes).map(([key, value]) => option(key, value, instance.type)).join('') +
      '</select></label><button type="submit" class="button subtle">保存类型</button></form>') +
    (instance.software ? '<button type="button" class="button subtle" data-platform-lock>' + (instance.lock ? '解除版本锁定' : '锁定软件版本') + '</button>' : '') +
    '</div><section class="platform-plan"><div><h3>升级计划</h3><p>' + (currentPlan ? escape(displaySoftware(currentPlan.version) + ' · ' + clockLabel(currentPlan.when) + '（北京时间）') : '暂无计划') +
    '</p><p class="platform-note">仅记录 · 部署未接入</p></div><div class="actions">' +
    (currentPlan ? '<button type="button" class="button subtle" data-platform-cancel>取消计划</button>' : '') +
    '<button type="button" class="button primary" data-platform-plan>' + (currentPlan ? '修改计划' : '记录升级计划') + '</button></div></section></div></section>' + instances
}
