import { modules } from './fixtures.js'
import { LOCAL_TICKET_CUSTOMER, ROOM_CUSTOMER, SOLAR_CUSTOMER, STORAGE_CUSTOMER, isLocalCustomer, appendAudit, commit, dateAfter, demoCustomer, today } from './state.js'

export const moduleIds = Object.keys(modules)
export const authorizationStatuses = {
  active: ['有效', 'good'],
  expiring: ['即将到期', 'amber'],
  expired: ['已到期', 'muted'],
  suspended: ['已暂停', 'red'],
  pending: ['待生效', 'blue'],
}
export const moduleNames = ids => ids.map(id => modules[id]?.name).filter(Boolean).join('、') || '—'
export const canonicalModules = ids => moduleIds.filter(id => id === 'monitoring' || ids.includes(id))
export const quotaLabel = value => value == null ? '未设上限' : String(value)

const demoGrants = {
  [LOCAL_TICKET_CUSTOMER]: 'localAuthorization', [ROOM_CUSTOMER]: 'roomAuthorization',
  [SOLAR_CUSTOMER]: 'solarAuthorization', [STORAGE_CUSTOMER]: 'storageAuthorization',
}
export function authorizedCustomers(state) {
  const local = Object.entries(demoGrants).map(([id, field]) => ({ ...demoCustomer(state, id), ...state[field] }))
  return [...local, ...state.clients]
}

export function authorizationTerms(customer, asOf = today()) {
  const startsAt = customer.authorizationStartsAt || null
  const endsAt = customer.until
  let status = 'active'
  if (customer.authorizationSuspended) status = 'suspended'
  else if (endsAt < asOf) status = 'expired'
  else if (startsAt && startsAt > asOf) status = 'pending'
  else if (endsAt <= dateAfter(15, asOf)) status = 'expiring'
  return {
    status, startsAt, endsAt, modules: canonicalModules(customer.capabilities ?? []),
    quotas: { sites: customer.authorizationQuotas?.sites ?? null, users: customer.authorizationQuotas?.users ?? null },
  }
}

export function authorizationPlan(state, customer) {
  if (!customer.planId) return undefined
  return customer.planName && Array.isArray(customer.planModules)
    ? { name: customer.planName, capabilities: customer.planModules }
    : state.plans.find(plan => plan.id === customer.planId)
}

export function authorizationPlanLabel(state, customer) {
  const plan = authorizationPlan(state, customer)
  if (!plan) return '自定义授权'
  const adjusted = moduleNames(canonicalModules(customer.capabilities ?? [])) !== moduleNames(canonicalModules(plan.capabilities))
  return plan.name + (adjusted ? ' · 模块已调整' : '')
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function validQuota(value) {
  return value === null || Number.isSafeInteger(value) && value >= 0
}

export function prepareAuthorization(state, customerId, next) {
  const customer = authorizedCustomers(state).find(item => item.id === customerId)
  if (!customer) throw new Error('找不到该客户平台。')
  const { planId, capabilities, startsAt, until, suspended, quotas, refreshTemplate } = next
  if (!Array.isArray(capabilities) || !capabilities.every(key => moduleIds.includes(key))) throw new Error('请选择有效的授权模块。')
  const needsStart = isLocalCustomer(customerId) || startsAt !== ''
  if (!isDate(until) || (needsStart && !isDate(startsAt)) || (startsAt && startsAt > until)) {
    throw new Error('请选择有效的授权日期，生效日期须早于或等于到期日期。')
  }
  if (!validQuota(quotas?.sites) || !validQuota(quotas?.users)) throw new Error('站点和账号配额须为大于或等于 0 的整数，留空表示未设上限。')
  const currentPlan = state.plans.find(plan => plan.id === planId)
  if (planId && !currentPlan) throw new Error('请选择有效的套餐模板。')
  const retainedPlan = planId === (customer.planId ?? '') && !refreshTemplate && authorizationPlan(state, customer)
  const plan = retainedPlan || currentPlan
  const config = {
    planId, planName: plan?.name ?? '', planModules: plan ? [...plan.capabilities] : [],
    capabilities: canonicalModules(capabilities), until,
    authorizationStartsAt: startsAt, authorizationSuspended: suspended === true, authorizationQuotas: quotas,
  }
  const preview = { ...customer, ...config }
  const asOf = today()
  const previous = authorizationTerms(customer, asOf)
  const updated = authorizationTerms(preview, asOf)
  const changes = [
    ['套餐模板', authorizationPlanLabel(state, customer), authorizationPlanLabel(state, preview)],
    ['授权状态', authorizationStatuses[previous.status][0], authorizationStatuses[updated.status][0]],
    ['服务状态', customer.authorizationSuspended ? '暂停服务' : '正常服务', config.authorizationSuspended ? '暂停服务' : '正常服务'],
    ['生效日期', previous.startsAt ?? '未记录', updated.startsAt ?? '未记录'],
    ['到期日期', previous.endsAt, updated.endsAt],
    ['授权模块', moduleNames(previous.modules), moduleNames(updated.modules)],
    ['站点配额', quotaLabel(previous.quotas.sites), quotaLabel(updated.quotas.sites)],
    ['账号配额', quotaLabel(previous.quotas.users), quotaLabel(updated.quotas.users)],
  ].filter(([, before, after]) => before !== after)
  if (!changes.some(([label]) => label === '套餐模板') &&
    (planId !== (customer.planId ?? '') || (refreshTemplate &&
      moduleNames(authorizationPlan(state, customer)?.capabilities ?? []) !== moduleNames(config.planModules)))) {
    changes.unshift(['套餐模板', authorizationPlanLabel(state, customer), authorizationPlanLabel(state, preview) + ' · 已套用当前模板'])
  }
  return { customer, config, changes }
}

export function saveAuthorization({ customerId, expectedRevision, next }) {
  return commit(expectedRevision, state => {
    const { config, changes } = prepareAuthorization(state, customerId, next)
    if (!changes.length) return false
    const record = isLocalCustomer(customerId) ? state[demoGrants[customerId]] : state.clients.find(item => item.id === customerId)
    Object.assign(record, config)
    appendAudit(state, { kind: 'authorization', customer: customerId, action: '更新平台授权', outcome: '本机已保存',
      description: '已保存此平台的授权变更。', detail: changes })
  })
}

export function localAuthorizationSnapshot(state, customerId = LOCAL_TICKET_CUSTOMER) {
  if (!isLocalCustomer(customerId)) throw new Error('客户未启用本机授权联动')
  const customer = demoCustomer(state, customerId)
  const terms = state[demoGrants[customerId]]
  return {
    type: 'huineng:authorization-snapshot', version: 1, customerId, revision: state.revision,
    authorization: { ...authorizationTerms(terms), usage: { sites: customer.sites.length } },
  }
}
