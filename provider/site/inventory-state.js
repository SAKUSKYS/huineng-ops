import { LOCAL_PARK_MAPPED_DEVICE, LOCAL_PARK_PRIMARY_SITE } from './inventory-defaults.js'
import { allocateSiteId, appendAudit, commit, demoCustomer, LOCAL_TICKET_CUSTOMER } from './state.js'

export const nodeNames = { project: '项目', site: '站点', area: '区域', device: '设备' }
export const roleNames = { device: '设备', gateway: '网关' }
export const searchKey = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN')

let catalogueRequest
export function loadCatalogue() {
  if (!catalogueRequest) {
    catalogueRequest = fetch(new URL('./yq-catalog.json', import.meta.url), { cache: 'no-cache' }).then(async response => {
      if (!response.ok) throw new Error('产品资料暂不可用')
      const document = await response.json()
      if (!Number.isSafeInteger(document.version) || !Array.isArray(document.models)) throw new Error('产品资料格式不匹配')
      return { version: document.version, models: document.models.filter(model => model?.id && model?.name) }
    }).catch(error => { catalogueRequest = undefined; throw error })
  }
  return catalogueRequest
}

export function inventoryFor(state, customerId) {
  const customer = demoCustomer(state, customerId)
  const owned = collection => customer ? state.inventory[collection].filter(item => item.customerId === customerId) : []
  return { customer, projects: owned('projects'), areas: owned('areas'), devices: owned('devices') }
}

// The live deployment is read-only and is never merged into the editable archive.
export function liveInventoryFor(services, { customerId, instance }) {
  const matches = services.filter(service => service.role === 'customer' &&
    (customerId ? service.tenantId === customerId : instance && service.id === instance))
  if (matches.length !== 1 || (instance && matches[0].id !== instance)) return null
  const [station] = matches
  const { inventory } = station
  if (inventory?.access !== 'demo') return { access:inventory?.access, devices:[], gateways:[] }
  const gateways = services.filter(g => g.role === 'gateway' && g.customerId === station.id &&
    (!g.tenantId || g.tenantId === station.tenantId))
  const devices = []
  for (const site of inventory.sites) {
    for (const device of site.devices) {
      const gateway = device.gatewayId ? gateways.find(g => g.id === device.gatewayId)
        : gateways.length === 1 ? gateways[0] : null
      if (!gateway && (device.gatewayId || gateways.length > 1)) continue
      const key = JSON.stringify([station.id, site.id, gateway?.id, device.id])
      const keywords = searchKey([site.name, site.id, device.name, device.id, gateway?.name, gateway?.id].join(' '))
      devices.push({ site, device, gateway, key, keywords, index:devices.length })
    }
  }
  return { access:inventory.access, station, gateways, devices }
}

function required(value, label, limit) {
  const result = typeof value === 'string' ? value.trim() : ''
  if (!result || result.length > limit) throw new Error(label + '须为 1 至 ' + limit + ' 个字符。')
  return result
}

function optional(value, label, limit) {
  const result = typeof value === 'string' ? value.trim() : ''
  if (result.length > limit) throw new Error(label + '不可超过 ' + limit + ' 个字符。')
  return result
}

function editTarget(items, id, label) {
  if (!id) return undefined
  const item = items.find(candidate => candidate.id === id)
  if (!item) throw new Error('找不到当前客户名下的' + label + '。')
  return item
}

function verifyName(items, previousId, name, label) {
  if (items.some(item => item.id !== previousId && searchKey(item.name) === searchKey(name))) {
    throw new Error('该归属下已有同名' + label + '。')
  }
}

function saveProject(state, view, input) {
  const previous = editTarget(view.projects, input.id, '项目')
  const name = required(input.name, '项目名称', 64)
  verifyName(view.projects, previous?.id, name, '项目')
  const next = { id: previous?.id ?? 'PRJ-' + crypto.randomUUID(), customerId: view.customer.id, name,
    description: optional(input.description, '项目说明', 240) }
  if (previous) Object.assign(previous, next)
  else state.inventory.projects.push(next)
  return next
}

function saveSite(state, view, input) {
  const previous = editTarget(view.customer.sites, input.id, '站点')
  const name = required(input.name, '站点名称', 64)
  verifyName(view.customer.sites, previous?.id, name, '站点')
  const projectId = editTarget(view.projects, input.projectId, '项目')?.id ?? null
  const next = { ...previous, id: previous?.id ?? allocateSiteId(view.customer), name, projectId,
    city: optional(input.city, '站点地区', 40), status: previous?.status ?? 'pending', syncedAt: previous?.syncedAt ?? null }
  if (previous) Object.assign(previous, next)
  else view.customer.sites.push(next)
  return next
}

function saveArea(state, view, input) {
  const previous = editTarget(view.areas, input.id, '区域')
  const site = editTarget(view.customer.sites, input.siteId, '站点')
  if (!site || (previous && previous.siteId !== site.id)) throw new Error('请选择该客户的原归属站点。')
  const name = required(input.name, '区域名称', 64)
  verifyName(view.areas.filter(item => item.siteId === site.id), previous?.id, name, '区域')
  const next = { id: previous?.id ?? 'AREA-' + crypto.randomUUID(), customerId: view.customer.id, siteId: site.id, name }
  if (previous) Object.assign(previous, next)
  else state.inventory.areas.push(next)
  return next
}

