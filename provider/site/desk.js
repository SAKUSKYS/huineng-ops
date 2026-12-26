// The desk consumes the same central snapshot as the topology. A remote node is
// never an editable local account, even if the two share a tenant identifier.
import { authorizedCustomers, authorizationTerms } from './authorization-state.js'
import { isLocalCustomer } from './state.js'

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c])
const enc = encodeURIComponent
const services = { healthy:'正常', degraded:'降级', down:'中断', unknown:'待确认' }
const connection = { online:'在线', delayed:'延迟', offline:'失联', pending:'待联络' }
const time = value => new Date(value).toLocaleTimeString('zh-CN', {hour12:false})
const stamp = value => {
  if (!Number.isFinite(value) || value <= 0) return '—'
  const then = new Date(value)
  return then.toDateString() === new Date().toDateString() ? time(value) :
    then.toLocaleDateString('zh-CN') + ' ' + time(value)
}
const health = state => ['healthy','online'].includes(state) ? 'good' : ['offline','down'].includes(state) ? 'red' : 'amber'
const status = state => '<span class="chip ' + health(state) + '"><i></i>' + (Object.hasOwn(connection,state) ? connection[state] :
  Object.hasOwn(services,state) ? services[state] : '待确认') + '</span>'
const action = (url, label) => '<a href="' + esc(url) + '">' + esc(label) + '</a>'
const byInstance = (page, site) => '#/' + page + '?instance=' + enc(site.id)
const byCustomer = (page, id) => '#/' + page + '?customer=' + enc(id)

// Remote v1 heartbeats and older local snapshots carry a single gateway.
export const siteGateways = site => Array.isArray(site?.gateways) ? site.gateways : site?.gateway ? [site.gateway] : []
export const gatewayState = (site, gateway) => site.connection !== 'local' && ['offline','pending'].includes(site.linkStatus)
  ? 'unknown' : gateway.status || 'unknown'

const localPort = site => Number.isInteger(site.port) && site.port > 0 && site.port <= 65535
const external = (port,path,label,icon) => '<a target="_blank" rel="noopener noreferrer" href="http://127.0.0.1:' +
  port + '/' + path + '">' + esc(label) + icon('arrowUp',14) + '</a>'

// Local custom deployments need no demo record. A partial match against a
// reserved site can never supply a customer shortcut.
export function allowedSite(site, registry) {
  const reserved = registry.filter(s => s.id === site.tenantId || s.port === site.port || s.instance === site.id)
  return !reserved.length || (reserved.length === 1 && reserved[0].id === site.tenantId &&
    reserved[0].port === site.port && reserved[0].instance === site.id)
}

export function mountReleases(root,{customer,localSites,managed,icon}) {
  const local = localSites.find(x => x.id === customer)
  root.innerHTML = '<div class="release-page"><div class="page-heading"><h1>站点版本</h1>' +
    (customer ? '<a class="button subtle" href="#/releases">所有站点</a>' : '') +
    '</div><section class="panel" data-release-list aria-live="polite"></section></div>'
  const body = root.querySelector('[data-release-list]')
  const empty = text => { body.innerHTML = '<p class="desk-empty">' + text + '</p>' }
  if (customer && !local) return empty('该客户未关联本机发布')
  if (!managed) return empty('运行清单未接入')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  async function load() {
    empty('读取运行版本…')
    try {
      const response = await fetch('/api/architecture',{cache:'no-store',mode:'same-origin',signal:controller.signal})
      if (!response.ok) throw Error()
      const {services} = await response.json()
      const stations = services.filter(s => s.role === 'customer' && (!customer ||
        (s.port === local.port && s.tenantId === customer && s.id === local.instance)))
      if (!stations.length) return empty('暂无匹配的运行实例')
      const field = (name,value) => '<div><dt>' + name + '</dt><dd>' + esc(value || '—') + '</dd></div>'
      body.innerHTML = stations.map(s => {
        const version = s.manifest?.status === 'available' ? s.manifest : null
        const here = s.connection !== 'remote' && localPort(s) && allowedSite(s,localSites)
        return '<article><header><div><h2>' + esc(s.name) + '</h2><small>' + esc(s.tenantId) + ' · ' + esc(s.id) +
          '</small></div>' + (here ? external(s.port,'#/settings?tab=api','API 调用',icon) + external(s.port,'','进入客户平台',icon) : '') + '</header>' + (version ?
          '<dl>' + field('项目',version.projectId) + field('发布版本',version.release) + field('前端',version.frontendVersion) +
          field('后端',version.backendVersion) + field('管理接口',version.managementApi) + field('数据结构',version.schemaVersion) + '</dl>' +
          (version.digest ? '<details><summary>版本校验值</summary><code>' + esc(version.digest) + '</code></details>' : '') :
          '<p>版本暂不可用</p>') + '</article>'
      }).join('')
    } catch {
      empty('运行清单不可用，<a href="#/service-status">查看服务状态</a>')
    } finally { clearTimeout(timeout) }
  }
  load()
  return () => { controller.abort(); clearTimeout(timeout) }
}

