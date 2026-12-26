import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { demoState } from '../site/fixtures.js'
import { authorizationPlanLabel, authorizationTerms, authorizedCustomers, localAuthorizationSnapshot, prepareAuthorization,
  saveAuthorization } from '../site/authorization-state.js'
import { LOCAL_TICKET_CUSTOMER, ROOM_CUSTOMER, localCustomerForOrigin, STORAGE_KEY, dateAfter, readState, resetDemo, today } from '../site/state.js'

const storage = new Map()
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
} })
Object.defineProperty(globalThis, 'navigator', { value: { locks: { request: (_name, work) => work() } } })

beforeEach(() => storage.set(STORAGE_KEY, JSON.stringify({ ...demoState(), version: 2, revision: 5 })))
const local = LOCAL_TICKET_CUSTOMER
const candidate = overrides => ({
  planId: '', startsAt: today(), until: dateAfter(60), capabilities: ['power-quality'], suspended: false,
  quotas: { sites: 3, users: null }, ...overrides,
})

test('local authorization is independent of registered customers and publishes only contract fields', async () => {
  const initial = readState()
  const first = localAuthorizationSnapshot(initial)
  assert.equal(first.customerId, local)
  assert.equal(first.authorization.status, 'active')
  assert.deepEqual(first.authorization.modules, ['monitoring', 'analytics', 'operations', 'diagrams', 'power-quality'])
  assert.deepEqual(Object.keys(first.authorization), ['status', 'startsAt', 'endsAt', 'modules', 'quotas', 'usage'])
  assert.equal(first.authorization.usage.sites, initial.inventory.localSites.length)
  assert.equal(authorizedCustomers(initial).length, initial.clients.length + 4)
  assert.equal(localCustomerForOrigin('http://127.0.0.1:18731'), local)
  assert.equal(localCustomerForOrigin('http://127.0.0.1:18741'), ROOM_CUSTOMER)
  assert.equal(localCustomerForOrigin('http://127.0.0.1:18742'), null)
  assert.equal(localAuthorizationSnapshot(initial, ROOM_CUSTOMER).authorization.usage.sites, 1)
  assert.equal(initial.clients.some(client => client.id === local), false)

  const saved = await saveAuthorization({ customerId: local, expectedRevision: initial.revision, next: candidate({ suspended: true }) })
  assert.deepEqual(saved.clients, initial.clients)
  assert.deepEqual(saved.inventory, initial.inventory)
  assert.equal(saved.audit[0].customer, local)
  assert.equal(saved.audit[0].kind, 'authorization')
  assert.ok(saved.audit[0].detail.some(([name]) => name === '站点配额'))
  assert.equal(localAuthorizationSnapshot(saved).authorization.status, 'suspended')
  assert.equal(localAuthorizationSnapshot(saved, ROOM_CUSTOMER).authorization.status, 'active')
  assert.deepEqual(localAuthorizationSnapshot(saved).authorization.modules, ['monitoring', 'power-quality'])
  assert.deepEqual(localAuthorizationSnapshot(saved).authorization.quotas, { sites: 3, users: null })
  await assert.rejects(async () => saveAuthorization({ customerId: local, expectedRevision: initial.revision,
    next: candidate() }), /更新/)
  const reset = await resetDemo(saved.revision)
  assert.ok(reset.revision > saved.revision)
  assert.deepEqual(localAuthorizationSnapshot(reset).authorization, first.authorization)
})

test('expiry is inclusive and future or suspended authorization has a separate status', () => {
  const terms = { capabilities: [], authorizationStartsAt: '2026-12-01', until: '2026-12-16' }
  assert.equal(authorizationTerms(terms, '2026-11-30').status, 'pending')
  assert.equal(authorizationTerms(terms, '2026-12-16').status, 'expiring')
  assert.equal(authorizationTerms(terms, '2026-12-17').status, 'expired')
  assert.equal(authorizationTerms({ ...terms, authorizationSuspended: true }, '2026-12-17').status, 'suspended')
})

test('older customer and saved template can be edited without rewriting profiles or template terms', async () => {
  const source = readState()
  const customer = source.clients[0]
  Object.assign(customer, { planId: 'operations', planName: '旧运维套餐', planModules: ['monitoring', 'operations'] })
  storage.set(STORAGE_KEY, JSON.stringify(source))
  const draft = candidate({ startsAt: '', planId: 'operations', capabilities: ['operations'], until: '2027-12-16' })
  const saved = await saveAuthorization({ customerId: customer.id, expectedRevision: source.revision, next: draft })
  const updated = saved.clients[0]
  assert.equal(authorizationTerms(updated).startsAt, null)
  assert.equal(authorizationPlanLabel(saved, updated), '旧运维套餐')
  assert.equal(updated.until, draft.until)
  assert.deepEqual(updated.sites, customer.sites)
  assert.deepEqual(updated.policy, customer.policy)
  assert.deepEqual(saved.localAuthorization, source.localAuthorization)
  assert.equal(prepareAuthorization(saved, customer.id, draft).changes.length, 0)
  assert.equal(prepareAuthorization(saved, customer.id, { ...draft, refreshTemplate: true }).config.planName, '运维协作')
})

test('rejects invalid dates, module names, quotas, and unknown customers before saving', () => {
  const state = readState()
  for (const input of [
    { until: '2027-02-29' }, { startsAt: dateAfter(61) }, { startsAt: '' }, { capabilities: ['other'] },
    { quotas: { sites: -1, users: null } }, { quotas: { sites: null, users: 1.5 } },
  ]) assert.throws(() => prepareAuthorization(state, local, candidate(input)))
  assert.throws(() => prepareAuthorization(state, 'HN-9999', candidate()), /找不到/)
  assert.equal(readState().revision, state.revision)
})
