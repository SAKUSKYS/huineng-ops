import { BASE_DATE, OPERATOR, channels, demoState, levels, modules } from './fixtures.js'
import { DEFAULT_REPLY_TARGETS } from './ticket-sla.js'
import { normalizeInventory } from './inventory-defaults.js'

export const STORAGE_KEY = 'huineng.provider.demo.v2'
export const LOCAL_TICKET_CUSTOMER = 'LOCAL-PARK'
export const ROOM_CUSTOMER = 'HN-ROOM'
export const SOLAR_CUSTOMER = 'HN-PV'
export const STORAGE_CUSTOMER = 'HN-ESS'
export const isLocalCustomer = id => [LOCAL_TICKET_CUSTOMER, ROOM_CUSTOMER, SOLAR_CUSTOMER, STORAGE_CUSTOMER].includes(id)
export function localCustomerForOrigin(origin) {
  if (origin === 'http://127.0.0.1:18731' || origin === 'http://localhost:18731') return LOCAL_TICKET_CUSTOMER
  if (origin === 'http://127.0.0.1:18751' || origin === 'http://localhost:18751') return SOLAR_CUSTOMER
  if (origin === 'http://127.0.0.1:18761' || origin === 'http://localhost:18761') return STORAGE_CUSTOMER
  if (origin === 'http://127.0.0.1:18741' || origin === 'http://localhost:18741') return ROOM_CUSTOMER
  return null
}
const roomCustomer = {
  id: ROOM_CUSTOMER, name: '配电房精细管理站', owner: '配电值班人员', city: '本机演示',
  sites: [{ id: 'ROOM-01', name: '1号配电房', status: 'online' }],
}
const solarCustomer = {
  id: SOLAR_CUSTOMER, name: '东区屋顶光伏电站', owner: '光伏值班人员', city: '本机演示',
  sites: [{ id: 'PV-01', name: '东区屋顶光伏电站', status: 'online' }],
}
const storageCustomer = {
  id: STORAGE_CUSTOMER, name: '园区储能电站', owner: '储能值班人员', city: '本机演示',
  sites: [{ id: 'ESS-01', name: '园区储能电站', status: 'online' }],
}
const specialistCustomers = [
  { ...roomCustomer, areaName: '进线配电区' },
  { ...solarCustomer, areaName: '屋顶光伏区' },
  { ...storageCustomer, areaName: '储能设备区' },
]
export const ticketTypes = { fault: '故障报修', configuration: '配置协助', access: '平台使用', data: '设备数据', other: '其他' }
export const ticketStatuses = { submitted: '待受理', processing: '处理中', resolved: '待客户确认', closed: '已关闭' }
export const ticketAssignees = [OPERATOR, '站控支持 · 宋帆', '平台支持 · 郑岚']
const localTicketCustomer = {
  id: LOCAL_TICKET_CUSTOMER, name: '综合企业演示站', owner: '园区值班人员', city: '本机演示',
}
const LEGACY_KEY = 'huineng.provider.demo.v1'
const LOCK = 'huineng.provider.demo'
const CHANGE = 'huineng:demo-change'
const DAY = 86_400_000
const clock = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })
const calendar = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' })

export const planDefaults = [
  { id: 'standard', name: '基础监测', description: '运行总览、设备和实时测点。', capabilities: ['monitoring'], days: 365 },
  { id: 'operations', name: '运维协作', description: '基础监测与告警、工单和巡检。', capabilities: ['monitoring', 'operations'], days: 365 },
  { id: 'full', name: '综合配电', description: '含数据分析、告警运维、图形配置和电能质量。', capabilities: Object.keys(modules), days: 365 },
]

export function today() {
  return calendar.format(new Date())
}

export function allocateSiteId(customer) {
  let index = 1
  const candidate = () => customer.id + '-' + String(index).padStart(2, '0')
  while (customer.sites.some(site => site.id === candidate())) index += 1
  return candidate()
}

export function dateAfter(days, from = today()) {
  const following = new Date(from + 'T12:00:00')
  following.setDate(following.getDate() + days)
  return calendar.format(following)
}

