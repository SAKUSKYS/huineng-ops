import { getCustomerTickets, readState, subscribeProviderState } from './state.js'
import { articleMarkup, articleResults, categoryOptions, matchingArticles, publishedArticles, safeText as e } from './reference-articles.js'

const params = new URLSearchParams(location.search)
const mount = document.querySelector('#help')
const id = params.get('article') || ''
const customerId = params.get('customer') || ''
const readOnly = params.get('readonly') === '1'
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
let query = params.get('q') || ''
let category = params.get('category') || ''

document.documentElement.dataset.ticketTheme = theme

function link(path, values) {
  const args = { ...(customerId ? { customer: customerId } : {}), theme, ...(readOnly ? { readonly: '1' } : {}), ...values }
  return path + '?' + new URLSearchParams(args)
}

function catalog() {
  const items = matchingArticles(publishedArticles(readState()), query, category)
  const region = mount.querySelector('#reference-customer-results')
  if (!region) return
  region.innerHTML = articleResults(items, { href: item => link('help.html', { article: item.id, q: query, category }) })
  history.replaceState(null, '', link('help.html', { q: query, category }))
}

function render() {
  const customer = getCustomerTickets(customerId).customer
  const article = id ? publishedArticles(readState()).find(item => item.id === id) : undefined
  const controls = '<div class="reference-controls">'
    + (id ? '<a class="button ticket-nav-button" href="' + e(link('help.html', { q: query, category })) + '">返回自助帮助</a>' : '')
    + (customer ? '<a class="button ticket-nav-button" href="' + e(link('tickets.html', {})) + '">查看我的工单</a>' : '') + '</div>'
  mount.innerHTML = '<header class="service-heading"><div><h1>' + e(article?.title || '自助帮助')
    + '</h1><p class="service-subtitle">汇能智能客户服务</p></div>' + controls + '</header>'
    + (id ? '<section class="panel panel-body">' + (article ? articleMarkup(article) : '<p class="quiet">此文章当前无法查看，请返回自助帮助查找相关内容。</p>')
      + (customer && !readOnly ? '<div class="reference-controls reference-article-actions"><a class="button primary ticket-nav-button" href="'
        + e(link('tickets.html', { new: '1', ...(article ? { type: article.type } : {}) })) + '">仍需帮助，提交工单</a></div>' : '') + '</section>'
      : '<section class="panel reference-help"><div class="reference-filters">'
        + '<label class="reference-field">搜索文章<input id="help-search" type="search" maxlength="100" placeholder="输入关键词" value="' + e(query) + '"></label>'
        + '<label class="reference-field">主题<select id="help-filter" aria-label="主题">' + categoryOptions(category) + '</select></label>'
        + '</div><div id="reference-customer-results"></div>'
        + (customer && !readOnly ? '<footer class="controls panel-body"><a class="button primary ticket-nav-button" href="' + e(link('tickets.html', { new: '1' }))
          + '">仍需帮助，提交工单</a></footer>' : '') + '</section>')
  if (!id) catalog()
}

mount.addEventListener('input', event => {
  if (event.target.id !== 'help-search') return
  query = event.target.value
  catalog()
})
mount.addEventListener('change', event => {
  if (event.target.id !== 'help-filter') return
  category = event.target.value
  catalog()
})
subscribeProviderState(() => id ? render() : catalog())
render()
