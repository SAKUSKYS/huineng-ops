// Shared by the service platform and the project settings view. This module
// never accepts a URL, method or request headers from a form or a route.
const catalogPath = '/api/api-catalog'
const groups = ['平台业务', '后端服务', '采集数据']
const pathPattern = /^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/
const restricted = /\/(?:session|sessions|login|logout|auth|password|credentials?|token|account-setup)(?:\/|$)/i
const safeRead = item => item.callable === true && item.method === 'GET' &&
  pathPattern.test(item.path) && !restricted.test(item.path) &&
  (!item.role || ['operator', 'editor'].includes(item.role))

const validFields = fields => Array.isArray(fields) && fields.every(field => typeof field === 'string')
function validItem(item) {
  return item && groups.includes(item.group) && ['GET','PUT','POST','DELETE'].includes(item.method) &&
    ['path','name','access'].every(key => typeof item[key] === 'string') &&
    Array.isArray(item.params) && item.params.every(p => p && typeof p.key === 'string' &&
      /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(p.key) && typeof p.label === 'string' &&
      (!p.options || Array.isArray(p.options) && p.options.every(o => typeof o === 'string'))) &&
    validFields(item.fields) && [item.optionalFields, item.detailFields].every(fields => fields === undefined || validFields(fields))
}

function node(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text != null) el.textContent = text
  return el
}
function highlight(element, pattern) {
  const value = element.textContent
  if (!pattern) {
    element.textContent = value
    return
  }
  const content = document.createDocumentFragment()
  let cursor = 0
  for (const match of value.matchAll(pattern)) {
    content.append(value.slice(cursor, match.index), node('mark', '', match[0]))
    cursor = match.index + match[0].length
  }
  content.append(value.slice(cursor))
  element.replaceChildren(content)
}
function action(label, click, style) {
  const button = node('button', style, label)
  button.type = 'button'
  button.addEventListener('click', click)
  return button
}
function input(type, label) {
  const field = node('input')
  field.type = type
  field.setAttribute('aria-label', label)
  return field
}
function status(text) {
  const el = node('p', 'ac-status', text)
  el.setAttribute('role', 'status')
  return el
}
function copyButton(label, value) {
  const button = action(label, async () => {
    const text = value()
    try {
      await navigator.clipboard.writeText(text)
      button.textContent = '已复制'
    } catch {
      button.textContent = '复制失败'
      button.title = '浏览器未允许使用剪贴板'
    }
    setTimeout(() => { button.textContent = label }, 2000)
  })
  return button
}

function stamp(ms, label = '') {
  const date = new Date(ms)
  const pad = n => String(n).padStart(2, '0')
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':')
  const text = pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + time
  const el = node('time', '', label + text)
  const fraction = '.' + String(date.getMilliseconds()).padStart(3, '0')
  if (!label) el.append(node('span', '', fraction))
  el.dateTime = date.toISOString()
  el.title = label + date.getFullYear() + '-' + text + fraction
  return el
}