function seed(now = Date.now()) {
  const sample = demoState(now)
  for (const customer of sample.clients) {
    const offset = (Date.parse(customer.until) - Date.parse(BASE_DATE)) / DAY
    customer.until = dateAfter(offset, calendar.format(now))
  }
  return sample
}

function actorFor(role, customer) {
  if (role === 'customer') return '客户 · ' + (customer?.owner || customer?.name || '客户管理员')
  return role === 'system' ? '演示系统' : OPERATOR
}

function normalize(input) {
  const clients = input.clients.map(customer => ({
    ...customer, policyVersion: customer.policyVersion ?? 1,
    policy: customer.policy ?? { levels: [3, 2], channels: ['popup'] },
  }))
  const now = Date.now()
  const inventory = normalizeInventory(input, LOCAL_TICKET_CUSTOMER, specialistCustomers)
  return {
    ...input,
    version: 2,
    revision: Number.isSafeInteger(input.revision) ? input.revision : 0,
    clients,
    inventory,
    solarAuthorization: input.solarAuthorization ?? {
      capabilities: ['monitoring', 'analytics', 'operations'], authorizationStartsAt: calendar.format(now),
      until: dateAfter(365, calendar.format(now)),
    },
    storageAuthorization: input.storageAuthorization ?? {
      capabilities: ['monitoring', 'analytics', 'operations'], authorizationStartsAt: calendar.format(now),
      until: dateAfter(365, calendar.format(now)),
    },
    roomAuthorization: input.roomAuthorization ?? {
      capabilities: Object.keys(modules),
      authorizationStartsAt: calendar.format(now),
      until: dateAfter(365, calendar.format(now)),
    },
    localAuthorization: input.localAuthorization ?? {
      capabilities: Object.keys(modules),
      authorizationStartsAt: calendar.format(now),
      until: dateAfter(365, calendar.format(now)),
    },
    replyTargets: { ...DEFAULT_REPLY_TARGETS, ...input.replyTargets },
    tickets: Array.isArray(input.tickets) ? input.tickets.map(ticket => ({
      ...ticket, replyTargetMinutes: ticket.replyTargetMinutes ?? DEFAULT_REPLY_TARGETS[ticket.priority],
    })) : [],
    plans: Array.isArray(input.plans) ? input.plans : structuredClone(planDefaults),
    requests: input.requests.map(item => {
      const customer = clients.find(candidate => candidate.id === item.customer)
      return {
        ...item, siteId: item.siteId ?? customer?.sites[item.site]?.id ?? '',
        duration: item.duration ?? 15,
        scope: item.scope ?? '告警通知策略草稿',
        applicant: item.applicant ?? actorFor('customer', customer),
        approvalDeadline: item.approvalDeadline ?? (item.status === 'pending' ? now + 7 * DAY : null),
        reply: item.reply ?? (item.status === 'approved' || item.status === 'active' ? '客户已批准该协助。' : ''),
        ...(item.draft ? {
          draftStatus: item.draftStatus ?? (item.handoff ? 'awaiting' : 'saved'),
          draftShared: item.draftShared ?? Boolean(item.handoff || ['approved', 'rejected', 'stale'].includes(item.draftStatus)),
          draftPolicyVersion: item.draftPolicyVersion ?? customer?.policyVersion ?? 1,
          basePolicy: item.basePolicy ?? customer?.policy,
        } : {}),
      }
    }),
    session: input.session ?? null,
    audit: input.audit.map(item => ({
      ...item, role: item.role ?? (item.actor?.startsWith('客户') ? 'customer' : 'provider'),
    })),
  }
}

let available = true
let memory

function readStorage(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null }
}

const eligible = value => value && ['clients', 'requests', 'incidents', 'audit'].every(key => Array.isArray(value[key]))

export function readState() {
  if (!available && memory) return structuredClone(memory)
  const stored = readStorage(STORAGE_KEY)
  if (eligible(stored) && stored.version === 2) return normalize(stored)
  if (!memory) {
    const old = readStorage(LEGACY_KEY)
    memory = normalize(eligible(old) ? old : seed())
  }
  return structuredClone(memory)
}

function write(state) {
  memory = structuredClone(state)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    available = true
  } catch { available = false }
}

