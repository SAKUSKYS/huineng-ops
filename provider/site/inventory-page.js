import { LOCAL_PARK_PRIMARY_SITE } from './inventory-defaults.js'
import { instancePoints, inventoryFor, liveInventoryFor, loadCatalogue, nodeNames, pointCsv, roleNames, saveInventory, searchKey } from './inventory-state.js'
import { isLocalCustomer, ticketCustomers } from './state.js'

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const text = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char])
const link = (page, params = {}) => {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value))
  return '#/' + page + (query.size ? '?' + query : '')
}
const action = (label, page, params, primary = false) => '<a class="button ' + (primary ? 'primary' : 'subtle') +
  '" href="' + text(link(page, params)) + '">' + label + '</a>'
const heading = (title, summary) => '<header class="page-heading"><div><h1>' + title + '</h1><p>' + summary + '</p></div></header>'
const head = (title, note = '', actions = '') => '<header class="panel-head inventory-head"><div><h2>' + text(title) + '</h2>' +
  (note ? '<p>' + text(note) + '</p>' : '') + '</div>' + (actions ? '<div class="inventory-actions">' + actions + '</div>' : '') + '</header>'
const empty = message => '<p class="inventory-empty">' + text(message) + '</p>'
const row = (label, value) => '<div><dt>' + text(label) + '</dt><dd>' + text(value || '—') + '</dd></div>'
const options = (items, selected, placeholder, required = false) =>
  (placeholder ? '<option value=""' + (required ? ' disabled' : '') + (selected ? '' : ' selected') + '>' + text(placeholder) + '</option>' : '') +
  items.map(({ id, name }) => '<option value="' + text(id) + '"' + (selected === id ? ' selected' : '') + '>' + text(name) + '</option>').join('')
const select = (label, name, values, selected, emptyLabel = '', required = false) =>
  '<label class="stacked-control">' + text(label) + '<select name="' + name + '" aria-label="' + text(label) + '"' + (required ? ' required' : '') + '>' +
  options(values, selected, emptyLabel, required) + '</select></label>'
const input = (label, name, value, length, required = true) =>
  '<label class="stacked-control">' + text(label) + '<input name="' + name + '" value="' + text(value) + '" maxlength="' + length + '"' +
  (required ? ' required' : '') + ' autocomplete="off"></label>'
const search = (label, id, value, hint) => '<label class="inventory-search">' + label +
  '<input type="search" id="' + id + '" value="' + text(value) + '" placeholder="' + hint + '" maxlength="100" autocomplete="off"></label>'
const areaList = (view, siteId) => view.areas.filter(area => area.siteId === siteId)
const siteStatus = site => site.id === LOCAL_PARK_PRIMARY_SITE ? '园区仿真档案' : '站点档案'
const inCatalogue = (catalogue, id) => catalogue?.models.find(model => model.id === id)
const facts = items => '<dl class="inventory-facts">' + items.map(([label, value]) => row(label, value)).join('') + '</dl>'

function productOptions(catalogue, selected) {
  const models = catalogue?.models.map(model => ({ id: model.id, name: model.id + ' · ' + model.name })) ?? []
  if (selected && !models.some(model => model.id === selected)) models.push({ id: selected, name: selected + ' · 资料未加载' })
  return models
}

function locationView(state, params) {
  const requested = params.getAll('customer')
  const view = inventoryFor(state, requested.length === 1 ? requested[0] : '')
  if (!view.customer) return view
  const project = view.projects.find(item => item.id === params.get('project'))
  const projectFilter = project?.id ?? (params.get('project') === 'unassigned' ? 'unassigned' : '')
  const sites = view.customer.sites.filter(site => !projectFilter || (projectFilter === 'unassigned' ? !site.projectId : site.projectId === projectFilter))
  const site = params.has('site') ? sites.find(item => item.id === params.get('site')) : sites[0]
  const area = view.areas.find(item => item.siteId === site?.id && item.id === params.get('area'))
  const device = view.devices.find(item => item.siteId === site?.id && item.id === params.get('device') &&
    (!area || item.areaId === area.id))
  const invalid = Object.entries({ project: projectFilter, site, area, device }).some(([key, value]) =>
    params.has(key) && (!value || params.getAll(key).length !== 1))
  if (invalid) return { ...view, invalid }
  return { ...view, project, projectFilter, sites, site, area, device, query: params.get('q') || '',
    pointQuery: params.get('pointQuery') || '' }
}

function context(view, extras = {}) {
  return { customer: view.customer.id, view: 'archive', project: view.projectFilter, site: view.site?.id, area: view.area?.id, q: view.query, ...extras }
}

