const API = '/api/notification-templates'
const titles = {
  controlSms: '操作验证码', alarmSms: '短信告警', recoverySms: '短信恢复',
  alarmEmail: '邮件告警', recoveryEmail: '邮件恢复',
}
const labels = { code:'验证码', minutes:'有效期', site:'站点', device:'设备', action:'动作', level:'等级', message:'告警内容', time:'时间' }
const keys = Object.keys(titles)
const fields = key => key === 'controlSms' ? ['site','device','action','code','minutes'] : ['site','device','level','message','time']
const differs = (a,b) => Object.keys(a).some(k => a[k] !== b[k])
const variable = /\{([A-Za-z]+)\}/g
const copy = object => structuredClone(object)
const stamp = t => new Date(t).toLocaleString('zh-CN',{hour12:false})
const version = state => state.revision ? 'V' + state.revision : '内置版本'
const fieldNames = {signature:'短信签名',templateId:'模板编号',subject:'邮件标题',body:'正文'}

export function compareTemplates(current, archived) {
  return keys.map(key => {
    const rows = Object.keys(fieldNames).filter(name => name in current[key]).map(name => ({
      name, current:current[key][name], archived:archived[key][name],
      changed:current[key][name] !== archived[key][name],
    }))
    const count = rows.filter(row => row.changed).length
    return {key,rows,count,restorable:key !== 'controlSms' && count > 0}
  })
}

export function validateMessage(key,item) {
  const control = key === 'controlSms'
  const mail = key.endsWith('Email')
  for (const [name,text] of Object.entries(item)) {
    if (text !== text.trim()) return '请去掉首尾空格或换行'
    if (/[\p{C}\p{Z}]/u.test((mail && name === 'body' ? text.replaceAll('\n','') : text).replaceAll(' ',''))) return '包含不支持的控制字符'
    const count = Array.from(text).length
    if (name === 'signature') {
      if (count > 30 || /[{}【】\[\]]/.test(text)) return '短信签名最长 30 字，请勿包含括号'
    } else if (name === 'templateId') {
      if (!/^[a-zA-Z0-9._-]{0,64}$/.test(text)) return '模板编号仅支持字母、数字、点、短横线和下划线，最长 64 位'
    } else {
      if (!text) return name === 'subject' ? '请填写邮件标题' : '请填写正文'
      const limit = name === 'subject' ? 100 : mail ? 2000 : 300
      if (count > limit) return '内容不能超过 ' + limit + ' 字'
      if (/[{}]/.test(text.replace(variable,''))) return '请核对变量格式'
      const unknown = Array.from(text.matchAll(variable)).find(m => !fields(key).includes(m[1]))
      if (unknown) return '未知变量 ' + unknown[0]
    }
  }
  if (control && (!item.body.includes('{code}') || !item.body.includes('{minutes}'))) return '正文需包含 {code} 和 {minutes}'
  if (!control && !item.body.includes('{message}')) return '正文需包含 {message}'
  return ''
}