export class DemoConflict extends Error {
  constructor() { super('演示数据已在另一端更新。请核对最新内容后重新操作。') }
}

export async function commit(expectedRevision, change) {
  const apply = () => {
    const latest = readState()
    if (expectedRevision !== undefined && expectedRevision !== latest.revision) throw new DemoConflict()
    if (change(latest) === false) return latest
    latest.revision++
    write(latest)
    window.dispatchEvent(new CustomEvent(CHANGE, { detail: latest }))
    return latest
  }
  return navigator.locks ? navigator.locks.request(LOCK, apply) : apply()
}

export function subscribeProviderState(listener) {
  const receive = event => {
    if (event.type === CHANGE) listener(structuredClone(event.detail), { remote: false })
    if (event.type === 'storage' && event.key === STORAGE_KEY) listener(readState(), { remote: true })
  }
  window.addEventListener(CHANGE, receive)
  window.addEventListener('storage', receive)
  return () => {
    window.removeEventListener(CHANGE, receive)
    window.removeEventListener('storage', receive)
  }
}

export function resetDemo(expectedRevision) {
  return commit(expectedRevision, state => {
    delete state.articles
    delete state.platformDeployments
    Object.assign(state, normalize({ ...seed(), revision: state.revision }))
  })
}

export function appendAudit(state, { kind, customer = null, action, outcome, description, detail = null, role = 'provider', before, after, ticketId }) {
  const client = demoCustomer(state, customer)
  state.audit.unshift({
    id: 'SR-' + crypto.randomUUID(), kind, customer, action, outcome, description, detail, role,
    actor: actorFor(role, client), time: clock.format(new Date()),
    ...(ticketId ? { ticketId } : {}),
    ...(before ? { before: structuredClone(before) } : {}), ...(after ? { after: structuredClone(after) } : {}),
  })
}

export function ticketCustomers(state = readState()) {
  return [...state.clients, ...specialistCustomers.map(({ id }) => demoCustomer(state, id)), demoCustomer(state, LOCAL_TICKET_CUSTOMER)]
}

export function demoCustomer(state, id) {
  const specialist = specialistCustomers.find(customer => customer.id === id)
  if (specialist) {
    const { areaName, ...customer } = specialist
    return { ...customer, sites: state.inventory.specialistSites?.[id] ?? structuredClone(customer.sites) }
  }
  return id === LOCAL_TICKET_CUSTOMER
    ? { ...localTicketCustomer, sites: state.inventory.localSites }
    : state.clients.find(item => item.id === id) ?? null
}

export function getCustomerTickets(customerId) {
  const state = readState()
  const customer = demoCustomer(state, customerId)
  return {
    revision: state.revision, customer,
    tickets: customer ? state.tickets.filter(item => item.customerId === customerId).sort((left, right) => right.updatedAt - left.updatedAt) : [],
  }
}

const ticketActions = {
  submitted: '客户提交服务工单', accepted: '服务方接单', assigned: '服务方分派工单',
  replied: '服务方回复工单', resolved: '提交工单解决方案', supplemented: '客户补充工单',
  closed: '客户确认关闭工单', reopened: '客户退回服务工单',
}

function ticketNote(state, ticket, customer, role, action, message, previous) {
  const time = Date.now()
  ticket.updatedAt = time
  ticket.history.push({ id: crypto.randomUUID(), role, actor: actorFor(role, customer), action, message, time })
  appendAudit(state, {
    kind: 'ticket', customer: customer.id, action: ticketActions[action], outcome: ticketStatuses[ticket.status], role,
    description: ticket.id + ' · ' + ticket.subject + (message ? ' · ' + message : ''), ticketId: ticket.id,
    detail: previous === ticket.status ? null : [['工单状态', ticketStatuses[previous] || '新工单', ticketStatuses[ticket.status]]],
  })
}

function locateTicket(state, customerId, id) {
  const ticket = state.tickets.find(item => item.id === id && (customerId === undefined || item.customerId === customerId))
  const customer = ticket && demoCustomer(state, ticket.customerId)
  if (!ticket || !customer) throw new Error('找不到该客户的服务工单。')
  return { customer, ticket }
}

