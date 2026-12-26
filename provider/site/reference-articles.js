export const articleCategories = {
  notifications: '告警与通知', accounts: '账号与权限', analysis: '数据与报表', diagrams: '图形组态', support: '客户服务',
}

export const BASE_ARTICLES = [
  {
    id: 'KA-alarm-state', category: 'notifications', type: 'fault', tags: ['告警', '确认', '恢复', '未恢复'],
    title: '告警已确认，为什么仍显示未恢复？',
    summary: '人工确认与设备恢复是两种状态，可到告警详情分别核对。',
    body: '在告警中心按站点、设备或等级查找记录，打开「处置详情」，分别查看确认状态与恢复时间。\n\n点击确认表示已有人员查看并处理这条记录。恢复时间由后续数据状态决定。仍未恢复的告警会继续保留在该筛选结果中。\n\n如状态与平台其他页面不一致，可在工单中提供演示站点、告警编号和看到的时间，便于复查。',
  },
  {
    id: 'KA-notifications', category: 'notifications', type: 'configuration', tags: ['通知', '声音', '弹窗', '邮件', '短信'],
    title: '没有收到告警通知时，如何检查平台设置？',
    summary: '先试弹、试听，再核对等级、恢复事件及站外渠道状态。',
    body: '打开告警中心的「通知设置」，检查角落弹窗和提示音是否启用，并确认订阅等级包含该条告警。使用「试弹」和「试听」验证当前浏览器的设置。\n\n本机弹窗和声音保存在当前浏览器。站外订阅需相应渠道已由主平台开通。原型中的邮件、短信和企业通讯渠道仅用于查看订阅状态，不实际外发。\n\n提交工单时写明未出现的是弹窗、声音还是站外通知，以及对应告警等级。',
  },
  {
    id: 'KA-access', category: 'accounts', type: 'access', tags: ['权限', '账号', '菜单', '权限组', '无权'],
    title: '子账号看不到菜单或无法操作时，在哪里检查权限？',
    summary: '客户管理员可核对子账号启用状态、权限组和单账号增减。',
    body: '请客户管理员进入「子账号」，选择对应账号并打开「编辑权限」。先检查账号是否启用，再查看它使用的权限组和「生效权限」。\n\n单账号可以随组、单独授予或单独禁用。部分模块的操作权限还需要同模块的查看权限。保存后让子账号刷新页面，确认所需功能是否已出现。\n\n联系服务方时可提供缺少的菜单或操作名称，无需提供真实用户名、密码或账号截图。',
  },
  {
    id: 'KA-gaps', category: 'analysis', type: 'data', tags: ['曲线', '断点', '趋势', '历史', '空白'],
    title: '历史曲线有断点或空白，怎样定位到对应时间？',
    summary: '核对测点、时间范围和图表空段，保留缺测信息。',
    body: '进入「历史趋势」，核对所选测点、单位和时间范围。先缩短到出现断点的区间，观察是否仍有可用的相邻采样。\n\n时间段没有有效采样时，曲线可留有空白。用趋势对比时，分别核对各测点的区间和数据状态。\n\n提交工单时注明演示测点、缺失区间、所选范围和平台显示的提示。',
  },
  {
    id: 'KA-export', category: 'analysis', type: 'access', tags: ['导出', '下载', '报表', '打印', '日期'],
    title: '如何检查报表与导出的日期范围？',
    summary: '导出前核对日期、回路和页面所用口径。',
    body: '打开「运行报表」或「用电日报」，先核对页面的统计日期或起止范围，再确认回路和数据单位。使用当前页面提供的导出或打印操作。\n\n若导出结果与屏幕显示不同，比较两处的筛选条件及页面提示。重新选择范围后再执行一次导出。\n\n如仍不一致，工单中可写明使用的页面、选择的范围和少量演示数据样例。',
  },
  {
    id: 'KA-diagrams', category: 'diagrams', type: 'configuration', tags: ['一次图', '图纸', '发布', '草稿', '组态'],
    title: '保存组态草稿后，运行图为什么还没有变化？',
    summary: '保存草稿用于继续编辑，发布后运行图才使用新版本。',
    body: '在「组态工作台」保存草稿后，使用预览检查图元、测点绑定和画面布局。\n\n确认预览正确，再使用页面的发布操作。若页面列出待处理项，先在编辑界面定位并处理，再重新发布。发布后到「一次接线图」查看版本和画面。\n\n提单时可注明草稿或发布版本及界面提示，不需要提交现场设备操作步骤。',
  },
  {
    id: 'KA-returns', category: 'support', type: 'other', tags: ['工单', '退回', '补充', '关闭', '回复'],
    title: '服务方回复后，如何补充信息或退回处理？',
    summary: '从工单详情查看时间线，问题解决后再确认关闭。',
    body: '打开「客户服务工单」，按状态筛选并进入对应单号。处理进度中可看到服务方回复和状态变化。\n\n工单尚未关闭时可以补充说明。状态为「待客户确认」时，问题已解决可确认关闭。若仍需处理，选择「退回处理」并简要说明原因。\n\n这些操作仅同步此浏览器的演示数据。',
  },
].map(article => ({ ...article, status: 'published' }))

