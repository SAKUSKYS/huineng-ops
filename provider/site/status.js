// The standalone monitor only serves this module, status.css and status.html.
const labels = { healthy: '正常', degraded: '降级', down: '中断', unknown: '待确认' }
const roles = { provider: '运维层', customer: '客户层', gateway: '采集层', monitor: '监测层', control: '控制中心', website: '官网' }
const components = { api: '接口', frontend: '页面', database: '存储', collector: '数据采集' }
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
const paths = {
  refresh: 'M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4m-2 6a8 8 0 0 0 14 4',
  open: 'M10 5H4v15h15v-6M13 4h7v7m0-7L9 15',
  next: 'm9 6 6 6-6 6',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 6 6',
  provider: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h2m-2 10h2',
  customer: 'M3 4h18v13H3zM12 17v4m-4 0h8',
  monitor: 'M2 12h5l3-9 4 18 3-9h5',
  gateway: 'M12 11v10m-4 0h8m-9-5a7 7 0 1 1 10 0M9 13a4 4 0 1 1 6 0M11 10h2',
  control: 'M12 3 4 6v6q0 6 8 10 8-4 8-10V6zM8 12l3 3 5-6',
  website: 'M3 4h18v16H3zM3 9h18M6 6h1m2 0h1',
}
const icon = name => `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
const validStatus = key => Object.hasOwn(labels, key) ? key : 'unknown'
const count = n => Number.isInteger(n) && n >= 0 ? n.toLocaleString('zh-CN') : '—'
const latency = n => Number.isFinite(n) && n >= 0 ? n + ' ms' : '—'
const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN
const pad = n => String(n).padStart(2, '0')
function time(value, short = false) {
  const d = new Date(timestamp(value))
  if (!Number.isFinite(+d)) return '—'
  const clock = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':')
  return short ? clock : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${clock}`
}

function duration(n) {
  if (!Number.isFinite(n) || n < 0) return '—'
  return (n >= 86400 ? Math.floor(n / 86400) + ' 天 ' : '') +
    [Math.floor(n / 3600) % 24, Math.floor(n / 60) % 60, Math.floor(n) % 60].map(pad).join(':')
}

function validate(data) {
  if (!Array.isArray(data?.services) || !Array.isArray(data.events) ||
      !Number.isFinite(timestamp(data.generatedAt)) ||
      !Number.isFinite(data.intervalSeconds) || data.intervalSeconds <= 0 ||
      !Number.isFinite(data.staleAfterSeconds) || data.staleAfterSeconds <= 0 ||
      data.services.some(s => !s?.id || !s.name || !Object.hasOwn(roles, s.role) ||
        !Array.isArray(s.history) || s.history.some(h => !h) ||
        (s.components != null && (!Array.isArray(s.components) || s.components.some(c => !c)))) ||
      data.events.some(e => !e?.serviceId)) throw new Error('Invalid status snapshot')
  return data
}

// Re-evaluate freshness even with auto-refresh paused or an outstanding request.
function effectiveStatus(service, snapshot, now) {
  const at = timestamp(service.checkedAt)
  const cutoff = snapshot.staleAfterSeconds * 1000
  const age = now - at
  const stale = !Number.isFinite(at) || age > cutoff || age < -5000 ||
    Math.abs(now - timestamp(snapshot.generatedAt)) > cutoff
  const status = stale ? 'unknown' : validStatus(service.status)
  const state = status !== 'unknown' ? labels[status] : service.checkedAt ? '已过期' : '待采样'
  return { ...service, status, state }
}

function historyBand(history) {
  const points = history.slice(-60)
  if (!points.length) return '<span class="ss-muted">暂无采样</span>'
  // One segment per observation. Empty slots are never extrapolated as uptime.
  return `<span class="ss-band" aria-label="最近 ${points.length} 次采样，最新在右">
    ${'<i></i>'.repeat(60 - points.length)}${points.map(h => {
      const state = validStatus(h.status)
      return `<i data-health="${state}" title="${time(h.checkedAt)} · ${labels[state]} · ${latency(h.latencyMs)}"></i>`
    }).join('')}</span>`
}