export function mountNotificationTemplates(root,{showDialog, announce, icon}) {
  const life = new AbortController()
  let state, draft, busy = false, selected = 'controlSms'
  const query = s => root.querySelector(s)
  const changed = reference => keys.filter(k => differs(reference[k],draft[k]))
  const firstError = () => keys.find(k => validateMessage(k,draft[k]))
  const dirty = () => state && changed(state.templates).length > 0
  const pending = () => state.version > 0 && (!state.revision || changed(state.published).length)
  const example = {site:'园区配电站',device:'空调回路',action:'分闸',code:'••••••',minutes:'5',
    level:'严重',message:'A 相电流越限',time:stamp(Date.now())}
  const renderText = text => text.replace(variable,(token,k) => fields(selected).includes(k) ? example[k] : token)
  root.innerHTML = '<section class="nt"><header class="page-heading"><div><h1>通知模板</h1>' +
    '<p data-nt-version>正在读取模板…</p></div><div class="nt-actions">' +
    '<span role="status" data-nt-state></span><button class="button subtle" data-nt-history disabled>'+icon('clock',14)+'发布历史</button>' +
    '<button class="button subtle" data-nt-back hidden>'+icon('back',14)+'返回编辑</button>' +
    '<button class="button subtle" data-nt-reload>'+icon('refresh',14)+'重新载入</button>' +
    '<button class="button" data-nt-save disabled>保存草稿</button><button class="button primary" data-nt-publish disabled>发布版本</button>' +
    '</div></header><p data-nt-error role="alert" hidden></p><div class="nt-layout" hidden>' +
    '<div class="panel nt-nav" role="group" aria-label="消息类型">' +
    keys.map((key,i) => ((i===0||i===1||i===3) ? '<h2>'+({0:'身份验证',1:'短信通知',3:'邮件通知'})[i]+'</h2>' : '') +
      '<button data-nt-key="'+key+'">'+titles[key]+'<small></small></button>').join('') +
    '</div><section class="panel nt-main"><header class="panel-head"><h2 data-nt-title></h2>' +
    '<button class="button subtle small" data-nt-reset>恢复内置内容</button></header>' +
    '<fieldset class="nt-fields"><div class="nt-pair"><label>短信签名<input data-nt-field="signature" placeholder="选填，不含括号"></label>' +
    '<label>供应商模板编号<input data-nt-field="templateId" placeholder="选填"></label></div>' +
    '<label data-nt-subject>邮件标题<input data-nt-field="subject"></label>' +
    '<label><span>正文 <small data-nt-count></small></span><textarea data-nt-field="body" rows="8"></textarea></label>' +
    '<div class="nt-vars" aria-label="插入变量"></div><p data-nt-issue role="alert"></p></fieldset></section>' +
    '<section class="panel nt-preview"><header class="panel-head"><h2>消息预览</h2><small>仅预览</small></header>' +
    '<div class="nt-paper"><strong data-nt-heading></strong><p data-nt-body></p></div>' +
    '<div class="nt-current"><h3>当前发布内容</h3><p data-nt-reference></p><small data-nt-id></small></div></section>' +
    '</div><div class="nt-history" hidden>' +
    '<section class="panel nt-timeline"><header class="panel-head"><h2>发布历史</h2><small data-nt-range></small></header>' +
    '<div class="nt-versions" role="group" aria-label="发布版本"></div>' +
    '<div class="nt-pager"><button class="button subtle small" data-nt-newer>较新版本</button>' +
    '<button class="button subtle small" data-nt-older>更早版本</button></div></section>' +
    '<section class="panel nt-comparison"><header class="panel-head"><div><h2 data-nt-compare></h2><p data-nt-total></p></div>' +
    '<div class="nt-tools"><label><input type="checkbox" data-nt-only>仅看差异</label>' +
    '<button class="button primary" data-nt-restore disabled>恢复到草稿</button></div></header>' +
    '<div class="nt-groups"></div></section></div></section>'
  const controls = Array.from(root.querySelectorAll('[data-nt-field]'))
  const editButtons = Array.from(root.querySelectorAll('[data-nt-key]'))
  const input = name => controls.find(e => e.dataset.ntField === name)
  let focused = input('body')
  const history = query('.nt-history')
  const restore = query('[data-nt-restore]')
  const onlyChanges = query('[data-nt-only]')
  let cursors = [], snapshot
  const checked = () => Array.from(history.querySelectorAll('[data-nt-pick]:checked'), el => el.dataset.ntPick)

  function changeView(comparing) {
    history.hidden = !comparing
    query('.nt-layout').hidden = comparing
    query('[data-nt-back]').hidden = !comparing
    for (const button of ['history','save','publish']) query('[data-nt-'+button+']').hidden = comparing
    if (!comparing) {
      snapshot = undefined
      query('.nt-versions').replaceChildren()
      query('.nt-groups').replaceChildren()
    }
  }

  function updateSelection() {
    const count = checked().length
    restore.textContent = count ? '恢复到草稿（'+count+'）' : '恢复到草稿'
    restore.disabled = busy || dirty() || !count
    history.classList.toggle('nt-changes-only', onlyChanges.checked)
  }

  function compare(item) {
    if (snapshot === item) return
    snapshot = item
    const groups = compareTemplates(state.templates,item.templates)
    const count = groups.reduce((sum,group) => sum + group.count,0)
    query('[data-nt-compare]').textContent = '草稿对比 · '+version(item)
    query('[data-nt-total]').textContent = (count ? count+' 个字段不同' : '内容一致') +
      (dirty() ? ' · 请先返回编辑，保存未提交的修改' : '')
    onlyChanges.checked = count > 0
    onlyChanges.disabled = !count
    for (const el of history.querySelectorAll('[data-nt-revision]')) {
      el.setAttribute('aria-pressed',String(Number(el.dataset.ntRevision) === item.revision))
    }
    const sections = query('.nt-groups')
    sections.replaceChildren()
    for (const group of groups) {
      const card = document.createElement('section')
      card.className = 'nt-diff'+(group.count ? '' : ' nt-unchanged')
      const pick = item.revision && group.restorable ? '<input type="checkbox" data-nt-pick="'+group.key+'" '+(dirty()?'disabled':'')+'>' : ''
      card.innerHTML = '<header><label>'+pick+titles[group.key]+'</label><small>'+
        (group.key==='controlSms' ? icon('lock',13)+'仅查看' : group.count ? group.count+' 处差异' : '一致')+'</small></header>'
      for (const row of group.rows) {
        const line = document.createElement('div')
        line.className = 'nt-diff-row'+(row.changed ? '' : ' nt-unchanged')
        line.innerHTML = '<span>'+fieldNames[row.name]+'</span><div><small>当前草稿</small><p></p></div>' +
          '<div><small>'+version(item)+(item.revision ? ' 发布内容' : '')+'</small><p></p></div>'
        const [current, prior] = line.querySelectorAll('p')
        current.textContent = row.current || '未填写'
        prior.textContent = row.archived || '未填写'
        card.append(line)
      }
      sections.append(card)
    }
    updateSelection()
    if (history.getBoundingClientRect().top < 0) history.scrollIntoView({block:'start'})
  }

  function showHistory({items,nextBefore}, page) {
    if (!items.length && state.revision) throw new Error('未找到发布版本')
    cursors = page
    changeView(true)
    const list = query('.nt-versions')
    list.replaceChildren()
    const newer = query('[data-nt-newer]'), older = query('[data-nt-older]')
    newer.disabled = page.length === 1
    older.disabled = !nextBefore
    newer.onclick = () => loadHistory(cursors.slice(0,-1))
    older.onclick = () => loadHistory([...cursors,nextBefore])
    restore.hidden = !items.length
    query('.nt-pager').hidden = !items.length
    if (!items.length) {
      query('[data-nt-range]').textContent = '暂无发布记录'
      const baseline = document.createElement('button')
      baseline.type = 'button'
      baseline.disabled = true
      baseline.setAttribute('aria-pressed','true')
      baseline.innerHTML = '<strong>内置版本</strong><span>当前使用</span><small>系统默认模板</small>'
      list.append(baseline)
      compare({revision:0,templates:state.defaults})
      return
    }
    const range = items.length === 1 ? '' : ' – '+version(items.at(-1))
    query('[data-nt-range]').textContent = version(items[0])+range
    for (const item of items) {
      const el = document.createElement('button')
      el.dataset.ntRevision = item.revision
      el.innerHTML = '<strong>'+version(item)+'</strong>'+(item.revision === state.revision ? '<span>当前发布</span>' : '') +
        '<small>'+stamp(item.publishedAt)+'</small>'
      el.onclick = () => compare(item)
      list.append(el)
    }
    compare(items.find(item => keys.some(key => differs(state.templates[key],item.templates[key]))) || items[0])
  }
  function loadHistory(page) {
    return request('/history',{version:state.version,before:page.at(-1)},page)
  }
  query('[data-nt-history]').onclick = () => loadHistory([0])
  query('[data-nt-back]').onclick = () => {
    changeView(false)
    query('[data-nt-history]').focus()
  }
  history.onchange = updateSelection
  restore.onclick = () => {
    const selectedKeys = checked()
    const body = {version:state.version,revision:snapshot.revision,keys:selectedKeys}
    showDialog({title:'恢复到草稿',subtitle:version(snapshot)+' → 当前草稿',
      content:'<p>'+selectedKeys.map(k=>titles[k]).join('、')+'</p><p>仅覆盖所选模板，'+version(state)+' 继续生效。</p>',
      confirm:'确认恢复',action:()=>request('/restore',body)})
  }

  function refresh() {
    if (!state) return
    const current = draft[selected]
    const invalid = firstError()
    const problem = validateMessage(selected,current)
    query('[data-nt-count]').textContent = Array.from(current.body).length + ' / ' + (selected.endsWith('Sms') ? 300 : 2000)
    query('[data-nt-heading]').textContent = renderText(current.subject || (current.signature ? '【'+current.signature+'】' : '短信'))
    query('[data-nt-body]').textContent = renderText(current.body)
    query('[data-nt-issue]').textContent = problem || (invalid ? titles[invalid]+'需修正' : '')
    query('[data-nt-state]').textContent = dirty() ? '未保存' : pending() ? '草稿待发布' : state.revision ? '已发布' : '使用内置版本'
    query('[data-nt-history]').disabled = busy
    query('[data-nt-back]').disabled = busy
    if (!history.hidden) updateSelection()
    query('[data-nt-save]').disabled = busy || !!invalid || (!dirty() && state.version > 0)
    query('[data-nt-publish]').disabled = busy || !!invalid || dirty() || !pending()
    query('[data-nt-reset]').disabled = busy || !differs(current,state.defaults[selected])
    editButtons.forEach(button=>{
      const k=button.dataset.ntKey
      button.setAttribute('aria-pressed',String(k===selected))
      button.querySelector('small').textContent = validateMessage(k,draft[k]) ? '待修正' :
        differs(draft[k],state.templates[k]) ? '未保存' : differs(draft[k],state.published[k]) ? '草稿' : ''
    })
  }
  function display() {
    const current=draft[selected], published=state.published[selected]
    const sms=selected.endsWith('Sms')
    query('[data-nt-title]').textContent=titles[selected]
    query('[data-nt-subject]').hidden=sms
    query('.nt-pair').hidden=!sms
    query('[data-nt-reference]').textContent=[published.subject,published.signature&&'【'+published.signature+'】',published.body].filter(Boolean).join('\n')
    query('[data-nt-id]').textContent=published.templateId ? '模板编号　'+published.templateId : ''
    controls.forEach(el=>{el.value=current[el.dataset.ntField] || ''})
    focused=input('body')
    const list=query('.nt-vars')
    list.replaceChildren()
    for (const key of fields(selected)) {
      const insert=document.createElement('button')
      insert.textContent=labels[key]+' {'+key+'}'
      insert.type='button'
      insert.onclick=()=>{
        const token='{'+key+'}'
        focused.setRangeText(token,focused.selectionStart,focused.selectionEnd,'end')
        focused.focus()
        focused.dispatchEvent(new Event('input'))
      }
      list.append(insert)
    }
    refresh()
  }
  async function request(action='',body,page) {
    if (busy || life.signal.aborted) return
    busy=true
    history.inert=true
    const error=query('[data-nt-error]')
    error.hidden=true
    query('[data-nt-reload]').disabled=true
    query('fieldset').disabled=true
    refresh()
    try {
      const response=await fetch(API+action,{
        cache:'no-store',mode:'same-origin',redirect:'error',signal:AbortSignal.any([life.signal,AbortSignal.timeout(8000)]),
        ...(body ? {method:'POST',headers:{'Content-Type':'application/json','X-Template-Editor':'1'},body:JSON.stringify(body)} : {})
      })
      const result=await response.json()
      if (life.signal.aborted) return
      if (!response.ok) {
        error.textContent=result.error || '模板操作失败，请重新载入'
        error.hidden=false
        return
      }
      if (action==='/history') return showHistory(result,page)
      if (action==='/restore') selected=body.keys[0]
      state=result
      draft=copy(state.templates)
      query('[data-nt-version]').textContent=version(state)+(state.publishedAt ? '　发布于 '+stamp(state.publishedAt) : '')+
        (state.updatedAt && pending() ? '　草稿保存于 '+stamp(state.updatedAt) : '')
      changeView(false)
      display()
      if (action==='/restore') {
        query('.page-heading').scrollIntoView({block:'nearest'})
        announce('已从 V'+body.revision+' 恢复 '+body.keys.length+' 项到草稿')
      } else if(action) announce(action==='/publish' ? version(state)+' 已发布' : '草稿已保存')
    } catch {
      error.textContent='模板服务暂不可用，请重新载入并核对版本'
      error.hidden=false
    } finally {
      if(!life.signal.aborted){
        busy=false
        history.inert=false
        query('[data-nt-reload]').disabled=false
        query('fieldset').disabled=false
        if (!error.hidden) query('.page-heading').scrollIntoView({block:'nearest'})
        if (!state) query('[data-nt-version]').textContent='未载入'
        refresh()
      }
    }
  }
  controls.forEach(el=>{
    const field=el.dataset.ntField
    if (['subject','body'].includes(field)) el.onfocus=()=>{focused=el}
    el.oninput=()=>{draft[selected][field]=el.value; refresh()}
  })
  editButtons.forEach(el=>{el.onclick=()=>{selected=el.dataset.ntKey; display()}})
  query('[data-nt-reload]').onclick=()=> dirty() ? showDialog({title:'重新载入模板',content:'<p>将丢弃未保存的修改。</p>',
    confirm:'重新载入',action:()=>request()}) : request()
  query('[data-nt-reset]').onclick=()=>showDialog({title:'恢复内置内容',subtitle:titles[selected],
    content:'<p>仅替换当前编辑内容，保存并发布后生效。</p>', confirm:'恢复', action:()=>{draft[selected]=copy(state.defaults[selected]);display()}})
  query('[data-nt-save]').onclick=()=>request('/draft',{version:state.version,templates:draft})
  query('[data-nt-publish]').onclick=()=>{
    const affected=state.revision ? changed(state.published) : keys
    showDialog({title:'发布通知模板',subtitle:version(state)+' → V'+(state.revision+1),
      content:'<p>'+affected.map(k=>titles[k]).join('、')+'</p><p>项目可同步此版本。发布本身不发送消息。</p>',
      confirm:'确认发布',action:()=>request('/publish',{version:state.version})})
  }
  const warn=e=>{if(dirty()){e.preventDefault(); e.returnValue=''}}
  window.addEventListener('beforeunload',warn,{signal:life.signal})
  request()
  return ()=>life.abort()
}