function siteRail(view) {
  const projects = [{ id: '', name: '全部项目' }, { id: 'unassigned', name: '未分配项目' }, ...view.projects]
  const projectActions = action('新增项目', 'inventory', context(view, { edit: 'project' })) +
    (view.project ? action('编辑项目', 'inventory', context(view, { edit: 'project', id: view.project.id })) : '')
  const list = view.sites.length ? '<ul class="inventory-site-list" aria-label="站点列表">' + view.sites.map(site =>
    '<li><a href="' + text(link('inventory', context(view, { site: site.id, area: '', q: '' }))) + '"' +
      (site.id === view.site?.id ? ' aria-current="location"' : '') + '><strong>' + text(site.name) + '</strong>' +
      '<small>' + text(site.id) + '</small><span>' + text(siteStatus(site)) + '</span></a></li>').join('') + '</ul>' :
    empty('当前项目没有站点。可新增站点，或在全部项目中编辑既有站点的归属。')
  return '<aside class="inventory-rail"><section class="panel">' + head('项目') +
    '<div class="inventory-pad inventory-project">' + select('项目筛选', 'projectFilter', projects, view.projectFilter) +
    (view.project?.description ? '<p>' + text(view.project.description) + '</p>' : '') +
    '<div class="inventory-actions">' + projectActions + '</div></div></section><section class="panel">' +
    head('站点', view.sites.length + ' 个站点', action('新增站点', 'inventory', context(view, { edit: 'site' }))) +
    list + '</section></aside>'
}

function editor(state, view, params, catalogue) {
  const kind = params.get('edit')
  if (!Object.hasOwn(nodeNames, kind)) return ''
  const subject = params.get('id')
  const items = { project: view.projects, site: view.customer.sites, area: view.areas, device: view.devices }[kind]
  const item = items.find(entry => entry.id === subject)
  if (subject && (!item || (item.siteId && item.siteId !== view.site?.id) ||
    (kind === 'site' && view.site?.id !== subject) || (kind === 'device' && view.area && item.areaId !== view.area.id))) {
    return '<section class="panel inventory-editor">' + empty('找不到当前范围内的' + nodeNames[kind] + '。') + '</section>'
  }
  const siteId = item?.siteId ?? view.site?.id
  const areas = areaList(view, siteId)
  const areaId = item?.areaId ?? view.area?.id ?? (areas.length === 1 ? areas[0].id : '')
  const label = (item ? '编辑' : '新增') + nodeNames[kind]
  if ((kind === 'area' || kind === 'device') && !siteId) {
    return '<section class="panel inventory-editor">' + head(label) + empty('请先新增站点。') + '</section>'
  }
  const fields = [input(nodeNames[kind] + '名称', 'name', item?.name, 64)]
  if (kind === 'project') {
    fields.push('<label class="stacked-control">项目说明（可选）<textarea name="description" maxlength="240" rows="3">' +
      text(item?.description) + '</textarea></label>')
  } else if (kind === 'site') {
    fields.push(input('站点地区（可选）', 'city', item?.city, 40, false),
      select('归属项目', 'projectId', view.projects, item?.projectId ?? view.project?.id, '未分配项目'))
  } else if (kind === 'area') {
    fields.push('<input type="hidden" name="siteId" value="' + text(siteId) + '">')
  } else {
    const modelId = item?.role === 'gateway' ? '' : item?.modelId
    fields.push(item ? facts([['设备编码', item.code]]) : input('设备编码（可选）', 'code', '', 32, false),
      select('归属站点', 'siteId', view.customer.sites, siteId, '请选择站点', true),
      select('归属区域', 'areaId', areas, areaId, '请选择区域', true),
      select('台账用途', 'role', Object.entries(roleNames).map(([id, name]) => ({ id, name })), item?.role ?? 'device'),
      select('产品模型', 'modelId', productOptions(catalogue, modelId), modelId, '请选择产品型号', true),
      select('所属网关', 'gatewayId', gatewayOptions(view, siteId, item?.id), item?.gatewayId, '不归属网关'))
  }
  return '<section class="panel inventory-editor">' + head(label, view.customer.name + (kind === 'area' ? ' · ' +
    view.customer.sites.find(site => site.id === siteId)?.name : '')) +
    '<form data-inventory-form="' + kind + '" data-revision="' + state.revision + '" data-id="' + text(item?.id) + '"><div class="inventory-editor-fields">' +
    fields.join('') + '</div>' + (kind === 'device' ?
      '<p class="inventory-note">网关仅记录下挂归属，无型号或测点。设备编码创建后固定，产品模板不包含接入地址或实时绑定。</p>' : '') +
    '<p class="inventory-form-error" role="alert" hidden></p><footer class="form-foot">' +
    action('取消', 'inventory', context(view, { device: view.device?.id })) +
    '<button type="submit" class="button primary">' + (item ? '保存' + nodeNames[kind] : label) + '</button></footer></form></section>'
}

function gatewayOptions(view, siteId, currentId) {
  return view.devices.filter(device => device.siteId === siteId && device.role === 'gateway' && device.id !== currentId)
}

function filteredDevices(view, catalogue, query) {
  const term = searchKey(query)
  return view.devices.filter(device => device.siteId === view.site?.id && (!view.area || device.areaId === view.area.id) &&
    searchKey([device.name, device.code, device.modelId, inCatalogue(catalogue, device.modelId)?.name,
      view.areas.find(area => area.id === device.areaId)?.name].join(' ')).includes(term))
}

