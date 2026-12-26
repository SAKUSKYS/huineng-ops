import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { demoState } from '../site/fixtures.js'
import { instancePoints, inventoryFor, liveInventoryFor, inventorySnapshot, pointCsv, saveInventory } from '../site/inventory-state.js'
import { getCustomerTickets, LOCAL_TICKET_CUSTOMER, readState, resetDemo, STORAGE_KEY, ticketCustomers } from '../site/state.js'

const catalogue = JSON.parse(await readFile(new URL('../site/yq-catalog.json', import.meta.url), 'utf8'))
const storage = new Map()
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
} })
Object.defineProperty(globalThis, 'navigator', { value: {} })
const customerId = LOCAL_TICKET_CUSTOMER

test('live device ownership is scoped to one instance, with no cross-tenant or restricted data', () => {
  const station = { id:'solar', role:'customer', tenantId:'park', inventory:{ access:'demo', sites:[
    { id:'pv', name:'厂房', devices:[{id:'pv1',gatewayId:'east'}, {id:'pv2',gatewayId:'west'},
      {id:'foreign',gatewayId:'other'}, {id:'unknown'}] },
  ] } }
  const services = [station, { ...station, id:'shared' },
    ...['east','west','other'].map(id => ({ id, role:'gateway', customerId:id === 'other' ? 'shared' : 'solar' }))]
  assert.equal(liveInventoryFor(services, { customerId:'park' }), null)
  const result = liveInventoryFor(services, { instance:'solar' })
  assert.deepEqual(result.devices.map(row => [row.device.id,row.gateway.id]), [['pv1','east'],['pv2','west']])
  assert.match(result.devices[1].keywords,/west/)
  station.inventory.access = 'restricted'
  assert.deepEqual(liveInventoryFor(services, { instance:'solar' }), { access:'restricted', devices:[], gateways:[] })
})
const save = (kind, input, customer = customerId, expectedRevision = readState().revision) =>
  saveInventory({ kind, input, customerId: customer, expectedRevision, catalogue })

test('solar defaults and untouched single-gateway archives share the same two inverter bindings', async () => {
  await resetDemo(readState().revision)
  const id = 'HN-PV'
  const state = readState()
  const current = inventoryFor(state, id)
  assert.deepEqual(current.devices.map(d => [d.code, d.name, d.role, d.gatewayId]), [
    ['pv-east', '东区光伏采集网关', 'gateway', null], ['pv1', '东区 1 号逆变器', 'device', 'pv-east'],
    ['pv-west', '西区光伏采集网关', 'gateway', null], ['pv2', '西区 2 号逆变器', 'device', 'pv-west'],
  ])
  assert.ok(current.devices.every(d => d.siteId === 'PV-01' && d.areaId === current.areas[0].id))
  state.inventory.devices = state.inventory.devices.filter(d => d.customerId !== id)
  state.inventory.devices.push({ id: 'HN-PV-GW-01', customerId: id, siteId: 'PV-01', areaId: 'HN-PV-AREA-01',
    code: 'HN-PV-GW', name: '东区屋顶光伏电站采集网关', modelId: null, role: 'gateway', gatewayId: null })
  storage.set(STORAGE_KEY, JSON.stringify(state))
  assert.deepEqual(inventoryFor(readState(), id), current)
  await save('device', { ...current.devices[1], name: '自定义逆变器' }, id)
  assert.equal(inventoryFor(readState(), id).devices[1].name, '自定义逆变器')
  for (const edit of [
    inv => { inv.devices.at(-1).name = '用户网关' },
    inv => { inv.projects.find(p => p.customerId === id).description = '用户项目' },
    inv => { inv.specialistSites[id][0].name = '用户站点' },
    inv => { inv.areas.find(a => a.customerId === id).name = '用户区域' },
    inv => inv.devices.push({ ...inv.devices.at(-1), id: 'extra', code: 'extra' }),
  ]) {
    const custom = structuredClone(state)
    edit(custom.inventory)
    storage.set(STORAGE_KEY, JSON.stringify(custom))
    assert.deepEqual(readState().inventory, custom.inventory)
  }
})

