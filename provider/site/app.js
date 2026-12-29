import { channels, eventKinds, levels, modules, trends } from './fixtures.js'
import { advanceExpiry, commit, LOCAL_TICKET_CUSTOMER, localCustomerForOrigin, readState, requestAssistance, resetDemo, siteFor, ticketCustomers,
  subscribeProviderState, updateAssistance, updateProposal } from './state.js'
import { createProvisioning } from './customer-provisioning.js'
import { createServiceWorkorders } from './service-workorders.js'
import { createServiceSla } from './service-sla.js'
import { createKnowledgeBase } from './reference-library.js'
import { createInventory } from './inventory-page.js'
import { createAuthorization } from './authorization-page.js'
import { authorizedCustomers, authorizationPlanLabel, authorizationStatuses, authorizationTerms, quotaLabel } from './authorization-state.js'
import { mountStatus } from './status.js'
import { mountDesk, mountReleases, installFinder, siteGateways } from './desk.js'
import { mountNotificationTemplates } from './notification-templates.js'

const roots = {
  sidebar: document.querySelector('#sidebar'),
  topbar: document.querySelector('#topbar'),
  scope: document.querySelector('#scope'),
  content: document.querySelector('#content'),
  dialog: document.querySelector('#dialog'),
  notice: document.querySelector('#notice'),
}
const icons = {
  api: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-4-13-2 16"/>',
  archive: '<path d="M3 6h7l2 2h9v12H3zM3 6V4h7l2 2h8v2M10 13h4"/>',
  mobile: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 5h4m-3 14h2"/>',
  topology: '<circle cx="12" cy="12" r="3"/><circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M6.5 6.5 10 10m4 4 3.5 3.5m-11 0L10 14m4-4 3.5-3.5"/>',
  architecture: '<rect x="8" y="2" width="8" height="5" rx="1"/><path d="M12 7v4M5 16v-5h14v5M12 11v5"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="10" y="16" width="4" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/>',
  pulse: '<path d="M2 12h5l3-9 4 18 3-9h5"/>',
  overview: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  building: '<path d="M3 21h18M6 21V4h12v17M10 8h.01M14 8h.01M10 12h.01M14 12h.01M10 16h4v5"/>',
  shield: '<path d="M12 22s7-3 7-11V5l-7-3-7 3v6c0 8 7 11 7 11Z"/><path d="m9 12 2 2 4-4"/>',
  assist: '<path d="M3 12a9 9 0 1 1 18 0v5a3 3 0 0 1-3 3h-4"/><rect x="3" y="12" width="4" height="6" rx="1"/><rect x="17" y="12" width="4" height="6" rx="1"/>',
  record: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7m-7 4h7"/>',
  tickets: '<rect x="5" y="4" width="14" height="17"/><path d="M9 4V2m6 2V2M8 9h8m-8 4h8m-8 4h4"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  arrowUp: '<path d="M6 18 18 6M7 6h11v11"/>',
  back: '<path d="M19 12H5m5 5-5-5 5-5"/>',
  network: '<rect x="9" y="3" width="6" height="6"/><rect x="3" y="15" width="6" height="6"/><rect x="15" y="15" width="6" height="6"/><path d="M12 9v3m-6 3v-3h12v3"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8m-8 12a2 2 0 0 0 4 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="1"/><path d="M4 9h16M8 3v4m8-4v4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21v-2a4 4 0 0 1 4-4h7a4 4 0 0 1 4 4v2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  bars: '<path d="M4 20h16M7 16v-4m5 4V8m5 8V4"/>',
  alert: '<path d="M12 3 2.5 20h19L12 3Zm0 6v4m0 3h.01"/>',
  refresh: '<path d="M20 7v5h-5m5 0a8 8 0 0 0-14-5m-2 10v-5h5m-5 0a8 8 0 0 0 14 5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
}
const icon = (name, size = 18) => '<svg aria-hidden="true" width="' + size + '" height="' + size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>'
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const monitoring = document.querySelector('meta[name="service-status"][content="enabled"]')
const managed = monitoring?.dataset.architecture === 'enabled'
const topology = managed && monitoring.dataset.topology === 'enabled'
const home = topology ? 'desk' : managed ? 'architecture' : 'overview'
const runtimePages = [
  ...(monitoring ? [['notification-templates', '通知模板', 'bell']] : []),
  ...(topology ? [['topology', '实时拓扑', 'topology'], ['mobile', '移动端', 'mobile']] : []),
  ...(managed ? [['architecture', '平台架构', 'architecture'],
    ['gateway-points', '网关与点表', 'network']] : []),
  ...(monitoring ? [['service-status', '服务状态', 'pulse'], ['api', 'API 调用', 'api']] : []),
]
const isRuntime = page => runtimePages.some(([id]) => id === page)
const demoPages = [
  ['overview', '服务总览', 'overview'],
  ['customers', '客户与平台', 'building'],
  ['inventory', '项目与设备', 'network'],
  ['product-models', '产品模型', 'bars'],
  ['authorization', '平台授权', 'shield'],
  ['releases', '站点版本', 'record'],
  ['assistance', '协助配置', 'assist'],
  ['tickets', '服务工单', 'tickets'],
  ['sla', '服务时效', 'clock'],
  ['knowledge', '知识库', 'record'],
  ['records', '服务记录', 'record'],
]
const nav = [...(topology ? [['desk', '平台监测', 'overview']] : []), ...runtimePages, ...demoPages]
const controlPort = Number(monitoring?.dataset.controlPort)
const externalPages = [
  managed && Number.isInteger(controlPort) && controlPort > 0 && controlPort <= 65535 &&
    { name: '控制中心', path: 'http://127.0.0.1:' + controlPort + '/', context: '客户服务', image: 'arrowUp', newTab: true },
  monitoring?.dataset.archives === 'enabled' &&
    { name: '汇能智能档案', path: '/archives.html', context: '运行监测', image: 'archive', extra: '档案 归档', newTab: true },
].filter(Boolean)
const groups = [
  ['运行监测', [home, 'topology', 'mobile', 'service-status', 'releases', 'api']],
  ['客户服务', ['customers', 'tickets', 'authorization', 'notification-templates']],
  ['更多工具', ['gateway-points', 'inventory', 'records', 'sla', 'assistance', 'architecture', 'product-models', 'knowledge', 'overview'].filter(id => id !== home)],
]
const localSites = [18731,18741,18751,18761].map((port,i) => ({ port, instance:['customer','room','solar','storage'][i], id: localCustomerForOrigin('http://127.0.0.1:' + port) }))
const filters = { '': '全部客户', pending: '含待接入站点', offline: '含离线站点', critical: '含紧急告警', renewal: '授权待续期' }
const tones = { 3: 'red', 2: 'amber', 1: 'blue' }
const requestStatus = {
  pending: ['待客户批准', 'amber'], approved: ['客户已批准', 'good'],
  active: ['协助进行中', 'blue'], ended: ['协助已结束', 'muted'], expired: ['授权已到期', 'muted'],
  rejected: ['客户已拒绝', 'red'], revoked: ['客户已撤销', 'amber'], cancelled: ['服务方已撤回', 'muted'],
}
const proposalStatus = {
  saved: ['草稿已保存', 'blue'], awaiting: ['待客户确认', 'amber'], approved: ['客户已确认', 'good'],
  rejected: ['草稿被拒绝', 'red'], withdrawn: ['草稿已撤回', 'muted'], stale: ['草稿已失效', 'muted'],
}
const recordKinds = { ...eventKinds, provisioning: '开通与维护', ticket: '服务工单', sla: '服务时效', inventory: '项目与设备',
  deployment: '历史部署记录' }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const seconds = value => {
  const left = Math.max(0, Math.ceil(value / 1000))
  return String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')
}
const chip = (text, tone = 'muted') => '<span class="chip ' + tone + '"><i></i>' + escape(text) + '</span>'
const heading = (title, description, action = '') => '<section class="page-heading"><div><h1>' + title + '</h1><p>' + description + '</p></div>' + action + '</section>'
const panelHead = (title, detail = '', action = '') => '<header class="panel-head"><div><h2>' + title + '</h2>' + (detail ? '<p>' + detail + '</p>' : '') + '</div>' + action + '</header>'
const empty = text => '<div class="empty">' + icon('search', 22) + '<p>' + text + '</p></div>'
const link = (url, text, style = 'button subtle', symbol = 'arrow') => '<a class="' + style + '" href="' + escape(url) + '">' + text + icon(symbol, 15) + '</a>'
const customerLink = id => '<a class="button subtle" target="_blank" rel="noopener" href="customer.html?customer=' +
  encodeURIComponent(id) + '">查看客户侧' + icon('arrowUp', 13) + '</a>'

let store = readState()
let period = 'day'
let drawerOpen = false
let noticeTimer
let chartCleanup
let pageCleanup
let dialogAction
let dialogValidate
let staleEditor = false
const provisioning = createProvisioning({ getState: () => store, commit, go, notice: announce, openDialog: showDialog })
const authorization = createAuthorization({
  getState: () => store, notice: announce, openDialog: showDialog,
  renderPlans: params => provisioning.render('plans', params),
})
const serviceWorkorders = createServiceWorkorders({ getState: () => store, openDialog: showDialog, notice: announce })
const serviceSla = createServiceSla({ getState: () => store, openDialog: showDialog, notice: announce })
const knowledge = createKnowledgeBase({ getState: () => store, commit, go, notice: announce, openDialog: showDialog })
const inventory = createInventory({ getState: () => store, go, notice: announce, onCatalogue: () => {
  if (!['inventory', 'product-models'].includes(route().page) || roots.dialog.open) return
  if (roots.content.querySelector('form[data-dirty="true"]')) inventory.refreshModelField(roots.content)
  else render()
} })

