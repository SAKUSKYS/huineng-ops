import { ticketTypes } from './state.js'
import { articleCategories, articleMarkup, articlesFor, categoryOptions, matchingArticles, safeText as e } from './reference-articles.js'

const names = { draft: '草稿', published: '已发布', withdrawn: '已下架' }
const href = values => '#/knowledge' + (Object.keys(values).length ? '?' + new URLSearchParams(values) : '')
const field = (label, name, value, max) => '<label class="reference-field">' + label + '<input type="text" name="' + name +
  '" value="' + e(value) + '" maxlength="' + max + '" required autocomplete="off"></label>'
const action = (id, label, attributes = '') => '<button type="button" class="button subtle" data-reference-action="' + id + '"' +
  attributes + '>' + label + '</button>'

function editMarkup(article, mode, revision) {
  const draft = article?.draft ?? article ?? { category: '', type: '', title: '', summary: '', body: '', tags: [] }
  return '<form class="panel reference-editor" id="reference-editor" data-revision="' + revision + '" data-article="' + e(article?.id) + '">'
    + '<header class="panel-head"><div><h2>' + (mode === 'new' ? '新建知识文章' : '编辑知识文章') + '</h2></div></header><div class="reference-form">'
    + field('标题', 'title', draft.title, 80) + '<div class="reference-form-row"><label class="reference-field">主题<select name="category" required>'
    + categoryOptions(draft.category, false) + '</select></label><label class="reference-field">关联工单分类<select name="type" required>'
    + '<option value="" disabled' + (!draft.type ? ' selected' : '') + '>选择分类</option>'
    + Object.entries(ticketTypes).map(([id, value]) => '<option value="' + id + '"' + (id === draft.type ? ' selected' : '') + '>' + e(value) + '</option>').join('')
    + '</select></label></div>' + field('摘要', 'summary', draft.summary, 140)
    + '<label class="reference-field">匹配关键词（可选）<input type="text" name="tags" maxlength="120" value="' + e(draft.tags.join('、'))
    + '" placeholder="用顿号分隔关键词"></label>'
    + '<label class="reference-field">正文<textarea name="body" maxlength="4000" rows="7" required>' + e(draft.body) + '</textarea>'
    + '<small>使用纯文本，段落之间留一个空行。</small></label>'
    + (article?.status === 'published' ? '<p class="reference-category">保存修订草稿后，客户仍可阅读当前发布版本。</p>' : '')
    + '<p data-reference-error class="reference-error" role="alert" hidden></p></div><footer class="form-foot">'
    + '<a class="button subtle" href="#/knowledge">返回列表</a><button type="submit" name="intent" value="preview" class="button subtle">预览</button>'
    + '<button type="submit" name="intent" value="draft" class="button">' + (article?.status === 'published' ? '保存修订草稿' : '保存草稿') + '</button>'
    + '<button type="submit" name="intent" value="publish" class="button primary">预览并发布</button></footer></form>'
}

function validate(form) {
  const data = new FormData(form)
  const fieldText = (name, label, maximum) => {
    const value = String(data.get(name) ?? '').trim()
    if (!value || value.length > maximum || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
      throw new Error(label + '须为 1 至 ' + maximum + ' 个可显示字符。')
    }
    return value
  }
  const category = data.get('category')
  const type = data.get('type')
  if (!Object.hasOwn(articleCategories, category) || !Object.hasOwn(ticketTypes, type)) throw new Error('请选择主题和工单分类。')
  return {
    title: fieldText('title', '标题', 80), summary: fieldText('summary', '摘要', 140), body: fieldText('body', '正文', 4000), category, type,
    tags: [...new Set(String(data.get('tags') || '').split(/[,，、\n]/).map(value => value.trim()).filter(Boolean))].slice(0, 12),
  }
}

function stateFilter(status) {
  return '<option value="">全部状态</option>' + Object.entries(names).map(([id, label]) =>
    '<option value="' + id + '"' + (status === id ? ' selected' : '') + '>' + label + '</option>').join('')
}

function catalog(articles, params, revision) {
  const category = params.get('category') || ''
  const status = params.get('status') || ''
  const query = params.get('q') || ''
  const items = matchingArticles(articles, query, category).filter(article => !status || article.status === status)
  return '<section class="panel"><form class="filterbar reference-filters" id="reference-filters"><label class="reference-field">搜索'
    + '<input name="q" type="search" maxlength="100" placeholder="标题或关键词" value="' + e(query) + '"></label>'
    + '<label class="reference-field">主题<select name="category">' + categoryOptions(category) + '</select></label>'
    + '<label class="reference-field">状态<select name="status">' + stateFilter(status) + '</select></label>'
    + '<button type="submit" class="button subtle">筛选</button></form>'
    + (items.length ? '<div class="table-scroll" tabindex="0" role="region" aria-label="知识库文章"><table><thead><tr>'
    + '<th scope="col">文章</th><th scope="col">主题</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead><tbody>'
    + items.map(article => {
      const attributes = ' data-article="' + e(article.id) + '" data-revision="' + revision + '"'
      return '<tr><td class="reference-table-title"><strong>' + e(article.title) + '</strong><small class="table-sub">' + e(article.summary) + '</small></td>'
        + '<td>' + e(articleCategories[article.category]) + '</td><td>' + names[article.status] +
        (article.draft ? '<small class="table-sub">待发布修订</small>' : '') + '</td><td><div class="reference-actions">'
        + '<a class="button subtle" href="' + e(href({ article: article.id })) + '">编辑</a>'
        + action('preview', '预览', attributes)
        + (article.status === 'published' ? action('withdraw', '下架', attributes) : '')
        + '</div></td></tr>'
    }).join('') + '</tbody></table></div>'
    : '<div class="reference-empty">没有符合筛选条件的文章。</div>') + '</section>'
}