function marker(status, text = labels[status]) {
  return `<span class="ss-mark" data-health="${status}">${text}</span>`
}

function serviceRow(s, selected) {
  const fresh = s.status !== 'unknown'
  const summary = fresh && s.summary
  const tenant = s.tenantName || s.tenantId
  const subtitle = summary ? `${count(summary.sites)} 站 · ${count(summary.devices)} 台${summary.simulated ? ' · 网关生成' : ''}` : ''
  const uptime = s.samples24h > 0 && Number.isFinite(s.uptime24h) ? s.uptime24h.toFixed(2) + '%' : '—'
  return `<button class="ss-row" data-instance="${escape(s.id)}" aria-pressed="${selected}" aria-controls="ss-detail">
    <span class="ss-instance">${icon(s.role)}<span><strong>${escape(s.name)}</strong>
      <small>${roles[s.role]} · ${countPort(s.port)}${tenant ? ' · ' + escape(tenant) : ''}</small></span></span>
    <span>${marker(s.status, s.state)}${subtitle ? '<small>' + subtitle + '</small>' : ''}</span>
    <span class="ss-stat"><small class="ss-mobile">检测耗时</small>${fresh ? latency(s.latencyMs) : '—'}</span>
    <span class="ss-stat"><small class="ss-mobile">24h 可用率</small>${uptime}</span>
    <span class="ss-timeline">${historyBand(s.history)}<small>近 ${Math.min(60, s.history.length)} 次 · 最新在右</small></span>
    <span class="ss-stat"><small class="ss-mobile">最后采样</small>${time(s.checkedAt, fresh)}</span>
    ${icon('next')}</button>`
}

function countPort(port) {
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : '—'
}