function deviceRows(view, catalogue, query) {
  const devices = filteredDevices(view, catalogue, query)
  if (!devices.length) return empty(query ? '没有匹配的设备。' : '当前范围尚无设备。')
  return '<div class="table-scroll" tabindex="0" role="region" aria-label="站点设备表格"><table><thead><tr>' +
    '<th scope="col">设备 / 编码</th><th scope="col">区域</th><th scope="col">产品模型</th><th scope="col">用途 / 网关</th><th scope="col">档案关联</th>' +
    '</tr></thead><tbody>' + devices.map(device => {
      const model = device.role === 'gateway' ? undefined : inCatalogue(catalogue, device.modelId)
      const area = view.areas.find(item => item.id === device.areaId)
      const gateway = view.devices.find(item => item.id === device.gatewayId)
      return '<tr data-inventory-device="' + text(device.id) + '"><th scope="row"><a class="text-link" href="' +
        text(link('inventory', context(view, { q: query, device: device.id }))) + '">' + text(device.name) +
        '</a><small>' + text(device.code) + '</small></th><td>' + text(area?.name ?? '未分配') + '</td><td>' +
        text(device.role === 'gateway' ? '通用档案' : device.modelId) + (model ? '<small>' + text(model.name) + '</small>' : '') + '</td><td>' + text(roleNames[device.role] ?? '设备') +
        (gateway ? '<small>' + text(gateway.name) + '</small>' : '') + '</td><td><span class="chip muted">' +
        (device.telemetryDeviceCode ? '仿真摘要已关联' : '仅工程档案') + '</span></td></tr>'
    }).join('') + '</tbody></table></div>'
}

function dataTable(points, instance = false) {
  if (!points.length) return empty('没有可显示的测点。')
  const manual = instance ? '' : points[0].source?.split(' · ')[0]
  const prefix = manual && points.every(point => point.source?.startsWith(manual + ' · ')) ? manual + ' · ' : ''
  const source = point => point.source ? point.source.slice(prefix.length) : '资料未注明'
  return (prefix ? '<p class="inventory-point-manual" id="inventory-point-manual"><span>测点来源</span>' + text(manual) + '</p>' : '') +
    '<div class="table-scroll" tabindex="0" role="region" aria-label="测点表格"><table role="table"' +
    (prefix ? ' aria-describedby="inventory-point-manual"' : '') + '><thead role="rowgroup"><tr role="row">' +
    '<th role="columnheader" scope="col">' + (instance ? '内部点号' : '测点键') +
    '</th><th role="columnheader" scope="col">名称</th><th role="columnheader" scope="col">单位</th><th role="columnheader" scope="col">类型</th><th role="columnheader" class="inventory-source" scope="col">' +
    (prefix ? '参考页 / 章节' : '来源') + '</th></tr></thead><tbody role="rowgroup">' +
    points.map(point => '<tr role="row"><th role="rowheader" scope="row"><code>' + text(point.code ?? point.key) + '</code></th><td role="cell">' +
      text(point.name) + '</td><td role="cell">' + text(point.unit || '—') + '</td><td role="cell">' + (point.kind === 'number' ? '数值' : '状态') +
      '</td><td role="cell" class="inventory-source">' + text(source(point)) + '</td></tr>').join('') + '</tbody></table></div>'
}

function filterPoints(points, query) {
  const term = searchKey(query)
  return points.filter(point => searchKey([point.code, point.key, point.name, point.unit, point.source].join(' ')).includes(term))
}

function modelEvents(model) {
  return model.events?.length ? '<ul class="inventory-data-list">' + model.events.map(event => '<li>' + text(event) + '</li>').join('') +
    '</ul>' : empty('资料未列出事件类型。')
}

function deviceDetails(view, catalogue) {
  const device = view.device
  if (!device) return ''
  const edit = action('编辑设备', 'inventory', context(view, { device: device.id, edit: 'device', id: device.id }))
  const heading = head('设备详情', device.name + ' · ' + device.code, edit)
  if (device.role === 'gateway') {
    const children = view.devices.filter(item => item.gatewayId === device.id && item.siteId === device.siteId).length
    return '<section class="panel inventory-details">' + heading + facts([['台账用途', '逻辑网关'], ['下挂设备', children + ' 台']]) +
      '<p class="inventory-note">仅记录设备归属，不关联产品型号、采集协议、测点或事件。</p></section>'
  }
  const model = inCatalogue(catalogue, device.modelId)
  const points = instancePoints(device, model)
  const subset = filterPoints(points, view.pointQuery)
  return '<section class="panel inventory-details">' + heading +
    facts([['产品模型', model ? model.id + ' · ' + model.name : device.modelId], ['协议', model?.protocols?.join('、') || '资料未注明'],
      ['接口', model?.interfaces?.join('、') || '资料未注明']]) +
    '<p class="inventory-note">内部点号由设备编码和模板测点键组成，用于核对配置。此处不读取实时值。</p>' +
    (model ? '<div class="inventory-filterbar">' + search('搜索实例测点', 'inventory-point-search', view.pointQuery, '点号、名称、单位或来源') +
      '<button type="button" class="button subtle" data-inventory-export' + (subset.length ? '' : ' disabled') + '>导出测点 CSV</button></div>' +
      '<div data-inventory-points>' + dataTable(subset, true) + '</div><header class="inventory-subhead"><h3>事件模板</h3></header>' + modelEvents(model) :
      empty(catalogue ? '产品库暂无该型号的测点和事件。' : '正在准备产品模型资料。')) + '</section>'
}