function saveDevice(state, view, input, catalogue) {
  const previous = editTarget(view.devices, input.id, '设备')
  const site = editTarget(view.customer.sites, input.siteId, '站点')
  const area = editTarget(view.areas, input.areaId, '区域')
  if (!site || !area || area.siteId !== site.id) throw new Error('请选择属于该站点的区域。')
  const name = required(input.name, '设备名称', 64)
  verifyName(view.devices.filter(item => item.siteId === site.id), previous?.id, name, '设备')
  const id = previous?.id ?? 'DEV-' + crypto.randomUUID()
  const code = previous?.code ?? (optional(input.code, '设备编码', 32) || 'D-' + id.slice(4, 12).toUpperCase())
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(code)) throw new Error('设备编码须为 1 至 32 位英文字母、数字、连字符或下划线，并以字母或数字开头。')
  if (view.devices.some(device => device.id !== id && searchKey(device.code) === searchKey(code))) {
    throw new Error('当前客户已使用该设备编码。')
  }
  const role = input.role
  if (!Object.hasOwn(roleNames, role)) throw new Error('请选择设备用途。')
  const modelId = role === 'gateway' ? null : required(input.modelId, '产品模型', 80)
  if (modelId && modelId !== previous?.modelId && !catalogue?.models.some(model => model.id === modelId)) {
    throw new Error('请选择产品模型库中有效的型号。')
  }
  const gateway = editTarget(view.devices, input.gatewayId, '网关')
  if (gateway && (gateway.id === id || gateway.siteId !== site.id || gateway.role !== 'gateway' || role === 'gateway')) {
    throw new Error('所属网关必须是本站点内的其他网关设备。')
  }
  if (previous && (role !== 'gateway' || previous.siteId !== site.id) && view.devices.some(device => device.gatewayId === id)) {
    throw new Error('请先解除或更换该网关下设备的归属，再修改网关用途或站点。')
  }
  const next = { id, code, name, customerId: view.customer.id, siteId: site.id, areaId: area.id, modelId,
    role, gatewayId: gateway?.id ?? null }
  if (previous?.telemetryDeviceCode === 'in1' && id === LOCAL_PARK_MAPPED_DEVICE && site.id === LOCAL_PARK_PRIMARY_SITE &&
    role === 'device' && previous.modelId === modelId) next.telemetryDeviceCode = 'in1'
  if (previous) {
    delete previous.telemetryDeviceCode
    Object.assign(previous, next)
  } else state.inventory.devices.push(next)
  return next
}

const update = { project: saveProject, site: saveSite, area: saveArea, device: saveDevice }

export async function saveInventory({ expectedRevision, customerId, kind, input, catalogue }) {
  let result
  await commit(expectedRevision, state => {
    if (!Object.hasOwn(update, kind)) throw new Error('无效的台账类型。')
    const view = inventoryFor(state, customerId)
    if (!view.customer) throw new Error('请选择有效的客户。')
    result = update[kind](state, view, input, catalogue)
    appendAudit(state, { kind: 'inventory', customer: customerId, action: (input.id ? '更新' : '新增') + nodeNames[kind],
      outcome: '演示已记录', description: result.name + ' · ' + result.id })
  })
  return result
}

export function inventorySnapshot(state, catalogueVersion) {
  const view = inventoryFor(state, LOCAL_TICKET_CUSTOMER)
  return {
    type: 'huineng:inventory-snapshot', version: 1, customerId: LOCAL_TICKET_CUSTOMER, revision: state.revision,
    catalogVersion: Number.isSafeInteger(catalogueVersion) ? catalogueVersion : null,
    projects: view.projects.map(({ id, name }) => ({ id, name })),
    sites: view.customer.sites.map(site => ({
      id: site.id, name: site.name, projectId: view.projects.some(project => project.id === site.projectId) ? site.projectId : null,
      areas: view.areas.filter(area => area.siteId === site.id).map(({ id, name }) => ({ id, name })),
      devices: view.devices.filter(device => device.siteId === site.id).map(device => ({
        id: device.id, name: device.name, areaId: device.areaId,
        modelId: device.role === 'gateway' ? null : device.modelId, role: device.role, gatewayId: device.gatewayId,
        ...(site.id === LOCAL_PARK_PRIMARY_SITE && device.id === LOCAL_PARK_MAPPED_DEVICE &&
          device.telemetryDeviceCode === 'in1' && device.role === 'device' ? { telemetryDeviceCode: 'in1' } : {}),
      })),
    })),
  }
}

export function instancePoints(device, model) {
  return (model?.points ?? []).map(point => ({ ...point, code: device.code + '.' + point.key }))
}

export function pointCsv(points) {
  const clean = value => {
    let text = String(value ?? '')
    if (/^\s*[=+\-@]/u.test(text.normalize('NFKC')) || /^[\t\r\n]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }
  return [
    ['内部点号', '名称', '单位', '类型', '来源'],
    ...points.map(({ code, name, unit, kind, source }) => [code, name, unit, kind === 'number' ? '数值' : '状态', source]),
  ].map(row => row.map(clean).join(',')).join('\r\n')
}