function checkDuplicate(articles, content, id) {
  const lower = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('zh-CN')
  if (articles.some(article => article.id !== id &&
      [article.title, article.draft?.title].some(title => lower(title) === lower(content.title)))) {
    throw new Error('已有同名的知识文章。')
  }
}

export function createKnowledgeBase({ getState, commit, go, notice, openDialog }) {
  const bound = new WeakSet()

  function render(params) {
    const state = getState()
    const articles = articlesFor(state)
    const id = params.get('article')
    const article = articles.find(item => item.id === id)
    const adding = id === 'new'
    return '<header class="page-heading"><div><h1>知识库</h1><p>维护客户自助帮助与工单推荐文章。</p></div>'
      + (id ? '' : '<a class="button primary" href="#/knowledge?article=new">新建文章</a>') + '</header>'
      + (adding || article ? editMarkup(article, adding ? 'new' : 'edit', state.revision) : catalog(articles, params, state.revision))
  }

  async function save(content, id, revision, publishing) {
    await commit(revision, state => {
      if (!Array.isArray(state.articles)) state.articles = structuredClone(articlesFor(state))
      checkDuplicate(state.articles, content, id)
      const article = state.articles.find(item => item.id === id)
      if (id && !article) throw new Error('此文章已变更，请重新打开。')
      if (!article) {
        state.articles.unshift({ id: 'KA-' + crypto.randomUUID(), ...content, status: publishing ? 'published' : 'draft' })
      } else if (!publishing && article.status === 'published') {
        article.draft = content
      } else {
        Object.assign(article, content, { status: publishing ? 'published' : 'draft' })
        delete article.draft
      }
    })
    go('knowledge')
    notice(publishing ? '文章已发布。' : '草稿已保存。')
  }

  async function submit(form, intent) {
    if (form.dataset.saving === 'true') return
    const error = form.querySelector('[data-reference-error]')
    error.hidden = true
    form.dataset.saving = 'true'
    try {
      const content = validate(form)
      const id = form.dataset.article
      const revision = Number(form.dataset.revision)
      if (revision !== getState().revision) throw new Error('本机记录已更新，请先载入最新内容。')
      if (intent !== 'preview') checkDuplicate(articlesFor(getState()), content, id)
      if (intent === 'preview' || intent === 'publish') {
        const publishing = intent === 'publish'
        openDialog({
          title: publishing ? '确认发布知识文章' : '文章预览', subtitle: content.title,
          content: articleMarkup(content), ...(publishing ? {
            confirm: '确认发布', action: () => save(content, id, revision, true),
          } : {}),
        })
      } else await save(content, id, revision, false)
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : '暂时无法保存。'
      error.hidden = false
    } finally {
      delete form.dataset.saving
    }
  }

  function bind(root) {
    if (bound.has(root)) return
    bound.add(root)
    root.addEventListener('input', event => {
      if (event.target.form?.id === 'reference-editor') event.target.form.dataset.dirty = 'true'
    })
    root.addEventListener('submit', event => {
      const form = event.target
      if (form.id === 'reference-editor') {
        event.preventDefault()
        event.stopPropagation()
        void submit(form, event.submitter?.value || 'draft')
      } else if (form.id === 'reference-filters') {
        event.preventDefault()
        event.stopPropagation()
        const values = Object.fromEntries(new FormData(form))
        go('knowledge', values)
      }
    })
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-reference-action]')
      if (!button) return
      const article = articlesFor(getState()).find(item => item.id === button.dataset.article)
      if (!article) return
      if (button.dataset.referenceAction === 'preview') {
        const content = article.draft ?? article
        openDialog({ title: '文章预览', subtitle: content.title, content: articleMarkup(content) })
      } else if (button.dataset.referenceAction === 'withdraw') {
        openDialog({
          title: '确认下架文章', subtitle: article.title, content: '<p>下架后，客户搜索和提单建议会移除此文章。</p>',
          confirm: '确认下架', action: async () => {
            await commit(Number(button.dataset.revision), state => {
              if (!Array.isArray(state.articles)) state.articles = structuredClone(articlesFor(state))
              state.articles.find(item => item.id === article.id).status = 'withdrawn'
            })
            notice('文章已下架。')
          },
        })
      }
    })
  }

  return { render, bind }
}