function usageView(usage) {
  const timestamp = n => Number.isSafeInteger(n) && n > 0 && n <= 8.64e15
  const count = n => Number.isSafeInteger(n) && n >= 0
  const elapsed = n => Number.isFinite(n) && n >= 0
  if (!usage || !timestamp(usage.since) || !count(usage.requests) || !count(usage.failures) ||
      usage.failures > usage.requests || !(usage.meanMs === null || elapsed(usage.meanMs)) ||
      !Array.isArray(usage.recent)) return
  const section = node('section', 'ac-usage')
  const heading = node('div', 'ac-usage-heading')
  heading.append(node('strong', '', '调用统计'), stamp(usage.since, '进程启动 '))
  if (timestamp(usage.asOf)) heading.append(stamp(usage.asOf, '统计截至 '))
  section.append(heading)
  if (!usage.requests) {
    section.append(node('p', 'ac-unused', '本次启动后暂无调用记录'))
    return section
  }
  const summary = node('dl', 'ac-usage-summary')
  for (const [label, value] of [['请求总数', usage.requests], ['失败请求', usage.failures], ['平均耗时', usage.meanMs]]) {
    const metric = node('div')
    const number = node('dd', '', value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 3 }))
    if (label === '平均耗时' && value != null) number.append(node('span', '', ' ms'))
    if (label === '失败请求' && value) number.className = 'ac-failed'
    metric.append(node('dt', '', label), number)
    summary.append(metric)
  }
  section.append(summary)
  const table = node('table', 'ac-recent')
  table.setAttribute('aria-label', '最近请求')
  const row = table.createTHead().insertRow()
  for (const label of ['最近请求', 'HTTP 状态', '服务端耗时']) row.append(node('th', '', label))
  row.lastElementChild.title = '从接收请求到发送响应头'
  const body = table.createTBody()
  for (const entry of usage.recent.slice(0, 5)) {
    if (!entry || !timestamp(entry.at) || !count(entry.status) || !elapsed(entry.elapsedMs)) continue
    const tr = body.insertRow()
    tr.insertCell().append(stamp(entry.at))
    const code = tr.insertCell()
    code.textContent = String(entry.status)
    code.className = entry.status >= 400 ? 'ac-failed' : 'ac-succeeded'
    tr.insertCell().textContent = entry.elapsedMs + ' ms'
  }
  if (body.rows.length) section.append(table)
  return section
}