function announce(message) {
  clearTimeout(noticeTimer)
  roots.notice.innerHTML = icon('check', 17) + '<span>' + escape(message) + '</span>'
  roots.notice.classList.add('show')
  noticeTimer = setTimeout(() => roots.notice.classList.remove('show'), 3800)
}

function route() {
  const [raw = '', query = ''] = location.hash.slice(1).split('?')
  const page = raw.replace(/^\//, '') || home
  const params = new URLSearchParams(query)
  if (page === 'platform-config') {
    const customer = params.get('customer')
    const next = customer ? 'customer' : home
    const values = customer ? { id:customer } : {}
    history.replaceState(null, '', url(next,values))
    return { page:next, params:new URLSearchParams(values) }
  }
  return { page, params }
}

function url(page, values = {}) {
  const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== ''))
  return '#/' + page + (query.size ? '?' + query : '')
}

function go(page, values) {
  const destination = url(page, values)
  if (location.hash === destination) render()
  else location.hash = destination
}

function client(id) { return store.clients.find(item => item.id === id) }
function recordCustomer(id) { return ticketCustomers(store).find(customer => customer.id === id)?.name }
function request(id) { return store.requests.find(item => item.id === id) }
function onlineCount(item) { return item.sites.filter(site => site.status === 'online').length }
function offlineCount(item) { return item.sites.filter(site => site.status === 'offline').length }
function pendingCount(item) { return item.sites.filter(site => site.status === 'pending').length }
function criticalCount(item) { return store.incidents.filter(event => event.customer === item.id && event.level === 3).length }
function renewSoon(item) { return authorizationTerms(item).status === 'expiring' }
const siteStatus = { online: ['在线', 'good'], offline: ['离线', 'amber'], pending: ['待接入', 'blue'] }
function siteLabel(item, customer) { return siteFor(customer, item)?.name || '站点' }

function sidebar(active) {
  document.body.classList.toggle('drawer-open', drawerOpen)
  // 同一栏目刷新时保留菜单滚动和焦点，客户链接及工单数由 customerShortcuts 更新。
  if (roots.sidebar.querySelector('[aria-current="page"]')?.dataset.page === active) return
  const previous = roots.sidebar.querySelector('.nav-body')?.scrollTop || 0
  const expanded = roots.sidebar.querySelector('.nav-tools')?.open
  const waiting = store.tickets.filter(item => item.status === 'submitted').length
  const sections = groups.map(([name,ids]) => {
    let links = ids.map(id => nav.find(entry => entry[0] === id)).filter(Boolean)
      .map(([id,label,image]) => '<a data-page="' + id + '" href="' + url(id) + '" aria-label="' + label + '" title="' + label + '"' +
        (id === active ? ' aria-current="page"' : '') + '>' + icon(image,17) + '<span>' + label + '</span>' +
        (id === 'tickets' && waiting ? '<small class="nav-count" title="待受理">' + waiting + '</small>' : '') + '</a>').join('')
    for (const page of externalPages) {
      if (name !== page.context) continue
      links += '<a href="' + page.path + '" target="_blank" rel="noopener" aria-label="' + page.name +
        '" title="' + page.name + '（新标签页）">' + icon(page.image, 17) + '<span>' + page.name + '</span></a>'
    }
    if (!links) return ''
    return name === '更多工具'
      ? '<details class="nav-tools"' + (expanded || ids.includes(active) ? ' open' : '') + '><summary>' + name + '</summary>' + links + '</details>'
      : '<div class="nav-section" role="group" aria-label="' + name + '"><span class="nav-label">' + name + '</span>' + links + '</div>'
  }).join('')
  roots.sidebar.innerHTML = '<a href="' + url(home) + '" class="brand" aria-label="汇能智能 · 服务方主平台"><span><strong>汇能智能</strong>' +
    '<small>服务方主平台</small></span></a><div class="nav-body"><nav>' + sections + '</nav></div>' +
    (active !== 'overview' ? '' :
      '<div class="sidebar-foot"><button type="button" class="reset" aria-label="重置本机档案" data-action="reset">' +
      icon('refresh', 14) + '<span>重置本机档案</span></button></div>')
  const scroller = roots.sidebar.querySelector('.nav-body')
  scroller.scrollTop = previous
  const link = scroller.querySelector('[aria-current]')?.getBoundingClientRect()
  const area = scroller.getBoundingClientRect()
  if (link?.bottom > area.bottom) scroller.scrollTop += link.bottom - area.bottom + 8
  if (link?.top < area.top) scroller.scrollTop -= area.top - link.top + 36
}

function topbar(active, subpage) {
  const label = nav.find(([id]) => id === active)?.[1] || '服务总览'
  const overview = active === 'overview'
  const statusLink = monitoring && !managed ? '<a class="ss-overview" href="#/service-status">' + icon('pulse', 16) +
    '服务实测 <span data-status-summary></span>' + icon('chevron', 12) + '</a>' : ''
  const title = active === 'desk' ? '<strong>运行监测</strong>' : overview ? '<h1 class="topbar-title">服务总览</h1>' + statusLink :
    '<span>' + groups.find(([, ids]) => ids.includes(active))?.[0] + '</span>' + icon('chevron', 12) + '<strong>' + label + '</strong>' +
      (subpage ? icon('chevron', 12) + '<strong>' + escape(subpage) + '</strong>' : '')
  const snapshot = overview ? '<span class="snapshot">' + icon('clock', 15) + '档案快照 <b>12/16 12:30</b></span>' : ''
  roots.topbar.innerHTML = '<div class="breadcrumbs"><button class="icon-button mobile-menu" type="button" aria-label="切换导航" aria-expanded="' +
    drawerOpen + '" aria-controls="sidebar" data-action="menu">' + icon('menu') + '</button>' + title +
    '</div><div class="desk-head-actions"><span data-managed-customer></span>' +
    '<button class="desk-find" type="button" aria-label="搜索客户或功能" data-finder>' + icon('search',16) + '<span>搜索客户或功能</span><kbd>Ctrl K</kbd></button>' +
    (active === 'desk' ? '<span class="ss-source">本机部署</span>' : isRuntime(active) ? '<span class="ss-source">' + (active === 'service-status' ? '本机服务监测' : ['topology','mobile'].includes(active) ? '中心快照' : '本机部署') + '</span>' :
      '<div class="identity">' + snapshot + '<span class="demo-label"><i></i>本机部署</span></div>') + '</div>'
}

function activeRequest() {
  const session = store.session
  const item = session && request(session.requestId)
  return item?.status === 'active' && session.endsAt > Date.now() ? item : null
}

function scope(current, inWorkspace) {
  if (!current) {
    roots.scope.innerHTML = ''
    return
  }
  const customer = client(current.customer)
  roots.scope.innerHTML = '<section class="scope-bar" aria-label="客户协助上下文"><span class="scope-icon">' + icon('lock', 17) + '</span>' +
    '<div><strong>限时协助 · ' + escape(customer.name) + '</strong><span>' + escape(siteLabel(current, customer)) + ' · 仅告警通知策略草稿</span></div>' +
    '<span class="scope-time">' + icon('clock', 15) + '剩余 <b data-countdown>' + seconds(store.session.endsAt - Date.now()) + '</b></span>' +
    (inWorkspace ? '' : link(url('context', { id: current.id, customer: current.customer }), '协助工作区', 'button subtle')) +
    '<button type="button" class="button" data-action="end" data-id="' + current.id + '">结束协助</button></section>'
}

function overview() {
  const online = store.clients.reduce((total, item) => total + onlineCount(item), 0)
  const offline = store.clients.reduce((total, item) => total + offlineCount(item), 0)
  const pending = store.clients.reduce((total, item) => total + pendingCount(item), 0)
  const monitored = online + offline
  const totalSites = store.clients.reduce((total, item) => total + item.sites.length, 0)
  const urgent = store.incidents.filter(item => item.level === 3).length
  const stats = [
    ['客户平台', store.clients.length, totalSites + ' 个登记站点' + (pending ? ' · ' + pending + ' 个待接入' : ''), 'building', ''],
    ['离线站点', offline, online + ' 个站点在线', 'network', 'amber', url('customers', { status: 'offline' })],
    ['未恢复紧急告警', urgent, new Set(store.incidents.filter(item => item.level === 3).map(item => item.customer)).size + ' 家客户受影响', 'bell', 'red', url('customers', { status: 'critical' })],
    ['授权待续期', store.clients.filter(renewSoon).length, '未来 15 天内', 'calendar', ''],
    ['待客户批准协助', store.requests.filter(item => item.status === 'pending').length, store.requests.filter(item => item.status === 'approved').length + ' 项已批准', 'assist', ''],
  ]
  return '<section aria-label="汇总指标" class="kpis">' + stats.map(([label, value, caption, image, tone, destination]) => {
    const wrapper = destination ? 'a' : 'div'
    const unit = label === '客户平台' ? '家' : label.includes('站点') ? '个' : label.includes('告警') ? '条' : '项'
    return '<' + wrapper + ' class="kpi ' + tone + '"' + (destination ? ' href="' + destination + '"' : '') + '>' +
      '<span class="kpi-label">' + icon(image, 17) + label + (destination ? icon('arrowUp', 14) : '') +
      '</span><strong>' + value + '<small>' + unit + '</small></strong><span class="kpi-foot">' + caption + '</span></' + wrapper + '>'
  }).join('') + '</section>' +
    '<div class="overview-grid"><section class="panel trend-panel" aria-labelledby="trend-title"><header class="panel-head"><div><h2 id="trend-title">站点在线趋势</h2><p>历史快照 · 25 个已接入站点</p>' +
    '</div><div class="segment" aria-label="趋势时间范围"><button type="button" data-period="day" aria-pressed="' + (period === 'day') +
    '">近 24 小时</button><button type="button" data-period="week" aria-pressed="' + (period === 'week') + '">近 7 天</button></div></header>' +
    '<div class="trend-reading"><strong>' + (monitored ? (online / monitored * 100).toFixed(1) + '<small>%</small>' : '—') + '</strong><span>当前已接入站点在线率</span></div>' +
    '<div class="chart"><canvas id="chart" aria-label="历史快照中的站点在线数趋势" role="img"></canvas><div class="chart-tip" id="chart-tip" hidden>' +
    '</div></div><div class="legend"><span><i></i>在线站点</span><span><i></i>当时已接入站点</span></div></section>' +
    '<section class="panel exception-panel">' + panelHead('客户异常', '未恢复告警，按级别和持续时间排列') +
    '<div class="exception-list">' + store.incidents.slice(0, 5).map(event => {
      const item = client(event.customer)
      return '<a class="exception" href="' + url('customer', { id: item.id, back: 'overview', event: event.id }) + '"><span class="severity ' +
        tones[event.level] + '" aria-label="' + levels[event.level] + '"></span><span class="exception-name"><strong>' + event.label +
        '</strong><small>' + escape(item.name + ' · ' + item.sites[event.site].name) + '</small></span><span class="exception-age">' +
        event.age + icon('chevron', 14) + '</span></a>'
    }).join('') + '</div></section></div>' +
    '<section class="panel overview-customers">' + panelHead('近期客户状态', '最近登记的客户') +
    customerTable(store.clients.slice().reverse().slice(0, 4), { back: 'overview' }) + '</section>'
}

