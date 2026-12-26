import catalogue from './customer-page-catalog.json' with { type: 'json' }
import { OPERATOR } from './fixtures.js'
import { LOCAL_TICKET_CUSTOMER, isLocalCustomer, demoCustomer, readState } from './state.js'

export const PLATFORM_CONFIG_KEY = 'huineng.provider.platform-config.v1'
export const PLATFORM_CONFIG_REQUEST = 'huineng:platform-config-request'
export const PLATFORM_CONFIG_SNAPSHOT = 'huineng:platform-config-snapshot'

const CHANGE_EVENT = 'huineng-provider-platform-config-change'
const STORAGE_VERSION = 1

export class PlatformConfigError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PlatformConfigError'
    this.code = code
  }
}

function storageError() {
  return new PlatformConfigError('storage-unavailable', '配置存储不可用。请检查浏览器存储或可用空间后重试。')
}

function invalid(message) {
  return new PlatformConfigError('invalid-configuration', message)
}

function copyConfiguration(value) {
  const inputName = typeof value?.displayName === 'string' ? value.displayName : ''
  const displayName = inputName.trim()
  if (!displayName || [...displayName].length > 80 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(inputName)) {
    throw invalid('平台名称须为 1 至 80 个字符，且不能包含控制字符。')
  }
  const { routes, templateId } = value
  if (!Array.isArray(routes) || routes.length > 64) throw invalid('最多可选择 64 个页面。')
  for (const route of routes) {
    if (typeof route !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(route)) throw invalid('配置包含无效的页面。')
  }
  if (new Set(routes).size !== routes.length) throw invalid('配置包含重复页面。')
  if (templateId !== null && (typeof templateId !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(templateId))) {
    throw invalid('配置中的行业模板无效。')
  }
  return { displayName, routes: [...routes], templateId }
}

export function validatePlatformConfiguration(value, catalog = catalogue) {
  const configuration = copyConfiguration(value)
  const allowedRoutes = new Set(catalog.pages.map(page => page.id))
  if (configuration.routes.some(route => !allowedRoutes.has(route))) {
    throw invalid('配置包含当前目录中不存在的页面。')
  }
  if (configuration.templateId !== null && !catalog.templates.some(template => template.id === configuration.templateId)) {
    throw invalid('配置中的行业模板不存在。')
  }
  return configuration
}

function emptyRecord() {
  return { revision: 0, draft: null, history: [], audit: [] }
}

function readRecords(storage) {
  try {
    const json = storage.getItem(PLATFORM_CONFIG_KEY)
    if (json === null) return {}
    const envelope = JSON.parse(json)
    if (envelope?.schemaVersion === STORAGE_VERSION && envelope.records &&
      typeof envelope.records === 'object' && !Array.isArray(envelope.records)) return envelope.records
  } catch {
    // Keep an unreadable record intact so a transient storage error cannot overwrite it.
  }
  throw storageError()
}

function saveRecords(storage, records) {
  try {
    storage.setItem(PLATFORM_CONFIG_KEY, JSON.stringify({ schemaVersion: STORAGE_VERSION, records }))
  } catch {
    throw storageError()
  }
}

function getRecord(records, customerId) {
  if (!Object.hasOwn(records, customerId)) return emptyRecord()
  const record = records[customerId]
  if (!Number.isSafeInteger(record?.revision) || record.revision < 0 ||
    !Object.hasOwn(record, 'draft') || !Array.isArray(record.history) || !Array.isArray(record.audit)) throw storageError()
  try {
    if (record.draft !== null) {
      const { configuration, baseVersion, updatedAt } = record.draft
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 0 || baseVersion > publishedVersion(record) ||
        !Number.isSafeInteger(updatedAt) || updatedAt < 0) throw storageError()
      copyConfiguration(configuration)
    }
    let upperVersion = record.revision + 1
    for (const { version, publishedAt, configuration } of record.history) {
      if (!Number.isSafeInteger(version) || version <= 0 || version >= upperVersion ||
        !Number.isSafeInteger(publishedAt) || publishedAt < 0) throw storageError()
      if (configuration !== null) copyConfiguration(configuration)
      upperVersion = version
    }
  } catch {
    throw storageError()
  }
  return record
}

function customerView(customerId, record) {
  return { customerId, ...record, head: record.history[0] ?? null }
}

function publishedVersion(record) {
  return record.history[0]?.version ?? 0
}

