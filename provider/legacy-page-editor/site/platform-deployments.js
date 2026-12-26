import { appendAudit, commit, demoCustomer, isLocalCustomer } from './state.js'

export const deploymentTypes = {
  local: '本机演示',
  managed: '服务方托管',
  private: '客户私有部署',
}

const versionPattern = /^v?\d+(?:\.\d+){1,3}(?:[-+][\w.-]+)?$/i
const shanghaiOffset = 8 * 60 * 60 * 1000

export function shanghaiInput(timestamp) {
  return new Date(timestamp + shanghaiOffset).toISOString().slice(0, 16)
}

export function deploymentInstance(state, customer) {
  const saved = state.platformDeployments?.[customer.id]
  return {
    type: saved?.type || (isLocalCustomer(customer.id) ? 'local' : ''),
    software: customer.version || '',
    lock: saved?.lock ?? null,
    plan: saved?.plan ?? null,
  }
}

export function updateDeployment(customerId, expectedRevision, command) {
  return commit(expectedRevision, state => {
    const customer = demoCustomer(state, customerId)
    if (!customer) throw new Error('客户不存在。')
    const before = deploymentInstance(state, customer)
    const after = { ...before }
    let action
    let description
    if (command.type === 'register') {
      if (!Object.hasOwn(deploymentTypes, command.value) || isLocalCustomer(customerId)) throw new Error('请选择部署类型。')
      if (before.type === command.value) return false
      after.type = command.value
      action = '登记部署类型'
      description = deploymentTypes[command.value]
    } else if (command.type === 'lock') {
      if (before.lock) {
        after.lock = null
        action = '解除软件版本锁定'
        description = before.lock.version
      } else {
        if (!before.software) throw new Error('未登记软件版本，暂不可锁定。')
        after.lock = { version: before.software, at: Date.now() }
        action = '锁定软件版本'
        description = after.lock.version
      }
    } else if (command.type === 'plan') {
      const version = String(command.version || '').trim().replace(/^v/i, '')
      const date = String(command.date || '')
      const when = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date) ? Date.parse(date + '+08:00') : NaN
      if (version.length > 40 || !versionPattern.test(version)) throw new Error('请输入有效的目标版本，例如 0.7.0。')
      if (!Number.isFinite(when) || shanghaiInput(when) !== date || when <= Date.now()) throw new Error('请选择未来的计划时间（北京时间）。')
      if (version === before.software.replace(/^v/i, '')) throw new Error('目标版本与当前登记版本相同。')
      after.plan = { version, when, recordedAt: Date.now() }
      action = before.plan ? '修改升级计划' : '记录升级计划'
      description = version + ' · ' + date.replace('T', ' ') + '（北京时间）'
    } else if (command.type === 'cancel') {
      if (!before.plan) return false
      after.plan = null
      action = '取消升级计划'
      description = before.plan.version
    } else {
      throw new Error('未知部署登记操作。')
    }
    const { type, lock, plan } = after
    state.platformDeployments = { ...state.platformDeployments, [customerId]: { type, lock, plan } }
    const planLabel = item => item ? 'V' + item.version + ' · ' + shanghaiInput(item.when).replace('T', ' ') : '无计划'
    const detail = [
      ['部署类型', deploymentTypes[before.type] || '未登记', deploymentTypes[type] || '未登记'],
      ['版本锁定', before.lock?.version || '未锁定', lock?.version || '未锁定'],
      ['升级计划', planLabel(before.plan), planLabel(plan)],
    ].filter(([, previous, next]) => previous !== next)
    appendAudit(state, { kind: 'deployment', customer: customerId, action, outcome: '仅记录', description, detail })
  })
}
