// Project-level observations only. The service desk never contacts remote apps or sites.
import { allowedSite } from './desk.js'

const states = {
  all:['全部项目'], configured:['已配置','good'], missing:['未配置','amber'],
  unsupported:['未上报','muted'], pending:['待联络','muted'], stale:['状态过期','red'],
}
const pageSize = 16
const validTime = t => Number.isSafeInteger(t) && t > 0 && t < 8.64e15
const format = new Intl.DateTimeFormat('zh-CN',{ year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false })
const stamp = t => validTime(t) ? format.format(t) : '—'
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim()

function classify(site, failed) {
  if (site.linkStatus === 'pending' || !validTime(site.lastContactAt)) return 'pending'
  if (failed || !['online','delayed'].includes(site.linkStatus) ||
    !['healthy','degraded'].includes(site.status)) return 'stale'
  if (site.mobile?.apiVersion !== 1 || typeof site.mobile.configured !== 'boolean') return 'unsupported'
  return site.mobile.configured ? 'configured' : 'missing'
}

export function mountMobile(root,{icon,escape,chip,localSites,customerAccess}) {
  root.innerHTML = '<section class="mobile-monitor"><header class="page-heading"><h1>移动端接入</h1>' +
    '<div class="actions"><span class="ma-time"></span><button class="button ma-refresh">' + icon('refresh',15) +
    '刷新</button></div></header><div class="ma-counts" role="group" aria-label="接入状态">' +
    Object.entries(states).map(([key,[name]]) => '<button data-ma-state="' + key + '"><span>' + name +
      '</span><strong>—</strong></button>').join('') + '</div>' +
    '<div class="ma-error" role="alert" hidden></div>' +
    '<section class="panel"><header class="panel-head"><h2>项目清单</h2>' +
    '<label class="search-control">' + icon('search',16) +
    '<input type="search" autocomplete="off" aria-label="搜索项目" placeholder="项目、客户、编号或 App 版本"></label>' +
    '</header><div class="ma-list" aria-busy="true"><p class="desk-empty">正在读取中心快照…</p></div>' +
    '<footer><span class="ma-range"></span><span class="actions">' +
    '<button class="button ma-prev">上一页</button><button class="button ma-next">下一页</button></span></footer>' +
    '</section></section>'
  const query = selector => root.querySelector('.mobile-monitor ' + selector)
  const filters = [...root.querySelectorAll('[data-ma-state]')]
  const refresh = query('.ma-refresh')
  const list = query('.ma-list')
  const input = query('input')
  const prev = query('.ma-prev')
  const next = query('.ma-next')
  let snapshot, timer, request, lastMarkup
  let failed = false, disposed = false, page = 0, state = 'all'

  function highlight(value, term) {
    const text = String(value ?? '')
    const i = term ? text.toLowerCase().indexOf(term) : -1
    if (i < 0) return escape(text)
    return escape(text.slice(0,i)) + '<mark>' + escape(text.slice(i,i+term.length)) + '</mark>' +
      escape(text.slice(i+term.length))
  }

  function row(site, status, term) {
    const mobile = site.mobile
    const known = ['configured','missing'].includes(status)
    const canOpen = known && site.connection === 'local' && Number.isInteger(site.port) &&
      site.port > 0 && site.port <= 65535 && allowedSite(site,localSites)
    const link = '#/topology?instance=' + encodeURIComponent(site.id)
    const latest = validTime(mobile?.lastSeenAt)
    const [label,tone] = states[status]
    // Older local builds do not support the API. Remote sites can opt out of reporting.
    const tag = status === 'unsupported' ? (site.connection === 'local' ? '未支持' : '未上报') : label
    const badge = site.linkStatus === 'delayed' ? ' · 延迟' : ''
    const origin = site.connection === 'local' ? '本机' : '远程'
    const note = status === 'stale' && mobile ? '<small>上次' + (mobile.configured ? '已配置' : '未配置') + '</small>' : ''
    const access = canOpen ? customerAccess(site.port,'接入设置','#/settings?tab=mobile') :
      '<a href="' + link + '" class="text-link">查看拓扑' + icon('chevron',14) + '</a>'
    return '<tr data-instance="' + escape(site.id) + '"><td><a href="' + link + '" class="table-name">' +
      highlight(site.name,term) + '</a><small>' + highlight([site.tenantName,site.projectId || site.id].filter(Boolean).join(' · '),term) +
      '</small></td><td data-title="绑定地址">' + chip(tag,tone) + note +
      '</td><td data-title="移动 API">' + (mobile ? 'v' + escape(mobile.apiVersion) : '—') +
      '</td><td data-title="App 版本">' + highlight(latest ? mobile.version || '—' : '—',term) +
      '</td><td data-title="最近 App 访问">' + (latest ? stamp(mobile.lastSeenAt) : known ? '暂无记录' : '—') +
      '</td><td data-title="项目联络">' + stamp(site.lastContactAt) + '<small>' + origin + badge +
      '</small></td><td>' + access + '</td></tr>'
  }

  function render() {
    const rows = (snapshot?.sites || []).map(site => ({site,status:classify(site,failed)}))
    const counts = {all:rows.length}
    for (const {status} of rows) counts[status] = (counts[status] || 0) + 1
    for (const button of filters) {
      const key = button.dataset.maState
      button.setAttribute('aria-pressed',String(state === key))
      button.querySelector('strong').textContent = snapshot ? counts[key] || 0 : '—'
    }
    const term = normalize(input.value)
    const matched = rows.filter(({site,status}) => {
      if (state !== 'all' && status !== state) return false
      return !term || [site.name,site.id,site.projectId,site.tenantName,site.tenantId,site.mobile?.version]
        .some(value => normalize(value).includes(term))
    })
    page = Math.min(page,Math.max(0,Math.ceil(matched.length/pageSize)-1))
    const start = page*pageSize
    const shown = matched.slice(start,start+pageSize)
    const html = shown.length ? '<table aria-label="项目移动端接入状态"><thead><tr>' +
      ['项目','绑定地址','移动 API','App 版本','最近 App 访问','项目联络','操作'].map(t => '<th scope="col">' + t + '</th>').join('') +
      '</tr></thead><tbody>' + shown.map(({site,status}) => row(site,status,term)).join('') + '</tbody></table>' :
      '<p class="desk-empty">' + (!snapshot ? failed ? '暂无可用快照' : '正在读取中心快照…' :
        rows.length ? '没有匹配的项目' : '暂未登记项目') + '</p>'
    if (html !== lastMarkup) {
      lastMarkup = html
      const current = document.activeElement
      const focus = list.contains(current) && current.closest('tr')?.dataset.instance
      list.innerHTML = html
      if (focus) {
        const item = [...list.querySelectorAll('tr[data-instance]')].find(t => t.dataset.instance === focus)
        item?.querySelector(current.classList.contains('table-name') ? '.table-name' : '.text-link')?.focus({preventScroll:true})
      }
    }
    prev.disabled = page === 0
    next.disabled = start+shown.length >= matched.length
    prev.parentElement.hidden = matched.length <= pageSize
    query('.ma-range').textContent = (matched.length > pageSize ? (start+1) + '–' + (start+shown.length) + ' / ' : '') +
      '共 ' + matched.length + ' 项'
  }

  for (const button of filters) button.onclick = () => { state = button.dataset.maState; page = 0; render() }
  input.oninput = () => { page = 0; render() }
  prev.onclick = () => { page--; render() }
  next.onclick = () => { page++; render() }
  async function load() {
    if (request || disposed || document.hidden) return
    clearTimeout(timer)
    request = new AbortController()
    refresh.disabled = true
    list.setAttribute('aria-busy','true')
    const timeout = setTimeout(() => request.abort(), 8000)
    try {
      const response = await fetch('/api/topology',{cache:'no-store',mode:'same-origin',signal:request.signal})
      if (!response.ok) throw Error()
      const data = await response.json()
      if (!validTime(data.generatedAt) || !Array.isArray(data.sites) || data.sites.some(s => !s || typeof s.id !== 'string')) throw Error()
      snapshot = data
      failed = false
    } catch {
      failed = true
    } finally {
      clearTimeout(timeout)
      request = null
      if (!disposed) {
        query('.ma-error').hidden = !failed
        query('.ma-error').textContent = !failed ? '' : snapshot ? '中心快照读取失败，保留上次记录。' : '中心快照读取失败，请重试。'
        query('.ma-time').textContent = snapshot ? '快照 ' + stamp(snapshot.generatedAt) : ''
        refresh.disabled = false
        list.setAttribute('aria-busy','false')
        render()
        timer = setTimeout(load,15000)
      }
    }
  }
  render()
  refresh.onclick = load
  document.addEventListener('visibilitychange',load)
  load()
  return () => {
    disposed = true
    document.removeEventListener('visibilitychange',load)
    clearTimeout(timer)
    request?.abort()
  }
}