export function createPlatformConfigStore({ storage, customerExists, catalog = catalogue, now = Date.now,
  lock = change => change(), notify = () => {} }) {
  function assertCustomer(customerId) {
    if (typeof customerId !== 'string' || !customerId || !customerExists(customerId)) {
      throw new PlatformConfigError('unknown-customer', '找不到指定的客户平台。')
    }
  }

  function get(customerId) {
    assertCustomer(customerId)
    return customerView(customerId, getRecord(readRecords(storage), customerId))
  }

  async function mutate(customerId, expectedRevision, actor, action, change) {
    const result = await lock(() => {
      assertCustomer(customerId)
      const records = readRecords(storage)
      const record = getRecord(records, customerId)
      if (record.revision !== expectedRevision) {
        throw new PlatformConfigError('conflict', '配置在另一窗口已更新。请核对最新版本后重试。')
      }
      const revision = record.revision + 1
      const author = typeof actor === 'string' && actor.trim() ? actor.trim().slice(0, 80) : OPERATOR
      const at = now()
      const version = change(record, { at, actor: author })
      record.revision = revision
      record.audit.unshift({ revision, action, version, at, actor: author })
      saveRecords(storage, { ...records, [customerId]: record })
      return customerView(customerId, record)
    })
    notify()
    return result
  }

  function addPublication(record, event, action, configuration, rollbackOf = null) {
    const version = publishedVersion(record) + 1
    record.history.unshift({ version, publishedAt: event.at, configuration, rollbackOf, action, actor: event.actor })
    return version
  }

  return {
    get,
    async reset() {
      const changed = await lock(() => {
        const records = readRecords(storage)
        const customerIds = Object.keys(records)
        if (!customerIds.length) return false
        const at = now()
        const actor = OPERATOR
        const cleared = Object.fromEntries(customerIds.map(customerId => {
          const previous = getRecord(records, customerId)
          const record = emptyRecord()
          record.revision = previous.revision + 1
          const previousVersion = publishedVersion(previous)
          const version = previousVersion ? previousVersion + 1 : null
          if (version !== null) {
            record.history.push({ version, publishedAt: at, configuration: null, rollbackOf: null, action: 'reset', actor })
          }
          record.audit.push({ revision: record.revision, action: 'reset', version, at, actor })
          return [customerId, record]
        }))
        saveRecords(storage, cleared)
        return true
      })
      if (changed) notify()
    },
    saveDraft(customerId, configuration, expectedRevision, actor) {
      return mutate(customerId, expectedRevision, actor, 'save-draft', (record, { at }) => {
        record.draft = {
          configuration: validatePlatformConfiguration(configuration, catalog),
          baseVersion: publishedVersion(record),
          updatedAt: at,
        }
        return null
      })
    },
    publish(customerId, expectedRevision, actor) {
      return mutate(customerId, expectedRevision, actor, 'publish', (record, event) => {
        if (!record.draft) throw new PlatformConfigError('no-draft', '请先保存待发布的配置草稿。')
        if (record.draft.baseVersion !== publishedVersion(record)) {
          throw new PlatformConfigError('stale-draft', '公开版本已变化。请核对草稿并重新保存后再发布。')
        }
        const configuration = validatePlatformConfiguration(record.draft.configuration, catalog)
        record.draft = null
        return addPublication(record, event, 'publish', configuration)
      })
    },
    rollback(customerId, version, expectedRevision, actor) {
      return mutate(customerId, expectedRevision, actor, 'rollback', (record, event) => {
        const prior = record.history.find(publication => publication.version === version)
        if (!prior) throw new PlatformConfigError('unknown-version', '该客户没有这个历史版本。')
        const configuration = prior.configuration === null ? null : validatePlatformConfiguration(prior.configuration, catalog)
        return addPublication(record, event, 'rollback', configuration, prior.version)
      })
    },
    withdraw(customerId, expectedRevision, actor) {
      return mutate(customerId, expectedRevision, actor, 'withdraw', (record, event) => {
        if (!record.history[0]?.configuration) {
          throw new PlatformConfigError('not-published', '当前没有生效的发布配置。')
        }
        return addPublication(record, event, 'withdraw', null)
      })
    },
  }
}

export const platformConfigStore = createPlatformConfigStore({
  storage: {
    getItem: key => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
  },
  customerExists: customerId => Boolean(demoCustomer(readState(), customerId)),
  lock: change => globalThis.navigator?.locks ? navigator.locks.request(PLATFORM_CONFIG_KEY, change) : change(),
  notify: () => window.dispatchEvent(new Event(CHANGE_EVENT)),
})

export function resetPlatformConfig() {
  return platformConfigStore.reset()
}

export function subscribePlatformConfig(listener) {
  function storageChanged(event) {
    if (event.key === PLATFORM_CONFIG_KEY || event.key === null) listener()
  }
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener('storage', storageChanged)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener('storage', storageChanged)
  }
}

export function localPlatformConfigSnapshot(store = platformConfigStore, customerId = LOCAL_TICKET_CUSTOMER) {
  if (!isLocalCustomer(customerId)) throw new Error('客户未启用本机菜单联动')
  const { head } = store.get(customerId)
  let publication = null
  if (head) {
    const configuration = head.configuration
    publication = {
      version: head.version,
      publishedAt: head.publishedAt,
      configuration: configuration === null ? null : {
        displayName: configuration.displayName,
        routes: [...configuration.routes],
        templateId: configuration.templateId,
      },
    }
  }
  return {
    type: PLATFORM_CONFIG_SNAPSHOT,
    version: 1,
    customerId,
    revision: head?.version ?? 0,
    publication,
  }
}
