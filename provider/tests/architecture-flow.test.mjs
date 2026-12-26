import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderFlow } from '../site/architecture-flow.js'

function deployment() {
  const services = ['provider', 'monitor', 'customer', 'customer'].map((role, i) => ({
    id: role + i, name: role + i, role, port: 18000 + i, status: 'healthy', latencyMs: 11,
    checkedAt: '2026-08-01T10:20:30Z', components: [{ key: 'database', status: 'healthy' }],
  }))
  return { services, monitorAvailable: true, intervalSeconds: 5 }
}

test('selected customer only, safe labels, component state separate from directory access', () => {
  const snapshot = deployment()
  const selected = snapshot.services[3]
  selected.name = '<img src=x>'
  selected.tenantName = 'park & plant'
  selected.inventory = { access: 'restricted', sites: [{ name: 'private' }] }
  selected.components.push({ key: 'collector', status: 'down' })
  selected.status = 'degraded'
  const html = renderFlow(snapshot, selected)
  assert.match(html, /park &amp; plant .*&lt;img src=x&gt;/)
  assert.doesNotMatch(html, /<img|customer2|private|18002/)
  assert.match(html, /仿真采集器<span[^>]*>中断/)
  assert.match(html, /访问受限/)
  assert.match(html, /降级/)
  assert.match(html, /11 ms/)
})

test('gateway delivery belongs to the selected customer and remains distinct from process health', () => {
  const snapshot = deployment()
  const selected = snapshot.services[2]
  const gateway = { id: 'gw', name: '园区网关', role: 'gateway', mode: 'simulation', port: 18735,
    customerId: selected.id, status: 'healthy',
    delivery: { intervalMs: 2000, delivered: 15, connected: true, lastDeliveredAt: 1797692634400 } }
  snapshot.services.push(gateway)
  const html = renderFlow(snapshot, selected)
  assert.match(html, /每 2 秒上报/)
  assert.match(html, /已确认 15 帧/)
  assert.doesNotMatch(html, /按需采样/)
  assert.doesNotMatch(renderFlow(snapshot, snapshot.services[3]), /园区网关|已确认 15 帧|18735/)
  gateway.delivery.connected = false
  assert.match(renderFlow(snapshot, selected), /回执中断/)
  gateway.delivery = null
  assert.match(renderFlow(snapshot, selected), /回执不可用/)
})

test('monitor outage clears sample information while directory reads remain independent', () => {
  const snapshot = deployment()
  const selected = snapshot.services[2]
  selected.inventory = { access: 'demo' }
  snapshot.monitorAvailable = false
  const html = renderFlow(snapshot, selected)
  assert.match(html, /监测不可用/)
  assert.match(html, /已读取/)
  assert.doesNotMatch(html, /正常|11 ms/)
  assert.match(html, /停机影响/)
  assert.match(html, /仍可独立运行/)
})

test('missing samples, an inaccessible directory and an incomplete deployment remain distinct', () => {
  const snapshot = deployment()
  const selected = snapshot.services[2]
  selected.inventory = { access: 'unavailable' }
  selected.components = []
  selected.status = 'unknown'
  selected.checkedAt = null
  const html = renderFlow(snapshot, selected)
  assert.match(html, /客户业务库<span[^>]*>未采样/)
  assert.match(html, /读取失败/)
  assert.doesNotMatch(html, /监测不可用|访问受限/)
  assert.match(renderFlow(snapshot, null), /部署清单不完整/)
})
