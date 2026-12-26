import { localAuthorizationSnapshot } from './authorization-state.js'
import { localCustomerForOrigin, readState, subscribeProviderState } from './state.js'

let parentOrigin
let lastTerms

function publish(force = false) {
  if (!parentOrigin) return
  const snapshot = localAuthorizationSnapshot(readState(), localCustomerForOrigin(parentOrigin))
  const terms = JSON.stringify(snapshot.authorization)
  if (!force && terms === lastTerms) return
  lastTerms = terms
  window.parent.postMessage(snapshot, parentOrigin)
}

if (window.parent !== window) {
  window.addEventListener('message', event => {
    if (event.source !== window.parent || !localCustomerForOrigin(event.origin)) return
    const request = event.data
    if (request?.type !== 'huineng:authorization-request' || request.version !== 1 ||
      request.customerId !== localCustomerForOrigin(event.origin)) return
    parentOrigin = event.origin
    publish(true)
  })
  subscribeProviderState(() => publish())
  document.addEventListener('visibilitychange', () => { if (!document.hidden) publish() })
  window.setInterval(publish, 60_000)
}
