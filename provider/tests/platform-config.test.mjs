import assert from 'node:assert/strict'
import { test } from 'node:test'
import catalogue from '../site/customer-page-catalog.json' with { type: 'json' }
import { LOCAL_TICKET_CUSTOMER } from '../site/state.js'
import { createPlatformConfigStore, localPlatformConfigSnapshot, PLATFORM_CONFIG_KEY } from '../site/platform-config-state.js'

const local = LOCAL_TICKET_CUSTOMER
const remote = 'HN-2401'
const actor = '验收专员'
const [first, second] = catalogue.pages.map(page => page.id)
const templateId = catalogue.templates[0].id
const configuration = { displayName: '平台甲', routes: [second, first], templateId }
const revised = { displayName: '平台乙', routes: [first], templateId: null }

function fixture(options) {
  const values = new Map()
  let time = 1_800_000_000_000
  let notifications = 0
  let queue = Promise.resolve()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  const lock = change => {
    const pending = queue.then(change)
    queue = pending.catch(() => {})
    return pending
  }
  const bindings = {
    storage, lock, customerExists: id => [local, remote].includes(id),
    now: () => time++, notify: () => notifications++, ...options,
  }
  return { store: createPlatformConfigStore(bindings), values, storage, newTab: () => createPlatformConfigStore(bindings),
    notifications: () => notifications }
}

async function publish(store, customerId, config, revision = 0) {
  const draft = await store.saveDraft(customerId, config, revision, actor)
  return store.publish(customerId, draft.revision, actor)
}

test('keeps tenant drafts and history private, exposes only the local published head', async () => {
  const { store, values, newTab } = fixture()
  const initial = localPlatformConfigSnapshot(store)
  assert.deepEqual(store.get(local), { customerId: local, revision: 0, draft: null, history: [], audit: [], head: null })
  assert.equal(initial.publication, null)
  assert.equal(values.size, 0)
  await publish(store, remote, revised)
  assert.deepEqual(localPlatformConfigSnapshot(store), initial)

  const saved = await store.saveDraft(local, { ...configuration, displayName: '  平台甲  ' }, 0, actor)
  assert.deepEqual(saved.draft.configuration, configuration)
  assert.equal(saved.draft.baseVersion, 0)
  assert.deepEqual(localPlatformConfigSnapshot(store), initial)
  saved.draft.configuration.routes.reverse()
  const published = await newTab().publish(local, saved.revision, actor)
  assert.deepEqual(published.head.configuration, configuration)
  assert.equal(published.draft, null)
  assert.deepEqual(published.audit.map(event => event.action), ['publish', 'save-draft'])
  assert.deepEqual(localPlatformConfigSnapshot(store), {
    type: 'huineng:platform-config-snapshot', version: 1, customerId: local, revision: 1,
    publication: { version: 1, publishedAt: published.head.publishedAt, configuration },
  })
  published.head.configuration.routes.length = 0
  assert.deepEqual(newTab().get(local).head.configuration, configuration)
  assert.deepEqual(newTab().get(remote).head.configuration, revised)
})

test('validates customers, headings, routes and template IDs before storing', async () => {
  const { store, values } = fixture()
  assert.throws(() => store.get('__proto__'), { code: 'unknown-customer' })
  await assert.rejects(store.saveDraft('HN-NOT-FOUND', configuration, 0, actor), { code: 'unknown-customer' })
  for (const invalid of [
    null, { ...configuration, displayName: '   ' }, { ...configuration, displayName: '坏\n' },
    { ...configuration, displayName: '园'.repeat(81) }, { ...configuration, routes: ['not-in-catalog'] },
    { ...configuration, routes: [first, first] }, { ...configuration, routes: [42] },
    { ...configuration, routes: Array(65).fill(first) }, { ...configuration, routes: 'overview' },
    { ...configuration, templateId: 'unknown-template' },
  ]) await assert.rejects(store.saveDraft(local, invalid, 0, actor), { code: 'invalid-configuration' })
  await assert.rejects(store.publish(local, 0, actor), { code: 'no-draft' })
  await assert.rejects(store.rollback(local, 1, 0, actor), { code: 'unknown-version' })
  await assert.rejects(store.withdraw(local, 0, actor), { code: 'not-published' })
  assert.equal(values.size, 0)
  const empty = await publish(store, local, { ...configuration, routes: [] })
  assert.deepEqual(empty.head.configuration.routes, [])
})

test('serializes concurrent edits and rejects a stale plan without altering the live snapshot', async () => {
  const { store, newTab } = fixture()
  const edit = store.saveDraft(local, configuration, 0, actor)
  const competing = newTab().saveDraft(local, revised, 0, '并发专员')
  const anotherCustomer = newTab().saveDraft(remote, revised, 0, actor)
  const [winner, conflict, other] = await Promise.allSettled([edit, competing, anotherCustomer])
  assert.equal(winner.status, 'fulfilled')
  assert.equal(conflict.reason.code, 'conflict')
  assert.equal(other.status, 'fulfilled')
  await assert.rejects(newTab().publish(local, 0, actor), { code: 'conflict' })
  const published = await store.publish(local, 1, actor)
  const [withdrawn, staleRollback] = await Promise.allSettled([
    store.withdraw(local, published.revision, actor), newTab().rollback(local, 1, published.revision, actor),
  ])
  assert.equal(withdrawn.value.head.configuration, null)
  assert.equal(staleRollback.reason.code, 'conflict')
  assert.deepEqual(store.get(remote).draft.configuration, revised)
})

