// Deployment sets direction. Gateway acknowledgements and health checks are independent.
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])

const shapes = {
  page: 'M3 4h18v16H3zM3 9h18M6 6.5h1m2 0h1',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h2m-2 10h2',
  monitor: 'M2 12h5l3-9 4 18 3-9h5',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  collector: 'M3 3v18h18M7 16v-5m5 5V6m5 10V9',
}
const icon = key => `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24"
  stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round" stroke-linecap="round">
  <path d="${shapes[key]}"/></svg>`

const labels = { healthy: '正常', degraded: '降级', down: '中断', unknown: '未采样' }
const mark = (status, text) => {
  const key = Object.hasOwn(labels, status) ? status : 'unknown'
  return `<span class="af-mark" data-state="${key}">${text || labels[key]}</span>`
}
const clock = value => value && Number.isFinite(new Date(value).getTime())
  ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '—'

function lane(role, service, page, action, checks, branches) {
  return `<div class="af-lane">
    <div class="af-page">${icon('page')}${page}</div>
    <div class="af-arrow">${action}</div>
    <div class="af-process">
      <div>${icon(service.role === 'monitor' ? 'monitor' : 'server')}${role}<small>${escape(service.port)}</small></div>
      <strong>${escape(service.name)}</strong>
      <div class="af-checks">${checks}</div>
    </div>
    <div class="af-targets">${branches.map(([action, symbol, target, result]) => `
      <div class="af-target">
        <div class="af-arrow">${action}</div>
        <div class="af-end">${icon(symbol)}${target}${result}</div>
      </div>`).join('')}
    </div>
  </div>`
}

export function renderFlow(snapshot, instance, websiteLink) {
  const provider = snapshot.services.find(item => item.role === 'provider')
  const monitor = snapshot.services.find(item => item.role === 'monitor')
  const website = snapshot.services.find(item => item.role === 'website')
  if (!instance || !provider || !monitor) return '<p class="af-empty">部署清单不完整，暂无服务依赖。</p>'
  const available = snapshot.monitorAvailable
  const health = service => available ? mark(service.status) : mark('unknown', '监测不可用')
  const component = (service, key, title) => {
    const status = available && service.components?.find(check => check.key === key)?.status
    const state = status === 'unknown' ? '未知' : Object.hasOwn(labels, status) ? labels[status] : '未采样'
    return mark(status, title ? `${title} ${state}` : state)
  }
  const webChecks = service => component(service, 'frontend', '页面') + component(service, 'api', '接口')
  const channels = snapshot.services.filter(s => s.role === 'gateway' && s.customerId === instance.id)
  const gateway = channels.length > 0
  const gatewayName = g => channels.length > 1 ? escape(g.name) : '采集网关'
  const sendState = receipt => !receipt ? mark('unknown', '回执不可用')
    : receipt.connected ? mark('healthy', '已确认 ' + escape(receipt.delivered) + ' 帧')
      : mark('degraded', receipt.lastDeliveredAt ? '回执中断' : '等待回执')
  const lastReceipt = receipt => !receipt ? mark('unknown', '不可用') : !receipt.lastDeliveredAt ? mark('unknown', '尚无回执')
    : mark(receipt.connected ? 'healthy' : 'degraded', clock(receipt.lastDeliveredAt))
  const access = instance.inventory?.access
  const directory = access === 'demo' ? mark('healthy', '已读取')
    : access === 'restricted' ? mark('degraded', '访问受限') : mark('down', '读取失败')
  const sampling = available ? `每 ${escape(snapshot.intervalSeconds)} 秒检查` : '监测不可用，健康状态待确认'
  const impact = (role, service, loss, independent) => {
    const checked = available && service.checkedAt
    const latency = Number.isFinite(service.latencyMs) ? ` · ${service.latencyMs} ms` : ''
    return `<div class="af-row" role="row">
      <strong role="rowheader">${role}</strong>
      <div role="cell">${health(service)}${checked ? `<small>${clock(checked)}${latency}</small>` : ''}</div>
      <div role="cell">${loss}</div>
      <div role="cell">${independent}</div>
    </div>`
  }
  return `<div class="af-view">
    <section aria-label="服务请求方向">
      <div class="af-head">
        <h2>请求方向</h2>
        <span>${escape(instance.tenantName)} / ${escape(instance.name)} · ${escape(instance.id)}</span>
        <small>${sampling}</small>
      </div>
      ${channels.map(g => lane('采集网关', g, g.mode === 'ingest' ? '设备接入' : '仿真数据源', '采样', health(g), [
        [g.delivery ? '每 ' + escape(g.delivery.intervalMs / 1000) + ' 秒上报' : '主动上报', 'server', '客户服务', sendState(g.delivery)],
      ])).join('')}
      ${lane('客户服务', instance, '客户页面', '业务请求', webChecks(instance), [
        ['业务读写', 'database', '客户业务库', component(instance, 'database')],
        gateway ? ['查询实收', 'collector', '测点与告警', component(instance, 'collector')]
          : ['按需采样', 'collector', '仿真采集器', component(instance, 'collector')],
      ])}
      ${lane('服务方', provider, '主平台页面', '查看架构', webChecks(provider), [
        ['只读目录', 'server', '客户服务', directory],
        ...channels.map(g => ['查询回执', 'collector', gatewayName(g), lastReceipt(g.delivery)]),
        ['状态查询', 'monitor', '监测进程', available ? mark('healthy', '已读取') : mark('down', '读取失败')],
      ])}
      ${website ? lane('官网服务', website, '访客浏览器', '请求页面', health(website) + (websiteLink?.(website) || ''), [
        ['读取静态文件', 'page', '页面与资源', component(website, 'frontend')],
      ]) : ''}
      ${lane('独立监测', monitor, '监测页面', '查看状态', component(monitor, 'api', '接口'), [
        ...channels.map(g => ['健康检查', 'server', gatewayName(g), health(g)]),
        ['健康检查', 'server', '客户服务', health(instance)],
        ['健康检查', 'server', '服务方主平台', health(provider)],
        ...(website ? [['健康检查', 'server', '官网服务', health(website)]] : []),
        ['记录采样', 'database', '独立监测库', component(monitor, 'database')],
      ])}
      <p class="af-note">${gateway ? '确认数从网关本次启动起累计。目录和回执实时查询。' : '目录实时查询。'}进程状态由独立监测服务采样。</p>
    </section>
    <section role="table" aria-label="进程停机影响">
      <div class="af-row af-labels" role="row">
        <div role="columnheader">独立进程</div><div role="columnheader">最近健康检查</div>
        <div role="columnheader">停机影响</div><div role="columnheader">仍可独立运行</div>
      </div>
      ${channels.map(g => impact(gatewayName(g), g, '本通道实时读数停止，8 秒未收到上报后标记断联', '其他通道、客户历史数据与独立监测')).join('')}
      ${impact('客户服务', instance, gateway ? '本实例接收、业务和目录中断' : '本实例业务、采集和目录中断', '主平台、监测与其他客户实例')}
      ${impact('服务方主平台', provider, '主平台页面和目录汇总中断', '客户业务、采集与独立监测页')}
      ${website ? impact('官网服务', website, '官网页面与本机演示入口不可用', '客户站直连、采集、主平台与监测') : ''}
      ${impact('独立监测', monitor, '健康采样和状态查询中断', '客户业务、采集与主平台目录')}
    </section>
  </div>`
}
