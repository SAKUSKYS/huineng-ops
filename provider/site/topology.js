// The topology is a view of the central cache. Never poll customer or gateway endpoints here.
import { siteGateways, gatewayState } from './desk.js'

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
const titles = { provider: '主平台', website: '官网', monitor: '独立监测', control: '控制中心', site: '客户项目', gateway: '采集网关' }
const states = { healthy: '正常', degraded: '降级', down: '中断', unknown: '待确认' }
const links = { online: '在线', delayed: '延迟', offline: '失联', pending: '待联络' }
const icons = {
  provider: 'M3 3h18v7H3zM3 14h18v7H3zM6 6.5h2M6 17.5h2M16 6.5h2M16 17.5h2',
  site: 'M3 20V6l7-3v17M1 20h22M10 9h10v11M6.5 8v1m0 3v1m0 3v1m7-5v1m3-1v1m-3 3v1m3-1v1',
  gateway: 'M3 13h18v7H3zM7 16.5h.5M11 16.5h.5M15 16.5h2M12 10v3M8 8a6 6 0 0 1 8 0M5 5a10 10 0 0 1 14 0',
  monitor: 'M2 12h5l3-9 4 18 3-9h5',
  website: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20',
  control: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6',
  refresh: 'M20 4v7h-7M4 20v-7h7M20 11a8 8 0 0 0-14-4m-2 6a8 8 0 0 0 14 4',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
  close: 'M6 6l12 12M6 18 18 6',
  open: 'M10 5H4v15h15v-6M13 4h7v7m0-7L9 15',
  arrow: 'M3 12h17m-6-6 6 6-6 6',
}
const icon = id => `<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[id]}"/></svg>`
const time = (value, full = false) => {
  if (!Number.isFinite(value) || value <= 0) return '—'
  const d = new Date(value)
  const clock = d.toLocaleTimeString('zh-CN', { hour12: false })
  return full ? d.toLocaleDateString('zh-CN') + ' ' + clock : clock
}
const port = value => Number.isInteger(value) && value > 0 && value <= 65535
const here = site => site.connection === 'local'
const source = site => here(site) ? '本机' : '远程'
const mode = gateway => gateway.mode === 'ingest' ? '设备接入' : '网关生成'
const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString('zh-CN') : '—'
const version = n => Number.isSafeInteger(n) && n >= 0 ? 'V' + n : '—'
const diagCurrent = (site, g) => site.linkStatus === 'online' && ['healthy','degraded'].includes(g.status)
function diagnosticSummary(site, g) {
  const d = g.diagnostics
  if (!d || !diagCurrent(site, g)) return mode(g)
  const q = d.outbox, t = d.pointTable
  const issue = t?.conflict ? '点表冲突' : q?.paused ? '暂停转发' : q?.healthy === false ? '缓存异常' :
    q?.pending > 1 ? '待传 ' + count(q.pending) : t && t.acknowledgedVersion !== t.version ? '待回读' : ''
  if (issue) return mode(g) + ' · <span class="tp-caution">' + issue + '</span>'
  return t ? mode(g) + ' · ' + version(t.version) : mode(g)
}
function diagnostics(site, g) {
  const d = g.diagnostics
  if (!d) return ''
  const t = d.pointTable, q = d.outbox
  const current = diagCurrent(site, g)
  const table = !current ? '上次记录' : t?.conflict ? '模型冲突 · 换算暂停' :
    t?.version === t?.acknowledgedVersion ? '回读一致' : '待回读'
  const queue = q?.paused ? '暂停转发' : q?.healthy === false ? '缓存异常' : ''
  return `<section class="tp-diagnostics" aria-label="上报诊断">
    <h3>上报诊断${current ? '' : ' · 上次记录'}</h3>
    <dl>
      ${t ? row('点表配置 / 回读', version(t.version) + ' / ' + version(t.acknowledgedVersion)) +
        row('版本核对', current && (t.conflict || t.version !== t.acknowledgedVersion)
          ? '<span class="tp-caution">' + table + '</span>' : table) : ''}
      ${row('上报间隔', count(d.intervalMs) + ' ms')}
      ${row('最近确认', time(g.lastDeliveredAt, true))}
      ${row('上次尝试', time(d.lastAttemptAt, true))}
      ${row('确认 / 尝试', count(d.delivered) + ' / ' + count(d.attempts))}
      ${row('失败次数', count(d.failures))}
      ${q ? row('离线缓存', queue ? '<span class="tp-caution">' + queue + '</span>' : count(q.bytes) + ' B') +
        row('待传 / 已补传', count(q.pending) + ' / ' + count(q.replayed) + ' 帧') +
        (q.pending ? row('最早待传', time(q.oldestAt, true)) : '') +
        (q.lastReplayAt ? row('最近补传', time(q.lastReplayAt, true)) : '') +
        row('重试 / 过期', count(q.retries) + ' 次 / ' + count(q.expired) + ' 帧') : ''}
    </dl>
  </section>`
}
const unconfirmed = site => !here(site) && ['pending', 'offline'].includes(site.linkStatus)
const mark = (state, prefix = '') => {
  const value = Object.hasOwn(states, state) || Object.hasOwn(links, state) ? state : 'unknown'
  return `<span class="tp-mark" data-state="${value}">${prefix}${states[value] || links[value]}</span>`
}
const row = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`
const key = (type, id) => type + ':' + id
const gatewayKey = (site, gateway) => key('gateway', site.id + (siteGateways(site).length > 1 ? ':' + gateway.id : ''))
const ownsNode = (site, selected) => selected === key('site', site.id) ||
  siteGateways(site).some(g => selected === gatewayKey(site, g))
const project = site => [site.projectId, site.release].filter(Boolean).map(esc).join(' · ') || '—'
const node = (id, selected, role, label, sub, detail) =>
  `<button type="button" class="tp-node" data-node="${esc(id)}" data-type="${role}" aria-pressed="${selected === id}">
    <strong title="${esc(label)}">${icon(role)}<span>${esc(label)}</span></strong>
    <small>${sub}</small><span class="tp-foot">${detail}</span>
  </button>`

function serviceNode(service, selected) {
  const { role, name, id, status } = service
  const sub = titles[role] + (port(service.port) ? ' · ' + service.port : '')
  return node(key(role, id), selected, role, name, sub, mark(status))
}

function pair(site, selected) {
  const group = siteGateways(site)
  const station = node(key('site', site.id), selected, 'site', site.name,
    `${source(site)} · ${esc(site.tenantName || site.tenantId)}`,
    `${mark(site.linkStatus, '管理')}<small title="最近联络 ${time(site.lastContactAt, true)}">${time(site.lastContactAt)}</small>`)
  const nodes = group.map(g => node(gatewayKey(site, g), selected, 'gateway', g.name || g.id, diagnosticSummary(site, g),
    `${mark(gatewayState(site, g), '网关')}<small title="最近上报 ${time(g.lastDeliveredAt, true)}">${time(g.lastDeliveredAt)}</small>`))
  const gateway = nodes.length > 1 ? `<div class="tp-gateways">${nodes.join('')}</div>`
    : nodes[0] || '<span class="tp-absent">未绑定网关</span>'
  return `<div class="tp-pair" data-link="${site.linkStatus}">${station}${gateway}</div>`
}

function externalLink(number, name) {
  return port(number) ? `<a class="text-link" href="http://127.0.0.1:${number}/" target="_blank" rel="noopener noreferrer">${name}${icon('open')}</a>` : ''
}
const internalLink = (page, id, name) => `<a class="text-link" href="#/${page}?${new URLSearchParams({ instance: id })}">${name}${icon('arrow')}</a>`

function details(selected, infrastructure, sites, resolveCustomer) {
  const service = infrastructure.find(s => key(s.role, s.id) === selected)
  const site = sites.find(s => ownsNode(s, selected))
  if (!service && !site) return ''
  const group = siteGateways(site)
  const gateway = group.find(g => gatewayKey(site, g) === selected)
  const isGateway = Boolean(gateway)
  const role = service?.role || (isGateway ? 'gateway' : 'site')
  const label = service?.name || (isGateway ? gateway.name || gateway.id : site.name)
  const heading = `<div class="tp-title">${icon(role)}<h2>${esc(label)}</h2></div>`
  if (service) {
    return heading + `<dl>
      ${row('服务类型', titles[role])}${row('服务状态', mark(service.status))}
      ${row('实例编号', esc(service.id))}${row('本机端口', port(service.port) ? service.port : '—')}
      ${row('最近检查', time(service.checkedAt, true))}
      ${row('响应时间', Number.isFinite(service.latencyMs) ? service.latencyMs + ' ms' : '—')}
    </dl><div class="tp-actions">
      ${internalLink('service-status', service.id, '服务状态')}
      ${role === 'provider' ? '' : externalLink(service.port, '打开' + titles[role])}
    </div>`
  }
  const previous = site.linkStatus !== 'online'
  const assetCount = Number.isInteger(site.onlineDevices) && Number.isInteger(site.devices)
    ? site.onlineDevices + ' / ' + site.devices + ' 台' : '—'
  const customer = here(site) && resolveCustomer?.(site)
  const localLinks = here(site) ? [
    internalLink('architecture', site.id, '平台架构'),
    internalLink('inventory', site.id, '实时设备'),
    group.length ? internalLink('gateway-points', site.id, '网关与点表') : '',
  ].join('') : ''
  return heading + (gateway ? diagnostics(site, gateway) : '') + (customer?.actions || '') + `<dl>
    ${row('客户', esc(site.tenantName || site.tenantId))}
    ${isGateway ? row('所属项目', esc(site.name)) : ''}
    ${row('实例编号', esc(site.id))}
    ${row('项目版本', project(site))}
    ${row('部署位置', source(site) + (here(site) && port(site.port) ? ' · ' + site.port : ''))}
    ${row('管理连接', mark(site.linkStatus))}
    ${row('最近联络', time(site.lastContactAt, true))}
    ${row('联络周期', site.intervalSeconds ? esc(site.intervalSeconds) + ' 秒' : '—')}
  </dl>
  <h3>现场采集</h3>
  ${previous ? `<p class="tp-caution">${site.linkStatus === 'pending' ? '尚未收到首次联络' : '管理联络未更新，采样与设备数量为上次记录'}</p>` : ''}
  <dl>
    ${row('项目服务', mark(unconfirmed(site) ? 'unknown' : site.status))}
    ${(gateway ? [gateway] : group).map(g => row('网关编号', esc(g.id)) + row('采集模式', mode(g)) +
      row('网关状态', mark(gatewayState(site, g))) + row('最近上报', time(g.lastDeliveredAt, true))).join('') ||
      row('采集网关', '未绑定')}
    ${row(previous ? '上次在线设备' : isGateway && group.length > 1 ? '项目在线设备' : '在线设备', assetCount)}
    ${row(isGateway && group.length > 1 ? '项目最近采样' : '最近采样', time(site.lastSampleAt, true))}
  </dl>${localLinks ? `<div class="tp-actions">${localLinks}</div>` : ''}`
}

// Draw against the rendered edges, including when labels wrap and the hub moves above the projects.
function wire(stage) {
  const svg = stage?.querySelector('svg.tp-lines')
  const hub = stage?.querySelector('[data-type="provider"]')
  if (!svg || !hub) return
  const bounds = svg.getBoundingClientRect()
  const position = node => {
    const rect = node.getBoundingClientRect()
    return { left: rect.left - bounds.left, right: rect.right - bounds.left,
      y: rect.top + rect.height / 2 - bounds.top }
  }
  const projects = [...stage.querySelectorAll('.tp-pair')]
  if (!projects.length) return
  const origin = position(hub)
  const first = position(projects[0].firstElementChild)
  const last = position(projects.at(-1).firstElementChild)
  const above = origin.right >= first.left
  const branch = above ? first.left - 16 : (first.left + origin.right) / 2
  let paths = `<path d="M${above ? origin.left : origin.right} ${origin.y}H${branch}M${branch} ${Math.min(first.y, origin.y)}V${Math.max(last.y, origin.y)}"/>`
  for (const pair of projects) {
    const site = position(pair.firstElementChild)
    paths += `<path data-state="${pair.dataset.link}" d="M${branch} ${site.y}H${site.left}"/>`
    const boxes = pair.querySelectorAll('[data-type="gateway"]')
    boxes.forEach((box, index) => {
      const gateway = position(box)
      const x = (site.right + gateway.left) / 2
      const y = site.y + 36 * ((index + .5) / boxes.length - .5)
      paths += `<path class="tp-send" data-state="${box.querySelector('.tp-mark').dataset.state}" d="M${gateway.left} ${gateway.y}C${x} ${gateway.y} ${x} ${y} ${site.right + 2} ${y}m5 -4 -5 4 5 4"/>`
    })
  }
  svg.innerHTML = paths
}

function valid(snapshot) {
  const text = value => typeof value === 'string' && value.length > 0
  return Number.isFinite(snapshot?.generatedAt) && snapshot.generatedAt > 0 && Array.isArray(snapshot.infrastructure) &&
    snapshot.infrastructure.some(s => s.role === 'provider') &&
    snapshot.infrastructure.every(s => ['provider', 'monitor', 'website', 'control'].includes(s.role) && text(s.id) && text(s.name)) &&
    Array.isArray(snapshot.sites) && snapshot.sites.every(s => text(s.id) && text(s.name) &&
      ['local', 'remote'].includes(s.connection) && Object.hasOwn(links, s.linkStatus) &&
      (!s.gateway || text(s.gateway.id)) && (s.gateways === undefined ||
        Array.isArray(s.gateways) && s.gateways.every(g => text(g?.id))))
}

const perPage = 6
export function mountTopology(root, instance, resolveCustomer, onSelection) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  root.innerHTML = `<section class="tp">
    <header class="tp-head">
      <h1>实时拓扑</h1><span class="tp-summary"></span>
      <small class="tp-time" role="status">正在读取中心快照…</small>
      <button type="button" class="button subtle tp-refresh">${icon('refresh')}刷新</button>
    </header>
    <div class="tp-warning" role="alert" hidden></div>
    <div class="tp-board" hidden>
      <div class="tp-graph">
        <div class="tp-filters">
          <label>${icon('search')}<input type="search" placeholder="搜索客户、项目、网关或端口" aria-label="搜索客户、项目或网关"></label>
          <select data-native-select aria-label="部署位置" class="tp-location">
            <option value="">全部位置</option><option value="local">本机</option><option value="remote">远程</option>
          </select>
          <select data-native-select aria-label="运行状态" class="tp-state">
            <option value="">全部状态</option><option value="online">管理在线</option><option value="delayed">管理延迟</option>
            <option value="offline">管理失联</option><option value="pending">待联络</option><option value="gateway">网关异常</option>
          </select>
        </div>
        <div class="tp-legend"><span>管理联络</span><span>网关上报</span><small></small></div>
        <p class="tp-help">选择本机站点可直接打开客户平台或值守屏。远程站点仅供查看。</p>
        <div class="tp-stage"></div><div class="tp-pager"></div>
        <section class="tp-independent"></section>
      </div>
      <aside class="tp-details" aria-label="节点详情"></aside>
    </div>
    <dialog aria-label="节点详情"><button class="icon-button" aria-label="关闭详情">${icon('close')}</button><div class="tp-popup"></div></dialog>
  </section>`
  const get = selector => root.querySelector(selector)
  const stage = get('.tp-stage'), panel = get('.tp-details'), dialog = get('.tp dialog')
  const search = get('.tp-filters input'), location = get('.tp-location'), state = get('.tp-state')
  const refresh = get('.tp-refresh'), warning = get('.tp-warning'), board = get('.tp-board')
  let snapshot, selected = instance ? key('site', instance) : '', page = 0, request, timer, received
  const observer = new ResizeObserver(() => wire(stage))
  observer.observe(stage)

  function render() {
    if (!snapshot) return
    const { sites, infrastructure } = snapshot
    const center = infrastructure.find(s => s.role === 'provider')
    const others = infrastructure.filter(s => s !== center)
    const query = search.value.trim().toLowerCase()
    const matches = sites.filter(site => {
      if (location.value && location.value !== site.connection) return false
      const gateways = siteGateways(site)
      if (state.value === 'gateway' ? !gateways.some(g => ['degraded', 'down'].includes(gatewayState(site, g))) :
        state.value && site.linkStatus !== state.value) return false
      const customer = query && here(site) && resolveCustomer?.(site)
      return [site.id, site.name, site.tenantId, site.tenantName, site.projectId, ...gateways.flatMap(g => [g.id, g.name]),
        customer?.id, customer?.name, here(site) && String(site.port || '')]
        .some(text => typeof text === 'string' && text.toLowerCase().includes(query))
    })
    const pages = Math.ceil(matches.length / perPage)
    page = Math.min(page, Math.max(0, pages - 1))
    const visible = matches.slice(page * perPage, (page + 1) * perPage)
    if (!infrastructure.some(s => selected === key(s.role, s.id)) &&
        !visible.some(s => ownsNode(s, selected))) {
      selected = visible.length ? key('site', visible[0].id) : key(center.role, center.id)
      dialog.close()
    }
    const focused = document.activeElement?.dataset.node
    const summary = ['online', 'delayed', 'offline', 'pending'].map(code => {
      const count = sites.filter(s => s.linkStatus === code).length
      return count ? `<span data-state="${code}">${count} ${links[code]}</span>` : ''
    }).join('')
    get('.tp-summary').innerHTML = `<b>${sites.length} 个项目</b>管理连接 ${summary}`
    get('.tp-legend small').textContent = `${matches.length} 个项目 · ${matches.flatMap(siteGateways).length} 个网关`
    stage.innerHTML = serviceNode(center, selected) + (visible.length
      ? `<div class="tp-rows">${visible.map(site => pair(site, selected)).join('')}</div><svg class="tp-lines" aria-hidden="true"></svg>`
      : `<p class="tp-empty">${sites.length ? '暂无匹配项目' : '暂无已登记项目'}</p>`)
    get('.tp-pager').innerHTML = pages > 1 ? `
      <button data-step="-1" class="button small" ${page ? '' : 'disabled'}>上一页</button>
      ${page + 1} / ${pages}
      <button data-step="1" class="button small" ${page + 1 < pages ? '' : 'disabled'}>下一页</button>` : ''
    get('.tp-independent').innerHTML = others.length
      ? `<h2>独立服务</h2><div>${others.map(s => serviceNode(s, selected)).join('')}</div>` : ''
    const focusLink = document.activeElement?.closest('.tp-details a, .tp-popup a')
    const content = details(selected, infrastructure, sites, resolveCustomer)
    const station = visible.find(s => ownsNode(s, selected))
    onSelection?.(station && here(station) && instance === station.id ? resolveCustomer?.(station)?.id : null)
    panel.innerHTML = content
    if (dialog.open) get('.tp-popup').innerHTML = content
    if (focusLink) Array.from((dialog.open ? get('.tp-popup') : panel).querySelectorAll('a'))
      .find(link => link.href === focusLink.href)?.focus({ preventScroll:true })
    if (focused) get(`[data-node="${CSS.escape(focused)}"]`)?.focus({ preventScroll:true })
    wire(stage)
  }

  function stale() {
    warning.hidden = false
    if (snapshot) {
      board.classList.add('tp-stale')
      dialog.classList.add('tp-stale')
      warning.textContent = `快照已过期 · 最后更新 ${time(snapshot.generatedAt, true)} · 以下为历史状态`
    } else {
      warning.innerHTML = '中心快照暂不可用 <a class="text-link" href="#/architecture">查看平台架构</a>'
      get('.tp-time').textContent = '读取失败'
    }
  }
  async function load() {
    if (request || signal.aborted || document.hidden) return
    clearTimeout(timer)
    const started = performance.now()
    request = new AbortController()
    refresh.setAttribute('aria-disabled', 'true')
    const timeout = setTimeout(() => request.abort(), 4500)
    try {
      const response = await fetch('/api/topology', { cache:'no-store', mode:'same-origin', signal:request.signal })
      if (!response.ok) throw Error()
      const next = await response.json()
      if (signal.aborted || document.hidden) return
      if (!valid(next)) throw Error()
      if (!snapshot && instance) page = Math.max(0, Math.floor(next.sites.findIndex(s => s.id === instance) / perPage))
      snapshot = next
      received = Date.now()
      board.classList.remove('tp-stale')
      dialog.classList.remove('tp-stale')
      warning.hidden = true
      get('.tp-time').textContent = `${time(next.generatedAt)} 更新`
      board.hidden = false
      render()
    } catch {
      if (!signal.aborted && !document.hidden) stale()
    } finally {
      clearTimeout(timeout)
      request = null
      refresh.removeAttribute('aria-disabled')
      if (!signal.aborted && !document.hidden) timer = setTimeout(load, Math.max(500, 5000 - (performance.now() - started)))
    }
  }
  const filter = () => { page = 0; render() }
  search.oninput = state.onchange = location.onchange = filter
  refresh.onclick = load
  get('.tp dialog button').onclick = () => dialog.close()
  board.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.dataset.step) {
      page += Number(button.dataset.step)
      selected = ''
      render()
    } else if (button.dataset.node) {
      selected = button.dataset.node
      // Returning from a customer page should restore the selected station.
      const station = snapshot.sites.find(s => ownsNode(s, selected))
      instance = station?.id
      history.replaceState(null, '', '#/topology' + (station ? '?' + new URLSearchParams({ instance: station.id }) : ''))
      render()
      if (!panel.offsetWidth) {
        get('.tp-popup').innerHTML = panel.innerHTML
        dialog.showModal()
      }
    }
  }, { signal })
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer)
    if (document.hidden) request?.abort()
    else {
      if (snapshot && Date.now() - received > 10000) stale()
      void load()
    }
  }, { signal })
  void load()
  return () => {
    lifetime.abort()
    request?.abort()
    clearTimeout(timer)
    observer.disconnect()
    dialog.close()
  }
}