test('rollback and withdrawal preserve the audit trail, versions and stale draft baseline', async () => {
  const { store } = fixture()
  const original = await publish(store, local, configuration)
  const nextRelease = await publish(store, local, revised, original.revision)
  const draft = await store.saveDraft(local, revised, nextRelease.revision, actor)
  const rolled = await store.rollback(local, 1, draft.revision, actor)
  assert.equal(rolled.head.version, 3)
  assert.equal(rolled.head.rollbackOf, 1)
  assert.deepEqual(rolled.head.configuration, configuration)
  assert.deepEqual(rolled.draft, draft.draft)
  await assert.rejects(store.publish(local, rolled.revision, actor), { code: 'stale-draft' })
  const withdrawn = await store.withdraw(local, rolled.revision, actor)
  assert.equal(withdrawn.head.version, 4)
  assert.equal(localPlatformConfigSnapshot(store).publication.configuration, null)
  await assert.rejects(store.withdraw(local, withdrawn.revision, actor), { code: 'not-published' })
  const rebased = await store.saveDraft(local, revised, withdrawn.revision, actor)
  assert.equal(rebased.draft.baseVersion, 4)
  const restored = await store.publish(local, rebased.revision, actor)
  const fallback = await store.rollback(local, 4, restored.revision, actor)
  assert.deepEqual(fallback.history.map(entry => entry.version), [6, 5, 4, 3, 2, 1])
  assert.equal(fallback.head.configuration, null)
  assert.equal(fallback.head.rollbackOf, 4)
  assert.deepEqual(fallback.history.at(-1), original.head)
  assert.equal(fallback.audit[0].revision, fallback.revision)
})

test('a draft or rollback with a removed page requires validation before publication', async () => {
  const { store, values } = fixture()
  const original = await publish(store, local, configuration)
  const draft = await store.saveDraft(local, configuration, original.revision, actor)
  const nextDeployment = fixture({ catalog: { ...catalogue, pages: catalogue.pages.filter(page => page.id !== second) } })
  nextDeployment.values.set(PLATFORM_CONFIG_KEY, values.get(PLATFORM_CONFIG_KEY))
  assert.deepEqual(localPlatformConfigSnapshot(nextDeployment.store).publication.configuration, configuration)
  await assert.rejects(nextDeployment.store.publish(local, draft.revision, actor), { code: 'invalid-configuration' })
  await assert.rejects(nextDeployment.store.rollback(local, 1, draft.revision, actor), { code: 'invalid-configuration' })
  assert.equal(nextDeployment.store.get(local).revision, draft.revision)
})

test('browser storage failures and unknown formats keep the persisted release intact', async () => {
  const { store, values, storage, notifications } = fixture()
  const published = await publish(store, local, configuration)
  const data = values.get(PLATFORM_CONFIG_KEY)
  const write = storage.setItem
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  await assert.rejects(store.withdraw(local, published.revision, actor), { code: 'storage-unavailable' })
  assert.equal(values.get(PLATFORM_CONFIG_KEY), data)
  assert.equal(notifications(), 2)
  assert.deepEqual(store.get(local).head, published.head)
  await assert.rejects(store.reset(), { code: 'storage-unavailable' })
  assert.equal(values.get(PLATFORM_CONFIG_KEY), data)
  storage.setItem = write
  values.set(PLATFORM_CONFIG_KEY, '{damaged')
  assert.throws(() => store.get(local), { code: 'storage-unavailable' })
  await assert.rejects(store.saveDraft(local, revised, 0, actor), { code: 'storage-unavailable' })
  assert.equal(values.get(PLATFORM_CONFIG_KEY), '{damaged')
  values.set(PLATFORM_CONFIG_KEY, '{"schemaVersion":2,"records":{}}')
  await assert.rejects(store.reset(), { code: 'storage-unavailable' })
  assert.equal(values.get(PLATFORM_CONFIG_KEY), '{"schemaVersion":2,"records":{}}')
  const damagedRecord = JSON.parse(data)
  damagedRecord.records[local].history[0].configuration.routes = 'overview'
  values.set(PLATFORM_CONFIG_KEY, JSON.stringify(damagedRecord))
  assert.throws(() => localPlatformConfigSnapshot(store), { code: 'storage-unavailable' })
  assert.equal(store.get(remote).revision, 0)
  await assert.rejects(store.saveDraft(local, revised, published.revision, actor), { code: 'storage-unavailable' })
})

test('a confirmed reset clears configuration and retains only monotonic withdrawal markers', async () => {
  const { store, values } = fixture()
  await store.reset()
  assert.equal(values.size, 0)
  const live = await publish(store, local, configuration)
  const localDraft = await store.saveDraft(local, revised, live.revision, actor)
  const remoteDraft = await store.saveDraft(remote, revised, 0, actor)
  await store.reset()
  const cleared = store.get(local)
  assert.equal(cleared.revision, localDraft.revision + 1)
  assert.equal(cleared.draft, null)
  assert.equal(cleared.history.length, 1)
  assert.equal(cleared.head.version, 2)
  assert.equal(cleared.head.configuration, null)
  assert.deepEqual(cleared.audit.map(entry => entry.action), ['reset'])
  assert.equal(localPlatformConfigSnapshot(store).revision, 2)
  assert.equal(store.get(remote).revision, remoteDraft.revision + 1)
  assert.equal(store.get(remote).head, null)
  assert.equal(store.get(remote).draft, null)
  assert.equal(store.get(remote).history.length, 0)
  await assert.rejects(store.saveDraft(local, revised, localDraft.revision, actor), { code: 'conflict' })
  const next = await publish(store, local, revised, cleared.revision)
  assert.equal(next.head.version, 3)
})