export async function createTicket({ customerId, siteId, subject, description, type, priority, expectedRevision }) {
  let ticketId
  await commit(expectedRevision, state => {
    const customer = demoCustomer(state, customerId)
    if (!customer?.sites.some(site => site.id === siteId)) throw new Error('请选择该客户名下的站点。')
    if (!Object.hasOwn(ticketTypes, type) || !Number.isInteger(priority) || !Object.hasOwn(levels, priority)) {
      throw new Error('请选择工单类型和优先级。')
    }
    const title = text(subject, '工单标题', { required: true, limit: 80 })
    const details = text(description, '问题描述', { required: true, limit: 1000 })
    const normalized = value => value.normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN')
    if (state.tickets.some(item => item.customerId === customerId && item.siteId === siteId && item.status !== 'closed' &&
      item.type === type && normalized(item.subject) === normalized(title) && normalized(item.description) === normalized(details))) {
      throw new Error('该站点已有相同的未关闭工单，可在原工单内补充情况。')
    }
    const sequence = state.tickets.reduce((latest, item) => Math.max(latest, Number(item.id.slice(3)) || 0), 0)
    ticketId = 'SV-' + String(sequence + 1).padStart(4, '0')
    const ticket = { id: ticketId, customerId, siteId, subject: title, description: details, type, priority, replyTargetMinutes: state.replyTargets[priority],
      status: 'submitted', assignee: null, createdAt: Date.now(), updatedAt: Date.now(), history: [] }
    state.tickets.unshift(ticket)
    ticketNote(state, ticket, customer, 'customer', 'submitted', details)
  })
  return { ...getCustomerTickets(customerId), ticketId }
}

export async function respondToTicket({ customerId, id, expectedRevision, action, message }) {
  await commit(expectedRevision, state => {
    if (typeof customerId !== 'string' || !customerId) throw new Error('找不到演示客户。')
    const { customer, ticket } = locateTicket(state, customerId, id)
    const previous = ticket.status
    const note = text(message, '工单意见', { required: action === 'supplement' || action === 'reopen', limit: 500 })
    if (action === 'supplement' && previous !== 'closed') {
      ticketNote(state, ticket, customer, 'customer', 'supplemented', note, previous)
    } else if (action === 'close' && previous === 'resolved') {
      ticket.status = 'closed'
      ticketNote(state, ticket, customer, 'customer', 'closed', note || '客户已确认解决方案。', previous)
    } else if (action === 'reopen' && previous === 'resolved') {
      ticket.status = 'processing'
      ticketNote(state, ticket, customer, 'customer', 'reopened', note, previous)
    } else {
      throw new Error('当前工单状态无法执行此客户操作。')
    }
  })
  return getCustomerTickets(customerId)
}

export function handleTicket({ id, expectedRevision, action, assignee, message }) {
  return commit(expectedRevision, state => {
    const { customer, ticket } = locateTicket(state, undefined, id)
    const previous = ticket.status
    if (action === 'accept' && previous === 'submitted') {
      ticket.status = 'processing'
      ticket.assignee = OPERATOR
      ticketNote(state, ticket, customer, 'provider', 'accepted', '服务方已受理并开始处理。', previous)
    } else if (action === 'assign' && ['submitted', 'processing'].includes(previous)) {
      if (!ticketAssignees.includes(assignee)) throw new Error('请选择有效的演示处理人。')
      if (previous === 'processing' && ticket.assignee === assignee) throw new Error('该工单已分派给此处理人。')
      ticket.status = 'processing'
      ticket.assignee = assignee
      ticketNote(state, ticket, customer, 'provider', 'assigned', '分派给' + ' ' + assignee + '。', previous)
    } else if (['reply', 'resolve'].includes(action) && previous === 'processing') {
      const note = text(message, action === 'resolve' ? '解决方案' : '处理回复', { required: true, limit: 1000 })
      if (action === 'resolve') ticket.status = 'resolved'
      ticketNote(state, ticket, customer, 'provider', action === 'resolve' ? 'resolved' : 'replied', note, previous)
    } else {
      throw new Error('当前工单状态无法执行此服务方操作。')
    }
  })
}

