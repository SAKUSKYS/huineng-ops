export const LOCAL_PARK_PRIMARY_SITE = 'LOCAL-PARK-01'
export const LOCAL_PARK_SECONDARY_SITE = 'LOCAL-PARK-02'
export const LOCAL_PARK_MAPPED_DEVICE = 'LOCAL-PARK-DEV-IN1'

// Only replace the original, untouched solar archive. Live inventory stays separate.
function upgradeSolarSeed(inventory) {
  const customerId = 'HN-PV', siteId = 'PV-01', name = '东区屋顶光伏电站'
  const projectId = 'HN-PV-PRJ-01', areaId = 'HN-PV-AREA-01'
  const owned = key => inventory[key].filter(row => row.customerId === customerId)
  const matches = (rows, seed) => rows?.length === 1 && Object.keys(rows[0]).length === Object.keys(seed).length &&
    Object.entries(seed).every(([key, value]) => rows[0][key] === value)
  const base = { customerId, siteId, areaId }
  const gateway = { ...base, role: 'gateway', modelId: null, gatewayId: null }
  if (!matches(owned('devices'), { ...gateway, id: 'HN-PV-GW-01', code: 'HN-PV-GW', name: name + '采集网关' }) ||
      !matches(inventory.specialistSites[customerId], { id: siteId, name, status: 'online', projectId }) ||
      !matches(owned('projects'), { id: projectId, customerId, name, description: '' }) ||
      !matches(owned('areas'), { id: areaId, customerId, siteId, name: '屋顶光伏区' })) return
  inventory.devices = inventory.devices.filter(row => row.customerId !== customerId)
  for (const [gatewayId, code, zone, number] of [['pv-east', 'pv1', '东区', 1], ['pv-west', 'pv2', '西区', 2]]) {
    inventory.devices.push(
      { ...gateway, id: gatewayId, code: gatewayId, name: zone + '光伏采集网关' },
      { ...base, id: code, code, name: zone + ' ' + number + ' 号逆变器', role: 'device', modelId: 'solar-inverter', gatewayId })
  }
}

export function normalizeInventory({ inventory: saved, audit }, park, specialists) {
  const inventory = Object.fromEntries(Object.entries(defaultInventory(park)).map(([key, value]) =>
    [key, Array.isArray(saved?.[key]) ? saved[key] : value]))
  inventory.localSites = inventory.localSites.map(site => site.id === LOCAL_PARK_PRIMARY_SITE && site.name === '园区示例站'
    ? { ...site, name: '园区配电站' } : site)
  inventory.projects = inventory.projects.map(project => project.id === 'LOCAL-PARK-PRJ-01' && project.name === '园区配电示例'
    ? { ...project, name: '园区配电项目' } : project)
  inventory.specialistSites = {}
  for (const { id: customerId, sites, areaName } of specialists) {
    const stored = saved?.specialistSites?.[customerId]
    if (Array.isArray(stored)) {
      inventory.specialistSites[customerId] = stored
      continue
    }
    // Older versions wrote the site name and ID to the audit log only, newest first.
    const records = inventory.specialistSites[customerId] = structuredClone(sites)
    const recovered = new Set()
    for (const entry of audit) {
      if (entry.customer !== customerId || entry.kind !== 'inventory' || !['新增站点', '更新站点'].includes(entry.action)) continue
      const description = String(entry.description)
      const split = description.lastIndexOf(' · ')
      const id = description.slice(split + 3)
      if (split < 1 || recovered.has(id)) continue
      const name = description.slice(0, split)
      const site = records.find(site => site.id === id)
      if (site) site.name = name
      else if (id.startsWith(customerId + '-') && /^\d+$/.test(id.slice(customerId.length + 1))) {
        records.push({ id, name, projectId: null, status: 'pending', syncedAt: null })
      }
      recovered.add(id)
    }
    if (recovered.size || ['projects', 'areas', 'devices'].some(key => inventory[key].some(row => row.customerId === customerId))) continue
    const [primary] = records
    primary.projectId = customerId + '-PRJ-01'
    const areaId = customerId + '-AREA-01'
    inventory.projects.push({ id: primary.projectId, customerId, name: primary.name, description: '' })
    inventory.areas.push({ id: areaId, customerId, siteId: primary.id, name: areaName })
    inventory.devices.push({ id: customerId + '-GW-01', customerId, siteId: primary.id, areaId,
      code: customerId + '-GW', name: primary.name + '采集网关', modelId: null, role: 'gateway', gatewayId: null })
  }
  upgradeSolarSeed(inventory)
  return inventory
}

export function defaultInventory(localCustomer) {
  const projectId = 'LOCAL-PARK-PRJ-01'
  const firstArea = 'LOCAL-PARK-AREA-01'
  const secondArea = 'LOCAL-PARK-AREA-02'
  return {
    localSites: [
      { id: LOCAL_PARK_PRIMARY_SITE, name: '园区配电站', projectId, status: 'pending', syncedAt: null },
      { id: LOCAL_PARK_SECONDARY_SITE, name: '西区配电站', projectId, status: 'pending', syncedAt: null },
    ],
    projects: [{ id: projectId, customerId: localCustomer, name: '园区配电项目', description: '' }],
    areas: [
      { id: firstArea, customerId: localCustomer, siteId: LOCAL_PARK_PRIMARY_SITE, name: '进线配电房' },
      { id: secondArea, customerId: localCustomer, siteId: LOCAL_PARK_SECONDARY_SITE, name: '西区配电房' },
    ],
    devices: [
      { id: LOCAL_PARK_MAPPED_DEVICE, customerId: localCustomer, siteId: LOCAL_PARK_PRIMARY_SITE, areaId: firstArea,
        code: 'IN1', name: '主进线测控装置', modelId: 'YQK-9200', role: 'device', gatewayId: null, telemetryDeviceCode: 'in1' },
      { id: 'LOCAL-PARK-DEV-02', customerId: localCustomer, siteId: LOCAL_PARK_SECONDARY_SITE, areaId: secondArea,
        code: 'WEST-01', name: '西区馈线测控装置', modelId: 'YQK-9200B', role: 'device', gatewayId: null },
    ],
  }
}
