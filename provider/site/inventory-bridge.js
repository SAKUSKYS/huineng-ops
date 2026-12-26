import { inventorySnapshot, loadCatalogue } from './inventory-state.js'
import { LOCAL_TICKET_CUSTOMER, readState, subscribeProviderState } from './state.js'

const parents = new Set(['http://127.0.0.1:18731', 'http://localhost:18731'])
let parentOrigin
let catalogueVersion = null
let lastInventory = ''

function publish(force = false) {
  if (!parentOrigin) return
  const snapshot = inventorySnapshot(readState(), catalogueVersion)
  const signature = JSON.stringify([snapshot.catalogVersion, snapshot.projects, snapshot.sites])
  if (!force && lastInventory === signature) return
  lastInventory = signature
  window.parent.postMessage(snapshot, parentOrigin)
}

if (window.parent !== window) {
  window.addEventListener('message', event => {
    const request = event.data
    if (event.source !== window.parent || !parents.has(event.origin) ||
      request?.type !== 'huineng:inventory-request' || request.version !== 1 ||
      (request.customerId !== undefined && request.customerId !== LOCAL_TICKET_CUSTOMER)) return
    parentOrigin = event.origin
    publish(true)
    if (catalogueVersion === null) {
      void loadCatalogue().then(catalogue => {
        catalogueVersion = catalogue.version
        publish()
      }).catch(() => {})
    }
  })
  subscribeProviderState(() => publish())
}