function customerTools(customer) {
  const actions = [['releases','站点版本'],['authorization','平台授权'],['tickets','服务工单']]
  return '<div class="customer-tools compact">' +
    actions.map(([page,label]) => '<a href="' + url(page,{customer}) + '">' + label + '</a>').join('') + '</div>'
}

function topologyCustomer(site) {
  const id = customerStation(site)?.id
  const customer = id && authorizedCustomers(store).find(item => item.id === id)
  if (!customer) return
  return { id, name: customer.name, actions: '<div class="tp-customer"><div>' +
    customerAccess(site.port,'打开客户平台','','button primary') + customerAccess(site.port,'值守屏','#/display','button subtle') +
    '</div>' + customerTools(id) + '</div>' }
}

const scopedPages = ['releases','authorization','tickets','inventory','assistance','records','sla']
function selectedCustomer(page, params) {
  if (page === 'ticket') return store.tickets.find(t => t.id === params.get('id'))?.customerId
  if (page === 'context') return request(params.get('id'))?.customer
  if (page === 'customer') return params.get('id')
  if (params.get('tab') === 'plans') return
  if (['sites','assistance-new',...scopedPages].includes(page))
    return params.get('customer') || ''
}
window.addEventListener('provider-scope', event => customerShortcuts(event.detail?.customer))
installFinder({
  icon, nav, groups, url, route, scopedPages, localSites, externalPages,
  customers: () => authorizedCustomers(store),
  current: () => roots.topbar.querySelector('[data-managed-customer]')?.dataset.id,
})

function customerShortcuts(id) {
  const current = id && authorizedCustomers(store).find(customer => customer.id === id)
  const holder = roots.topbar.querySelector('[data-managed-customer]')
  if (holder && holder.dataset.id !== (current?.id || '')) {
    holder.dataset.id = current?.id || ''
    holder.innerHTML = current ? '<a href="' + url('customer',{id:current.id}) + '" title="客户详情 · ' + escape(current.id) + '">' +
      icon('building',16) + '<strong>' + escape(current.name) + '</strong></a><button type="button" data-switch-customer>切换</button>' : ''
  }
  const local = current && localSites.find(item => item.id === current.id)
  for (const page of [...scopedPages,'gateway-points','topology']) {
    const anchor = roots.sidebar.querySelector('[data-page="' + page + '"]')
    if (!anchor) continue
    const runtime = isRuntime(page)
    anchor.href = url(page, runtime ? (local ? { instance: local.instance } : {}) : current ? { customer: current.id } : {})
    anchor.title = anchor.getAttribute('aria-label') + (current ? ' · ' + current.name : '')
    if (page === 'tickets') {
      const count = store.tickets.filter(ticket => ticket.status === 'submitted' && (!current || ticket.customerId === current.id)).length
      anchor.querySelector('.nav-count')?.remove()
      if (count) anchor.insertAdjacentHTML('beforeend', '<small class="nav-count" title="待受理">' + count + '</small>')
    }
  }
}

function customerTable(items, returnQuery) {
  if (!items.length) return empty('没有符合条件的客户。')
  return '<div class="table-scroll"><table class="customer-summary-table"><thead><tr><th>客户 / 平台</th><th>地区</th><th>站点状态</th><th>紧急告警</th>' +
    '<th>授权有效期</th><th>版本</th></tr></thead><tbody>' + items.map(item =>
      '<tr><td><a class="table-name" href="' + url('customer', { id: item.id, ...returnQuery }) + '">' + escape(item.name) +
      '</a><small class="table-sub">' + escape(item.id) + '</small></td><td>' + escape(item.city) + '</td><td><span class="status-tags">' +
      [onlineCount(item) && chip(onlineCount(item) + ' 在线', 'good'), offlineCount(item) && chip(offlineCount(item) + ' 离线', 'amber'),
        pendingCount(item) && chip(pendingCount(item) + ' 待接入', 'blue')].filter(Boolean).join('') +
      (item.sites.length ? '' : chip('未登记站点')) + '</span></td><td class="' + (criticalCount(item) ? 'text-red' : 'muted-text') + '">' +
      (criticalCount(item) || '—') + '</td><td><span class="' + (renewSoon(item) ? 'text-amber' : '') +
      '">' + escape(item.until) + '</span></td><td class="muted-text">' + escape(item.version) + '</td></tr>'
    ).join('') + '</tbody></table></div>'
}

// Read the centre's cached site reports. A customer record, including its example
// sites, is never evidence that a deployed service is reachable.
let customerSnapshot
const customerScopes = { local: '本机站点', demo: '本机档案', all: '全部' }
const customerFilters = { '': '全部状态', online: '在线', offline: '离线', gateway: '网关异常',
  renewal: '授权待续期', waiting: '工单待受理', pending: '待接入', critical: '有紧急告警' }
const customerTypes = { 18731: '综合站', 18741: '配电房', 18751: '光伏站', 18761: '储能站' }
const customerHealth = { healthy: '正常', degraded: '降级', down: '中断', unknown: '待确认' }
function customerStation(site) {
  if (site?.connection !== 'local') return
  return localSites.find(item => item.port === site.port && item.id === site.tenantId && item.instance === site.id)
}
function customerReport(port) {
  return customerSnapshot?.sites?.find(site => site?.port === port && customerStation(site))
}
function customerAccess(port, label = '打开客户平台', route = '', style = 'text-link') {
  return '<a class="' + style + '" href="http://127.0.0.1:' + port + '/'+ route + '" target="_blank" rel="noopener noreferrer">' +
    label + icon('arrowUp', 14) + '</a>'
}
function customerConnection(site) {
  if (!site) return chip(customerSnapshot === undefined && topology ? '读取中' : '待确认')
  if (site.status === 'down') return chip('服务中断','red')
  if (site.linkStatus === 'offline') return chip('管理失联','red')
  if (site.status === 'degraded') return chip('服务降级','amber')
  if (site.linkStatus === 'online') return chip('在线','good')
  return chip(site.linkStatus === 'delayed' ? '联络延迟' : '待联络','amber')
}
function customerGateway(site) {
  if (!site || site.status === 'down' || site.linkStatus !== 'online') return '网关待确认'
  const gateways = siteGateways(site)
  if (!gateways.length) return '未绑定网关'
  if (gateways.length > 1) return '网关正常 ' + gateways.filter(g => g.status === 'healthy').length + ' / ' + gateways.length
  return '网关' + (customerHealth[gateways[0].status] || '待确认')
}
function customerGatewayFault(site) {
  return site?.linkStatus === 'online' && site.status !== 'down' && siteGateways(site).some(g => ['down','degraded'].includes(g.status))
}
function customerQuery(params) {
  const q = (params.get('q') || '').slice(0,100)
  const status = Object.hasOwn(customerFilters,params.get('status')) ? params.get('status') : ''
  const scope = Object.hasOwn(customerScopes,params.get('scope')) ? params.get('scope') : q || status ? 'all' : 'local'
  return { q, status, scope }
}
function customerRows({ q, status, scope }) {
  const keyword = q.normalize('NFKC').trim().toLowerCase()
  return authorizedCustomers(store).flatMap(item => {
    const port = localSites.find(site => site.id === item.id)?.port
    if (scope === 'local' && !port || scope === 'demo' && port) return []
    const report = port && customerReport(port)
    const fields = [item.name,item.id,item.city,item.owner,port,customerTypes[port],report?.tenantName,report?.projectId,
      report?.name, report?.id, ...siteGateways(report).flatMap(g => [g.id, g.name]), ...item.sites.flatMap(site => [site.name, site.id])]
    if (keyword && !fields.some(field => String(field ?? '').normalize('NFKC').toLowerCase().includes(keyword))) return []
    const waiting = store.tickets.filter(ticket => ticket.customerId === item.id && ticket.status === 'submitted').length
    const matches = {
      online: port ? report?.linkStatus === 'online' && report.status !== 'down' : onlineCount(item),
      offline: port ? report?.linkStatus === 'offline' || report?.status === 'down' : offlineCount(item),
      gateway: customerGatewayFault(report),
      renewal: ['expiring','expired'].includes(authorizationTerms(item).status),
      waiting, pending: !port && pendingCount(item), critical: !port && criticalCount(item),
    }
    return status && !matches[status] ? [] : [{ item, port, report, waiting }]
  })
}

