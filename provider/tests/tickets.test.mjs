import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createTicket, getCustomerTickets, handleTicket, LOCAL_TICKET_CUSTOMER, ROOM_CUSTOMER, readState, resetDemo, respondToTicket, setReplyTargets,
} from '../site/state.js'
import { firstReplyTiming, matchesReply, summarizeReplies } from '../site/ticket-sla.js'

const entries = new Map()
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) },
})
Object.defineProperty(globalThis, 'navigator', { value: {} })
const revision = () => readState().revision
const local = { customerId: LOCAL_TICKET_CUSTOMER, siteId: 'LOCAL-PARK-01', type: 'data', priority: 3 }
const phrase = { subject: '统计曲线缺测', description: '本机演示场景下，昨日趋势无对应数据。' }
const create = (fields = {}) => createTicket({ ...local, ...phrase, ...fields, expectedRevision: revision() })

test('local stand is a separate tenant with no change to the original portfolio', async () => {
  await resetDemo(revision())
  const view = await create()
  assert.equal(view.ticketId, 'SV-0001')
  assert.equal(view.customer.id, LOCAL_TICKET_CUSTOMER)
  assert.equal(readState().clients.length, 8)
  assert.equal(getCustomerTickets('HN-2401').tickets.length, 0)
  assert.equal(getCustomerTickets('unknown').customer, null)
  await assert.rejects(create({ customerId: 'HN-2401' }), /该客户名下/)
  await assert.rejects(create({ subject: ' 统计曲线缺测 ' }), /相同的未关闭工单/)
  await assert.rejects(respondToTicket({
    customerId: 'HN-2401', id: view.ticketId, action: 'supplement', message: '尝试交叉写入', expectedRevision: revision(),
  }), /找不到该客户/)
})

test('service and customer complete a traced ticket, reopen it, then close it', async () => {
  const id = readState().tickets[0].id
  const customer = (action, message) => respondToTicket({ ...local, id, action, message, expectedRevision: revision() })
  const provider = (action, fields = {}) => handleTicket({ id, action, ...fields, expectedRevision: revision() })
  await assert.rejects(customer('close'), /无法执行/)
  await provider('accept')
  await provider('assign', { assignee: '站控支持 · 宋帆' })
  const ticket = () => getCustomerTickets(LOCAL_TICKET_CUSTOMER).tickets[0]
  assert.equal(firstReplyTiming(ticket()).state, 'waiting')
  await customer('supplement', '提供补充定位时段。')
  await provider('reply', { message: '已接到补充说明。' })
  const first = firstReplyTiming(ticket()).firstReplyAt
  assert.ok(first)
  await provider('resolve', { message: '请刷新筛选区查看。' })
  await customer('reopen', '仍有缺测。')
  assert.equal(ticket().status, 'processing')
  await provider('resolve', { message: '已补充数据说明。' })
  await customer('close')
  assert.equal(ticket().status, 'closed')
  assert.equal(firstReplyTiming(ticket()).firstReplyAt, first)
  assert.deepEqual(ticket().history.map(item => item.action),
    ['submitted', 'accepted', 'assigned', 'supplemented', 'replied', 'resolved', 'reopened', 'resolved', 'closed'])
  await assert.rejects(provider('reply', { message: '不可追加。' }), /无法执行/)
  const audit = readState().audit.filter(item => item.kind === 'ticket')
  assert.equal(audit.length, ticket().history.length)
  assert.equal(audit[0].role, 'customer')
  assert.equal(audit[0].customer, LOCAL_TICKET_CUSTOMER)
})

test('goal changes are revision checked and apply to future tickets only', async () => {
  const stale = revision()
  await setReplyTargets(stale, { 1: 490, 2: 120, 3: 10 })
  await assert.rejects(setReplyTargets(stale, { 1: 480, 2: 120, 3: 15 }), /另一端更新/)
  await assert.rejects(setReplyTargets(revision(), { 1: 0, 2: 120, 3: 10 }), /目标须为/)
  const latest = await create({ subject: '设备明细需核对' })
  assert.equal(latest.tickets.find(item => item.id === latest.ticketId).replyTargetMinutes, 10)
  assert.equal(latest.tickets.find(item => item.id === 'SV-0001').replyTargetMinutes, 30)
})

test('first response uses wall-clock timestamps, honors the exact target and skips internal ownership events', () => {
  const time = 1_800_000_000_000
  const minute = 60_000
  const step = (minutes, action, role = 'provider') => ({ time: time + minutes * minute, action, role })
  const ticket = { createdAt: time, priority: 3, history: [step(1, 'accepted'), step(2, 'assigned'), step(9, 'supplemented', 'customer')] }
  const early = firstReplyTiming(ticket, time + 3 * minute)
  const soon = firstReplyTiming(ticket, time + 24 * minute)
  const overdue = firstReplyTiming(ticket, time + 33 * minute)
  const achieved = firstReplyTiming({ ...ticket, history: [...ticket.history, step(30, 'resolved')] }, time + 38 * minute)
  const missed = firstReplyTiming({ ...ticket, history: [...ticket.history, step(40, 'replied')] }, time + 49 * minute)
  assert.equal(early.state, 'waiting')
  assert.equal(soon.state, 'soon')
  assert.equal(overdue.state, 'overdue')
  assert.equal(achieved.state, 'met')
  assert.equal(missed.state, 'missed')
  assert.ok(matchesReply(overdue, 'counted'))
  assert.ok(!matchesReply(early, 'counted'))
  assert.deepEqual(summarizeReplies([early, soon, overdue, achieved, missed]), {
    unanswered: 3, soon: 1, overdue: 1, responded: 2, met: 1, counted: 3, rate: 1 / 3, average: 35 * minute,
  })
  assert.equal(summarizeReplies([]).rate, null)
})

test('room tickets are scoped to the room tenant and never filed against the park', async () => {
  await resetDemo(revision())
  await assert.rejects(create({ customerId: ROOM_CUSTOMER }), /该客户名下/)
  const room = await create({ customerId: ROOM_CUSTOMER, siteId: 'ROOM-01' })
  assert.equal(room.customer.id, ROOM_CUSTOMER)
  assert.equal(getCustomerTickets(ROOM_CUSTOMER).tickets.length, 1)
  assert.equal(getCustomerTickets(LOCAL_TICKET_CUSTOMER).tickets.length, 0)
  await assert.rejects(respondToTicket({
    customerId: LOCAL_TICKET_CUSTOMER, id: room.ticketId, action: 'supplement', message: '跨站',
    expectedRevision: revision(),
  }), /找不到该客户/)
})
