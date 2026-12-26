import assert from 'node:assert/strict'
import test from 'node:test'
import { demoState } from '../site/fixtures.js'
import {
  STORAGE_KEY, advanceExpiry, appendAudit, commit, getCustomerService, readState, requestAssistance,
  resetDemo, respondToAssistance, respondToProposal, updateAssistance, updateProposal,
} from '../site/state.js'

const data = new Map()
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
})
let lock = Promise.resolve()
Object.defineProperty(globalThis, 'navigator', {
  value: { locks: { request: (_name, work) => {
    const next = lock.then(work)
    lock = next.catch(() => {})
    return next
  } } },
})

test('migrates the prior demo without replacing customer changes or private drafts', async () => {
  const legacy = demoState()
  legacy.clients[0].name = '旧版自定义园区'
  legacy.clients[0].until = '2027-09-10'
  legacy.requests[1].draft = { levels: [3], channels: ['popup'] }
  data.set('huineng.provider.demo.v1', JSON.stringify(legacy))

  const migrated = readState()
  assert.equal(migrated.version, 2)
  assert.equal(migrated.clients[0].name, legacy.clients[0].name)
  assert.equal(migrated.clients[0].until, legacy.clients[0].until)
  assert.equal(migrated.requests[1].siteId, legacy.clients[1].sites[0].id)
  assert.equal(migrated.requests[1].draftStatus, 'saved')
  assert.equal(getCustomerService(migrated.clients[1].id).requests[0].draft, undefined)

  await commit(migrated.revision, state => { state.clients[0].owner = '王工' })
  assert.equal(JSON.parse(data.get(STORAGE_KEY)).clients[0].owner, '王工')
  assert.equal(JSON.parse(data.get('huineng.provider.demo.v1')).clients[0].owner, legacy.clients[0].owner)
})

test('serializes simultaneous browser commits and rejects stale editors', async () => {
  const snapshot = readState()
  const revisions = await Promise.allSettled([
    commit(snapshot.revision, state => { state.clients[0].owner = '一端' }),
    commit(snapshot.revision, state => { state.clients[0].owner = '另一端' }),
  ])
  assert.equal(revisions[0].status, 'fulfilled')
  assert.equal(revisions[1].status, 'rejected')
  assert.match(revisions[1].reason.message, /另一端更新/)
  assert.equal(readState().clients[0].owner, '一端')
  assert.equal(readState().revision, snapshot.revision + 1)
})

test('requires the correct customer and a valid grant before a policy can change', async () => {
  await resetDemo(readState().revision)
  const customer = readState().clients[3]
  const expected = () => readState().revision
  const args = { customerId: customer.id, siteId: customer.sites[0].id, reason: '核对通知策略', duration: 15 }
  let snapshot = await requestAssistance({ ...args, expectedRevision: expected() })
  const id = snapshot.requests[0].id
  const operation = { customerId: customer.id, id }
  await assert.rejects(updateAssistance({ ...operation, expectedRevision: expected(), action: 'enter' }), /无法执行/)
  await assert.rejects(respondToAssistance({ customerId: 'HN-2401', id, expectedRevision: expected(), decision: 'approve' }), /找不到/)
  await respondToAssistance({ ...operation, expectedRevision: expected(), decision: 'approve', comment: '同意本次演示' })
  await updateAssistance({ ...operation, expectedRevision: expected(), action: 'enter' })
  const policy = { levels: [3], channels: ['popup', 'sms'] }
  await updateProposal({ ...operation, expectedRevision: expected(), action: 'save', policy })
  let customerSide = getCustomerService(customer.id)
  assert.equal(customerSide.requests.find(item => item.id === id).draft, undefined)
  assert.ok(customerSide.audit.every(item => item.action !== '保存通知策略草稿'))
  await updateProposal({ ...operation, expectedRevision: expected(), action: 'handoff', policy })
  customerSide = getCustomerService(customer.id)
  assert.deepEqual(customerSide.requests.find(item => item.id === id).draft, policy)
  assert.deepEqual(customerSide.customer.policy, customer.policy)
  await updateAssistance({ ...operation, expectedRevision: expected(), action: 'end' })
  customerSide = await respondToProposal({ ...operation, expectedRevision: expected(), decision: 'approve', comment: '按新版接收' })
  assert.deepEqual(customerSide.customer.policy, policy)
  assert.equal(customerSide.customer.policyVersion, 2)
  assert.equal(customerSide.audit[0].role, 'customer')
  assert.deepEqual(customerSide.audit[0].before, customer.policy)
  assert.deepEqual(customerSide.audit[0].after, policy)
  assert.equal(getCustomerService('HN-2401').requests.some(item => item.id === id), false)
})

test('revocation and expiry close sessions and preserve legitimate outcomes', async () => {
  await resetDemo(readState().revision)
  const expected = () => readState().revision
  const approved = { customerId: 'HN-2402', id: 'AS-017' }
  await updateAssistance({ ...approved, expectedRevision: expected(), action: 'enter' })
  await updateProposal({ ...approved, expectedRevision: expected(), action: 'handoff', policy: { levels: [1], channels: ['sms'] } })
  const response = await respondToAssistance({ ...approved, expectedRevision: expected(), decision: 'revoke' })
  assert.equal(response.session, null)
  assert.equal(response.requests[0].draftStatus, 'withdrawn')
  await assert.rejects(respondToProposal({ ...approved, expectedRevision: expected(), decision: 'approve' }), /无法审批/)
  await resetDemo(expected())
  await updateAssistance({ ...approved, expectedRevision: expected(), action: 'enter' })
  await commit(expected(), state => { state.session.endsAt = Date.now() - 1 })
  assert.equal(await advanceExpiry(), true)
  assert.equal(await advanceExpiry(), false)
  assert.equal(readState().session, null)
  assert.equal(readState().requests.find(item => item.id === approved.id).status, 'expired')
  assert.equal(readState().audit[0].role, 'system')
})

test('preserves newly registered pending sites and permits audit rows for global templates', async () => {
  const snapshot = readState()
  const next = await commit(snapshot.revision, state => {
    state.clients.push({
      ...structuredClone(state.clients[0]), id: 'HN-2409', name: '测试客户',
      sites: [{ id: 'HN-2409-01', name: '首站', status: 'pending', syncedAt: null }],
    })
    appendAudit(state, { kind: 'provisioning', action: '更新服务套餐模板', outcome: '模拟已记录', description: '更新模板。' })
  })
  assert.equal(next.clients.length, 9)
  assert.equal(next.audit[0].customer, null)
  assert.equal(getCustomerService('HN-2409').customer.sites[0].status, 'pending')
  assert.equal(getCustomerService('HN-2409').audit.some(item => item.customer === null), false)
})