function facts(list) {
  return `<dl>${list.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

// Unassigned instances must not be merged on a display name alone.
const tenantKey = s => s.tenantId || 'instance:' + s.id
const metric = n => n == null ? '未提供' : count(n)

function hierarchy(visible, active) {
  const providers = visible.filter(s => ['provider', 'control', 'website'].includes(s.role))
  const monitors = visible.filter(s => s.role === 'monitor')
  const clients = visible.filter(s => s.role === 'customer')
  const gateways = visible.filter(s => s.role === 'gateway')
  const tenants = new Map()
  for (const s of clients) {
    const key = tenantKey(s)
    if (!tenants.has(key)) tenants.set(key, [])
    tenants.get(key).push(s)
  }
  const normal = services => services.filter(s => s.status === 'healthy').length
  function node(s) {
    const fresh = s.status !== 'unknown' && s.status !== 'down'
    const data = fresh && s.summary
    let summary = escape(fresh ? s.message : s.state)
    if (s.role === 'gateway') summary = (s.mode === 'ingest' ? '设备上报' : '网关生成') + ' → ' + escape(s.customerId)
    if (s.role === 'customer') {
      summary = data ? `站点 ${metric(data.sites)}　设备 ${metric(data.devices)}　在线 ${metric(data.onlineDevices)}${data.simulated ? ' · 网关生成' : ''}` :
        '站点与设备 · ' + (fresh ? '未提供' : '暂无有效采样')
    }
    return `<button class="ss-node" data-instance="${escape(s.id)}" aria-controls="ss-detail" aria-pressed="${active === s}">
      <span class="ss-instance">${icon(s.role)}<span><strong>${escape(s.name)}</strong>
      <small>${escape(s.id)} · ${countPort(s.port)}</small></span></span>
      <span class="ss-node-info">${summary}</span>${marker(s.status, s.state)}
      <span class="ss-node-latency">${s.status === 'unknown' ? '—' : latency(s.latencyMs)}</span>${icon('next')}</button>`
  }
  const branches = Array.from(tenants.values(), instances => {
    const first = instances[0]
    return `<div class="ss-branch"><div class="ss-tenant"><strong>${escape(first.tenantName || first.tenantId || '未分配客户')}</strong>
      ${first.tenantName && first.tenantId ? '<small>' + escape(first.tenantId) + '</small>' : ''}
      <span>${normal(instances)} / ${instances.length} 平台正常</span></div>
      ${instances.map(node).join('')}</div>`
  }).join('')
  return `<div class="ss-tree">
    ${providers.length || clients.length ? `<div class="ss-layer"><strong>服务方</strong>
      <span>${tenants.size} 家客户 · ${clients.length} 个客户平台 · ${normal(clients)} 个正常</span></div>
      ${providers.map(node).join('')}${branches}` : ''}
    ${gateways.length ? '<div class="ss-layer"><strong>采集网关</strong></div>' + gateways.map(node).join('') : ''}
    ${monitors.length ? '<div class="ss-layer"><strong>独立监测</strong></div>' + monitors.map(node).join('') : ''}
  </div>`
}

function details(s, managed) {
  if (!s) return '<div class="ss-empty">未选择实例</div>'
  const fresh = s.status !== 'unknown'
  const summary = fresh && s.summary
  const dependencies = fresh ? (s.components || []).filter(c => Object.hasOwn(components, c.key)) : []
  const tenant = [s.tenantName, s.tenantId].filter(Boolean).join(' · ')
  const info = fresh ? s.message : s.checkedAt ? '采样已过期，请重新检测' : '等待首次采样'
  const name = managed && s.role === 'customer'
    ? `<a class="ss-architecture-link" href="#/architecture?${new URLSearchParams({ instance: s.id })}" title="在平台架构中查看">${escape(s.name)}${icon('next')}</a>`
    : escape(s.name)
  return `<header class="ss-head"><h2>实例详情</h2>${marker(s.status, s.state)}</header>
    <div class="ss-info"><strong>${name}</strong><span>${escape(s.id)} · ${countPort(s.port)}</span></div>
    ${tenant ? `<p class="ss-description">${escape(tenant)}</p>` : ''}
    <p class="ss-description">${escape(info)}</p>
    ${facts([['运行时长', duration(fresh ? s.uptimeSeconds : null)], ['连续失败', count(fresh ? s.consecutiveFailures : null)],
      ['上次正常', time(s.lastSuccessAt)], ['24h 平均响应', latency(s.avgLatency24h)],
      ['24h 采样', count(s.samples24h)], ['最后采样', time(s.checkedAt)]])}
    ${summary ? `<div class="ss-assets"><strong>站点与设备</strong><span>${summary.simulated ? '网关生成' : '采集数据'} · ${summary.simulated && summary.lastSampleAt == null ? '暂无采样' : time(summary.lastSampleAt)}</span></div>
      ${facts([['站点', metric(summary.sites)], ['设备', metric(summary.devices)], ['在线设备', metric(summary.onlineDevices)]])}` :
        s.role === 'customer' ? '<p class="ss-description">站点与设备 · ' + (fresh && s.status !== 'down' ? '未提供' : '暂无有效采样') + '</p>' : ''}
    ${dependencies.length ? '<div class="ss-deps">' + dependencies.map(c => `<div><strong>${components[c.key]}</strong>
      ${marker(validStatus(c.status))}<span>${escape(c.message)}</span></div>`).join('') + '</div>' : ''}`
}

function trend(s, interval) {
  const history = s?.history.slice(-60) || []
  const valid = p => p && ['healthy', 'degraded'].includes(p.status) &&
    Number.isFinite(timestamp(p.checkedAt)) && Number.isFinite(p.latencyMs) && p.latencyMs >= 0
  const available = history.filter(valid)
  const title = `<header class="ss-head"><h2>响应时间 <small>ms</small></h2><small>${escape(s?.name)}</small></header>`
  if (!available.length) return title + '<div class="ss-empty">暂无有效响应样本</div>'
  const first = timestamp(history[0].checkedAt)
  const last = timestamp(history.at(-1).checkedAt)
  const peak = Math.max(...available.map(p => p.latencyMs))
  const ceiling = Math.max(1, Math.ceil(peak * 1.15))
  const points = history.map((p, i) => valid(p) ? {
    x: last > first ? (timestamp(p.checkedAt) - first) / (last - first) * 500 : 250,
    y: 100 - p.latencyMs / ceiling * 100,
    start: !valid(history[i - 1]) || timestamp(p.checkedAt) - timestamp(history[i - 1].checkedAt) > interval * 1600,
  } : null)
  // Keep gaps at failed checks, missing observations and sampler restarts.
  const path = points.map((point, i) => {
    if (!point) return ''
    if (point.start) return `M${point.x} ${point.y}`
    const before = points[i - 1]
    const mid = (before.x + point.x) / 2
    return `C${mid} ${before.y} ${mid} ${point.y} ${point.x} ${point.y}`
  }).join('')
  const dots = points.map((point, i) => {
    if (!point) return ''
    const size = !points[i + 1] || points[i + 1].start ? 3 : 1.5
    return `<circle cx="${point.x / 5}%" cy="${point.y}%" r="${size}"><title>${time(history[i].checkedAt)} · ${latency(history[i].latencyMs)}</title></circle>`
  }).join('')
  const latest = available.at(-1)
  return title + `<div class="ss-trend-meta"><strong>${latency(latest.latencyMs)}</strong>
    <span>${available.length === 1 ? '单点采样' : available.length + ' 次响应'} · 最近有效 ${time(latest.checkedAt)}</span></div>
    <div class="ss-chart" role="img" aria-label="最近 ${history.length} 次探测，${available.length} 次有效响应，峰值 ${latency(peak)}">
      <small>${ceiling}</small><small>0</small>
      <svg width="100%" height="100%" aria-hidden="true">
        <svg width="100%" height="100%" viewBox="0 0 500 100" preserveAspectRatio="none">
          <path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
        </svg>${dots}
      </svg></div>
    <div class="ss-axis"><small>${time(history[0].checkedAt, true)}</small><small>${history.length > 1 ? time(history.at(-1).checkedAt, true) : ''}</small></div>`
}

function eventRows(events) {
  if (!events.length) return '<div class="ss-empty">暂无状态变更</div>'
  return events.map(e => {
    const from = validStatus(e.fromStatus)
    const to = validStatus(e.toStatus)
    return `<button class="ss-event" data-event="${escape(e.id)}" data-instance="${escape(e.serviceId)}" aria-controls="ss-detail">
      <span class="ss-event-state">${marker(to, to === 'healthy' ? '恢复' : labels[to])}<small>${labels[from]} → ${labels[to]}</small></span>
      <span><strong>${escape(e.serviceName)}</strong><small>${escape(e.message)}</small></span>
      <time>${time(e.at)}</time>${icon('next')}</button>`
  }).join('')
}

function dashboard(port) {
  const external = countPort(Number(port)) !== '—' ?
    `<a href="http://127.0.0.1:${Number(port)}/" target="_blank" rel="noopener noreferrer">独立监测${icon('open')}</a>` : ''
  return `<div class="ss-dashboard">
    <header class="ss-toolbar"><div><h1>${document.body.classList.contains('ss-standalone') ? '汇能节点状态' : '服务状态'}</h1><p id="ss-period"></p></div>
      <div class="ss-actions">${external}<label><input type="checkbox" id="ss-auto" checked>自动刷新</label>
      <button id="ss-check">${icon('refresh')}<span>立即检测</span></button></div>
    </header>
    <p id="ss-message" role="status"></p>
    <div id="ss-result" hidden>
      <div class="ss-summary" role="group" aria-label="按服务状态筛选">
        ${Object.entries({ all: '全部实例', ...labels }).map(([key, label]) =>
          `<button data-filter="${key}" aria-pressed="${key === 'all'}">${key === 'all' ? label : marker(key, label)}<strong>—</strong></button>`
        ).join('')}
      </div>
      <div class="ss-workspace"><div class="ss-directory">
      <section class="ss-list"><header class="ss-head"><div class="ss-views"><h2>服务实例 <small id="ss-total"></small></h2>
        <div role="group" aria-label="实例视图"><button data-view="list" aria-pressed="true">列表</button>
          <button data-view="tree" aria-pressed="false">层级</button></div></div>
        <div class="ss-filters"><select id="ss-role" aria-label="服务层级"><option value="">全部层级</option>
          ${Object.entries(roles).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
          <select id="ss-tenant" aria-label="按客户筛选" hidden></select>
          <label>${icon('search')}<input id="ss-search" type="search" placeholder="名称、编号或端口" aria-label="筛选实例"></label></div>
      </header>
      <div class="ss-columns"><span>实例 / 层级 · 端口</span><span>当前状态</span><span>检测耗时</span>
        <span title="近 24 小时正常采样占比">24h 可用率</span><span>采样记录</span><span>最后采样</span></div>
      <div id="ss-rows"></div></section>
          <section class="ss-log"><header class="ss-head"><h2>状态变更</h2><small>全部实例 · 最多 100 条</small></header>
          <div id="ss-events"></div></section></div>
        <aside id="ss-dock" aria-label="所选服务实例">
          <div id="ss-panel">
            <div class="ss-controls">
              <span id="ss-position" aria-live="polite"></span>
              <button type="button" id="ss-prev">上一个</button>
              <button type="button" id="ss-next">下一个</button>
              <button type="button" id="ss-dismiss" aria-label="关闭实例详情" autofocus>关闭</button>
            </div>
            <section id="ss-detail"></section>
            <section id="ss-trend"></section>
          </div>
        </aside>
        <dialog id="ss-drawer" aria-label="服务实例详情"></dialog>
      </div>
    </div>
  </div>`
}

// Mounted in the provider shell (either as a summary or full view) and the independent page.
export function mountStatus(root, { compact = false, port, managed = false, instance } = {}) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  root.innerHTML = compact ? '读取中' : dashboard(port)
  const field = name => root.querySelector('#ss-' + name)
  const check = field('check')
  const auto = field('auto')
  let snapshot, request
  let selected = instance
  let filter = 'all'
  let view = 'list'
  let rows = []
  let notice = ''
  let nextPoll = 0
  let signature
  let displayed = []
  let activeIndex = -1
  let initial = !!instance
  const drawer = field('drawer')
  const dock = field('dock')
  const panel = field('panel')
  const narrow = () => getComputedStyle(dock).display === 'none'

  // The same live detail is docked beside the list or shown as a modal on narrow screens.
  function dockPanel() {
    if (drawer.open) {
      drawer.close()
      // Polling rebuilds row buttons, so the original dialog invoker may be detached.
      const event = drawer.dataset.returnEvent
      const target = event && Array.from(field('events').querySelectorAll('[data-event]')).find(row => row.dataset.event === event)
      if (!signal.aborted) (target || field('rows').querySelector('[aria-pressed="true"]') || field('search')).focus({ preventScroll: true })
    }
    if (panel.parentNode !== dock) dock.append(panel)
  }
  function showPanel() {
    if (activeIndex < 0 || displayed[activeIndex].id !== selected) return
    panel.scrollTop = 0
    if (narrow() && !drawer.open) {
      drawer.dataset.returnEvent = document.activeElement?.dataset?.event || ''
      drawer.append(panel)
      drawer.showModal()
    }
  }
  function choose(id) {
    selected = id
    if (managed) {
      const query = selected ? '?' + new URLSearchParams({ instance: selected }) : ''
      history.replaceState(null, '', '#/service-status' + query)
    }
    render()
    if (selected) showPanel()
  }
  function step(delta) {
    const next = displayed[activeIndex + delta]
    if (!next) return
    choose(next.id)
    const list = field('rows')
    const row = list.querySelector('[aria-pressed="true"]')
    if (!row) return
    const bounds = list.getBoundingClientRect()
    const target = row.getBoundingClientRect()
    if (target.top < bounds.top) list.scrollTop += target.top - bounds.top
    else if (target.bottom > bounds.bottom) list.scrollTop += target.bottom - bounds.bottom
  }

  function renderRows() {
    const role = field('role').value
    const tenant = field('tenant').value
    const q = field('search').value.trim().toLowerCase()
    const matches = rows.filter(s => (!role || role === s.role) &&
      (!tenant || (['customer', 'gateway'].includes(s.role) && tenantKey(s) === tenant)) &&
      (!q || [s.id, s.name, s.port, s.tenantName, s.tenantId].join(' ').toLowerCase().includes(q)))

    for (const button of root.querySelectorAll('[data-filter]')) {
      const key = button.dataset.filter
      const n = key === 'all' ? matches.length : matches.filter(s => s.status === key).length
      button.querySelector('strong').textContent = count(n)
      button.setAttribute('aria-pressed', key === filter)
    }
    const visible = filter === 'all' ? matches : matches.filter(s => s.status === filter)
    const active = visible.find(s => s.id === selected) || visible.find(s => s.status === 'down') ||
      visible.find(s => s.status === 'degraded') || visible.find(s => s.role === 'customer') || visible[0]
    const before = document.activeElement
    field('total').textContent = visible.length + ' / ' + rows.length
    root.querySelector('.ss-columns').hidden = view === 'tree'
    field('rows').innerHTML = !visible.length ? '<div class="ss-empty">无匹配实例 <button data-reset>清除筛选</button></div>' :
      view === 'tree' ? hierarchy(visible, active) : visible.map(s => serviceRow(s, active === s)).join('')
    if (view === 'tree') {
      const byId = new Map(visible.map(row => [String(row.id), row]))
      displayed = Array.from(field('rows').querySelectorAll('[data-instance]'), node => byId.get(node.dataset.instance))
    } else displayed = visible
    activeIndex = displayed.indexOf(active)
    if (drawer.open && active?.id !== selected) dockPanel()
    field('position').textContent = active ? '实例 ' + (activeIndex + 1) + ' / ' + displayed.length : '无匹配实例'
    field('prev').disabled = activeIndex < 1
    field('next').disabled = activeIndex < 0 || activeIndex === displayed.length - 1
    field('detail').innerHTML = details(active, managed)
    field('trend').innerHTML = trend(active, snapshot.intervalSeconds)
    if (before?.matches('.ss-row, .ss-node')) {
      Array.from(field('rows').querySelectorAll('[data-instance]')).find(b => b.dataset.instance === before.dataset.instance)?.focus({ preventScroll: true })
    }
  }

  function updateTenants() {
    const role = field('role')
    const deployed = new Set(rows.map(s => s.role))
    for (const option of role.options) {
      option.hidden = !!option.value && !deployed.has(option.value)
      if (option.hidden && option.selected) role.value = ''
    }
    const select = field('tenant')
    const tenants = new Map(rows.filter(s => s.role === 'customer').map(s =>
      [tenantKey(s), s.tenantName || s.tenantId || s.name]))
    const previous = select.value
    const options = '<option value="">全部客户</option>' + Array.from(tenants, ([key, name]) =>
      `<option value="${escape(key)}">${escape(name)}</option>`).join('')
    if (select.innerHTML !== options) {
      select.innerHTML = options
      select.value = tenants.has(previous) ? previous : ''
    }
    select.hidden = tenants.size < 2
    if (select.hidden) select.value = ''
  }

  function render() {
    const now = Date.now()
    rows = snapshot?.services.map(s => effectiveStatus(s, snapshot, now)) || []
    signature = rows.map(s => s.status).join(',')
    if (compact) {
      const n = rows.filter(s => s.status === 'healthy').length
      root.textContent = rows.length ? `${n}/${rows.length} 正常` : snapshot ? '暂无实例' : '不可用'
      root.dataset.health = !rows.length || rows.some(s => s.status === 'unknown') ? 'unknown' :
        rows.some(s => s.status === 'down') ? 'down' : rows.length === n ? 'healthy' : 'degraded'
      return
    }
    field('result').hidden = !rows.length
    const expired = rows.filter(s => s.state === '已过期').length
    const stale = expired ? `${expired} 个实例采样已过期，请重新检测` : ''
    const missing = selected && rows.length && !rows.some(row => row.id === selected) ? '指定实例不在当前清单中' : ''
    field('message').textContent = [notice, stale, missing].filter(Boolean).join(' · ')
    field('period').textContent = snapshot ? `更新于 ${time(snapshot.generatedAt)}　每 ${snapshot.intervalSeconds} 秒检测` : ''
    if (!rows.length) {
      if (snapshot) field('message').textContent = '暂无监测实例'
      dockPanel()
      field('rows').replaceChildren()
      field('detail').replaceChildren()
      field('trend').replaceChildren()
      field('events').replaceChildren()
      delete field('events').dataset.version
      return
    }
    updateTenants()
    renderRows()
    if (initial) { initial = false; showPanel() }
    const events = field('events')
    const version = [snapshot.events[0]?.id, snapshot.events[0]?.at, snapshot.events.length].join('/')
    if (events.dataset.version !== version) {
      events.innerHTML = eventRows(snapshot.events)
      events.dataset.version = version
    }
  }

  async function load(manual = false) {
    if (request || signal.aborted) return
    request = new AbortController()
    const timeout = setTimeout(() => request?.abort(), manual ? 20000 : 6500)
    if (check) {
      check.disabled = true
      if (manual) check.querySelector('span').textContent = '检测中…'
    }
    try {
      const response = await fetch('/api/service-status' + (manual ? '/check' : ''), {
        method: manual ? 'POST' : 'GET', cache: 'no-store', mode: 'same-origin', signal: request.signal,
      })
      if (response.status === 429 && manual) {
        notice = '检查正在进行或操作过快，请稍后再试'
      } else {
        if (!response.ok) throw new Error()
        snapshot = validate(await response.json())
        notice = manual ? '检测完成' : ''
      }
    } catch {
      snapshot = undefined
      notice = '监测服务不可用，请检查服务后重试'
    } finally {
      clearTimeout(timeout)
      request = undefined
      if (!signal.aborted) {
        nextPoll = Date.now() + Math.min(snapshot?.intervalSeconds || 5, 15) * 1000
        if (check) {
          check.disabled = false
          check.querySelector('span').textContent = snapshot ? '立即检测' : '重新检测'
        }
        render()
      }
    }
  }

  function clearFilters() {
    filter = 'all'
    for (const name of ['search', 'role', 'tenant']) field(name).value = ''
  }

  if (!compact) {
    const layout = new ResizeObserver(() => {
      if (drawer.open && !narrow()) dockPanel()
    })
    layout.observe(root.querySelector('.ss-dashboard'))
    signal.addEventListener('abort', () => { layout.disconnect(); dockPanel() })
    drawer.addEventListener('cancel', event => { event.preventDefault(); dockPanel() }, { signal })
    drawer.addEventListener('click', event => { if (event.target === drawer) dockPanel() }, { signal })
    field('dismiss').addEventListener('click', dockPanel, { signal })
    field('prev').addEventListener('click', () => step(-1), { signal })
    field('next').addEventListener('click', () => step(1), { signal })
    field('message').textContent = '正在读取监测数据…'
    field('search').addEventListener('input', renderRows, { signal })
    field('role').addEventListener('change', () => {
      if (!['customer', 'gateway'].includes(field('role').value)) field('tenant').value = ''
      renderRows()
    }, { signal })
    field('tenant').addEventListener('change', () => {
      if (field('tenant').value) field('role').value = ''
      renderRows()
    }, { signal })
    auto.addEventListener('change', () => { if (auto.checked) void load() }, { signal })
    check.addEventListener('click', () => void load(true), { signal })
    root.addEventListener('click', event => {
      const toggle = event.target.closest('[data-view]')
      if (toggle) {
        view = toggle.dataset.view
        for (const control of root.querySelectorAll('[data-view]')) control.setAttribute('aria-pressed', control === toggle)
        renderRows()
        return
      }
      const button = event.target.closest('[data-instance], [data-filter], [data-reset]')
      if (!button) return
      if (button.hasAttribute('data-reset') || button.hasAttribute('data-event')) clearFilters()
      if (button.dataset.filter) filter = button.dataset.filter
      choose(button.dataset.instance)
    }, { signal })
  }

  function tick() {
    if (document.hidden) return
    const now = Date.now()
    if (snapshot && signature !== snapshot.services.map(s => effectiveStatus(s, snapshot, now).status).join(',')) render()
    if ((compact || auto.checked) && now >= nextPoll) void load()
  }
  document.addEventListener('visibilitychange', tick, { signal })
  const timer = setInterval(tick, 1000)
  void load()
  return () => {
    lifetime.abort()
    request?.abort()
    clearInterval(timer)
  }
}

const standalone = document.getElementById('service-status')
if (standalone) mountStatus(standalone)