function customerResults(params) {
  const rows = customerRows(params)
  const status = customerSnapshot === null ? '中心快照暂不可用' : customerSnapshot?.generatedAt
    ? '状态更新于 ' + new Date(customerSnapshot.generatedAt).toLocaleTimeString('zh-CN',{ hour12:false }) : topology ? '正在读取运行状态' : '未接入中心快照'
  const caption = '<div class="crm-caption"><span>共 ' + rows.length + ' 项</span><span>' +
    (params.scope === 'demo' ? '本机档案仅保存在此浏览器' : status) + '</span></div>'
  if (!rows.length) return caption + '<div class="empty">未找到符合条件的客户。' + link('#/customers?scope=all','查看全部客户','text-link') + '</div>'
  return caption + '<div class="crm-directory" role="list" aria-label="客户清单">' +
    '<div class="crm-row crm-headers" aria-hidden="true"><span>客户与站点</span><span>运行状态</span><span>平台授权</span><span>待受理工单</span><span>操作</span></div>' +
    rows.map(({item,port,report,waiting}) => {
      const id = item.id
      const path = escape(url('customer',{id,...params}))
      const [label,tone] = authorizationStatuses[authorizationTerms(item).status]
      const stats = [onlineCount(item) && chip(onlineCount(item) + ' 在线','good'), offlineCount(item) && chip(offlineCount(item) + ' 离线','amber'),
        pendingCount(item) && chip(pendingCount(item) + ' 待接入')].filter(Boolean).join(' ')
      const faulty = customerGatewayFault(report)
      const connection = port ? customerConnection(report) + '<small' + (faulty ? ' class="crm-warning"' : '') + '>' + escape(customerGateway(report)) + '</small>' :
        (stats || chip('暂无站点')) + '<small>本机档案 · ' + escape(item.city) + '</small>'
      return '<article role="listitem" class="crm-row"' + (port ? ' data-local-customer="' + escape(id) + '"' : '') + '>' +
        '<div><a class="table-name" href="' + path + '">' + escape(item.name) + '</a><small>' +
        (port ? '本机 · ' + escape(id) + ' · ' + port : '档案 · ' + escape(id)) + '</small></div>' +
        '<div><span class="crm-column">运行状态</span>' + connection + '</div>' +
        '<div><span class="crm-column">平台授权</span>' + chip(label,tone) + '<small>' + escape(item.until) + ' 到期</small></div>' +
        '<div><a class="crm-ticket" href="' + escape(url('tickets',{customer:id})) + '">' + waiting + ' 张' +
        '<span class="crm-column">待受理工单</span></a></div>' +
        '<div class="crm-controls">' + (port
          ? '<a class="text-link" href="' + path + '">站点详情</a>' + customerAccess(port,'进入平台','','button subtle')
          : '<a class="button subtle" href="' + path + '">查看档案' + icon('chevron',14) + '</a>') + '</div></article>'
    }).join('') + '</div>'
}

function customers(params) {
  const query = customerQuery(params)
  return heading('客户与平台','',
    link(url('provision'), '新建客户', 'button subtle', 'building')) +
    '<section class="panel crm-list"><div class="filterbar"><div class="segment" id="customer-scope" role="group" aria-label="客户来源">' +
    Object.entries(customerScopes).map(([key,label]) => '<button type="button" data-customer-scope="' + key +
      '" aria-pressed="' + (query.scope === key) + '">' + label + '</button>').join('') +
    '</div><label class="search-control">' + icon('search', 17) + '<span class="sr-only">搜索客户</span>' +
    '<input type="search" id="customer-search" maxlength="100" placeholder="搜索客户、站点、编号或端口" value="' + escape(query.q) + '"' +
    (params.has('scope') ? ' data-scope="' + query.scope + '"' : '') + '></label>' +
    '<label class="inline-control">状态<select id="customer-status">' + Object.entries(customerFilters).map(([id, label]) =>
      '<option value="' + id + '"' + (id === query.status ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></label></div><div id="customer-results">' + customerResults(query) + '</div></section>'
}

function customerSiteFacts(port) {
  const site = customerReport(port)
  const gateways = siteGateways(site)
  const modes = [...new Set(gateways.map(g => g.mode === 'simulation' ? '网关生成' : g.mode === 'ingest' ? '设备接入' : '—'))]
  const stamp = n => Number.isFinite(n) && n > 0 ? new Date(n).toLocaleString('zh-CN', { hour12:false }) : '—'
  const devices = site?.linkStatus === 'online' && site.status !== 'down' && Number.isInteger(site.onlineDevices) && Number.isInteger(site.devices)
    ? site.onlineDevices + ' / ' + site.devices : '—'
  const facts = [['站点服务',customerConnection(site)],['部署版本',escape(site?.release || '—')],
    ['最近联络',stamp(site?.lastContactAt)],['采集网关',escape(customerGateway(site))],
    ['网关编号',escape(gateways.map(g => g.id).join('、') || '—')],['采集模式',modes.join('、') || '—'],
    ['在线设备',devices],['最近采样',stamp(site?.lastSampleAt)]]
  return '<dl class="facts">' + facts.map(([name,value]) => '<div><dt>' + name + '</dt><dd>' + value + '</dd></div>').join('') +
    '</dl>' + (site?.id ? '<div class="crm-foot">' + link(url('topology',{instance:site.id}),'在拓扑中定位','text-link','topology') +
      (gateways.length ? link(url('gateway-points',{instance:site.id}),'网关与点表','text-link','network') : '') + '</div>' :
    '<p class="crm-foot">' + (customerSnapshot === undefined && topology ? '正在读取中心快照…' : '未取得本机运行状态。') + '</p>')
}

function localCustomerDetail(item, port, back) {
  const id = item.id
  const access = (route, title, note, image) => '<a class="crm-task" target="_blank" rel="noopener noreferrer" href="http://127.0.0.1:' +
    port + '/#/' + route + '">' + icon(image) + '<span><strong>' + title + '</strong><small>' + note + '</small></span>' + icon('arrowUp',15) + '</a>'
  return '<a class="back-link" href="' + escape(back) + '">' + icon('back',16) + '返回客户清单</a>' +
    heading(escape(item.name), '本机站点 · ' + escape(id) + ' · 127.0.0.1:' + port,
      '<div class="actions">' + customerAccess(port,'打开值守屏','#/display','button subtle') + customerAccess(port,'打开客户平台','','button primary') + '</div>') +
    '<div class="crm-detail"><section class="panel">' + panelHead('现场状态') +
      '<div data-customer-report="' + port + '">' + customerSiteFacts(port) + '</div></section>' +
    '<section class="panel">' + panelHead('客户平台操作','将在客户平台打开，需相应账号权限。') +
      access('alarms','现场告警','查看异常和处理进度','alert') +
      access('workorders','工单中心','跟进现场运维任务','tickets') +
      access('devices','设备台账','查看设备和测点','network') +
      access('accounts','账号与权限','管理账号和权限组','user') +
      access('platform-authorization','授权信息','查看站点授权和使用情况','shield') + '</section></div>' +
    '<section class="panel crm-license">' + panelHead('服务方工具','',customerTools(id)) + '</section>'
}

function mountCustomerStatus() {
  const report = document.querySelector('[data-customer-report]')
  const list = document.querySelector('#customer-results')
  if (!report && !list) return
  const controller = new AbortController()
  let timer
  async function refresh() {
    if (!document.hidden) {
      let data
      try {
        const response = await fetch('/api/topology',{cache:'no-store',mode:'same-origin',
          signal: AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])})
        if (response.ok) data = await response.json()
      } catch { /* Unavailable status must not masquerade as an online project. */ }
      if (controller.signal.aborted) return
      customerSnapshot = Array.isArray(data?.sites) && Number.isFinite(data.generatedAt) ? data : null
      const focused = document.activeElement
      const href = focused?.getAttribute('href')
      const root = report || list
      const restore = href && root.contains(focused)
      if (list) list.innerHTML = customerResults(customerQuery(route().params))
      if (report) report.innerHTML = customerSiteFacts(Number(report.dataset.customerReport))
      if (restore) Array.from(root.querySelectorAll('a')).find(a => a.getAttribute('href') === href && a.className === focused.className)?.focus({preventScroll:true})
    }
    timer = setTimeout(refresh,15000)
  }
  void refresh()
  return () => { clearTimeout(timer); controller.abort(); customerSnapshot = undefined }
}