test('specialist archives persist per customer, survive a failed transaction and reset independently of the park', async () => {
  await resetDemo(readState().revision)
  const park = inventoryFor(readState(), customerId)
  const original = inventoryFor(readState(), 'HN-PV')
  for (const id of ['HN-PV', 'HN-ROOM', 'HN-ESS']) {
    const { projects, customer, areas, devices } = inventoryFor(readState(), id)
    const site = customer.sites[0]
    assert.equal(site.projectId, projects[0].id)
    assert.equal(areas[0].siteId, site.id)
    assert.equal(devices[0].areaId, areas[0].id)
    await save('site', { ...site, name: id + '改名' }, id)
    const second = await save('site', { name: '新增站点', projectId: site.projectId }, id)
    const restored = ticketCustomers(readState()).find(customer => customer.id === id)
    assert.equal(restored.sites[0].name, id + '改名')
    assert.equal(restored.sites[1].id, second.id)
    assert.deepEqual(getCustomerTickets(id).customer.sites, restored.sites)
    await assert.rejects(save('site', { ...site, name: '不能串站' }, customerId), /当前客户名下/)
    await assert.rejects(save('site', { ...site, name: '新增站点' }, id), /同名站点/)
    assert.deepEqual(inventoryFor(readState(), id).customer.sites, restored.sites)
  }
  assert.deepEqual(inventoryFor(readState(), customerId), park)
  assert.equal(JSON.stringify(inventorySnapshot(readState(), 1)).includes('HN-PV'), false)
  await resetDemo(readState().revision)
  assert.deepEqual(inventoryFor(readState(), 'HN-PV'), original)
})

test('legacy specialist projects and site references survive migration without duplicate defaults', async () => {
  const legacy = readState()
  const customerId = 'HN-PV'
  delete legacy.inventory.specialistSites
  for (const key of ['projects', 'areas', 'devices']) legacy.inventory[key] = inventoryFor(legacy, LOCAL_TICKET_CUSTOMER)[key]
  const project = { id: 'PRJ-legacy', name: '原项目', customerId }
  const area = { id: 'AREA-legacy', name: '原区域', customerId, siteId: 'HN-PV-01' }
  legacy.inventory.projects.push(project)
  legacy.inventory.areas.push(area)
  legacy.audit.unshift(...['更新站点', '新增站点'].map(action => ({ kind: 'inventory', customer: customerId, action,
    description: (action === '更新站点' ? '新名' : '旧名') + ' · HN-PV-01' })))
  storage.set(STORAGE_KEY, JSON.stringify(legacy))
  const view = inventoryFor(readState(), customerId)
  assert.deepEqual(view.projects, [project])
  assert.deepEqual(view.areas, [area])
  assert.equal(view.customer.sites.find(site => site.id === area.siteId)?.name, '新名')
  const next = await save('site', { name: '三号站', projectId: project.id }, customerId)
  assert.equal(next.id, 'HN-PV-02')
  assert.equal(inventoryFor(readState(), customerId).customer.sites.length, 3)
})

test('existing customer sites remain canonical and receive stable project links', async () => {
  const legacy = demoState()
  legacy.clients[0].sites[0].name = '旧版站点名称'
  storage.set(STORAGE_KEY, JSON.stringify({ ...legacy, version: 2, revision: 5 }))
  const existing = readState().clients[0]
  const originalId = existing.sites[0].id
  const project = await save('project', { name: '甲项目' }, existing.id)
  await save('site', { id: originalId, name: '已有站重新命名', projectId: project.id }, existing.id)
  const final = readState()
  assert.equal(final.clients[0].sites.length, existing.sites.length)
  assert.equal(final.clients[0].sites[0].id, originalId)
  assert.equal(final.clients[0].sites[0].projectId, project.id)
  assert.equal(getCustomerTickets(existing.id).customer.sites[0].name, '已有站重新命名')
  assert.equal(final.incidents[0].site, legacy.incidents[0].site)
  assert.equal(final.audit[0].kind, 'inventory')
  await assert.rejects(save('site', { id: originalId, name: '跨客户测试' }), /当前客户名下/)
  await assert.rejects(save('site', { name: '东方园区', projectId: project.id }), /当前客户名下/)
  assert.equal(inventorySnapshot(final, catalogue.version).projects.some(item => item.id === project.id), false)
})