export function mountDesk(root, { state, icon, customerStation, localSites }) {
  const all = authorizedCustomers(state)
  const customers = new Map(all.map(c => [c.id, c]))
  const waiting = state.tickets.filter(t => ['submitted','processing'].includes(t.status))
  const ticketUrl = '#/tickets?queue=todo'
  const metric = (id, label, path) => '<a href="' + path + '"><span>' + label + icon('chevron',14) + '</span><strong data-metric="' + id + '">—</strong></a>'
  const tasks = waiting.slice().sort((a,b) => Number(b.status === 'submitted') - Number(a.status === 'submitted') || b.priority - a.priority)
    .map(t => ({ title:t.subject, note:customers.get(t.customerId)?.name,
      text:t.status === 'submitted' ? '受理' : '跟进', path:'#/ticket?id=' + enc(t.id) + '&queue=todo', urgent:t.priority===3 }))
  const grants = all.filter(c => isLocalCustomer(c.id) && ['expiring','expired'].includes(authorizationTerms(c).status))
    .map(c => ({title:c.name, note:'授权到期 ' + c.until, path:byCustomer('authorization',c.id), text:'续期'}))
  const records = [...state.audit].filter(item => isLocalCustomer(item.customer))
    .sort((a,b) => b.time.localeCompare(a.time)).slice(0,4)
  const recordList = records.map(r => '<a class="desk-record" href="' + esc(byCustomer('records',r.customer)) + '"><b>' +
    esc(r.action) + '</b><span>' + esc(customers.get(r.customer)?.name) + '</span><time>' + esc(r.time) + '</time></a>').join('')
  root.innerHTML = '<div class="desk"><div class="page-heading"><h1>平台监测</h1><div class="desk-actions">' +
    '<span data-desk-time role="status">读取中心快照…</span><button type="button" aria-label="刷新监测" class="button subtle" data-desk-refresh>' +
    icon('refresh',15) + '刷新</button></div></div>' +
    '<div class="desk-metrics">' + metric('sites','在线平台','#/topology') + metric('gateways','正常网关','#/gateway-points') +
    metric('devices','在线设备','#/inventory') + metric('waiting','待处理工单',ticketUrl) + '</div>' +
    '<div class="desk-body"><section class="panel desk-sites"><header class="panel-head"><h2>已接入平台</h2>' +
    '<a href="#/customers">客户与平台' + icon('chevron',14) + '</a></header><div data-desk-sites></div></section>' +
    '<section class="panel desk-queue"><header class="panel-head"><h2>待处理</h2><a href="' + ticketUrl + '">工单队列' + icon('chevron',14) +
    '</a></header><div data-desk-tasks></div></section>' +
    '<section class="panel desk-infra"><header class="panel-head"><h2>基础服务</h2><a href="#/service-status">服务状态' + icon('chevron',14) +
    '</a></header><div data-desk-infra></div></section>' +
    (records.length ? '<section class="panel desk-activity"><header class="panel-head"><h2>最近操作</h2>' +
      '<a href="#/records">服务记录' + icon('chevron',14) + '</a></header>' + recordList + '</section>' : '') +
    '</div></div>'
  const get = selector => root.querySelector(selector)
  const refresh = get('[data-desk-refresh]')
  // Avoid replacing focused links during background refresh.
  const update = (selector, html) => {
    const target = get(selector)
    if (target._html === html) return
    const focus = target.contains(document.activeElement) && document.activeElement.getAttribute('href')
    target.innerHTML = html
    target._html = html
    if (focus) Array.from(target.querySelectorAll('a')).find(a => a.getAttribute('href') === focus)?.focus({preventScroll:true})
  }
  function count(id, total, max) {
    update('[data-metric="' + id + '"]', total === null ? '—' : String(total) + (max == null ? '' : '<small> / ' + max + '</small>'))
  }
  count('waiting', waiting.length)
  const queue = issues => {
    const entries = [...issues, ...tasks, ...grants]
    update('[data-desk-tasks]',entries.map(item =>
      '<a href="' + esc(item.path) + '" class="desk-task"><span><b>' + esc(item.title) + '</b><small>' + esc(item.note) +
      '</small></span><em' + (item.urgent ? ' class="urgent"' : '') + '>' + esc(item.text) + icon('chevron',14) + '</em></a>').join('') ||
      '<div class="desk-clear">' + icon('check',22) + '暂无待处理事项</div>')
  }
  function show(snapshot) {
    const notices = []
    const sites = snapshot.sites
    let online = 0, ok = 0, gateways = 0, devices = 0, reachable = 0, reports = 0
    const rows = sites.map(site => {
      const mapped = customerStation(site)
      const customer = mapped && customers.get(mapped.id)
      const info = customer ? '#/customer?id=' + enc(customer.id) : byInstance('topology',site)
      const service = site.linkStatus === 'online' ? (site.status === 'healthy' ? 'online' : site.status) : site.linkStatus
      const group = siteGateways(site)
      const states = group.map(g => gatewayState(site, g))
      const healthy = states.filter(value => value === 'healthy').length
      const gateway = states.length < 2 ? (states.length ? status(states[0]) : '—') :
        '<span class="chip ' + (healthy === states.length ? 'good' : healthy ? 'amber' : 'red') +
        '"><i></i>' + healthy + ' / ' + states.length + ' 正常</span>'
      if (service === 'online') online++
      gateways += states.length
      ok += healthy
      const fault = service !== 'online' || healthy < states.length
      const affected = group.filter((g,i) => states[i] !== 'healthy').map(g => g.name || g.id)
      if (fault) notices.push({title:site.name, note:site.linkStatus === 'online' && affected.length ?
        '采集网关异常 · ' + affected.join('、') : '平台连接或服务异常',
        path:byInstance('topology',site), text:'排查', urgent:true})
      const hasData = site.linkStatus === 'online' && ['online','degraded'].includes(service) &&
        Number.isInteger(site.onlineDevices) && Number.isInteger(site.devices)
      if (hasData) {
        reports++
        devices += site.devices
        reachable += site.onlineDevices
        if (site.devices > site.onlineDevices && !fault) notices.push({title:site.name,note:(site.devices-site.onlineDevices)+' 台设备离线',
          path:customer ? byCustomer('inventory',customer.id) : info, text:'查看'})
      }
      const devicesText = hasData ? site.onlineDevices + ' / ' + site.devices : '—'
      const direct = site.connection === 'local' && localPort(site) && allowedSite(site,localSites)
      const access = direct ? external(site.port,'','进入客户平台',icon) +
        (customer ? external(site.port,'#/display','值守屏',icon) : action(info,'运行详情')) : action(info,'查看拓扑')
      const sample = hasData ? stamp(site.lastSampleAt) : '—'
      const mode = [...new Set(group.map(g => g.mode === 'simulation' ? '网关生成' : g.mode === 'ingest' ? '设备接入' : ''))].join('、')
      const version = site.release ? 'v' + site.release : '—'
      const range = hasData && site.devices > 0 ? '<span class="device-track"><i style="width:' +
        Math.min(100,Math.max(0,100*site.onlineDevices/site.devices)) + '%"></i></span>' : ''
      return '<tr><td><a class="desk-name" href="' + info + '">' + esc(site.name) + '</a><small>' +
        esc(site.connection === 'local' ? (customer?.id || site.id) : '远程 · 只读') + (mode ? ' · ' + mode : '') + '</small></td>' +
        '<td data-label="运行版本">' + (customer ? action(byCustomer('releases',customer.id),version) : esc(version)) + '</td>' +
        '<td data-label="平台">' + status(service) + '</td><td data-label="网关">' + gateway + '</td>' +
        '<td data-label="在线设备">' + (customer ? action(byCustomer('inventory',customer.id),devicesText) : devicesText) +
        range + '</td><td data-label="最近联络">' + stamp(site.lastContactAt) + '</td><td data-label="最近采样">' + sample +
        '</td><td><div class="desk-row-links">' + access + '</div></td></tr>'
    }).join('')
    count('sites',online,sites.length)
    count('gateways',ok,gateways)
    count('devices',reports ? reachable : null,devices)
    update('[data-desk-sites]',rows ? '<table aria-label="已接入平台"><thead><tr><th>客户平台</th><th>运行版本</th><th>服务</th><th>网关</th><th>在线设备</th><th>最近联络</th><th>最近采样</th><th>操作</th></tr></thead><tbody>' +
      rows + '</tbody></table>' : '<p class="desk-empty">暂无已接入平台</p>')
    update('[data-desk-infra]',snapshot.infrastructure.map(item => {
      if (item.status !== 'healthy') notices.push({title:item.name, note:'服务异常', path:'#/service-status', text:'排查', urgent:true})
      return '<a href="#/service-status"><b>' + esc(item.name) + '</b>' + status(item.status) +
        '<small>' + (Number.isFinite(item.latencyMs) ? esc(item.latencyMs) + ' ms' : '—') + '</small></a>'
    }).join(''))
    queue(notices)
    get('[data-desk-time]').textContent = '更新于 ' + time(snapshot.generatedAt)
  }
  let timeout, current, disposed = false
  async function load() {
    if (current || disposed) return
    clearTimeout(timeout)
    current = new AbortController()
    const guard = setTimeout(() => current.abort(),6000)
    refresh.disabled = true
    try {
      const response = await fetch('/api/topology',{cache:'no-store',mode:'same-origin',signal:current.signal})
      if (!response.ok) throw Error()
      const data = await response.json()
      if (disposed) return
      if (!Array.isArray(data.sites) || !Array.isArray(data.infrastructure) || !Number.isFinite(data.generatedAt) ||
          data.generatedAt <= 0 || data.sites.some(site => !site?.id || !site.name)) throw Error()
      show(data)
    } catch {
      if (disposed) return
      get('[data-desk-time]').textContent = '未取得运行状态'
      count('sites',null)
      count('gateways',null)
      count('devices',null)
      update('[data-desk-sites]','<p class="desk-empty">中心快照不可用，<a href="#/customers">进入客户管理</a></p>')
      update('[data-desk-infra]','<p class="desk-empty">状态待确认</p>')
      queue([{title:'站点状态暂不可用', note:'检查服务连接', path:'#/service-status', text:'排查'}])
    } finally {
      clearTimeout(guard)
      current = null
      if (!disposed) {
        refresh.disabled = false
        timeout = setTimeout(load,15000)
      }
    }
  }
  refresh.addEventListener('click', load)
  load()
  return () => { disposed = true; clearTimeout(timeout); current?.abort() }
}