function detail(params) {
  const item = authorizedCustomers(store).find(entry => entry.id === params.get('id'))
  if (!item) return heading('找不到客户', '请返回客户清单重新选择。', link(url('customers'), '客户清单'))
  const port = localSites.find(site => site.id === item.id)?.port
  const query = customerQuery(params)
  if (!port && !params.has('scope')) query.scope = 'demo'
  const back = params.get('back') === 'overview' ? url('overview') : url('customers',query)
  if (port) return localCustomerDetail(item,port,back)
  const authorization = authorizationTerms(item)
  const incidents = store.incidents.filter(event => event.customer === item.id)
  const selection = incidents.find(event => event.id === params.get('event'))
  return '<a class="back-link" href="' + escape(back) + '">' + icon('back', 16) + '返回' + (params.get('back') === 'overview' ? '总览' : '客户清单') + '</a>' +
    heading(escape(item.name), escape('本机档案 · ' + item.id + ' · ' + item.city + (item.owner ? ' · 对接人 ' + item.owner : '')), '<div class="actions">' +
      customerLink(item.id) + link(url('sites', { customer: item.id }), '维护客户与站点', 'button subtle', 'building') +
      link(url('tickets', { customer: item.id }), '服务工单', 'button subtle', 'tickets') +
      link(url('releases', { customer: item.id }), '站点版本', 'button subtle', 'record') +
      link(url('authorization', { customer: item.id }), '管理授权', 'button primary', 'shield') + '</div>') +
    '<div class="detail-kpis"><div><span>登记站点</span><strong>' + item.sites.length + '<small>' + onlineCount(item) + ' 在线 · ' +
    offlineCount(item) + ' 离线 · ' + pendingCount(item) + ' 待接入</small></strong></div><div><span>未恢复紧急告警</span><strong class="' +
    (criticalCount(item) ? 'text-red' : '') + '">' + criticalCount(item) +
    '</strong></div><div><span>授权有效期</span><strong class="date-value">' + escape(item.until) + '</strong></div><div><span>实例版本</span><strong class="date-value">' +
    (item.version ? 'V' + escape(item.version) : '未部署') + '</strong></div></div><div class="detail-grid"><section class="panel">' + panelHead('客户站点', '档案记录，未连接客户现场。',
      link(url('inventory', { customer: item.id }), '项目与设备', 'button subtle', 'network')) +
    '<ul class="divided">' + item.sites.map(site => '<li><div><strong>' + escape(site.name) + '</strong><small>' + site.id +
      '</small></div><span>' + chip(...(siteStatus[site.status] || siteStatus.pending)) +
      '<small>' + (site.syncedAt ? '同步于 ' + escape(site.syncedAt) : '暂无同步记录') + '</small></span></li>').join('') + '</ul></section><section class="panel">' +
    panelHead('未恢复告警', '当前档案快照') + (incidents.length ? '<ul class="divided incident-detail">' + incidents.map(event =>
      '<li' + (selection?.id === event.id ? ' class="selected-event"' : '') + '><div><strong>' + event.label +
      '</strong><small>' + escape(item.sites[event.site].name + ' · ' + event.detail) + '</small></div><span>' +
      chip(levels[event.level], tones[event.level]) + '<small>' + event.age + '</small></span></li>').join('') + '</ul>' :
      '<div class="empty">' + icon('check', 22) + '<p>当前无未恢复告警。</p></div>') + '</section></div>' +
    '<section class="panel module-detail">' + panelHead('平台授权', escape(authorizationPlanLabel(store, item)),
      link(url('records', { customer: item.id, kind: 'authorization' }), '查看授权记录', 'text-link')) +
    '<dl class="facts"><div><dt>授权状态</dt><dd>' + chip(...authorizationStatuses[authorization.status]) +
    '</dd></div><div><dt>有效期</dt><dd>' + escape((authorization.startsAt ? authorization.startsAt + ' 至 ' : '截至 ') + authorization.endsAt) +
    '</dd></div><div><dt>站点配额</dt><dd>' + escape(quotaLabel(authorization.quotas.sites)) +
    '</dd></div><div><dt>账号配额</dt><dd>' + escape(quotaLabel(authorization.quotas.users)) + '</dd></div></dl>' +
    '<div class="module-tags">' + Object.entries(modules).map(([id, value]) => '<span>' + icon(authorization.modules.includes(id) ? 'check' : 'lock', 15) +
      value.name + '<small>' + (authorization.modules.includes(id) ? '已授权' : '未授权') + '</small></span>').join('') + '</div></section>' +
    '<section class="panel module-detail">' + panelHead('当前通知策略', '客户确认版本 V' + item.policyVersion,
      '<div class="actions">' + link(url('assistance', { customer: item.id }), '协助记录', 'text-link') +
      link(url('assistance-new', { customer: item.id }), '发起协助申请', 'button subtle', 'assist') + '</div>') +
    '<dl class="facts">' + policyFacts(item.policy) + '</dl></section>'
}

function customerOptions(current, all = false, includeTicketCustomer = false) {
  const choices = includeTicketCustomer ? ticketCustomers(store) : store.clients
  const invalid = current && !choices.some(item => item.id === current)
  return (all ? '<option value="">全部客户</option>' : '') +
    (invalid ? '<option selected value="' + escape(current) + '">客户不可用 · ' + escape(current) + '</option>' : '') +
    choices.map(item => '<option value="' + escape(item.id) +
    '"' + (current === item.id ? ' selected' : '') + '>' + escape(item.name + ' · ' + item.id) + '</option>').join('')
}

function assistance(params) {
  const id = params.get('customer') || ''
  const status = params.get('status') || ''
  const unsupported = id && !client(id)
  const scoped = store.requests.filter(item => !id || item.customer === id)
  const items = scoped.filter(item => !status || item.status === status)
  const start = link(url('assistance-new', { customer: id }), '发起协助申请', 'button primary', 'assist')
  const actions = unsupported ? '' : start
  const tabs = [['', '全部'], ['approved', '可进入'], ['active', '协助中'], ['pending', '待审批']]
    .map(([key,label]) => '<a href="' + escape(url('assistance',{customer:id,status:key})) + '"' + (status === key ? ' aria-current="true"' : '') +
      '>' + label + '<strong>' + (key ? scoped.filter(item => item.status === key).length : scoped.length) + '</strong></a>').join('')
  const filters = '<div class="service-filters"><label class="inline-control">客户<select id="assistance-customer">' + customerOptions(id, true, true) +
    '</select></label><label class="inline-control">状态<select id="assistance-status"><option value="">全部状态</option>' +
    Object.entries(requestStatus).map(([key, value]) => '<option value="' + key + '"' + (status === key ? ' selected' : '') + '>' +
      value[0] + '</option>').join('') + '</select></label></div>'
  const title = '<section class="service-page">' + heading('协助配置', '', actions) + '<section class="panel">' + filters
  if (unsupported) {
    const customer = recordCustomer(id)
    return title + '<div class="empty ticket-empty">' + (customer ?
      '<p>' + escape(customer) + ' 尚未接入协助审批。如需支持，请在该客户的工单页跟进。</p>' +
      link(url('tickets',{customer:id}), '查看服务工单', 'button primary') + link(url('records',{customer:id}), '查看服务记录') :
      '<p>找不到指定客户，请重新选择。</p>') + '</div></section></section>'
  }
  return title + '<nav class="service-queues" aria-label="按进度筛选协助">' + tabs + '</nav>' +
    '<div class="results-caption"><strong>' + items.length + '</strong> 项协助 · 客户审批后可限时编辑通知策略草稿</div>' +
    (items.length ? '<div class="assist-list">' + items.map(item => {
      const customer = client(item.customer)
      const [label, tone] = requestStatus[item.status]
      const draft = proposalStatus[item.draftStatus]
      let action = ''
      if (item.status === 'active') action = link(url('context', { id: item.id, customer: item.customer }), '继续协助', 'button primary')
      if (item.status === 'approved') action = '<button type="button" class="button primary" data-action="enter" data-id="' + item.id + '">进入协助' +
        icon('arrow', 16) + '</button>'
      if (['pending', 'approved'].includes(item.status)) action += '<button type="button" class="button subtle" data-action="cancel-assistance" data-id="' +
        item.id + '">撤回申请</button>'
      if (['rejected', 'revoked', 'cancelled', 'expired', 'ended'].includes(item.status)) {
        action = link(url('assistance-new', { customer: item.customer, prior: item.id }), '重新申请', 'button subtle')
      }
      if (item.status === 'pending' || item.draftStatus === 'awaiting') action = customerLink(item.customer) + action
      return '<article><div class="assist-meta"><span>' + escape(item.id) + '</span>' + chip(label, tone) + (draft ? chip(...draft) : '') +
        '</div><div class="assist-text"><h2>' + escape(customer.name + ' · ' + siteLabel(item, customer)) + '</h2><p>' + escape(item.reason) +
        '</p><small>' + escape(item.requested + ' · ' + item.applicant + ' · ' + item.scope + ' · ' + item.duration + ' 分钟') + '</small>' +
        (item.reply ? '<small class="customer-reply">客户回复 · ' + escape(item.reply) + '</small>' : '') +
        (item.draftReply ? '<small class="customer-reply">草稿回复 · ' + escape(item.draftReply) + '</small>' : '') +
        '</div>' + (action ? '<div class="assist-action">' + action + '</div>' : '') + '</article>'
    }).join('') + '</div>' : '<div class="empty ticket-empty"><p>' +
      (status ? '当前状态没有申请。' : '暂无申请。发起协助申请，选择客户站点并填写协助原因。') +
      '</p>' + (status ? link(url('assistance', {customer:id}), '查看全部状态') : '') + '</div>') + '</section></section>'
}

function assistanceForm(params) {
  const id = params.get('customer')
  const item = client(id)
  if (id && !item) return assistance(params)
  if (!item) return '<section class="service-page">' + heading('发起协助申请', '', link(url('assistance'), '返回协助配置', 'button subtle', 'back')) +
    '<section class="panel">' + panelHead('选择客户', '仅显示支持协助审批的客户。') +
    '<div class="form-body"><label class="stacked-control">客户平台<select id="assist-customer">' +
    '<option value="">请选择客户</option>' + customerOptions('') + '</select></label></div></section></section>'
  const preceding = request(params.get('prior'))
  const prior = preceding?.customer === item.id ? preceding : null
  const sites = item.sites.map(site => '<option value="' + escape(site.id) + '"' +
    (prior?.siteId === site.id ? ' selected' : '') + '>' + escape(site.name) + '</option>').join('')
  return '<a class="back-link" href="' + url('assistance', { customer: item.id }) + '">' + icon('back', 16) + '返回协助配置</a>' +
    heading('发起协助申请', '申请范围限于编辑告警通知策略草稿。') +
    '<div class="split-grid"><form class="panel" id="assist-form" data-revision="' + store.revision + '" data-customer="' + item.id +
    '" data-prior="' + (prior?.id || '') + '">' + panelHead('客户授权申请', escape(item.name + ' · ' + item.id)) +
    '<div class="form-body"><label class="stacked-control">客户平台<select id="assist-customer">' + customerOptions(item.id) +
    '</select></label><label class="stacked-control">站点<select name="site" required>' + sites +
    '</select></label>' + (sites ? '' : '<p class="muted-text">请先为该客户登记站点。</p>') +
    '<label class="stacked-control">预计协助时长<select name="duration">' + [15, 30, 60].map(minutes =>
      '<option value="' + minutes + '"' + (prior?.duration === minutes ? ' selected' : '') + '>' + minutes + ' 分钟</option>').join('') +
    '</select></label><label class="stacked-control">协助原因<textarea name="reason" maxlength="200" required rows="4" placeholder="说明拟核对的内容和申请原因">' +
    escape(prior?.reason || '') + '</textarea></label></div><footer class="form-foot">' +
    link(url('assistance', { customer: item.id }), '取消', 'button subtle', 'back') +
    '<button type="submit" class="button primary"' + (sites ? '' : ' disabled') + '>提交客户审批' + icon('arrow', 16) +
    '</button></footer></form><aside class="panel secondary-card">' + panelHead('客户审批', '申请提交后，请在客户侧查看审批结果。') +
    '<div class="aside-action">' + customerLink(item.id) + '</div></aside></div>'
}