export function mountApiConsole(root, { scope, request = window.fetch.bind(window) }) {
  const shell = node('section', 'api-console')
  shell.dataset.scope = scope
  shell.setAttribute('aria-label', 'API 调用')
  root.replaceChildren(shell)
  let disposed = false, pending, resize
  function stop() {
    if (pending) {
      pending.abort()
      pending = undefined
    }
  }

  async function read(path, role, complete) {
    stop()
    const controller = pending = new AbortController()
    const expiry = setTimeout(() => controller.abort(), 12000)
    const start = performance.now()
    let result
    try {
      const response = await request(path, {
        method: 'GET', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
        cache: 'no-store', signal: controller.signal,
        headers: scope === 'project' && role ? { 'X-Role': role } : {},
      })
      const text = await response.text()
      let json
      try { json = JSON.parse(text) } catch { /* Never render an HTML response. */ }
      result = { code: response.status, ok: response.ok, json,
        error: json === undefined ? '响应不是有效 JSON' : '' }
    } catch {
      result = { error: controller.signal.aborted ? '请求超时' : '连接失败' }
    } finally { clearTimeout(expiry) }
    if (disposed || pending !== controller) return
    pending = undefined
    complete(result, Math.round(performance.now() - start))
  }

  let view
  function load() {
    resize?.disconnect()
    shell.replaceChildren(status('正在读取 API 目录…'))
    void read(catalogPath, 'operator', ({ ok, code, json, error }) => {
      if (!ok || json?.scope !== scope || !Array.isArray(json.items) || !json.items.every(validItem)) {
        const message = code === 401 || code === 403 ? '没有访问目录的权限' :
          error || (ok ? '目录格式不完整' : '无法读取 API 目录')
        shell.replaceChildren(status(message + (code ? ' · HTTP ' + code : '')), action('重试', load))
        return
      }
      build(json)
    })
  }

  function build(catalog) {
    const head = node('header', 'ac-head')
    const title = node(scope === 'provider' ? 'h1' : 'h2', '', 'API 调用')
    const summary = node('span', '', [catalog.name, catalog.version].filter(Boolean).join(' · '))
    head.append(title, summary, action('刷新目录', () => {
      view = { group, search: search.value, callable: callable.checked, selected }
      load()
    }))
    const switches = node('div', 'ac-groups')
    switches.setAttribute('role', 'group')
    switches.setAttribute('aria-label', '接口类别')
    const body = node('div', 'ac-body')
    const directory = node('div', 'ac-directory')
    const search = input('search', '搜索接口')
    search.placeholder = '名称、路径、参数或字段'
    const list = node('div', 'ac-list')
    const filter = node('label', 'ac-filter')
    const callable = input('checkbox', '仅可试调')
    filter.append(callable, '仅可试调')
    const tools = node('div', 'ac-tools')
    tools.append(search, filter)
    directory.append(tools, list)
    const panel = node('section', 'ac-detail')
    panel.setAttribute('aria-label', '接口详情')
    body.append(directory, panel)
    shell.replaceChildren(head, switches, body)
    let group = '', selected, pattern
    const tabs = new Map()
    const ids = new Map(catalog.items.map((item, i) => [item, String(i)]))
    const index = catalog.items.map(item => ({ item,
      terms: [item.name, item.path, item.method, ...item.fields, ...(item.optionalFields ?? []), ...(item.detailFields ?? []),
        ...item.params.flatMap(p => [p.key,p.label])].join(' ').toLowerCase() }))
    const availableGroups = groups.filter(g => index.some(({ item }) => item.group === g))
    if (view) {
      if (availableGroups.length > 1 && availableGroups.includes(view.group)) group = view.group
      search.value = view.search
      callable.checked = view.callable
      selected = catalog.items.find(i => i.method === view.selected?.method && i.path === view.selected.path)
      view = undefined
    }
    if (availableGroups.length < 2) {
      const enabled = index.filter(row => safeRead(row.item)).length
      switches.append(node('span', 'ac-count', index.length + ' 个接口 · 可试调 ' + enabled + ' · 仅文档 ' + (index.length - enabled)))
    }
    for (const key of availableGroups.length > 1 ? ['', ...availableGroups] : []) {
      const button = action('', () => { group = key; renderList() })
      switches.append(button)
      tabs.set(key, button)
    }

    function choose(item) {
      for (const el of list.querySelectorAll('button')) el.setAttribute('aria-pressed', String(el.dataset.id === ids.get(item)))
      if (item !== selected || !panel.childElementCount) {
        selected = item
        panel.scrollTop = 0
        stop()
        if (item) detail(panel, item)
      }
      if (!item) {
        panel.replaceChildren(status(index.length ? '未找到匹配的接口' : '当前没有可见接口'))
        return
      }
      // Updating the query must keep current parameters, responses and requests intact.
      for (const el of panel.querySelectorAll('.ac-title h3, .ac-fields code, .ac-parameters label > span > :is(b,code)')) {
        highlight(el, pattern)
      }
    }
    function renderList() {
      const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
      const escaped = terms.sort((a,b) => b.length - a.length).map(term => term.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'))
      pattern = terms.length ? new RegExp(escaped.join('|'), 'giu') : undefined
      const filtered = index.filter(row => (!callable.checked || safeRead(row.item)) && terms.every(t => row.terms.includes(t)))
      for (const [key, tab] of tabs) {
        tab.setAttribute('aria-pressed', String(key === group))
        tab.textContent = (key || '全部接口') + ' ' + filtered.filter(row => !key || key === row.item.group).length
      }
      const matches = filtered.filter(row => !group || row.item.group === group).map(row => row.item)
      const buttons = matches.map(item => {
        const button = action('', () => choose(item))
        button.dataset.id = ids.get(item)
        const method = node('code', 'ac-method', item.method)
        method.dataset.mode = safeRead(item) ? 'run' : 'doc'
        button.append(method, node('strong', '', item.name), node('code', '', item.path))
        if (pattern) for (const field of button.children) highlight(field, pattern)
        return button
      })
      list.replaceChildren(...buttons)
      list.scrollTop = 0
      const first = matches.find(item => item.path === '/api/health' && safeRead(item)) ??
        matches.find(item => safeRead(item) && !item.params.some(p => p.required && !p.default)) ?? matches.find(safeRead) ?? matches[0]
      choose(matches.includes(selected) ? selected : first)
      reveal()
    }
    function reveal() {
      const active = list.querySelector('[aria-pressed="true"]')
      if (active && (active.offsetTop < list.scrollTop || active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)) {
        list.scrollTop = active.offsetTop
      }
    }
    resize = new ResizeObserver(reveal)
    resize.observe(list)
    search.addEventListener('input', renderList)
    callable.addEventListener('change', renderList)
    renderList()
  }

  function detail(panel, item) {
    const canRun = safeRead(item)
    const header = node('header', 'ac-title')
    header.append(node('h3', '', item.name), node('span', '', item.access), node('span', 'ac-mode', canRun ? '只读试调' : '仅文档'))
    const pathRow = node('div', 'ac-path')
    const path = node('code', '', item.path)
    let target = item.path
    const url = () => location.origin + target
    pathRow.append(node('code', 'ac-method', item.method), path)
    if (item.target !== 'gateway' && pathPattern.test(item.path)) pathRow.append(copyButton('复制 URL', url))
    panel.replaceChildren(header, pathRow)
    if (item.note) panel.append(node('p', 'ac-note', item.note))
    const form = node('form', 'ac-form')
    const fields = []
    if (item.params.length) {
      const parameters = node('div', 'ac-parameters')
      for (const param of item.params) {
        const label = node('label')
        const text = node('span')
        text.append(node('b', '', param.label + (param.required ? ' *' : '')), node('code', '', param.key))
        label.append(text)
        if (canRun) {
          const field = param.options?.length ? node('select') : input('text', param.label)
          field.required = !!param.required
          field.setAttribute('aria-label', param.label)
          if (field.tagName === 'SELECT') {
            field.dataset.selectSearchLabel = '搜索' + param.label
            if (!param.required || !param.default) field.add(new Option('请选择', ''))
            for (const option of param.options) field.add(new Option(option, option))
          } else field.maxLength = 512
          field.value = param.default ?? ''
          label.append(field)
          fields.push({ field, param })
        }
        parameters.append(label)
      }
      form.append(parameters)
    }
    const optional = new Set(item.optionalFields)
    const regular = new Set(item.fields.filter(field => !optional.has(field)))
    const details = new Set(item.detailFields)
    for (const [label, names] of [[details.size ? '列表字段' : '响应字段', regular], ['详情字段', details], ['按需返回', optional]]) {
      if (!names.size) continue
      const fieldsRow = node('div', 'ac-fields')
      fieldsRow.append(node('span', '', label), node('code', '', [...names].join('   ')))
      form.append(fieldsRow)
    }
    panel.append(form)
    const usage = usageView(item.usage)
    if (usage) panel.append(usage)
    if (!canRun) return

    const controls = node('div', 'ac-controls')
    const submit = node('button', 'ac-primary', '发送请求')
    submit.type = 'submit'
    const cancel = action('取消', () => { stop(); reset('已取消') })
    const message = status('')
    const output = node('pre', 'ac-output')
    output.tabIndex = 0
    output.setAttribute('aria-label', 'JSON 响应')
    const copy = copyButton('复制响应', () => output.textContent)
    controls.append(submit, cancel, message, copy)
    form.append(controls)
    form.after(output)

    function reset(text = '') {
      submit.disabled = false
      copy.hidden = cancel.hidden = true
      output.hidden = true
      output.textContent = ''
      message.textContent = text
      message.dataset.result = ''
    }
    function update() {
      stop()
      reset()
      const query = new URLSearchParams()
      for (const { field, param } of fields) {
        const value = field.value.trim()
        if (value) query.set(param.key, value)
        field.setCustomValidity(param.required && !value ? '请填写' + param.label : '')
      }
      target = item.path + (query.size ? '?' + query.toString() : '')
      path.textContent = target
    }
    form.addEventListener('input', update)
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (pending || !safeRead(item)) return
      update()
      if (!form.reportValidity()) return
      submit.disabled = true
      cancel.hidden = false
      message.textContent = '请求中…'
      void read(target, item.role, (result, elapsed) => {
        reset()
        const { ok, code, error, json } = result
        message.textContent = [code && 'HTTP ' + code, '往返 ' + elapsed + ' ms', error].filter(Boolean).join(' · ')
        message.dataset.result = ok && !error ? 'ok' : 'error'
        if (json !== undefined) {
          output.textContent = JSON.stringify(json, null, 2)
          output.hidden = copy.hidden = false
          output.scrollTop = output.scrollLeft = 0
        }
      })
    })
    update()
  }

  load()
  return () => {
    disposed = true
    resize?.disconnect()
    stop()
    shell.remove()
  }
}
