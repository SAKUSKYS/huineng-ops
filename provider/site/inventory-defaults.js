export const LOCAL_PARK_PRIMARY_SITE = 'LOCAL-PARK-01'
export const LOCAL_PARK_SECONDARY_SITE = 'LOCAL-PARK-02'
export const LOCAL_PARK_MAPPED_DEVICE = 'LOCAL-PARK-DEV-IN1'

export function normalizeInventory({ inventory: saved, audit }, park, specialists) {
  const inventory = Object.fromEntries(Object.entries(defaultInventory(park)).map(([key, value]) =>
    [key, Array.isArray(saved?.[key]) ? saved[key] : value]))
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
  return inventory
}

export function defaultInventory(localCustomer) {
  const projectId = 'LOCAL-PARK-PRJ-01'
  const firstArea = 'LOCAL-PARK-AREA-01'
  const secondArea = 'LOCAL-PARK-AREA-02'
  return {
    localSites: [
      { id: LOCAL_PARK_PRIMARY_SITE, name: '园区示例站', projectId, status: 'pending', syncedAt: null },
      { id: LOCAL_PARK_SECONDARY_SITE, name: '西区配电站', projectId, status: 'pending', syncedAt: null },
    ],
    projects: [{ id: projectId, customerId: localCustomer, name: '园区配电示例', description: '' }],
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