function policyDescription(policy) {
  const severity = policy.levels.map(level => levels[level]).join('、') || '无'
  const delivery = policy.channels.map(channel => channels[channel]).join('、') || '无'
  return ['告警级别 · ' + severity, '接收渠道 · ' + delivery]
}

function policyFacts(policy) {
  return policyDescription(policy).map(row => {
    const [name, value] = row.split(' · ')
    return '<div><dt>' + name + '</dt><dd>' + value + '</dd></div>'
  }).join('')
}

function policyDiff(previous, next) {
  return ['告警级别', '接收渠道'].map((name, index) =>
    [name, policyDescription(previous)[index].split(' · ')[1], policyDescription(next)[index].split(' · ')[1]])
}

function choices(values, name, selected, numeric = false) {
  return Object.entries(values).map(([id, label]) => '<label class="small-choice"><input type="checkbox" name="' + name + '" value="' + id +
    '"' + (selected.includes(numeric ? Number(id) : id) ? ' checked' : '') + '><span>' + label + '</span></label>').join('')
}

function context(params, current) {
  const id = params.get('customer')
  if (!current || current.id !== params.get('id') || (id && id !== current.customer)) {
    return heading('协助未授权', '当前不存在该客户和站点的有效协助会话。', link(url('assistance', {customer:id}), '返回协助配置', 'button primary', 'back'))
  }
  const customer = client(current.customer)
  const site = siteLabel(current, customer)
  const draft = current.draft || customer.policy
  const closed = ['awaiting', 'approved'].includes(current.draftStatus)
  const draftState = proposalStatus[current.draftStatus]
  return '<a class="back-link" href="' + escape(url('assistance', {customer:customer.id})) + '">' + icon('back', 16) + '返回协助配置</a>' +
    heading('告警通知策略', escape(customer.name + ' · ' + site + ' · ' + current.id), '<div class="actions">' + customerLink(customer.id) +
    (draftState ? chip(...draftState) : chip('仅草稿', 'amber')) + '</div>') +
    '<div class="split-grid"><form class="panel" id="policy-form" data-revision="' + store.revision + '" data-request="' + current.id + '">' +
    panelHead('配置草稿', escape(current.draftReply || (current.draftStatus === 'awaiting' ? '草稿已交回客户。' :
      current.draftStatus === 'approved' ? '客户已确认，最新策略显示在右侧。' : '客户确认前沿用原策略。'))) +
    '<div class="form-body">' +
    '<fieldset class="option-group"' + (closed ? ' disabled' : '') + '><legend>告警级别</legend><div class="small-choices">' +
    choices({ 3: '紧急', 2: '严重', 1: '普通' }, 'level', draft.levels, true) + '</div></fieldset>' +
    '<fieldset class="option-group"' + (closed ? ' disabled' : '') + '><legend>接收渠道</legend><div class="small-choices">' +
    choices(channels, 'channel', draft.channels) + '</div></fieldset></div>' +
    (current.draftStatus === 'awaiting' ? '<footer class="form-foot"><button type="submit" name="draft" value="withdraw" class="button subtle">撤回草稿</button></footer>' :
      current.draftStatus === 'approved' ? '' : '<footer class="form-foot"><button type="submit" name="draft" value="save" class="button subtle">保存草稿</button>' +
      '<button type="submit" name="draft" value="handoff" class="button primary">交回客户确认' + icon('arrow', 16) + '</button></footer>') +
    '</form><aside class="panel secondary-card">' + panelHead('当前生效策略', '客户确认版本 V' + customer.policyVersion) + '<dl class="facts">' +
    policyFacts(customer.policy) + '</dl><div class="aside-action">' + link(url('records', { customer: customer.id }), '查看服务记录', 'text-link') +
    '</div></aside></div>'
}

function records(params) {
  const id = params.get('customer') || ''
  const kind = params.get('kind') || ''
  const role = params.get('role') || ''
  const outcome = params.get('outcome') || ''
  const ticket = params.get('ticket') || ''
  const roles = { provider: '服务方', customer: '客户方', system: '系统' }
  const audit = [...store.audit].sort((left, right) => right.time.localeCompare(left.time))
  const outcomes = [...new Set(audit.map(item => item.outcome))]
  const authorizationActions = ['开通客户平台', '更新客户套餐及授权', '更新服务套餐模板']
  const matchesKind = item => !kind || item.kind === kind ||
    (kind === 'authorization' && item.kind === 'provisioning' && authorizationActions.includes(item.action))
  const items = audit.filter(item => (!id || item.customer === id) && matchesKind(item) &&
    (!role || item.role === role) && (!outcome || item.outcome === outcome) &&
    (!ticket || (item.kind === 'ticket' && (item.ticketId === ticket || (!item.ticketId && item.description.startsWith(ticket + ' · '))))))
  const filtered = kind || role || outcome || ticket
  const reset = filtered ? link(url('records',{customer:id}), '重置筛选', 'text-link','refresh') : ''
  const source = ticket && store.tickets.find(item => item.id === ticket && (!id || item.customerId === id))
  const action = source ? link(url('ticket',{customer:source.customerId,id:source.id}), '返回工单', 'button subtle','back') : ''
  return '<section class="service-page">' + heading('服务记录', '', action) +
    '<section class="panel"><div class="service-filters"><label class="inline-control">客户<select id="record-customer">' + customerOptions(id, true, true) +
    '</select></label><label class="inline-control">类型<select id="record-kind"><option value="">全部类型</option>' +
    Object.entries(recordKinds).map(([key, label]) => '<option value="' + key + '"' + (key === kind ? ' selected' : '') + '>' + label +
      '</option>').join('') + '</select></label>' + reset +
    '<details class="ticket-advanced"' + (role || outcome ? ' open' : '') + '><summary>更多筛选</summary><div>' +
    '<label class="inline-control">角色<select id="record-role"><option value="">全部角色</option>' +
    Object.entries(roles).map(([key, label]) => '<option value="' + key + '"' + (key === role ? ' selected' : '') + '>' + label +
      '</option>').join('') + '</select></label><label class="inline-control">结果<select id="record-outcome"><option value="">全部结果</option>' +
    outcomes.map(value => '<option value="' + escape(value) + '"' + (value === outcome ? ' selected' : '') + '>' + escape(value) +
      '</option>').join('') + '</select></label></div></details>' + (ticket ? link(url('records', { customer: id, kind, role, outcome }), '清除工单筛选', 'text-link') : '') +
    '</div><div class="results-caption">' + (ticket ? '<span>' + escape(ticket) + '</span>' : '') + '<strong>' + items.length + '</strong> 条记录</div>' +
    (items.length ? '<div class="table-scroll" tabindex="0" role="region" aria-label="服务记录明细"><table class="service-audit"><thead><tr><th>时间</th><th>客户</th><th>操作</th><th>操作人</th><th>结果</th>' +
      '<th><span class="sr-only">查看</span></th></tr></thead><tbody>' + items.map(item => '<tr><td class="muted-text">' + item.time + '</td><td>' +
      escape(recordCustomer(item.customer) || (item.kind === 'provisioning' ? '服务套餐' : '平台设置')) + '</td><td><strong>' +
      escape(item.action) + '</strong><small class="table-sub">' + (recordKinds[item.kind] || item.kind) +
      '</small></td><td>' + escape(item.actor) + '</td><td>' + chip(item.outcome, /拒绝|撤|失效|失败/.test(item.outcome) ? 'muted' : /待|到期/.test(item.outcome) ? 'amber' : 'good') +
      '</td><td><button type="button" class="button small" data-action="audit" data-id="' + escape(item.id) + '">查看</button></td></tr>').join('') +
      '</tbody></table></div>' : '<div class="empty ticket-empty"><p>' +
      (filtered ? '没有符合条件的记录，重置筛选可查看当前客户的其他记录。' :
        id && !recordCustomer(id) ? '找不到指定客户，请重新选择。' : '暂无服务记录。工单处理、授权及配置变更会在这里留档。') +
      '</p>' + (!filtered && (!id || recordCustomer(id)) ? link(url('tickets',{customer:id}), '查看服务工单') : '') +
      '</div>') + '</section></section>'
}

function compareRows(items) {
  return '<div class="table-scroll"><table class="diff"><thead><tr><th>项目</th><th>当前生效</th><th>变更后</th></tr></thead><tbody>' +
    items.map(([label, previous, next]) => '<tr><th>' + escape(label) + '</th><td>' + escape(previous) + '</td><td><strong>' +
      escape(next) + '</strong></td></tr>').join('') + '</tbody></table></div>'
}