export function setReplyTargets(expectedRevision, desired) {
  return commit(expectedRevision, state => {
    const priorities = [3, 2, 1]
    if (!priorities.every(priority => Number.isInteger(desired[priority]) && desired[priority] >= 1 && desired[priority] <= 10_080)) {
      throw new Error('首响目标须为 1 至 10,080 分钟的整数。')
    }
    const changes = priorities.filter(priority => desired[priority] !== state.replyTargets[priority]).map(priority =>
      [levels[priority], state.replyTargets[priority] + ' 分钟', desired[priority] + ' 分钟'])
    if (!changes.length) return false
    state.replyTargets = Object.fromEntries(priorities.map(priority => [priority, desired[priority]]))
    appendAudit(state, {
      kind: 'sla', action: '更新首响目标', outcome: '新工单生效', description: '已有工单沿用建单时的目标。', detail: changes,
    })
  })
}

export function getCustomerService(customerId) {
  const state = readState()
  const customer = state.clients.find(item => item.id === customerId) ?? null
  return {
    revision: state.revision, customer,
    requests: customer ? state.requests.filter(item => item.customer === customerId).map(item => {
      if (item.draftShared) return item
      const { draft, draftStatus, draftShared, basePolicy, draftPolicyVersion, draftReply, ...visible } = item
      return visible
    }) : [],
    audit: customer ? state.audit.filter(item =>
      item.customer === customerId && item.action !== '保存通知策略草稿') : [],
    session: customer && state.requests.some(item => item.id === state.session?.requestId && item.customer === customerId) ? state.session : null,
  }
}

export function siteFor(customer, item) {
  return customer?.sites.find(site => site.id === item.siteId) || customer?.sites[item.site]
}

function identify(state, customerId, id) {
  const customer = state.clients.find(item => item.id === customerId)
  const request = state.requests.find(item => item.id === id && item.customer === customerId)
  if (!customer || !request) throw new Error('找不到该客户的协助申请。')
  return { customer, request }
}

function text(value, label, { required = false, limit = 200 } = {}) {
  const cleaned = typeof value === 'string' ? value.trim() : ''
  if ((required && !cleaned) || cleaned.length > limit) throw new Error(label + '须为 ' + (required ? '1' : '0') + ' 至 ' + limit + ' 个字符。')
  return cleaned
}

function overdue(state, now) {
  return state.requests.some(item =>
    (item.status === 'pending' && item.approvalDeadline <= now) ||
    (item.status === 'approved' && item.approvedUntil <= now)
  ) || Boolean(state.session && state.session.endsAt <= now)
}

export async function advanceExpiry() {
  if (!overdue(readState(), Date.now())) return false
  let changed = false
  await commit(undefined, state => {
    const now = Date.now()
    if (!overdue(state, now)) return false
    for (const item of state.requests) {
      const pending = item.status === 'pending' && item.approvalDeadline <= now
      const approved = item.status === 'approved' && item.approvedUntil <= now
      const active = item.status === 'active' && state.session?.requestId === item.id && state.session.endsAt <= now
      if (!(pending || approved || active)) continue
      item.status = 'expired'
      if (active) state.session = null
      appendAudit(state, {
        kind: 'assistance', customer: item.customer, action: active ? '限时协助到期' : '协助申请到期', outcome: '已到期', role: 'system',
        description: active ? '会话已关闭，客户可继续查看已交回的草稿。' : '该申请已失效，需重新申请。',
      })
    }
    if (state.session?.endsAt <= now) state.session = null
    changed = true
  })
  return changed
}