export function articlesFor(state) {
  return Array.isArray(state.articles) ? state.articles : BASE_ARTICLES
}

export function publishedArticles(state) {
  return articlesFor(state).filter(article => article.status === 'published')
}

const normalized = text => String(text ?? '').normalize('NFKC').trim().toLocaleLowerCase('zh-CN')

export function matchingArticles(articles, query = '', category = '') {
  const words = normalized(query).split(/\s+/).filter(Boolean)
  return articles.filter(article => {
    const corpus = normalized([article.title, article.summary, article.body, ...(article.tags ?? []), articleCategories[article.category]].join(' '))
    return (!category || article.category === category) && words.every(word => corpus.includes(word))
  })
}

export function suggestedArticles(articles, subject, type) {
  const phrase = normalized(subject)
  if (!phrase && !type) return []
  return articles.map(article => {
    const title = normalized(article.title)
    const tags = article.tags ?? []
    let score = type && article.type === type ? 5 : 0
    if (phrase.length >= 2 && title.includes(phrase)) score += 12
    for (const tag of tags) if (phrase.includes(normalized(tag))) score += 3
    return { article, score }
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.article)
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const safeText = value => String(value ?? '').replace(/[&<>"']/g, key => escapes[key])

export function categoryOptions(selected = '', all = true) {
  return '<option value=""' + (all ? '' : ' disabled') + (!selected ? ' selected' : '') + '>' +
    (all ? '全部主题' : '选择主题') + '</option>' + Object.entries(articleCategories).map(([id, label]) =>
    '<option value="' + id + '"' + (id === selected ? ' selected' : '') + '>' + safeText(label) + '</option>').join('')
}

export function articleMarkup(article) {
  return '<div class="reference-article"><div class="reference-category">' + safeText(articleCategories[article.category] || '客户服务') +
    '</div><p class="reference-summary">' + safeText(article.summary) + '</p><div class="reference-text">' +
    safeText(article.body).split(/\n{2,}/).map(paragraph => '<p>' + paragraph + '</p>').join('') + '</div></div>'
}

export function articleResults(articles, { href } = {}) {
  if (!articles.length) return '<p class="empty quiet">没有找到相关文章。可换一个关键词，或继续提交工单。</p>'
  return '<ul class="reference-results">' + articles.map(article => '<li><div><small class="reference-category">' +
    safeText(articleCategories[article.category]) + '</small><h3>' +
    (href ? '<a href="' + safeText(href(article)) + '">' + safeText(article.title) + '</a>'
      : '<button type="button" class="reference-link" data-help-article="' + safeText(article.id) + '">' + safeText(article.title) + '</button>') +
    '</h3><p>' + safeText(article.summary) + '</p></div></li>').join('') + '</ul>'
}
