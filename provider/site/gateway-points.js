// Only catalog metadata and locally proposed changes are persisted. No readings or gateway writes.
import { isLocalCustomer, localCustomerForOrigin } from './state.js'

function customerId(station) {
  return station.tenantId || (station.connection === 'local' && localCustomerForOrigin('http://127.0.0.1:' + station.port)) || ''
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
const clock = value => value ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
const keyOf = p => JSON.stringify([p.siteId, p.deviceId, p.pointId])
const status = { good: '良好', bad: '异常', unknown: '未知' }
const health = { healthy: '正常', degraded: '降级', down: '中断', unknown: '待确认' }

function validateInterval(value) {
  if (value !== null && !(Number.isInteger(value) && value >= 100 && value <= 7500)) {
    throw Error('建议周期需为 100 至 7500 毫秒的整数。')
  }
  return value
}

function validatePoint(row, { displayName, scale, lower, upper }) {
  if (!row) throw Error('测点已变更。')
  if (typeof displayName !== 'string' || !displayName.trim() || [...displayName].length > 40 ||
    /[\p{C}\p{Z}\/\\]/u.test(displayName.replaceAll(' ', ''))) throw Error('显示名需为 1 至 40 个可见字符，不能含斜杠。')
  if (row.state) {
    if ([scale, lower, upper].some(n => n !== null)) throw Error('状态点只能调整显示名。')
  } else {
    if (!Number.isFinite(scale) || scale < 0.000001 || scale > 1e6) throw Error('建议倍率范围为 0.000001 至 1000000。')
    if ([lower, upper].some(n => n !== null && (!Number.isFinite(n) || Math.abs(n) > 1e9))) {
      throw Error('告警限值需在 ±10 亿以内，或留空。')
    }
    if (lower !== null && upper !== null && lower >= upper) throw Error('告警下限应小于上限。')
  }
  const { siteId, deviceId, pointId } = row
  return { siteId, deviceId, pointId, displayName: displayName.trim(), scale, lower, upper }
}

function binding(services, station, channel) {
  const gateways = services.filter(g => g.role === 'gateway' && g.customerId === station.id)
  const gateway = channel ? gateways.find(g => g.id === channel) : gateways[0]
  const catalogSites = station.inventory?.access === 'demo' ? station.inventory.sites : []
  const sites = catalogSites.map(site => ({ ...site, devices: site.devices.filter(device =>
    device.gatewayId ? device.gatewayId === gateway?.id : gateways.length <= 1) }))
  const rows = sites.flatMap(site => site.devices.flatMap(device => device.points.map(point => ({
    site, device, point, siteId: site.id, deviceId: device.id, pointId: point.id, state: point.id.endsWith('.s'),
  }))))
  const ids = { tenantId: customerId(station), instanceId: station.id, gatewayId: gateway?.id }
  const key = 'hn.gateway-points.v1.' + JSON.stringify(ids)
  const catalog = JSON.stringify([station.manifest?.projectId, gateway?.mode,
    rows.map(r => [keyOf(r), r.point.name, r.point.unit]).sort()])
  const blocked = station.inventory?.access === 'restricted' ? '该客户未开放采集明细，已停用草稿和导出。'
    : station.inventory?.access !== 'demo' ? '暂时无法读取采集目录，请检查客户服务。'
      : !rows.length ? '当前站点尚未返回测点。' : !gateway ? '该实例未绑定网关，仅可查看测点。' : ''
  return { station, gateway, gateways, ids, sites, rows, key, catalog, blocked }
}

function readDraft(context) {
  const draft = { raw: null, intervalMs: null, points: new Map() }
  if (context.blocked) return draft
  try {
    draft.raw = localStorage.getItem(context.key)
  } catch {
    return { ...draft, issue: '浏览器存储不可用，当前仅可查看。' }
  }
  if (draft.raw === null) return draft
  try {
    const stored = JSON.parse(draft.raw)
    if (stored.catalog !== context.catalog) return { ...draft, issue: '采集目录已变化，旧草稿已隔离。请核对后清除旧草稿。' }
    const lookup = new Map(context.rows.map(r => [keyOf(r), r]))
    const points = new Map(stored.points.map(p => [keyOf(p), validatePoint(lookup.get(keyOf(p)), p)]))
    if (points.size !== stored.points.length) throw Error()
    return { raw: draft.raw, intervalMs: validateInterval(stored.intervalMs), points }
  } catch {
    return { ...draft, issue: '本地草稿格式无效，请清除后重建。' }
  }
}

function gatewayInfo({ gateway: g, station }) {
  if (!g) return ''
  const delivery = g.delivery
  const receipt = !delivery ? '暂无回执' : delivery.connected ? '上报正常' : delivery.lastDeliveredAt ? '回执中断' : '等待回执'
  return `<div class="gp-gateway">
    <div><small>绑定网关 · ${esc(g.id)}</small><strong>${esc(g.name)}</strong></div>
    <div><small>运行模式</small>${g.mode === 'ingest' ? '设备接入' : '网关仿真'}</div>
    <div><small>实际上报周期</small>${delivery ? delivery.intervalMs + ' ms' : '—'}</div>
    <div><small>最近回执 · ${clock(delivery?.lastDeliveredAt)}</small>
      <span class="${delivery?.connected ? 'text-good' : 'text-amber'}">${receipt}</span></div>
    <div><small>已确认 / 尝试</small>${delivery ? delivery.delivered + ' / ' + delivery.attempts : '—'}</div>
    <div><small>网关服务</small><a class="text-link" href="#/service-status?instance=${encodeURIComponent(g.id)}">${health[g.status]} ↗</a></div>
    <a class="text-link" href="#/architecture?instance=${encodeURIComponent(station.id)}">部署层级 →</a>
  </div>`
}

function suggestion(p) {
  if (!p) return '—'
  const details = [p.scale !== null ? '×' + p.scale : '', p.lower !== null ? '下限 ' + p.lower : '',
    p.upper !== null ? '上限 ' + p.upper : ''].filter(Boolean)
  return `<span>${esc(p.displayName)}</span><small>${details.join(' · ')}</small>`
}

export function mountGatewayPoints(root, instance, announce) {
  const params = new URLSearchParams(location.hash.split('?')[1])
  const duplicate = ['customer', 'instance', 'gateway'].some(key => params.getAll(key).length > 1)
  let channel = params.get('gateway')
  let customer = params.get('customer')
  let scope
  function setScope(id) {
    if (scope === id) return
    scope = id
    window.dispatchEvent(new CustomEvent('provider-scope', { detail: { customer: id } }))
  }
  const life = new AbortController()
  const { signal } = life
  const $ = selector => root.querySelector(selector)
  let context, draft, timer, loading = false
  root.innerHTML = `<section class="gp">
    <header><h1>网关与点表</h1><select data-native-select aria-label="客户实例" id="gp-customer"></select>
      <select data-native-select aria-label="采集网关" id="gp-channel" hidden></select>
      <small role="status">正在读取部署清单…</small><button class="button subtle" id="gp-refresh">刷新</button></header>
    <div id="gp-owner"></div><div id="gp-summary"></div><div class="gp-list" hidden>
      <div class="gp-filters">
        <select data-native-select id="gp-site" aria-label="站点"></select>
        <select data-native-select id="gp-device" aria-label="柜体或设备"></select>
        <input type="search" id="gp-query" placeholder="搜索测点、编号、柜体" aria-label="搜索测点">
        <label><input type="checkbox" id="gp-only">仅看草稿</label><small id="gp-total"></small>
      </div>
      <div class="gp-scroll"><table aria-label="运行点表与工程草稿">
        <thead><tr><th>柜体 / 设备</th><th>测点</th><th>运行值</th><th>质量</th><th>采样时间</th><th>工程草稿 · 未下发</th><th>操作</th></tr></thead>
        <tbody></tbody>
      </table></div>
    </div>
    <dialog aria-labelledby="gp-title"><form novalidate></form></dialog>
  </section>`
  const picker = $('#gp-customer'), site = $('#gp-site'), device = $('#gp-device')
  const gatewayPicker = $('#gp-channel')
  const search = $('#gp-query'), only = $('#gp-only'), dialog = $('.gp dialog'), form = $('.gp form')
  const editable = () => !context.blocked && !draft.issue

  function filterDevices() {
    const selected = context.sites.find(s => s.id === site.value)
    if (!selected) return device.replaceChildren()
    device.replaceChildren(new Option('全部柜体 / 设备', ''), ...selected.devices.map(d => new Option(d.name, d.id)))
  }

  function table() {
    if (!context) return
    const query = search.value.trim().toLowerCase()
    const rows = []
    for (const [index, r] of context.rows.entries()) {
      const change = draft.points.get(keyOf(r)), p = r.point
      if (r.siteId !== site.value || (device.value && device.value !== r.deviceId) || (only.checked && !change)) continue
      if (![r.device.name, r.deviceId, p.name, p.id, change?.displayName || ''].some(v => v.toLowerCase().includes(query))) continue
      rows.push(`<tr>
        <td>${esc(r.device.name)}<small>${esc(r.deviceId)}</small></td>
        <td>${esc(p.name)}<small>${esc(p.id)}</small></td>
        <td>${esc(p.value ?? '—')} <span>${esc(p.unit)}</span></td>
        <td><span class="gp-quality" data-quality="${p.quality}">${status[p.quality]}</span></td>
        <td>${clock(p.sampledAt)}</td><td>${suggestion(change)}</td>
        <td>${editable() ? `<button type="button" data-row="${index}" class="text-link">${change ? '修改' : '编辑'}</button>` : '—'}</td>
      </tr>`)
    }
    $('#gp-total').textContent = `${rows.length} / ${context.rows.filter(row => row.siteId === site.value).length} 个本站测点`
    $('.gp tbody').innerHTML = rows.join('') || '<tr><td colspan="7" class="gp-empty">没有匹配的测点</td></tr>'
  }

  function render(reset = false) {
    draft = readDraft(context)
    const issue = context.blocked || draft.issue
    const count = draft.points.size
    const interval = draft.intervalMs === null ? '未拟定周期' : `建议周期 ${draft.intervalMs} ms`
    const { tenantId, instanceId } = context.ids
    $('#gp-owner').innerHTML = `<span>客户 <strong>${esc(tenantId)}</strong> · 实例 ${esc(instanceId)}</span>
      ${isLocalCustomer(tenantId) ? '<a class="text-link" href="#/inventory?customer=' + encodeURIComponent(tenantId) + '">查看项目与设备 →</a>' : ''}`
    $('#gp-summary').innerHTML = gatewayInfo(context) + `<div class="gp-draft">
      ${issue ? `<span class="text-amber">${issue}</span>` : `<strong>工程草稿 · 未下发</strong>
        <span>${interval} · ${count} 个测点</span><small>仅保存在此浏览器</small>
        <button id="gp-interval" class="button small">拟定周期</button>
        <button id="gp-export" class="button small primary" ${count || draft.intervalMs ? '' : 'disabled'}>导出 JSON</button>`}
      ${draft.raw !== null ? '<button id="gp-clear" class="button small subtle">清除草稿</button>' : ''}
    </div>`
    $('.gp-list').hidden = !context.rows.length
    if (reset) {
      search.value = ''
      only.checked = false
      site.replaceChildren(...context.sites.map(s => new Option(s.name, s.id)))
      device.replaceChildren()
      if (site.value) filterDevices()
      $('.gp-scroll').scrollTop = 0
    }
    if (context.rows.length) table()
    else $('.gp tbody').replaceChildren()
  }

  function save(intervalMs, points) {
    try {
      if (localStorage.getItem(context.key) !== draft.raw) {
        throw Error('草稿已在其他页面修改，请关闭并刷新。')
      }
      if (intervalMs === null && !points.size) localStorage.removeItem(context.key)
      else localStorage.setItem(context.key, JSON.stringify({ catalog: context.catalog, intervalMs, points: [...points.values()] }))
    } catch (error) {
      throw Error(error instanceof DOMException ? '浏览器无法保存草稿，请检查存储权限和可用空间。' : error.message)
    }
    dialog.close()
    render()
    announce(points.size || intervalMs ? '工程草稿已保存在本机，未下发。' : '已清除本机草稿。')
  }

  function edit(kind, row) {
    const change = row && draft.points.get(keyOf(row))
    const field = (name, label, value, type = 'number') =>
      `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" step="any"></label>`
    const clear = kind === 'clear'
    const title = clear ? '清除工程草稿' : row ? '测点工程草稿' : '网关工程草稿'
    form.innerHTML = `<header><div><h2 id="gp-title">${title}</h2>
      <p>${esc(context.station.name)} · ${esc(row ? row.device.name + ' / ' + row.pointId : context.gateway.name)}</p></div></header>
      <div class="gp-fields">
        ${clear ? '清除该客户实例和网关的全部本机草稿？' : !row
          ? field('interval', '建议采样周期（毫秒）', draft.intervalMs) + '<small>100 至 7500 毫秒，留空取消建议。实际采样周期以设备配置为准。</small>'
          : field('displayName', '建议显示名', change?.displayName ?? row.point.name, 'text') +
            (row.state ? '<small>开关状态点仅可编辑显示名。</small>'
              : field('scale', '建议倍率', change?.scale ?? 1) +
                field('lower', '告警下限（可选）', change?.lower) + field('upper', '告警上限（可选）', change?.upper) +
                '<small>限值按换算后数值填写。目录未提供物理地址或实际倍率。</small>')}
        <small>仅修改此浏览器内的草稿，不下发到网关。</small>
        <span class="text-amber" role="alert"></span>
      </div>
      <footer>${change ? '<button type="button" class="button subtle" id="gp-remove">移除此项</button>' : ''}
        <button type="button" id="gp-cancel" class="button subtle">取消</button>
        <button class="button primary">${clear ? '确认清除' : '保存草稿'}</button></footer>`
    $('#gp-cancel').onclick = () => dialog.close()
    const submit = remove => {
      const number = name => {
        const input = form.elements.namedItem(name)
        if (input?.validity.badInput) throw Error('请输入有效数字。')
        return input?.value ? input.valueAsNumber : null
      }
      try {
        const points = new Map(draft.points)
        if (clear) return save(null, new Map())
        if (!row) return save(validateInterval(number('interval')), points)
        if (remove) points.delete(keyOf(row))
        else points.set(keyOf(row), validatePoint(row, {
          displayName: form.elements.displayName.value.trim(), scale: number('scale'), lower: number('lower'), upper: number('upper'),
        }))
        save(draft.intervalMs, points)
      } catch (error) {
        form.querySelector('[role="alert"]').textContent = error.message
      }
    }
    if (change) $('#gp-remove').onclick = () => submit(true)
    form.onsubmit = event => { event.preventDefault(); submit(false) }
    dialog.showModal()
  }

  function download() {
    const data = { schemaVersion: 1, kind: 'gateway-point-draft', ...context.ids,
      intervalMs: draft.intervalMs, points: [...draft.points.values()] }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${data.instanceId}-${data.gatewayId}-draft.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function load(exporting = false) {
    if (loading || signal.aborted) return
    loading = true
    const before = draft?.raw
    clearTimeout(timer)
    $('#gp-refresh').disabled = picker.disabled = true
    if ($('#gp-export')) $('#gp-export').disabled = true
    try {
      const response = await fetch('/api/architecture', {
        mode: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      })
      if (!response.ok) throw Error()
      const snapshot = await response.json()
      if (signal.aborted) return
      const customers = snapshot.services.filter(s => s.role === 'customer')
      const unspecified = instance === null && customer === null
      const matches = duplicate || unspecified ? [] : customers.filter(s => customerId(s) &&
        (instance === null || s.id === instance) && (customer === null || customerId(s) === customer))
      const station = matches.length === 1 ? matches[0] : null
      const placeholder = new Option('请选择客户实例', '')
      placeholder.disabled = true
      picker.replaceChildren(placeholder, ...customers.map(s => new Option(`${s.name} · ${customerId(s)} / ${s.id}`, s.id)))
      picker.value = station?.id || ''
      if (!station) {
        const message = !customers.length ? '暂未部署客户实例。' : unspecified ? '选择客户实例后，可查看网关、运行点表和本机草稿。'
          : matches.length > 1 ? '该客户有多个实例，请选择要查看的实例。' : '客户或实例不匹配，请重新选择客户实例。'
        setScope('')
        throw Error(message, { cause: 'selection' })
      }
      // Pin both identifiers so a later refresh cannot silently follow a reassigned instance.
      instance = station.id
      customer = customerId(station)
      setScope(customer)
      const next = binding(snapshot.services, station, channel)
      channel = next.gateway?.id || channel
      gatewayPicker.hidden = next.gateways.length < 2 && (!channel || !!next.gateway)
      gatewayPicker.replaceChildren(...next.gateways.map(g => new Option(g.name + ' · ' + g.id, g.id)))
      gatewayPicker.value = channel || ''
      if (channel && !next.gateway) throw Error('所选网关未绑定当前实例。', { cause: 'selection' })
      const changed = next.key !== context?.key || next.catalog !== context?.catalog || next.blocked !== context?.blocked
      if (changed) {
        dialog.close()
        form.replaceChildren()
      }
      if (dialog.open) return
      context = next
      $('.gp header small').textContent = clock(snapshot.generatedAt) + ' 更新'
      render(changed)
      if (exporting && !changed && editable() && draft.raw && draft.raw === before) download()
      else if (exporting) announce('目录或草稿已变化，请核对后重新导出。')
    } catch (error) {
      if (signal.aborted) return
      context = draft = null
      dialog.close()
      form.replaceChildren()
      site.replaceChildren()
      device.replaceChildren()
      $('#gp-owner').replaceChildren()
      $('#gp-summary').replaceChildren()
      $('.gp-list').hidden = true
      $('.gp tbody').replaceChildren()
      $('.gp header small').textContent = error.cause === 'selection' ? error.message : '读取失败，请刷新重试'
    } finally {
      loading = false
      if (!signal.aborted) {
        $('#gp-refresh').disabled = picker.disabled = false
        timer = setTimeout(() => load(), 15000)
      }
    }
  }

  dialog.onclose = () => {
    if (context && !signal.aborted && !loading) render()
  }
  picker.onchange = () => {
    if (picker.value) location.hash = '#/gateway-points?' + new URLSearchParams({ instance: picker.value })
  }
  gatewayPicker.onchange = () => {
    if (gatewayPicker.value && picker.value) {
      location.hash = '#/gateway-points?' + new URLSearchParams({ instance: picker.value, gateway: gatewayPicker.value })
    }
  }
  site.onchange = () => {
    if (!context) return
    search.value = ''
    only.checked = false
    filterDevices()
    table()
    $('.gp-scroll').scrollTop = 0
  }
  device.onchange = search.oninput = only.onchange = table
  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.id === 'gp-refresh') return void load()
    if (!context || context.blocked || dialog.open) return
    if (button.id === 'gp-clear') return edit('clear')
    if (!editable()) return
    if (button.id === 'gp-export') void load(true)
    if (button.id === 'gp-interval') edit('interval')
    if (button.dataset.row) edit('point', context.rows[button.dataset.row])
  }, { signal })
  void load()
  return () => { clearTimeout(timer); life.abort(); dialog.close() }
}