function sitePanel(view, catalogue, catalogueError) {
  if (!view.site) return '<section class="panel">' + head('站点设备') + empty('请选择或新增站点。') + '</section>'
  const site = view.site
  const project = view.projects.find(item => item.id === site.projectId)
  const areas = areaList(view, site.id)
  const edit = action('编辑站点', 'inventory', context(view, { edit: 'site', id: site.id }))
  const train = areas.length ? action('新增设备', 'inventory', context(view, { edit: 'device' }), true) : ''
  const zone = action('新增区域', 'inventory', context(view, { edit: 'area' })) +
    (view.area ? action('编辑区域', 'inventory', context(view, { edit: 'area', id: view.area.id })) : '')
  return '<section class="panel inventory-devices">' + head('站点设备', site.name + ' · ' + (project?.name ?? '未分配项目') + ' · ' + siteStatus(site), edit + train) +
    '<div class="inventory-filterbar">' + select('区域筛选', 'areaFilter', areas, view.area?.id, '全部区域') +
    search('搜索设备', 'inventory-device-search', view.query, '设备、编码、型号或区域') + '<div class="inventory-actions">' + zone + '</div></div>' +
    (!areas.length ? empty('先新增区域或配电房，再登记设备。') : '') +
    (!catalogue && catalogueError ? catalogueFailure() : '') +
    '<div data-inventory-device-list>' + deviceRows(view, catalogue, view.query) + '</div>' +
    '</section>' + deviceDetails(view, catalogue)
}

function catalogueFailure() {
  return '<div class="inventory-empty" role="status">产品资料读取失败。<button type="button" class="button subtle" data-inventory-retry>重新读取</button></div>'
}

function productSearchText(model) {
  return [model.id, model.name, model.category, model.description, ...(model.protocols ?? []), ...(model.interfaces ?? []),
    ...(model.points ?? []).flatMap(point => [point.key, point.name]), ...(model.events ?? [])].join(' ')
}

function matchingModels(models, query) {
  const term = searchKey(query)
  return models.filter(model => searchKey(productSearchText(model)).includes(term))
}

function productRows(view) {
  if (!view.matches.length) return ''
  return '<ul class="inventory-site-list inventory-model-list" aria-label="产品型号">' + view.matches.map(model =>
    '<li><a href="' + text(link('product-models', { customer: view.customerId, model: model.id, q: view.query, category: view.category })) + '"' +
      ' data-product-model="' + text(model.id) + '"' + (model.id === view.model?.id ? ' aria-current="location"' : '') +
      '><strong>' + text(model.id) + '</strong><span>' + text(model.category) + '</span><small>' + text(model.name) +
      '</small></a></li>').join('') + '</ul>'
}

function productSelect(view) {
  if (!view.categoryModels.length) return ''
  return '<select class="inventory-model-select" name="productModel" aria-label="选择产品型号" data-select-search-label="搜索型号、名称、测点或协议">' +
    '<option value="" disabled hidden' + (view.model ? '' : ' selected') + '>选择产品型号</option>' +
    view.categoryModels.map(model => '<option value="' + text(model.id) + '" data-select-search="' + text(productSearchText(model)) + '"' +
      (model.id === view.model?.id ? ' selected' : '') + '>' + text(model.id + ' · ' + model.name) + '</option>').join('') + '</select>'
}

function modelCount(view, catalogue) {
  return (view.query.trim() || view.category ? view.matches.length + ' / ' : '') + catalogue.models.length + ' 个型号'
}

function modelDetails(model, pointQuery, catalogue) {
  if (!model) return '<section class="panel inventory-model-empty"><p class="inventory-empty" role="status">' +
    (catalogue.models.length ? '没有匹配的产品模型。' : '资料库暂无产品模型。') + '</p>' +
    (catalogue.models.length ? '<button type="button" class="button subtle" data-product-clear>清除筛选</button>' : '') + '</section>'
  const sourceFiles = new Map()
  for (const source of model.sources ?? []) {
    if (!sourceFiles.has(source.file)) sourceFiles.set(source.file, new Set())
    sourceFiles.get(source.file).add(source.section)
  }
  return '<section class="panel inventory-model-detail" data-inventory-model="' + text(model.id) + '">' + head(model.id, model.name) +
    '<p class="inventory-note">' + text(model.description || '资料未注明用途。') + '</p>' +
    facts([['产品分类', model.category], ['协议', model.protocols?.join('、') || '资料未注明'],
      ['接口', model.interfaces?.join('、') || '资料未注明']]) +
    '<header class="inventory-subhead"><h3>测点模板</h3></header><div class="inventory-filterbar">' +
    search('搜索模板测点', 'inventory-point-search', pointQuery, '测点键、名称、单位或来源') + '</div><div data-inventory-points>' +
    dataTable(filterPoints(model.points ?? [], pointQuery)) + '</div><header class="inventory-subhead"><h3>事件模板</h3></header>' +
    modelEvents(model) + '<header class="inventory-subhead inventory-reference-head"><h3>资料来源</h3><span>资料版本 ' +
    text(catalogue.version) + '</span></header>' +
    (sourceFiles.size ? '<ul class="inventory-data-list inventory-reference-list">' + [...sourceFiles].map(([file, sections]) =>
      '<li><strong>' + text(file) + '</strong><ul>' + [...sections].map(section => '<li>' + text(section) + '</li>').join('') + '</ul></li>').join('') +
      '</ul>' : empty('资料未注明出处。')) +
    (model.notes?.length ? '<ul class="inventory-data-list inventory-model-notes">' + model.notes.map(note => '<li>' + text(note) + '</li>').join('') + '</ul>' : '') +
    '</section>'
}

