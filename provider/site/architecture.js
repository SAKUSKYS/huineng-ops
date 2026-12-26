// Only the managed provider serves this snapshot. Never merge browser demo records into it.
import { renderFlow } from './architecture-flow.js'

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
const paths = {
  refresh: 'M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4m-2 6a8 8 0 0 0 14 4',
  open: 'M10 5H4v15h15v-6M13 4h7v7m0-7L9 15',
  arrow: 'M3 12h17m-6-6 6 6-6 6',
  provider: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h2m-2 10h2',
  monitor: 'M2 12h5l3-9 4 18 3-9h5',
  website: 'M3 4h18v16H3zM3 9h18M6 6.5h1m2 0h1',
  tenant: 'M3 21h18M5 21V3h10v18m0-12h5v12M8 7h.5M11 7h.5M8 11h.5M11 11h.5M9 21v-5h2v5',
  instance: 'M3 4h18v13H3zM12 17v4m-4 0h8',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  site: 'M4 21V7l8-4 8 4v14H4ZM13 8l-4 5h6l-4 5',
  device: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  point: 'M4 20V4m0 16h16M9 16v-5m5 5V6m5 10V9',
}
const icon = key => `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
const health = { healthy: '正常', degraded: '降级', down: '中断', unknown: '待确认' }
const quality = { good: '良好', bad: '异常', unknown: '未知' }
const mark = (state, labels = health) => {
  const key = Object.hasOwn(labels, state) ? state : 'unknown'
  return `<span class="ar-mark" data-state="${key}">${labels[key]}</span>`
}
const clock = t => t && Number.isFinite(new Date(t).getTime())
  ? new Date(t).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
const title = (symbol, text, count = '') => `<h2>${icon(symbol)}${text}<span>${count}</span></h2>`
const empty = text => `<p class="ar-empty">${text}</p>`
const statusLink = id => `<a class="text-link" href="#/service-status?${new URLSearchParams({ instance: id })}">服务状态${icon('arrow')}</a>`
const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535
const origin = service => 'http://127.0.0.1:' + service.port
const portInfo = s => `<small>${escape(s.id)} · ${validPort(s.port) ? s.port : '—'}</small>`

function customerLink(s, page, key, id, label) {
  if (s.inventory?.access !== 'demo' || !validPort(s.port) || !id) return label
  if (s.manifest?.routes) {
    page = s.manifest.routes[key]
    if (!page) return label
  } else if (s.manifest?.projectId === 'power-room') page = key === 'device' ? 'devices' : 'history'
  const href = origin(s) + '/#/' + page + '?' + new URLSearchParams({ [key]: id })
  return `<a class="text-link" target="_blank" rel="noopener noreferrer" href="${href}">${label}${icon('open')}</a>`
}

function runningVersions(snapshot, instance) {
  const customers = snapshot.services.filter(s => s.role === 'customer')
  if (!customers.length) return ''
  const rows = customers.map(s => {
    const m = s.manifest
    const available = m?.status === 'available'
    const released = available && m.mode === 'release'
    const problem = m?.status === 'unsupported' ? '旧版不支持管理接口'
      : m?.status === 'invalid' ? '版本信息校验失败'
        : s.inventory?.access === 'unavailable' ? '实例失联' : '管理接口不可用'
    const info = released ? `<div><dt>项目</dt><dd>${escape(m.projectId)}</dd></div>
        <div><dt>独立发布版</dt><dd>${escape(m.release)}</dd></div>
        <div><dt>前端</dt><dd>${escape(m.frontendVersion)}</dd></div>
        <div><dt>后端</dt><dd>${escape(m.backendVersion)}</dd></div>`
      : `<div class="ar-version-note"><dt>运行版本</dt><dd>${available ? '工作区' : mark('degraded', { degraded: problem })}</dd></div>`
    return `<div class="ar-version">
      <button type="button" data-kind="runtime" data-key="${escape(s.id)}" aria-pressed="${s.id === instance?.id}">
        <strong>${escape(s.name)}</strong><small>${escape(s.id)}</small>
      </button>
      <dl>${info}${available ? `<div><dt>管理接口</dt><dd>${escape(m.managementApi)}</dd></div>` : ''}</dl>
      ${validPort(s.port) && (available || m?.status === 'unsupported' && s.inventory?.access !== 'unavailable')
        ? `<span class="ar-entries">
          <a class="text-link" target="_blank" rel="noopener noreferrer" href="${origin(s)}/">进入客户站${icon('open')}</a>
          ${available && m.routes?.display === 'display'
            ? `<a class="text-link" target="_blank" rel="noopener noreferrer" href="${origin(s)}/#/display"
                title="打开${escape(s.name)}的独立值守屏">值守屏${icon('open')}</a>` : ''}
        </span>` : ''}
    </div>`
  })
  return `<section class="ar-versions" aria-label="客户站运行版本">${rows.join('')}</section>`
}

function choice(kind, id, current, content) {
  return `<button type="button" class="ar-node" data-kind="${kind}" data-key="${escape(id)}"
    aria-pressed="${current === id}">${content}</button>`
}

function groupServices(services) {
  const tenants = new Map()
  for (const s of services) {
    if (s.role !== 'customer') continue
    if (!tenants.has(s.tenantId)) tenants.set(s.tenantId, { id: s.tenantId, name: s.tenantName, instances: [] })
    tenants.get(s.tenantId).instances.push(s)
  }
  return [...tenants.values()]
}

function delivery(snapshot, instance) {
  if (!instance) return ''
  const channels = snapshot.services.filter(s => s.role === 'gateway' && s.customerId === instance.id)
  return channels.map(gateway => deliveryChannel(instance, gateway, channels.length > 1)).join('')
}

function deliveryChannel(instance, gateway, multiple) {
  const info = gateway.delivery
  const state = !info ? 'unknown' : info.connected ? 'healthy' : 'degraded'
  const labels = { healthy: '上报正常', degraded: info?.lastDeliveredAt ? '回执中断' : '等待回执', unknown: '回执不可用' }
  return `<div class="ar-monitor ar-delivery">
    <strong>${icon('point')}${escape(gateway.name)}${portInfo(gateway)}${icon('arrow')}${escape(instance.name)}</strong>
    ${mark(state, labels)}
    <span>${gateway.mode === 'ingest' ? '设备接入' : '网关仿真'}${info ? ' · 每 ' + escape(info.intervalMs / 1000) + ' 秒' : ''}</span>
    ${info ? `<span>本次运行确认 ${escape(info.delivered)} / ${escape(info.attempts)} 帧</span>
    <span>失败 ${escape(info.failures)} 次</span><span>最近回执 ${clock(info.lastDeliveredAt)}</span>` : ''}
    <a class="text-link" href="#/gateway-points?${new URLSearchParams({ instance: instance.id, ...(multiple ? { gateway: gateway.id } : {}) })}">网关与点表${icon('arrow')}</a>
    ${statusLink(gateway.id)}
  </div>`
}

function websiteLink(site) {
  return validPort(site?.port)
    ? `<a class="text-link" target="_blank" rel="noopener noreferrer" href="${origin(site)}/">访问官网${icon('open')}</a>` : ''
}

function website(snapshot) {
  const site = snapshot.services.find(s => s.role === 'website')
  if (!site) return ''
  return `<div class="ar-monitor ar-website">
    <strong>${icon('website')}${escape(site.name)}${portInfo(site)}</strong>
    ${mark(site.status)}
    <span>官网独立提供静态页面，演示链接仅供浏览器跳转</span>
    ${websiteLink(site)}
  </div>`
}

function monitoring(snapshot) {
  const monitor = snapshot.services.find(s => s.role === 'monitor')
  const available = monitor && snapshot.monitorAvailable
  return `<div class="ar-monitor">
    <strong>${icon('monitor')}独立监测${monitor ? portInfo(monitor) : ''}</strong>
    ${available ? mark(monitor.status) : mark('down', { down: '无法连接' })}
    <span>${available ? '每 ' + escape(snapshot.intervalSeconds) + ' 秒检查各服务' : '健康状态待确认，客户采集独立运行'}</span>
    <span>${icon('database')}监测库 · 健康采样与状态变更</span>
    ${validPort(monitor?.port) ? `<a class="text-link" target="_blank" rel="noopener noreferrer" href="${origin(monitor)}/">汇能节点状态${icon('open')}</a>` : ''}
  </div>`
}

function scope(s, sites) {
  if (!s) return empty('暂无实例')
  const devices = sites.flatMap(site => site.devices)
  const points = devices.reduce((sum, d) => sum + d.points.length, 0)
  const totals = `${sites.length} 站点 · ${devices.length} 设备 · ${points} 测点`
  return `<div class="ar-node ar-store">
    <strong>独立 SQLite 业务库</strong>
    <small>${s.inventory?.access === 'demo' ? '采集 · ' + totals : '各实例数据隔离'}</small>
    ${statusLink(s.id)}
  </div>`
}

function topology(snapshot, tenants, tenant, instance, sites) {
  const provider = snapshot.services.find(s => s.role === 'provider')
  const companies = tenants.map(t => {
    const failed = t.instances.filter(s => s.status === 'down').length
    return choice('tenant', t.id, tenant?.id, `
      <strong>${escape(t.name)}</strong>
      <small>${escape(t.id)} · ${t.instances.length} 个实例${failed ? ` <span class="text-red">${failed} 中断</span>` : ''}</small>`)
  }).join('')
  const platforms = tenant?.instances.map(s => choice('instance', s.id, instance.id,
    `<strong>${escape(s.name)}${mark(s.status)}</strong>${portInfo(s)}`)).join('')
  return `<section class="ar-graph" aria-label="部署关系">
    <div class="ar-lane">${title('provider', '服务方')}
      <div class="ar-list">${provider ? `<div class="ar-node">
        <strong>${escape(provider.name)}${mark(provider.status)}</strong>
        ${portInfo(provider)}<small>部署清单 · 不直连客户库</small>
      </div>` : empty('暂无主平台')}</div>
    </div>
    <div class="ar-lane">${title('tenant', '客户企业', tenants.length)}
      <div class="ar-list">${companies || empty('暂无客户')}</div>
    </div>
    <div class="ar-lane">${title('instance', '客户平台实例', tenant?.instances.length)}
      <div class="ar-list">${platforms || empty('暂无实例')}</div>
    </div>
    <div class="ar-lane">${title('database', '实例数据')}
      <div class="ar-list">${scope(instance, sites)}</div>
    </div>
    <svg class="ar-wires" aria-hidden="true"></svg>
  </section>`
}

function impact(s) {
  if (!s) return '请选择客户企业'
  const state = s.inventory?.access
  if (state === 'restricted') return '访问受限，客户未开放站点、设备和测点明细'
  if (state !== 'demo') return '无法读取该实例的采集数据，其他实例可独立访问'
  if (s.status === 'down') return '上次健康检查中断，当前采集接口可达'
  if (s.status === 'degraded') return '该实例有组件降级，请查看服务状态'
  return '实例停机仅影响所属站点'
}

function siteQuality(site) {
  const points = site?.devices.flatMap(d => d.points)
  if (!points?.length) return ''
  const online = site.devices.filter(d => d.online).length
  const keys = Object.keys(quality)
  const totals = { good: 0, bad: 0, unknown: 0 }
  for (const p of points) totals[Object.hasOwn(totals, p.quality) ? p.quality : 'unknown']++
  return `<div class="ar-quality">
    <small>在线设备</small>
    <strong>${online} <small>/ ${site.devices.length} 台</small></strong>
    <small>全站测点质量</small>
    <svg aria-hidden="true" width="100%" height="6" viewBox="0 0 ${points.length} 1" preserveAspectRatio="none">
      <rect width="${points.length}" height="1" fill="var(--muted)"/>
      <rect width="${totals.good}" height="1" fill="var(--good)"/>
      <rect x="${totals.good}" width="${totals.bad}" height="1" fill="var(--red)"/>
    </svg>
    <dl>${keys.map(key => `<div><dt>${mark(key, quality)}</dt><dd>${totals[key]}</dd></div>`).join('')}</dl>
  </div>`
}

function pointTable(s, device) {
  if (!device?.points.length) return empty('暂无测点')
  const rows = device.points.map(p => `<tr>
    <td>${customerLink(s, 'points', 'point', p.id, escape(p.name))}<small>${escape(p.id)}</small></td>
    <td>${escape(p.quality === 'good' ? p.value ?? '—' : '—')} <small>${escape(p.unit)}</small></td>
    <td>${mark(p.quality, quality)}</td>
    <td>${clock(p.sampledAt)}</td>
  </tr>`).join('')
  return `<table aria-label="${escape(device.name)}采集测点"><thead><tr>
    <th>测点</th><th>采集值</th><th>质量</th><th>采样时间</th>
  </tr></thead><tbody>${rows}</tbody></table>`
}

function collection(instance, sites, site, device, message) {
  const visible = instance?.inventory?.access === 'demo'
  const siteRows = sites.map(t => choice('site', t.id, site?.id,
    `<strong>${escape(t.name)}</strong><small>${escape(t.id)}</small>`)).join('')
  const deviceRows = site?.devices.map(d => choice('device', d.id, device?.id,
    `<strong>${escape(d.name)}${mark(d.online ? 'healthy' : 'down', { healthy: '在线', down: '离线' })}</strong>
      <small>${escape(d.id)} · ${d.points.length} 个测点</small>`)).join('')
  return `<section class="ar-collection" aria-label="采集范围">
    <header>
      <strong>${escape(instance?.name || '采集范围')}</strong>
      ${visible ? `<span>模拟采集 · ${clock(instance.inventory.generatedAt)}</span>` : ''}
      <span class="ar-impact${!visible || message ? ' text-amber' : ''}">${message || impact(instance)}</span>
    </header>
    ${!visible ? '' : `<div class="ar-flow">
      <div>${title('site', '站点', sites.length)}
        <div class="ar-list">${siteRows || empty('暂无站点')}</div>
        ${siteQuality(site)}
      </div>
      <div>${title('device', '设备', site?.devices.length)}
        <div class="ar-list">${deviceRows || empty('暂无设备')}</div>
      </div>
      <div><div class="ar-points">${title('point', '采集测点', device?.points.length)}
        ${device ? customerLink(instance, 'device', 'device', device.id, escape(device.name)) : ''}</div>
        ${pointTable(instance, device)}
      </div>
    </div>`}
  </section>`
}

// Route each branch from the selected parent to its visible children, including after list scrolling.
function connect(graph) {
  if (!graph) return
  const svg = graph.querySelector('.ar-wires')
  const box = svg.getBoundingClientRect()
  if (!box.width) return
  const lanes = [...graph.querySelectorAll('.ar-list')]
  const wires = []
  const center = (node, list) => {
    const rect = node.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    return Math.min(bounds.bottom, Math.max(bounds.top, rect.top + rect.height / 2)) - box.top
  }
  for (const [i, list] of lanes.slice(1).entries()) {
    const prev = lanes[i]
    const source = prev.querySelector('.ar-node:not([aria-pressed="false"])')
    if (!source) continue
    const x = source.getBoundingClientRect().right - box.left
    const y = center(source, prev)
    for (const node of list.querySelectorAll('.ar-node')) {
      const end = node.getBoundingClientRect().left - box.left
      const h = center(node, list)
      const mid = (x + end) / 2
      const path = `<path d="M${x} ${y}H${mid}V${h}H${end}m-5-4 5 4-5 4"/>`
      if (node.matches('[aria-pressed="false"]')) wires.unshift(path)
      else wires.push(`<g stroke="var(--accent)">${path}</g>`)
    }
  }
  svg.innerHTML = wires.join('')
}

export function mountArchitecture(root, options = {}) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  let timer, request, snapshot
  let view = options.view === 'flow' ? 'flow' : 'tree'
  let selected = { instance: options.instance || undefined, site: options.site || undefined, device: options.device || undefined }
  root.innerHTML = `<div class="ar-page">
    <header class="ar-head">
      <h1>平台架构</h1><span role="status">正在读取部署清单…</span>
      <button class="button primary" type="button">${icon('refresh')}刷新</button>
    </header>
    <div class="ar-viewbar" hidden>
      <div class="ar-switch" role="group" aria-label="架构视图">
        <button type="button" data-layout="tree">部署层级</button>
        <button type="button" data-layout="flow">服务依赖</button>
      </div>
      <div class="ar-scope" hidden><select aria-label="查看实例依赖"></select></div>
    </div>
    <div class="ar-body"></div>
  </div>`
  const body = root.querySelector('.ar-body')
  const bar = root.querySelector('.ar-viewbar')
  const scope = bar.querySelector('.ar-scope')
  const picker = scope.querySelector('select')
  let choices
  const summary = root.querySelector('.ar-head span')
  const refresh = root.querySelector('.ar-head button')
  const draw = () => connect(body.querySelector('.ar-graph'))
  const observer = new ResizeObserver(draw)

  // Never resolve a partial or expired link against a different customer's default device.
  // Undefined means the first available child, null means the requested child was missing.
  function resolveSelection(tenants, changed) {
    const tenant = selected.instance === undefined && !selected.site && !selected.device ? tenants[0]
      : tenants.find(t => t.instances.some(s => s.id === selected.instance))
    const instance = selected.instance === undefined ? tenant?.instances[0] : tenant?.instances.find(s => s.id === selected.instance)
    const visible = instance?.inventory?.access === 'demo'
    const sites = visible ? instance.inventory.sites : []
    const site = selected.site === undefined && !selected.device ? sites[0] : sites.find(t => t.id === selected.site)
    const device = selected.device === undefined ? site?.devices[0] : site?.devices.find(d => d.id === selected.device)
    let message
    if (!tenants.length) message = '部署清单中暂无客户实例'
    else if (!instance) message = '找不到指定实例，请重新选择客户'
    else if (visible && !site && sites.length) message = '找不到指定站点，请重新选择'
    else if (!device && site?.devices.length) message = '找不到指定设备，请重新选择'
    const clear = message || (!visible && (selected.site || selected.device)) ||
      (selected.site && !site) || (selected.device && !device)
    selected = {
      instance: instance?.id ?? (tenants.length ? null : undefined),
      site: site?.id ?? (sites.length ? null : undefined),
      device: device?.id ?? (site?.devices.length ? null : undefined),
    }
    if (changed || clear) {
      const params = new URLSearchParams()
      if (view === 'flow') params.set('view', view)
      for (const [key, value] of Object.entries(selected)) if (value) params.set(key, value)
      const hash = '#/architecture' + (params.size ? '?' + params : '')
      if (location.hash !== hash) history.replaceState(history.state, '', hash)
    }
    return { tenant, instance, sites, site, device, message }
  }

  function updateControls(tenants, instance, count) {
    bar.hidden = false
    for (const button of bar.querySelectorAll('[data-layout]')) {
      button.setAttribute('aria-pressed', String(button.dataset.layout === view))
    }
    scope.hidden = view !== 'flow' || !count || (count === 1 && !!instance)
    if (scope.hidden) return
    // Preserve an open searchable picker while the same deployment is re-sampled.
    const options = tenants.flatMap(t => t.instances.map(s => [s.id, t.name + ' / ' + s.name + ' · ' + s.id]))
    if (!instance) options.unshift(['', '选择客户实例'])
    const key = JSON.stringify(options)
    if (choices !== key) {
      choices = key
      picker.replaceChildren(...options.map(([id, label]) => new Option(label, id)))
    }
    picker.value = instance?.id || ''
  }

  function render(changed) {
    const focus = document.activeElement
    const versionsTop = body.querySelector('.ar-versions')?.scrollTop
    const scroll = new Map()
    for (const node of body.querySelectorAll('button[aria-pressed="true"]')) {
      scroll.set(node.dataset.kind, { key: node.dataset.key, top: node.parentElement.scrollTop })
    }
    const tenants = groupServices(snapshot.services)
    const { tenant, instance, sites, site, device, message } = resolveSelection(tenants, changed)
    const count = tenants.reduce((n, t) => n + t.instances.length, 0)
    updateControls(tenants, instance, count)
    summary.textContent = `${tenants.length} 家客户 · ${count} 个客户实例 · ${clock(snapshot.generatedAt)} 更新`
    observer.disconnect()
    body.innerHTML = view === 'flow' ? (instance ? renderFlow(snapshot, instance, websiteLink) : empty(message || '请选择客户实例')) :
      topology(snapshot, tenants, tenant, instance, sites) + runningVersions(snapshot, instance) +
      delivery(snapshot, instance) + website(snapshot) + monitoring(snapshot) + collection(instance, sites, site, device, message)
    const versions = body.querySelector('.ar-versions')
    if (versions) {
      const row = versions.querySelector('[aria-pressed="true"]')?.parentElement
      if (versionsTop !== undefined && (!changed || changed === 'runtime')) versions.scrollTop = versionsTop
      else if (row) versions.scrollTop = row.offsetTop - (versions.clientHeight - row.offsetHeight) / 2
    }
    let reset = false
    body.querySelectorAll('.ar-list').forEach(list => {
      const active = list.querySelector('[aria-pressed="true"]')
      if (active) {
        const previous = scroll.get(active.dataset.kind)
        if (previous && !reset) list.scrollTop = previous.top
        else list.scrollTop = active.offsetTop - list.clientHeight / 2 + active.offsetHeight / 2
        reset ||= previous?.key !== active.dataset.key
      }
      observer.observe(list)
    })
    for (const node of body.querySelectorAll('button, a')) {
      if (focus.href ? node.href === focus.href : node.dataset.kind && focus.dataset.kind === node.dataset.kind &&
        focus.dataset.key === node.dataset.key) node.focus({ preventScroll: true })
    }
    draw()
  }

  async function load() {
    if (request || signal.aborted) return
    clearTimeout(timer)
    request = new AbortController()
    refresh.setAttribute('aria-disabled', 'true')
    const timeout = setTimeout(() => request.abort(), 10000)
    try {
      const response = await fetch('/api/architecture', { cache: 'no-store', mode: 'same-origin', signal: request.signal })
      if (!response.ok) throw Error()
      snapshot = await response.json()
      if (!Array.isArray(snapshot?.services) || clock(snapshot.generatedAt) === '—') throw Error()
      if (!signal.aborted) render()
    } catch {
      if (signal.aborted) return
      snapshot = null
      observer.disconnect()
      bar.hidden = true
      summary.textContent = '架构数据暂不可用，请刷新重试'
      body.innerHTML = '<a class="text-link" href="#/service-status">查看服务状态</a>'
    } finally {
      clearTimeout(timeout)
      request = null
      refresh.removeAttribute('aria-disabled')
      if (!signal.aborted) timer = setTimeout(load, Math.max(5, Math.min(30, snapshot?.intervalSeconds || 10)) * 1000)
    }
  }

  bar.addEventListener('click', event => {
    const next = event.target.closest('[data-layout]')?.dataset.layout
    if (next && next !== view && snapshot) {
      view = next
      render('view')
    }
  }, { signal })
  picker.addEventListener('change', () => {
    if (picker.value && snapshot) {
      selected = { instance: picker.value }
      render('instance')
    }
  }, { signal })
  body.addEventListener('click', event => {
    const button = event.target.closest('button[data-kind]')
    if (!button || button.matches('[aria-pressed="true"]')) return
    const { kind, key } = button.dataset
    if (kind === 'tenant' || kind === 'instance' || kind === 'runtime') {
      const id = kind === 'tenant' ? snapshot.services.find(s => s.role === 'customer' && s.tenantId === key).id : key
      selected = { instance: id }
    } else if (kind === 'site') selected = { instance: selected.instance, site: key }
    else selected.device = key
    render(kind)
  }, { signal })
  body.addEventListener('keydown', event => {
    const button = event.target.closest('button[data-kind]')
    if (!button) return
    const next = { ArrowUp: button.previousElementSibling, ArrowDown: button.nextElementSibling,
      Home: button.parentElement.firstElementChild, End: button.parentElement.lastElementChild }[event.key]
    if (next?.matches?.('button')) {
      event.preventDefault()
      next.focus()
      next.click()
    }
  }, { signal })
  body.addEventListener('scroll', draw, { capture: true, signal })
  refresh.addEventListener('click', load, { signal })
  void load()
  return () => {
    lifetime.abort()
    observer.disconnect()
    request?.abort()
    clearTimeout(timer)
  }
}