function showDialog({ title, subtitle, content, confirm, action, validate }) {
  dialogAction = action
  dialogValidate = validate
  roots.dialog.innerHTML = '<header><div><h2 id="dialog-title">' + escape(title) + '</h2>' + (subtitle ? '<p>' + escape(subtitle) + '</p>' : '') +
    '</div><button type="button" class="icon-button" aria-label="关闭弹窗" data-action="close">' + icon('x') + '</button></header>' +
    '<div class="dialog-content">' + content + '</div><footer><button type="button" autofocus class="button subtle" data-action="close">' +
    (confirm ? '返回修改' : '关闭') + '</button>' + (confirm ? '<button type="button" class="button primary" data-action="confirm">' +
      escape(confirm) + '</button>' : '') + '</footer>'
  roots.dialog.showModal()
}

function enterAssistance(id) {
  const item = request(id)
  if (!item || item.status !== 'approved' || item.approvedUntil <= Date.now() || store.session) {
    announce('当前无法开始该协助。')
    return
  }
  const customer = client(item.customer)
  const expectedRevision = store.revision
  showDialog({
    title: '进入限时协助', subtitle: customer.name + ' · ' + siteLabel(item, customer),
    content: '<p>客户已批准访问告警通知策略草稿。进入后可在 ' + item.duration + ' 分钟内整理草稿并交回客户确认。</p>',
    confirm: '进入协助',
    action: async () => {
      await updateAssistance({ customerId: item.customer, id, expectedRevision, action: 'enter' })
      go('context', { id: item.id, customer: item.customer })
    },
  })
}

function finishAssistance(id) {
  const item = activeRequest()
  if (!item || item.id !== id) return
  const expectedRevision = store.revision
  showDialog({
    title: '结束协助', subtitle: client(item.customer).name,
    content: '<p>结束后将关闭此协助权限。已交回或保存的草稿会保留。</p>',
    confirm: '结束协助',
    action: async () => {
      await updateAssistance({ customerId: item.customer, id, expectedRevision, action: 'end' })
      go('assistance', { customer: item.customer })
      announce('客户协助已结束。')
    },
  })
}

function cancelAssistance(id) {
  const item = request(id)
  if (!item) return
  const expectedRevision = store.revision
  showDialog({
    title: '撤回协助申请', subtitle: client(item.customer).name,
    content: '<p>撤回后将取消本次申请，客户也会看到处理结果。</p>',
    confirm: '撤回申请',
    action: async () => {
      await updateAssistance({ customerId: item.customer, id, expectedRevision, action: 'cancel' })
      announce('协助申请已撤回。')
    },
  })
}

async function submitAssistance(form) {
  const data = new FormData(form)
  await requestAssistance({
    customerId: form.dataset.customer, expectedRevision: Number(form.dataset.revision),
    siteId: data.get('site'), reason: data.get('reason'), duration: Number(data.get('duration')), priorId: form.dataset.prior || undefined,
  })
  go('assistance', { customer: form.dataset.customer })
  announce('申请已提交客户审批。')
}

function updatePolicy(form, intent) {
  const item = activeRequest()
  if (!item || item.id !== form.dataset.request) return announce('协助会话已关闭。')
  const expectedRevision = Number(form.dataset.revision)
  if (expectedRevision !== store.revision) return announce('本机记录有更新，请载入最新内容后重试。')
  const command = { customerId: item.customer, id: item.id, expectedRevision }
  const customer = client(item.customer)
  if (intent === 'withdraw') {
    showDialog({
      title: '撤回配置草稿', subtitle: customer.name, content: '<p>客户将看到草稿已撤回，现有策略继续生效。</p>',
      confirm: '撤回草稿', action: async () => {
        await updateProposal({ ...command, action: 'withdraw' })
        announce('草稿已撤回。')
      },
    })
    return
  }
  const data = new FormData(form)
  const next = { levels: data.getAll('level').map(Number).sort((a, b) => b - a), channels: data.getAll('channel') }
  if (!next.levels.length || !next.channels.length) {
    announce('请至少选择一级告警和一种通知渠道。')
    return
  }
  if (intent === 'handoff') {
    if (same(customer.policy, next)) {
      announce('草稿与现有策略相同。')
      return
    }
    showDialog({
      title: '将配置草稿交回客户', subtitle: customer.name + ' · ' + siteLabel(item, customer),
      content: compareRows(policyDiff(customer.policy, next)) + '<p>由客户在客户侧确认后生效。</p>',
      confirm: '交回客户确认',
      action: async () => {
        await updateProposal({ ...command, action: 'handoff', policy: next })
        announce('草稿已交回客户确认。')
      },
    })
    return
  }
  if (same(item.draft || customer.policy, next)) {
    announce('没有需要保存的草稿改动。')
    return
  }
  return updateProposal({ ...command, action: 'save', policy: next }).then(() => announce('通知策略草稿已保存。'))
}

function showArchitecture(params, active) {
  const root = roots.content
  let disposed = false
  let unmount
  root.innerHTML = '<p class="runtime-loading" role="status">正在加载…</p>'
  // A missing architecture bundle should never disable the service status page.
  const bundle = active === 'api' ? import('./api-console.js')
    : active === 'mobile' ? import('./mobile.js')
    : active === 'topology' ? import('./topology.js')
    : active === 'gateway-points' ? import('./gateway-points.js') : import('./architecture.js')
  bundle.then(({ mountArchitecture, mountGatewayPoints, mountTopology, mountApiConsole, mountMobile }) => {
    if (disposed) return
    if (mountApiConsole) unmount = mountApiConsole(root, { scope: 'provider' })
    else if (mountMobile) unmount = mountMobile(root, {
      icon, escape, chip, localSites, customerAccess,
    })
    else if (mountTopology) unmount = mountTopology(root, params.get('instance'), topologyCustomer, customerShortcuts)
    else if (mountGatewayPoints) unmount = mountGatewayPoints(root, params.get('instance'), announce)
    else unmount = mountArchitecture(root, {
      view: params.get('view'), instance: params.get('instance'), site: params.get('site'), device: params.get('device'),
    })
  }).catch(() => {
    if (!disposed) root.innerHTML = '<p class="runtime-loading" role="alert">部署页面加载失败，<a href="#/service-status">查看服务状态</a></p>'
  })
  return () => {
    disposed = true
    unmount?.()
  }
}

function render() {
  pageCleanup?.()
  pageCleanup = undefined
  chartCleanup?.()
  chartCleanup = undefined
  if (roots.dialog.open) roots.dialog.close()
  staleEditor = false
  const { page, params } = route()
  const active = ['customer', 'sites', 'provision'].includes(page) ? 'customers' : page === 'plans' ? 'authorization' : ['context', 'assistance-new'].includes(page) ? 'assistance' :
    page === 'ticket' ? 'tickets' :
    (nav.some(([id]) => id === page) ? page : home)
  sidebar(active)
  const customer = selectedCustomer(page, params)
  const subdivision = {
    customer: '客户详情', sites: '客户与站点维护', provision: '开通客户', context: '协助工作区', 'assistance-new': '发起申请',
    ticket: '工单详情',
  }
  topbar(active, subdivision[page])
  customerShortcuts(customer)
  if (active === 'releases') {
    scope(null)
    document.title = '站点版本 · 汇能智能'
    pageCleanup = mountReleases(roots.content,{customer,localSites,managed,icon})
    return
  }
  if (active === 'desk') {
    scope(activeRequest(),false)
    document.title = '平台监测 · 汇能智能'
    pageCleanup = mountDesk(roots.content,{state:store, icon, customerStation, localSites})
    return
  }
  if (isRuntime(active)) {
    scope(null)
    document.title = runtimePages.find(([id]) => id === active)[1] + ' · 汇能智能'
    if (active === 'notification-templates') {
      pageCleanup = mountNotificationTemplates(roots.content, { showDialog, announce, icon })
      return
    }
    pageCleanup = active !== 'service-status' ? showArchitecture(params, active) :
      mountStatus(roots.content, { port: monitoring.dataset.port, managed, instance: params.get('instance') })
    return
  }
  const summary = roots.topbar.querySelector('[data-status-summary]')
  if (summary) pageCleanup = mountStatus(summary, { compact: true })
  const current = activeRequest()
  scope(current, page === 'context' && params.get('id') === current?.id)
  const views = { overview, customers, customer: detail, assistance, 'assistance-new': assistanceForm, context, records }
  roots.content.innerHTML = ['provision', 'sites'].includes(page) ? provisioning.render(page, params) :
    ['authorization', 'plans'].includes(page) ? authorization.render(page, params) : ['tickets', 'ticket'].includes(page) ? serviceWorkorders.render(page, params) :
    page === 'sla' ? serviceSla.render(params) : page === 'knowledge' ? knowledge.render(params) :
    ['inventory', 'product-models'].includes(page) ? inventory.render(page, params) :
    (Object.hasOwn(views, page) ? views[page] : overview)(params, current)
  if (topology && (page === 'customers' || page === 'customer')) pageCleanup = mountCustomerStatus()
  provisioning.bind(roots.content)
  authorization.bind(roots.content)
  serviceWorkorders.bind(roots.content)
  serviceSla.bind(roots.content)
  knowledge.bind(roots.content)
  inventory.bind(roots.content)
  document.title = (nav.find(([id]) => id === active)?.[1] || '服务总览') + ' · 汇能智能'
  if (roots.content.querySelector('#chart')) chartCleanup = mountChart()
}

function updateCustomers(selectedScope) {
  const q = document.querySelector('#customer-search').value
  const status = document.querySelector('#customer-status').value
  const scope = selectedScope || customerQuery(route().params).scope
  const params = { q,status,scope }
  document.querySelectorAll('[data-customer-scope]').forEach(button => {
    button.setAttribute('aria-pressed',String(button.dataset.customerScope === scope))
  })
  history.replaceState(null, '', url('customers', params))
  document.querySelector('#customer-results').innerHTML = customerResults(params)
}