const timeLabel = value => value ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '—'

function readings({ site, device, gateway }) {
  const points = device.points
  const channel = gateway ? ' · ' + [gateway.name, gateway.id].filter(Boolean).join(' / ') : ''
  const title = head(device.name, site.name + ' · ' + device.id + channel + ' · ' + points.length + ' 个测点')
  if (!points.length) return title + empty('该设备暂无测点。')
  return title + '<div class="table-scroll" role="region" aria-label="实时测点" tabindex="0"><table>' +
    '<thead><tr><th>测点 / 编号</th><th>当前值</th><th>质量</th><th>采样时间</th></tr></thead><tbody>' +
    points.map(point => {
      const good = point.quality === 'good'
      const valid = good && point.value != null
      return '<tr><th scope="row">' + text(point.name) + '<small>' + text(point.id) + '</small></th>' +
        '<td>' + (valid ? text(point.value) + ' ' + text(point.unit) : '—') + '</td>' +
        '<td class="' + (good ? 'text-good' : 'text-amber') + '">' +
        (good ? '良好' : point.quality === 'bad' ? '异常' : '未知') + '</td><td>' + timeLabel(point.sampledAt) + '</td></tr>'
    }).join('') + '</tbody></table></div>'
}

function livePanel(customerId, instance = '') {
  return '<section data-live-inventory="' + text(customerId) + '" data-instance="' + text(instance) + '">' +
    '<div class="panel inventory-live-summary"><span role="status">正在读取实时设备…</span>' +
    '<button class="button subtle" type="button">刷新</button></div><div class="inventory-grid" hidden>' +
    '<aside class="panel"><div class="inventory-filterbar">' + search('搜索实时设备', 'inventory-live-search', '', '站点、网关、设备或编号') +
    '</div><ul class="inventory-live-list" aria-label="实时设备列表"></ul></aside>' +
    '<section class="panel inventory-readings"></section></div></section>'
}

function mountLiveInventory(panel) {
  const customerId = panel.dataset.liveInventory
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  const find = selector => panel.querySelector(selector)
  const refresh = find('button')
  const summary = find('[role="status"]')
  const searchField = find('input')
  const list = find('.inventory-live-list')
  const details = find('.inventory-readings')
  let timer, selectedKey
  let instance = panel.dataset.instance
  let devices = []

  function draw() {
    const query = searchKey(searchField.value)
    const visible = devices.filter(entry => entry.keywords.includes(query))
    const selected = visible.find(entry => entry.key === selectedKey) ?? visible[0]
    selectedKey = selected?.key
    const rows = visible.map(({ device, site, gateway, key, index }) =>
      '<li><button type="button" data-live-index="' + index + '" aria-pressed="' + (selectedKey === key) + '">' +
      '<strong>' + text(device.name) + '</strong><span class="' + (device.online ? 'text-good' : 'text-amber') + '">' +
      (device.online ? '在线' : '离线') + '</span><small>' + text(site.name) + ' · ' + text(device.id) + ' · ' +
      (gateway ? text(gateway.id) + ' · ' : '') + device.points.length + ' 点</small></button></li>').join('')
    const focused = list.contains(document.activeElement)
    const scroll = list.scrollTop
    list.innerHTML = rows
    list.scrollTop = scroll
    if (focused) list.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
    const previous = details.querySelector('.table-scroll')
    const top = previous?.scrollTop || 0
    const left = previous?.scrollLeft || 0
    const retainFocus = previous === document.activeElement
    details.innerHTML = selected ? readings(selected) : empty('没有匹配的设备。')
    const table = details.querySelector('.table-scroll')
    table?.scrollTo(left, top)
    if (retainFocus) table?.focus({ preventScroll: true })
  }

  function clear(message) {
    devices = []
    summary.textContent = message
    list.replaceChildren()
    details.replaceChildren()
    find('.inventory-grid').hidden = true
  }

  async function load() {
    if (!panel.isConnected || signal.aborted || refresh.disabled) return
    clearTimeout(timer)
    refresh.disabled = true
    try {
      const response = await fetch('/api/architecture', {
        cache: 'no-store', mode: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      })
      if (!response.ok) throw Error()
      const { services, generatedAt } = await response.json()
      if (signal.aborted || !panel.isConnected) return
      const current = liveInventoryFor(services, { customerId, instance })
      if (!current) return clear('未能唯一匹配当前客户实例，请在网关与点表中核对部署。')
      if (current.access === 'restricted') return clear('该客户未开放实时设备和测点明细。')
      if (current.access !== 'demo') return clear('暂时无法读取客户采集目录，请稍后刷新。')
      const { station, gateways } = current
      instance = station.id
      const { inventory } = station
      devices = current.devices
      if (!devices.length) return clear('当前实例尚未上报设备。')
      const modes = [...new Set(gateways.map(g => g.mode === 'simulation' ? '网关仿真' : '设备接入'))]
      const source = (customerId ? '' : station.name + ' · ') + (modes.join('、') || '客户上报') +
        (gateways.length > 1 ? ' · ' + gateways.length + ' 个网关' : '')
      const points = devices.reduce((sum, row) => sum + row.device.points.length, 0)
      summary.textContent = source + ' · ' + devices.filter(row => row.device.online).length + ' / ' + devices.length +
        ' 台在线 · ' + points + ' 个测点 · ' + timeLabel(inventory.generatedAt || generatedAt) + ' 更新'
      find('.inventory-grid').hidden = false
      draw()
    } catch {
      if (!signal.aborted) clear('读取实时设备失败，请检查客户服务后刷新。')
    } finally {
      refresh.disabled = false
      if (!signal.aborted && panel.isConnected) timer = setTimeout(load, 15000)
    }
  }

  list.onclick = event => {
    const button = event.target.closest('[data-live-index]')
    if (!button) return
    selectedKey = devices[button.dataset.liveIndex].key
    details.querySelector('.table-scroll')?.scrollTo(0, 0)
    draw()
  }
  searchField.oninput = draw
  refresh.onclick = load
  const stop = () => { clearTimeout(timer); lifecycle.abort() }
  window.addEventListener('hashchange', stop, { once: true, signal })
  void load()
  return stop
}