export function requestAssistance({ customerId, siteId, reason, duration, expectedRevision, priorId }) {
  return commit(expectedRevision, state => {
    const customer = state.clients.find(item => item.id === customerId)
    const site = customer?.sites.find(item => item.id === siteId)
    if (!site) throw new Error('请选择该客户的站点。')
    if (![15, 30, 60].includes(duration)) throw new Error('请选择有效的协助时长。')
    const explanation = text(reason, '协助原因', { required: true })
    if (priorId) {
      const previous = state.requests.find(item => item.id === priorId && item.customer === customerId)
      if (!previous || !['rejected', 'revoked', 'cancelled', 'expired', 'ended'].includes(previous.status)) throw new Error('该请求当前不能重新提交。')
    }
    if (state.requests.some(item => item.customer === customerId && item.siteId === siteId && ['pending', 'approved', 'active'].includes(item.status))) {
      throw new Error('该站点已有待处理协助申请。')
    }
    const now = Date.now()
    const counts = state.requests.map(item => Number(item.id.split('-').at(-1))).filter(Number.isSafeInteger)
    const id = 'AS-' + String(Math.max(18, ...counts) + 1).padStart(3, '0')
    state.requests.unshift({
      id, customer: customerId, siteId, site: customer.sites.indexOf(site), status: 'pending',
      reason: explanation, requested: clock.format(now), applicant: OPERATOR, scope: '告警通知策略草稿',
      duration, approvalDeadline: now + 7 * DAY, reply: '', ...(priorId ? { priorId } : {}),
    })
    appendAudit(state, {
      kind: 'assistance', customer: customerId, action: priorId ? '重新申请客户协助' : '发起客户协助',
      outcome: '待客户批准', description: site.name + ' · ' + explanation,
    })
  })
}

function closeActive(state, request) {
  if (state.session?.requestId === request.id) state.session = null
}

function revokeDraft(request) {
  if (['awaiting', 'saved', 'rejected'].includes(request.draftStatus)) {
    request.draftStatus = 'withdrawn'
    request.handoff = false
  }
}

export async function respondToAssistance({ customerId, id, expectedRevision, decision, comment }) {
  await advanceExpiry()
  await commit(expectedRevision, state => {
    const { request } = identify(state, customerId, id)
    const reply = text(comment, '客户回复')
    if ((decision === 'approve' || decision === 'reject') && request.status === 'pending') {
      const accepted = decision === 'approve'
      request.status = accepted ? 'approved' : 'rejected'
      if (accepted) request.approvedUntil = Date.now() + DAY
      request.reply = reply || (accepted ? '客户同意本次协助。' : '客户拒绝本次协助。')
      appendAudit(state, {
        kind: 'assistance', customer: customerId, action: accepted ? '批准客户协助' : '拒绝客户协助',
        outcome: accepted ? '已批准' : '已拒绝', description: request.reply, role: 'customer',
      })
    } else if (decision === 'revoke' && ['approved', 'active'].includes(request.status)) {
      request.status = 'revoked'
      request.reply = reply || '客户撤销了本次协助。'
      closeActive(state, request)
      revokeDraft(request)
      appendAudit(state, { kind: 'assistance', customer: customerId, action: '撤销客户协助', outcome: '客户已撤销', description: request.reply, role: 'customer' })
    } else {
      throw new Error('此申请当前无法执行该操作。')
    }
  })
  return getCustomerService(customerId)
}

export function updateAssistance({ customerId, id, expectedRevision, action }) {
  return commit(expectedRevision, state => {
    const { customer, request } = identify(state, customerId, id)
    if (action === 'enter' && request.status === 'approved' && request.approvedUntil > Date.now() && !state.session) {
      const startedAt = Date.now()
      request.status = 'active'
      state.session = { requestId: id, startedAt, endsAt: Math.min(request.approvedUntil, startedAt + request.duration * 60_000) }
      appendAudit(state, { kind: 'assistance', customer: customerId, action: '进入客户协助', outcome: '协助进行中',
        description: (siteFor(customer, request)?.name || '客户站点') + ' · 仅告警通知策略草稿。' })
    } else if (action === 'end' && request.status === 'active' && state.session?.requestId === id && state.session.endsAt > Date.now()) {
      closeActive(state, request)
      request.status = 'ended'
      appendAudit(state, { kind: 'assistance', customer: customerId, action: '结束客户协助', outcome: '已结束',
        description: request.draftStatus === 'awaiting' ? '草稿已交回客户确认。' : '协助会话已关闭。' })
    } else if (action === 'cancel' && ['pending', 'approved'].includes(request.status)) {
      request.status = 'cancelled'
      appendAudit(state, { kind: 'assistance', customer: customerId, action: '撤回协助申请', outcome: '服务方已撤回', description: '服务方撤回了该申请。' })
    } else {
      throw new Error('当前无法执行该协助操作。')
    }
  })
}