function showAudit(id) {
  const item = store.audit.find(entry => entry.id === id)
  if (!item) return
  showDialog({
    title: item.action, subtitle: (recordCustomer(item.customer) || '平台设置') + ' · ' + item.time,
    content: '<p>' + escape(item.description) + '</p><dl class="facts compact"><div><dt>操作人</dt><dd>' + escape(item.actor) +
      '</dd></div><div><dt>结果</dt><dd>' + escape(item.outcome) + '</dd></div></dl>' +
      (item.detail ? compareRows(item.detail) : item.before && item.after ? compareRows(policyDiff(item.before, item.after)) : ''),
  })
}

async function perform(action) {
  try { await action?.() } catch (error) { announce(error.message || '操作未完成。') }
}

function toggleDrawer() {
  drawerOpen = !drawerOpen
  document.body.classList.toggle('drawer-open', drawerOpen)
  roots.topbar.querySelector('[data-action="menu"]')?.setAttribute('aria-expanded', String(drawerOpen))
}

document.addEventListener('click', event => {
  if (drawerOpen && event.target.closest('#sidebar a[target="_blank"]')) toggleDrawer()
  const selectedScope = event.target.closest('[data-customer-scope]')?.dataset.customerScope
  if (selectedScope) {
    document.querySelector('#customer-search').dataset.scope = selectedScope
    return updateCustomers(selectedScope)
  }
  if (event.target.closest('.skip')) {
    event.preventDefault()
    roots.content.focus()
    return
  }
  const button = event.target.closest('[data-action], [data-period]')
  if (!button) return
  if (button.dataset.period) {
    period = button.dataset.period
    render()
    document.querySelector('[data-period="' + period + '"]')?.focus({ preventScroll: true })
    return
  }
  const { action, id } = button.dataset
  if (action === 'menu') {
    toggleDrawer()
  } else if (action === 'reset') {
    const revision = store.revision
    showDialog({
      title: '重置本机档案', content: '<p>客户、项目、设备、授权、协助记录和策略将恢复初始状态。</p>',
      confirm: '重置档案',
      action: async () => {
        await resetDemo(revision)
        period = 'day'
        go(home)
        announce('本机记录已恢复。')
      },
    })
  } else if (action === 'enter') enterAssistance(id)
  else if (action === 'end') finishAssistance(id)
  else if (action === 'cancel-assistance') cancelAssistance(id)
  else if (action === 'audit') showAudit(id)
  else if (action === 'reload-demo') render()
  else if (action === 'close') roots.dialog.close()
  else if (action === 'confirm') {
    if (dialogValidate && !dialogValidate()) return
    const work = dialogAction
    roots.dialog.close()
    dialogAction = undefined
    dialogValidate = undefined
    void perform(work)
  }
})

document.addEventListener('input', event => {
  if (event.target.id === 'customer-search') updateCustomers(event.target.dataset.scope || (event.target.value.trim() ? 'all' : 'local'))
  const form = event.target.closest('form[data-revision]')
  if (form) form.dataset.dirty = 'true'
})

document.addEventListener('change', event => {
  const id = event.target.id
  if (event.target.matches('[data-ticket-filter="customer"]')) customerShortcuts(event.target.value)
  if (id === 'customer-status') updateCustomers()
  else if (id === 'assist-customer') go('assistance-new', { customer: event.target.value })
  else if (id === 'assistance-customer' || id === 'assistance-status') {
    go('assistance', { customer: document.querySelector('#assistance-customer').value, status: document.querySelector('#assistance-status').value })
  } else if (['record-customer', 'record-kind', 'record-role', 'record-outcome'].includes(id)) {
    const previous = route().params
    go('records', { customer: document.querySelector('#record-customer').value, kind: document.querySelector('#record-kind').value,
      role: document.querySelector('#record-role').value, outcome: document.querySelector('#record-outcome').value,
      ticket: id === 'record-role' || id === 'record-outcome' ? previous.get('ticket') || '' : '' })
  }
})

document.addEventListener('submit', event => {
  const form = event.target
  if (!['policy-form', 'assist-form'].includes(form.id)) return
  event.preventDefault()
  if (form.id === 'policy-form') void perform(() => updatePolicy(form, event.submitter?.value || 'save'))
  else void perform(() => submitAssistance(form))
})

window.addEventListener('hashchange', () => {
  drawerOpen = false
  render()
  window.scrollTo({ top: 0, behavior: 'instant' })
  roots.content.focus({ preventScroll: true })
})

subscribeProviderState((latest, { remote }) => {
  store = latest
  const current = route()
  if (isRuntime(current.page) || current.page === 'releases') return
  const accessEnded = current.page === 'context' && activeRequest()?.id !== current.params.get('id')
  if (remote && !accessEnded && (roots.dialog.open || roots.content.querySelector('form[data-dirty="true"]'))) {
    if (!staleEditor) {
      staleEditor = true
      roots.content.insertAdjacentHTML('afterbegin', '<section class="sync-warning"><span>另一端已更新，当前表单仍保留，提交时会校验版本。</span>' +
        '<button type="button" data-action="reload-demo" class="button subtle">载入最新内容</button></section>')
      roots.dialog.querySelector('.dialog-content')?.insertAdjacentHTML('afterbegin', '<p>另一端已更新，请关闭并重新核对后提交。</p>')
    }
    return
  }
  render()
})

setInterval(() => {
  void advanceExpiry()
  if (store.session) {
    const counter = document.querySelector('[data-countdown]')
    if (counter) counter.textContent = seconds(store.session.endsAt - Date.now())
  }
}, 1000)
setInterval(() => serviceSla.tick(roots.content), 5000)

function mountChart() {
  const canvas = document.querySelector('#chart')
  const tooltip = document.querySelector('#chart-tip')
  const chart = trends[period]
  const context = canvas.getContext('2d')
  const scale = window.devicePixelRatio || 1
  let width
  let height
  let points
  let hover = null

  function draw() {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    if (w !== width || h !== height) {
      width = w
      height = h
      canvas.width = width * scale
      canvas.height = height * scale
    }
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.clearRect(0, 0, width, height)
    const left = 34
    const top = 12
    const right = width - 20
    const bottom = height - 28
    const y = count => bottom - (count - 18) / 8 * (bottom - top)
    const x = index => left + index * (right - left) / (chart.labels.length - 1)
    points = chart.values.map((value, index) => ({ x: x(index), y: y(value) }))

    context.lineWidth = 1
    context.font = '11px "Bahnschrift", "Segoe UI", sans-serif'
    context.fillStyle = '#9b9b9e'
    context.textBaseline = 'middle'
    context.textAlign = 'right'
    for (const value of [18, 20, 22, 24, 26]) {
      context.strokeStyle = '#303136'
      context.beginPath()
      context.moveTo(left, Math.round(y(value)) + 0.5)
      context.lineTo(right, Math.round(y(value)) + 0.5)
      context.stroke()
      context.fillText(String(value), left - 9, y(value))
    }
    context.textAlign = 'center'
    const spacing = Math.max(1, Math.ceil(chart.labels.length / (width > 580 ? 8 : 5)))
    const labelIndexes = chart.labels.map((_, index) => index).filter(index =>
      index === chart.labels.length - 1 || index % spacing === 0 && index <= chart.labels.length - 1 - spacing / 2)
    for (const index of labelIndexes) context.fillText(chart.labels[index], x(index), height - 11)
    const fill = context.createLinearGradient(0, top, 0, bottom)
    fill.addColorStop(0, 'rgba(117, 205, 219, 0.24)')
    fill.addColorStop(1, 'rgba(117, 205, 219, 0.01)')
    context.beginPath()
    connect()
    context.lineTo(right, bottom)
    context.lineTo(left, bottom)
    context.closePath()
    context.fillStyle = fill
    context.fill()

    context.beginPath()
    context.setLineDash([4, 4])
    context.strokeStyle = '#797b84'
    context.moveTo(left, y(25))
    context.lineTo(right, y(25))
    context.stroke()
    context.setLineDash([])
    context.beginPath()
    connect()
    context.strokeStyle = '#7bced9'
    context.lineWidth = 2
    context.stroke()
    const index = hover ?? points.length - 1
    const point = points[index]
    if (hover !== null) {
      context.beginPath()
      context.moveTo(point.x, top)
      context.lineTo(point.x, bottom)
      context.lineWidth = 1
      context.strokeStyle = '#737678'
      context.stroke()
    }
    context.beginPath()
    context.arc(point.x, point.y, hover === null ? 3 : 4, 0, Math.PI * 2)
    context.fillStyle = '#8bdae3'
    context.fill()
  }

  function connect() {
    context.moveTo(points[0].x, points[0].y)
    for (let index = 1; index < points.length; index += 1) {
      const before = points[index - 1]
      const point = points[index]
      const mid = (before.x + point.x) / 2
      context.bezierCurveTo(mid, before.y, mid, point.y, point.x, point.y)
    }
  }

  function move(event) {
    if (!points) return
    const start = points[0].x
    hover = Math.max(0, Math.min(points.length - 1, Math.round((event.offsetX - start) * (points.length - 1) / (points.at(-1).x - start))))
    tooltip.style.left = Math.min(width - 126, Math.max(4, points[hover].x - 52)) + 'px'
    tooltip.style.top = Math.max(4, points[hover].y - 44) + 'px'
    tooltip.textContent = chart.labels[hover] + ' · ' + chart.values[hover] + ' 站在线'
    tooltip.hidden = false
    draw()
  }

  function leave() {
    hover = null
    tooltip.hidden = true
    draw()
  }

  const observer = new ResizeObserver(draw)
  observer.observe(canvas)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerleave', leave)
  draw()
  return () => observer.disconnect()
}

render()
void advanceExpiry()