export function createInventory({ getState, go, onCatalogue, notice }) {
  let catalogue
  let loading
  let catalogueError
  let current
  let view
  let stopLive
  const bound = new WeakSet()

  function prepare() {
    if (loading) return
    loading = true
    catalogueError = false
    void loadCatalogue().then(value => { catalogue = value }).catch(() => { catalogueError = true })
      .finally(() => { loading = false; onCatalogue() })
  }

  function render(page, params) {
    current = page
    if (page === 'product-models') {
      if (!catalogue && !catalogueError) prepare()
      const title = heading('产品模型', '基于 YQ 产品资料核对型号、接口、测点与事件。')
      if (!catalogue) return title + '<section class="panel">' + (catalogueError ? catalogueFailure() : empty('正在读取产品模型资料。')) + '</section>'
      const categories = [...new Set(catalogue.models.map(model => model.category).filter(Boolean))].map(name => ({ id: name, name }))
      view = { query: params.get('q') || '', category: params.get('category') || '', pointQuery: params.get('pointQuery') || '',
        requestedModel: params.get('model') || '', customerId: params.get('customer') }
      matchProducts()
      return title + '<div class="inventory-grid inventory-library"><aside class="panel inventory-rail">' +
        '<header class="panel-head inventory-head"><h2>型号目录</h2><span class="inventory-model-count" role="status">' + modelCount(view, catalogue) + '</span></header>' +
        '<div class="inventory-pad inventory-project">' + search('搜索型号', 'inventory-model-search', view.query, '型号、名称、测点或协议') +
        select('产品分类', 'modelCategory', categories, view.category, '全部分类') + '</div><div data-inventory-models>' +
        productRows(view) + '</div><div class="inventory-model-select-control">' + productSelect(view) +
        '</div></aside><div data-product-detail>' + modelDetails(view.model, view.pointQuery, catalogue) + '</div></div>'
    }

    if (params.has('instance')) {
      const instance = params.get('instance')
      if (!document.querySelector('meta[name="service-status"][data-architecture="enabled"]') ||
          params.size !== 1 || !/^[a-zA-Z0-9_-]{1,64}$/.test(instance)) return empty('部署实例参数无效。')
      return heading('实时设备', '只读查看部署实例 ' + text(instance) + ' 的设备与测点，每 15 秒刷新。') +
        '<div class="panel inventory-filterbar">' + action('返回实时拓扑', 'topology', { instance }) +
        action('查看网关与点表', 'gateway-points', { instance }) + '</div>' + livePanel('', instance)
    }
    const state = getState()
    view = locationView(state, params)
    const customers = ticketCustomers(state).map(customer => ({ id: customer.id, name: customer.name + ' · ' + customer.id }))
    const id = view.customer?.id
    if (!id && params.has('customer')) window.dispatchEvent(new CustomEvent('provider-scope', { detail: { customer: '' } }))
    const managed = isLocalCustomer(id) && document.querySelector('meta[name="service-status"][data-architecture="enabled"]')
    const live = managed && params.get('view') !== 'archive' &&
      !['project', 'site', 'area', 'device', 'edit', 'q'].some(key => params.has(key))
    const tab = (label, active, mode) => '<a href="' + text(link('inventory', { customer: id, view: mode })) +
      '"' + (active ? ' aria-current="page"' : '') + '>' + label + '</a>'
    const header = heading('项目与设备', live ? '查看客户实例上报的设备与测点，每 15 秒刷新。' :
      '维护项目、站点、区域和设备档案。变更仅保存在本机，不影响实际采集。') +
      '<div class="panel inventory-filterbar inventory-customer">' +
      select('客户平台', 'inventoryCustomer', customers, id, id ? '' : '请选择客户平台', true) +
      (managed ? '<nav class="inventory-tabs" aria-label="设备视图">' + tab('实时设备', live) +
        tab('工程档案', !live, 'archive') + '</nav>' : '') +
      (id && !live ? '<span class="inventory-count">' + view.projects.length + ' 个项目 · ' + view.customer.sites.length +
        ' 个站点 · ' + view.devices.length + ' 份设备档案</span>' : '') +
      (managed ? action('查看网关与点表', 'gateway-points', { customer: id }) : '') + '</div>'
    if (!id) return header + empty(params.has('customer') ? '客户编号无效，请重新选择客户平台。' : '选择客户平台后，可查看项目与设备档案。')
    if (live) return header + livePanel(id)
    if (view.invalid) return header + '<div class="panel inventory-pad">' +
      empty('所选项目、站点、区域或设备与当前客户不匹配。') + action('查看该客户的全部项目', 'inventory', { customer: id, view: 'archive' }) + '</div>'
    if (!catalogue && !catalogueError) prepare()
    return header + '<div class="inventory-grid">' + siteRail(view) + '<div class="inventory-main">' + editor(state, view, params, catalogue) +
      sitePanel(view, catalogue, catalogueError) + '</div></div>'
  }

  function replaceParams(params) {
    if (current === 'inventory') {
      const active = new URLSearchParams(location.hash.split('?')[1])
      params = { ...params, edit: active.get('edit'), id: active.get('id') }
    }
    history.replaceState(null, '', link(current, params))
  }

  function refreshModelField(root) {
    const field = root.querySelector('form[data-inventory-form="device"] select[name="modelId"]')
    if (!field || !catalogue) return
    field.innerHTML = options(productOptions(catalogue, field.value), field.value, '请选择产品型号', true)
  }

  function updateDeviceFields(form) {
    const fields = form.elements
    const siteId = fields.siteId.value
    const area = fields.areaId.value
    const gateway = fields.gatewayId.value
    const gatewayMode = fields.role.value === 'gateway'
    fields.modelId.disabled = gatewayMode
    fields.modelId.required = !gatewayMode
    fields.modelId.closest('label').hidden = gatewayMode
    fields.areaId.innerHTML = options(areaList(view, siteId), areaList(view, siteId).some(item => item.id === area) ? area : '', '请选择区域', true)
    const gateways = gatewayMode ? [] : gatewayOptions(view, siteId, form.dataset.id)
    fields.gatewayId.innerHTML = options(gateways, gateways.some(item => item.id === gateway) ? gateway : '', '不归属网关')
    fields.gatewayId.disabled = gatewayMode
  }

  async function submit(form) {
    const button = form.querySelector('button[type="submit"]')
    if (button.disabled) return
    const error = form.querySelector('.inventory-form-error')
    error.hidden = true
    button.disabled = true
    const kind = form.dataset.inventoryForm
    const selection = view
    const source = location.hash
    const input = { id: form.dataset.id, ...Object.fromEntries(new FormData(form)) }
    try {
      const result = await saveInventory({ expectedRevision: Number(form.dataset.revision), customerId: selection.customer.id, kind, input, catalogue })
      if (source !== location.hash) return
      const targets = {
        project: { project: result.id, site: '', area: '', q: '' },
        site: { project: result.projectId ?? 'unassigned', site: result.id, area: '', q: '' },
        area: { site: result.siteId, area: result.id, q: '' },
        device: { project: selection.customer.sites.find(site => site.id === result.siteId)?.projectId,
          site: result.siteId, area: result.areaId, device: result.id, q: '' },
      }
      go('inventory', context(selection, targets[kind]))
      notice(nodeNames[kind] + '已保存。')
    } catch (problem) {
      error.textContent = problem instanceof Error ? problem.message : '保存失败，请重试。'
      error.hidden = false
    } finally {
      button.disabled = false
    }
  }

  function listPoints() {
    return view.device ? instancePoints(view.device, inCatalogue(catalogue, view.device.modelId)) : (view.model?.points ?? [])
  }

  function matchProducts() {
    view.categoryModels = catalogue.models.filter(model => !view.category || model.category === view.category)
    view.matches = matchingModels(view.categoryModels, view.query)
    view.model = view.matches.find(model => model.id === view.requestedModel) ?? view.matches[0]
  }

  function productParams() {
    return { customer: view.customerId, model: view.requestedModel, q: view.query, category: view.category, pointQuery: view.pointQuery }
  }

  function revealProduct(root) {
    const list = root.querySelector('.inventory-model-list')
    const selected = list?.querySelector('[aria-current]')
    if (!selected || !list.clientHeight) return
    const bounds = list.getBoundingClientRect()
    const { top, bottom } = selected.getBoundingClientRect()
    if (top < bounds.top) list.scrollTop += top - bounds.top
    else if (bottom > bounds.bottom) list.scrollTop += bottom - bounds.bottom
  }

  function filterProducts(root, { push = false, refreshSelect = false } = {}) {
    const previous = view.model
    matchProducts()
    root.querySelector('.inventory-model-count').textContent = modelCount(view, catalogue)
    root.querySelector('[data-inventory-models]').innerHTML = productRows(view)
    const control = root.querySelector('.inventory-model-select-control')
    if (refreshSelect) control.innerHTML = productSelect(view)
    const select = control.querySelector('select')
    if (select) select.value = view.model?.id ?? ''
    if (view.model !== previous) {
      view.pointQuery = ''
      root.querySelector('[data-product-detail]').innerHTML = modelDetails(view.model, view.pointQuery, catalogue)
    }
    revealProduct(root)
    if (push) history.pushState(null, '', link(current, productParams()))
    else replaceParams(productParams())
  }

  function chooseProduct(root, id) {
    if (view.model?.id === id) return
    const model = view.matches.find(model => model.id === id)
    if (!model) return
    view.requestedModel = id
    view.model = model
    view.pointQuery = ''
    for (const option of root.querySelectorAll('[data-product-model]')) {
      if (option.dataset.productModel === id) option.setAttribute('aria-current', 'location')
      else option.removeAttribute('aria-current')
    }
    root.querySelector('select[name="productModel"]').value = id
    root.querySelector('[data-product-detail]').innerHTML = modelDetails(model, '', catalogue)
    history.pushState(null, '', link(current, productParams()))
  }

  function chooseMobileProduct(root, id) {
    if (!view.query) return chooseProduct(root, id)
    root.querySelector('#inventory-model-search').value = view.query = ''
    view.requestedModel = id
    filterProducts(root, { push: true })
  }

  function download() {
    const rows = filterPoints(listPoints(), view.pointQuery)
    if (!view.device || !rows.length) return
    const url = URL.createObjectURL(new Blob(['\ufeff', pointCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    const file = document.createElement('a')
    file.href = url
    file.download = view.device.code + '-测点.csv'
    file.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function bind(root) {
    stopLive?.()
    const panel = root.querySelector('[data-live-inventory]')
    stopLive = panel ? mountLiveInventory(panel) : undefined
    const form = root.querySelector('form[data-inventory-form="device"]')
    if (form) updateDeviceFields(form)
    if (current === 'product-models') revealProduct(root)
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('click', event => {
      const model = event.target.closest('[data-product-model]')
      if (model && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        chooseProduct(root, model.dataset.productModel)
      }
      if (event.target.closest('[data-product-clear]')) {
        const search = root.querySelector('#inventory-model-search')
        search.value = view.query = ''
        root.querySelector('select[name="modelCategory"]').value = view.category = ''
        filterProducts(root, { refreshSelect: true })
        const visibleSearch = search.getClientRects().length ? search : root.querySelector('.inventory-project [data-search-select-trigger]')
        visibleSearch?.focus({ preventScroll: true })
      }
      if (event.target.closest('[data-inventory-retry]')) prepare()
      if (event.target.closest('[data-inventory-export]')) download()
    })
    root.addEventListener('change', event => {
      const target = event.target
      if (target.closest('form[data-inventory-form="device"]') && ['siteId', 'role'].includes(target.name)) {
        updateDeviceFields(target.form)
      } else if (target.name === 'inventoryCustomer') go('inventory', { customer: target.value })
      else if (target.name === 'projectFilter') go('inventory', { customer: view.customer.id, view: 'archive', project: target.value })
      else if (target.name === 'areaFilter' && current === 'inventory') go('inventory', context(view, { area: target.value }))
      else if (target.name === 'modelCategory') {
        view.category = target.value
        filterProducts(root, { push: true, refreshSelect: true })
      } else if (target.name === 'productModel') chooseMobileProduct(root, target.value)
    })
    root.addEventListener('input', event => {
      const target = event.target
      if (target.id === 'inventory-device-search') {
        view.query = target.value
        root.querySelector('[data-inventory-device-list]').innerHTML = deviceRows(view, catalogue, view.query)
        replaceParams(context(view, { device: view.device?.id, pointQuery: view.pointQuery }))
      } else if (target.id === 'inventory-model-search') {
        view.query = target.value
        filterProducts(root)
      } else if (target.id === 'inventory-point-search') {
        view.pointQuery = target.value
        const points = filterPoints(listPoints(), view.pointQuery)
        root.querySelector('[data-inventory-points]').innerHTML = dataTable(points, current === 'inventory')
        const exportButton = root.querySelector('[data-inventory-export]')
        if (exportButton) exportButton.disabled = !points.length
        replaceParams(current === 'inventory' ? context(view, { device: view.device?.id, pointQuery: view.pointQuery }) :
          productParams())
      }
    })
    root.addEventListener('submit', event => {
      if (!event.target.matches('[data-inventory-form]')) return
      event.preventDefault()
      void submit(event.target)
    })
  }

  return { render, bind, refreshModelField }
}
