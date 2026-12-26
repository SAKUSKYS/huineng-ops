import { localCustomerForOrigin } from './state.js'
import { PLATFORM_CONFIG_REQUEST, localPlatformConfigSnapshot, subscribePlatformConfig } from './platform-config-state.js'

let parentOrigin
let lastSnapshot

function sendSnapshot(force = false) {
  if (!parentOrigin) return
  let snapshot
  try { snapshot = localPlatformConfigSnapshot(undefined, localCustomerForOrigin(parentOrigin)) } catch { return }
  const signature = JSON.stringify(snapshot)
  if (!force && signature === lastSnapshot) return
  lastSnapshot = signature
  window.parent.postMessage(snapshot, parentOrigin)
}

if (window.parent !== window) {
  window.addEventListener('message', ({ source, origin, data }) => {
    if (source !== window.parent || !localCustomerForOrigin(origin) || data?.type !== PLATFORM_CONFIG_REQUEST ||
      data.version !== 1 || data.customerId !== localCustomerForOrigin(origin)) return
    parentOrigin = origin
    sendSnapshot(true)
  })
  subscribePlatformConfig(() => sendSnapshot())
}