// All routes remain shareable. Never keep an implicit customer in storage.
export function installFinder({ icon, nav, groups, url, route, scopedPages, localSites, customers, current, externalPages = [] }) {
  const dialog = document.createElement('dialog')
  dialog.id = 'service-finder'
  dialog.setAttribute('aria-label','搜索客户或功能')
  document.body.append(dialog)
  const aliases = { releases:'运行 版本 前端 后端 部署',authorization:'套餐 模块 续期 配额',
    inventory:'站点 台账 区域', assistance:'申请 审批 协助', 'gateway-points':'点位 采集',
    tickets:'报修 受理 处理', records:'审计 变更 操作 日志', customers:'客户管理 站点管理',
    mobile:'安卓 Android APP 平板 客户端 绑定 扫码', topology:'监控 连线 断网', 'service-status':'健康 节点 服务运行', 'product-models':'产品库', sla:'时限 超时' }
  let selected = 0
  function open(switching) {
    if (document.querySelector('dialog[open]')) return
    const currentId = current()
    const owner = customers().find(c => c.id === currentId)
    const local = localSites.find(item => item.id === currentId)
    const page = route().page
    const runtime = ['topology','gateway-points'].includes(page)
    const target = page === 'ticket' ? 'tickets' : scopedPages.includes(page) ? page : 'customer'
    const names = customers().filter(c => !switching || !runtime || isLocalCustomer(c.id)).map(c => ({
      name:c.name, context:(isLocalCustomer(c.id) ? '本机站点' : '客户档案') + ' · ' + c.id,
      extra:c.id === 'LOCAL-PARK' ? '综合能源管理站 园区' : '',
      path:switching && runtime ? url(page,{instance:localSites.find(s => s.id === c.id).instance}) :
        switching && target !== 'customer' ? url(target,{ customer:c.id }) : url('customer',{id:c.id}),
      current:switching && c.id === currentId
    }))
    const pages = nav.map(([id,label]) => {
      const scoped = owner && scopedPages.includes(id)
      const managed = local && ['gateway-points','topology'].includes(id)
      return { name:label, extra:aliases[id], context:scoped || managed ? owner.name : groups.find(([,ids]) => ids.includes(id))?.[0],
        path:url(id, scoped ? {customer:owner.id} : managed ? {instance:local.instance} : {}) }
    })
    pages.push(...externalPages)
    pages.push({name:'新建客户',extra:'新增 开通 创建',context:'本机档案',path:url('provision')})
    const groupsToSearch = switching ? [['切换客户',names]] : [['客户',names],['功能',pages]]
    dialog.innerHTML = '<div class="desk-query">' + icon('search') +
      '<input type="search" autocomplete="off" aria-label="搜索" placeholder="' + (switching ? '搜索客户名称或编号' : '输入客户、编号或功能') +
      '"><button type="button" aria-label="关闭搜索">' + icon('x') + '</button></div><div class="desk-hits"></div>'
    const input = dialog.querySelector('input')
    const hits = dialog.querySelector('.desk-hits')
    const anchors = () => [...hits.querySelectorAll('a')]
    function highlight(n) {
      const links = anchors()
      if (!links.length) return
      selected = (n + links.length) % links.length
      links.forEach((item,index) => item.classList.toggle('active',index === selected))
      if (n !== 0 || hits.scrollTop > 0) links[selected].scrollIntoView({block:'nearest'})
    }
    function filter() {
      const term = input.value.normalize('NFKC').trim().toLowerCase()
      hits.innerHTML = groupsToSearch.map(([name,items]) => {
        const rows = items.filter(item => [item.name,item.context,item.extra].join(' ').normalize('NFKC').toLowerCase().includes(term))
          .filter(item => switching || term || name !== '客户' || !item.context.startsWith('客户档案'))
        return !rows.length ? '' : '<h3>' + name + '</h3>' + rows.map(item =>
          '<a href="' + esc(item.path) + '"' + (item.newTab ? ' target="_blank" rel="noopener"' : '') + '><b>' + esc(item.name) + '</b><small>' + esc(item.current ? '当前客户' : item.context) +
          '</small>' + icon(item.newTab ? 'arrowUp' : 'chevron',14) + '</a>').join('')
      }).join('') || '<p class="desk-empty">没有匹配结果</p>'
      hits.scrollTop = 0
      highlight(0)
    }
    input.oninput = filter
    input.onkeydown = e => {
      if (e.isComposing) return
      if (e.key === 'Enter') { e.preventDefault(); anchors()[selected]?.click() }
      if (['ArrowUp','ArrowDown'].includes(e.key)) {
        e.preventDefault()
        highlight(selected + (e.key === 'ArrowUp' ? -1 : 1))
      }
    }
    dialog.querySelector('button').onclick = () => dialog.close()
    hits.onclick = e => { if (e.target.closest('a')) dialog.close() }
    filter()
    dialog.showModal()
    input.focus()
  }
  document.addEventListener('click',e => {
    if (e.target.closest('[data-finder]')) open(false)
    if (e.target.closest('[data-switch-customer]')) open(true)
  })
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      dialog.open ? dialog.close() : open(false)
    }
  })
  window.addEventListener('hashchange',() => dialog.close())
}