test('local inventory has two sites and bridge snapshots omit details outside the sample tenant', async () => {
  await resetDemo(readState().revision)
  const state = readState()
  const snapshot = inventorySnapshot(state, catalogue.version)
  assert.equal(snapshot.customerId, customerId)
  assert.equal(snapshot.version, 1)
  assert.equal(snapshot.catalogVersion, catalogue.version)
  assert.equal(snapshot.sites.length, 2)
  const [current, secondary] = snapshot.sites
  assert.equal(current.id, 'LOCAL-PARK-01')
  assert.equal(current.devices[0].telemetryDeviceCode, 'in1')
  assert.equal(secondary.devices.every(device => !device.telemetryDeviceCode), true)
  assert.equal(snapshot.projects.every(project => Object.keys(project).join(',') === 'id,name'), true)
  assert.equal(JSON.stringify(snapshot).includes(state.clients[0].name), false)
  assert.deepEqual(snapshot.sites.map(site => site.id), getCustomerTickets(customerId).customer.sites.map(site => site.id))
})

test('writes validate names, revision, product, gateway and nested paths', async () => {
  const revision = readState().revision
  const project = await save('project', { name: '一期 Ａ' })
  await assert.rejects(save('project', { name: '一期 a' }), /同名项目/)
  await assert.rejects(save('project', { name: '过期表单' }, customerId, revision), /另一端更新/)
  const site = await save('site', { projectId: project.id, name: '北区站' })
  const room = await save('area', { siteId: site.id, name: '配电房' })
  const other = inventoryFor(readState(), customerId).areas.find(item => item.siteId !== site.id)
  const basics = { name: '北区一号设备', code: 'NORTH-01', modelId: 'YQK-9200', siteId: site.id, areaId: room.id, role: 'device' }
  await assert.rejects(save('device', { ...basics, areaId: other.id }), /属于该站点/)
  await assert.rejects(save('device', { ...basics, modelId: 'UNKNOWN' }), /有效的型号/)
  const gateway = await save('device', { ...basics, name: '北区台账网关', role: 'gateway', code: 'GATE-01', modelId: undefined })
  assert.equal(gateway.modelId, null)
  const device = await save('device', { ...basics, gatewayId: gateway.id })
  await assert.rejects(save('device', { ...basics, name: '旧编码换大小写', code: 'north-01' }), /已使用/)
  await assert.rejects(save('device', { ...basics, id: gateway.id, name: gateway.name, role: 'device' }), /解除或更换/)
  const changed = await save('device', { ...basics, id: device.id, name: '北区一号改名', code: 'NEW-CODE', gatewayId: gateway.id })
  assert.equal(changed.id, device.id)
  assert.equal(changed.code, device.code)
  await assert.rejects(save('device', { ...basics, id: device.id, siteId: other.siteId, areaId: other.id, gatewayId: gateway.id }), /本站点内/)
  const moved = await save('device', { ...basics, id: device.id, siteId: other.siteId, areaId: other.id })
  assert.equal(moved.id, device.id)
  assert.equal(moved.gatewayId, null)
  assert.ok(getCustomerTickets(customerId).customer.sites.some(item => item.id === site.id))
})

test('instance points retain model sources and exports quote spreadsheet formulas', () => {
  const device = { code: 'NORTH-01' }
  const model = catalogue.models.find(item => item.id === 'YQK-9200')
  const points = instancePoints(device, model)
  assert.ok(points.length > 0)
  assert.equal(points[0].code, device.code + '.' + model.points[0].key)
  assert.equal(points[0].source, model.points[0].source)
  const csv = pointCsv([{ ...points[0], name: '＝1+1', source: '文档 "第 1 页"' }])
  assert.match(csv, /"内部点号","名称","单位","类型","来源"/)
  assert.match(csv, /"'＝1\+1"/)
  assert.match(csv, /"文档 ""第 1 页"""/)
})