function policyValue(value) {
  const chosenLevels = value?.levels
  const chosenChannels = value?.channels
  if (!Array.isArray(chosenLevels) || !chosenLevels.length || !chosenLevels.every(key => Number.isInteger(key) && Object.hasOwn(levels, key)) ||
      !Array.isArray(chosenChannels) || !chosenChannels.length || !chosenChannels.every(key => Object.hasOwn(channels, key))) {
    throw new Error('请至少选择一级告警和一种有效通知渠道。')
  }
  return {
    levels: [...new Set(chosenLevels)].sort((left, right) => right - left),
    channels: Object.keys(channels).filter(key => chosenChannels.includes(key)),
  }
}

export function updateProposal({ customerId, id, expectedRevision, action, policy }) {
  return commit(expectedRevision, state => {
    const { customer, request } = identify(state, customerId, id)
    if (request.status !== 'active' || state.session?.requestId !== id || state.session.endsAt <= Date.now()) {
      throw new Error('协助会话已结束，无法修改草稿。')
    }
    if (action === 'withdraw' && request.draftStatus === 'awaiting') {
      request.draftStatus = 'withdrawn'
      request.handoff = false
      appendAudit(state, { kind: 'policy', customer: customerId, action: '撤回通知策略草稿', outcome: '已撤回', description: '草稿撤回，客户原策略继续生效。' })
      return
    }
    if (!['save', 'handoff'].includes(action) || ['awaiting', 'approved'].includes(request.draftStatus)) {
      throw new Error('草稿当前无法编辑。')
    }
    const next = policyValue(policy)
    const current = policyValue(customer.policy)
    if (JSON.stringify(current) === JSON.stringify(next)) throw new Error('草稿与现有策略相同。')
    request.draft = next
    request.basePolicy = current
    request.draftPolicyVersion = customer.policyVersion
    request.handoff = action === 'handoff'
    request.draftShared = request.handoff
    request.draftStatus = request.handoff ? 'awaiting' : 'saved'
    request.draftReply = ''
    appendAudit(state, {
      kind: 'policy', customer: customerId, action: request.handoff ? '交回通知策略草稿' : '保存通知策略草稿',
      outcome: request.handoff ? '待客户确认' : '已保存', description: '客户原策略继续生效。',
      before: current, after: next,
    })
  })
}

export async function respondToProposal({ customerId, id, expectedRevision, decision, comment }) {
  await advanceExpiry()
  await commit(expectedRevision, state => {
    const { customer, request } = identify(state, customerId, id)
    if (request.draftStatus !== 'awaiting' || !['approve', 'reject'].includes(decision)) throw new Error('该草稿当前无法审批。')
    const accepted = decision === 'approve'
    if (accepted && request.draftPolicyVersion !== customer.policyVersion) throw new Error('客户策略已更新，请服务方重新核对后提交。')
    request.draftReply = text(comment, '客户回复') || (accepted ? '客户确认了此配置。' : '客户拒绝此配置。')
    request.draftStatus = accepted ? 'approved' : 'rejected'
    request.handoff = false
    if (accepted) {
      customer.policy = structuredClone(request.draft)
      customer.policyVersion++
      for (const entry of state.requests.filter(item => item.customer === customerId && item.id !== id && item.draftStatus === 'awaiting')) {
        entry.draftStatus = 'stale'
        entry.handoff = false
        entry.draftReply = '生效策略已更新，请服务方重新提交。'
        appendAudit(state, { kind: 'policy', customer: customerId, action: '通知策略草稿失效', outcome: '策略已更新',
          description: entry.id + ' · ' + entry.draftReply, role: 'system', before: entry.basePolicy, after: entry.draft })
      }
    }
    appendAudit(state, {
      kind: 'policy', customer: customerId, action: accepted ? '客户确认通知策略' : '客户拒绝通知策略',
      outcome: accepted ? '演示已生效' : '客户已拒绝', description: request.draftReply, role: 'customer',
      before: request.basePolicy, after: request.draft,
    })
  })
  return getCustomerService(customerId)
}
