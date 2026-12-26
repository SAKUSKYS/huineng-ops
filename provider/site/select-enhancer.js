const CONTROL = 'select:not([multiple]):not([data-native-select])'
const OWN_UI = '[data-search-select-ui]'
const states = new WeakMap()
let nextId = 0

function fold(text) {
  return text.normalize('NFKC').toLocaleLowerCase().trim()
}

function create(tag, className, parent) {
  const element = document.createElement(tag)
  element.className = className
  if (parent) parent.append(element)
  return element
}

function eligible(select) {
  return select.matches(CONTROL) && select.size <= 1
}

function controlName(select) {
  const references = select.getAttribute('aria-labelledby')?.trim()
  if (references) return { references }
  const direct = select.getAttribute('aria-label')?.trim()
  if (direct) return { name: direct }
  const labels = Array.from(select.labels ?? [], label => labelText(label).trim()).filter(Boolean)
  return { name: labels.join(' ') || select.title || '选择选项' }
}

function labelText(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent
  if (node.nodeType !== Node.ELEMENT_NODE || node.matches('select, button, svg')) return ''
  return Array.from(node.childNodes, labelText).join(' ')
}

function readOptions(select) {
  return Array.from(select.options).flatMap((option, index) => {
    const group = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement : null
    if (option.hidden || group?.hidden) return []
    return [{
      index, group, groupLabel: group?.label ?? '', label: option.label || option.text,
      search: fold([option.label || option.text, option.value, group?.label ?? '', option.dataset.selectSearch ?? ''].join(' ')),
      disabled: option.disabled || !!group?.disabled,
    }]
  })
}

function watchSelection(select, notify) {
  const watched = ['selectedIndex', 'value'].filter(key => !Object.hasOwn(select, key))
  for (const key of watched) {
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, key)
    Object.defineProperty(select, key, {
      configurable: true,
      get() { return get.call(this) },
      set(value) { set.call(this, value); notify() },
    })
  }
  return () => watched.forEach(key => delete select[key])
}

/** Enhance native single-choice controls in place. The original control remains the form field. */
export function installSelectEnhancer(root = document) {
  const controls = new Map()
  const cleanup = new AbortController()
  let opened
  let frame = 0

  function schedule() {
    if (!frame && !cleanup.signal.aborted) frame = requestAnimationFrame(refresh)
  }

  function close(restoreFocus = false) {
    if (!opened) return
    const { owner, panel } = opened
    opened = undefined
    owner.trigger.setAttribute('aria-expanded', 'false')
    owner.trigger.removeAttribute('aria-controls')
    if (panel.hasAttribute('popover') && panel.matches(':popover-open')) panel.hidePopover()
    panel.remove()
    if (restoreFocus && owner.trigger.isConnected && !owner.trigger.disabled) owner.trigger.focus({ preventScroll: true })
  }

  function position() {
    if (!opened) return
    const { trigger } = opened.owner
    const { panel } = opened
    const rect = trigger.getBoundingClientRect()
    const viewport = window.visualViewport
    const viewportLeft = viewport?.offsetLeft ?? 0
    const viewportTop = viewport?.offsetTop ?? 0
    const width = viewport?.width ?? document.documentElement.clientWidth
    const height = viewport?.height ?? document.documentElement.clientHeight
    const panelWidth = Math.min(Math.max(rect.width, 216), width - 16)
    const left = Math.max(viewportLeft + 8, Math.min(rect.left, viewportLeft + width - panelWidth - 8))
    const below = viewportTop + height - rect.bottom - 12
    const above = rect.top - viewportTop - 12
    if (!rect.width || rect.bottom < viewportTop + 8 || rect.top > viewportTop + height - 8) { close(); return }
    const upward = below < 224 && above > below
    panel.style.left = left + 'px'
    panel.style.width = panelWidth + 'px'
    panel.style.maxHeight = Math.max(0, Math.min(344, upward ? above : below)) + 'px'
    panel.style.top = upward ? 'auto' : (rect.bottom + 4) + 'px'
    panel.style.bottom = upward ? (document.documentElement.clientHeight - rect.top + 4) + 'px' : 'auto'
  }

  function highlight(index, reveal = false) {
    if (!opened) return
    const { rows, search } = opened
    rows.get(opened.activeIndex)?.removeAttribute('data-active')
    opened.activeIndex = index
    const row = rows.get(index)
    if (!row) { search.removeAttribute('aria-activedescendant'); return }
    row.setAttribute('data-active', '')
    search.setAttribute('aria-activedescendant', row.id)
    if (reveal) {
      const list = opened.list
      const option = row.getBoundingClientRect()
      const view = list.getBoundingClientRect()
      if (option.top < view.top) list.scrollTop -= view.top - option.top
      if (option.bottom > view.bottom) list.scrollTop += option.bottom - view.bottom
    }
  }

  function renderOptions({ reset = false, reveal = false } = {}) {
    if (!opened) return
    const { list, owner, search, clear, message, rows } = opened
    const query = fold(search.value)
    const selectedIndex = owner.select.selectedIndex
    const options = readOptions(owner.select)
    const signature = JSON.stringify([query, selectedIndex, options.map(({ index, label, search, groupLabel, disabled }) =>
      [index, label, search, groupLabel, disabled])])
    if (signature === opened.signature && !reset) return
    opened.signature = signature
    const matches = options.filter(option => option.search.includes(query))
    opened.enabled = matches.filter(option => !option.disabled).map(option => option.index)
    rows.clear()
    const fragment = document.createDocumentFragment()
    let currentGroup
    let container = fragment

    for (const option of matches) {
      if (option.group !== currentGroup) {
        currentGroup = option.group
        container = fragment
        if (currentGroup) {
          container = create('div', 'select-enhancer-group', fragment)
          container.setAttribute('role', 'group')
          container.setAttribute('aria-label', option.groupLabel)
          const heading = create('div', 'select-enhancer-group-heading', container)
          heading.setAttribute('aria-hidden', 'true')
          heading.textContent = option.groupLabel
        }
      }
      const row = create('div', 'select-enhancer-option', container)
      row.id = list.id + '-' + option.index
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(selectedIndex === option.index))
      if (option.disabled) row.setAttribute('aria-disabled', 'true')
      row.dataset.optionIndex = String(option.index)
      const label = create('span', 'select-enhancer-option-label', row)
      label.textContent = option.label
      rows.set(option.index, row)
    }
    list.replaceChildren(fragment)
    clear.hidden = !search.value
    message.hidden = matches.length > 0
    message.textContent = query ? '未找到匹配选项' : '暂无选项'
    const enabled = opened.enabled
    const active = reset ? -1 : opened.activeIndex
    highlight(enabled.includes(active) ? active : !query && enabled.includes(selectedIndex) ? selectedIndex : enabled[0], reveal)
  }

  function choose(index) {
    if (!opened || !opened.enabled.includes(index)) return
    const { select } = opened.owner
    const previous = select.selectedIndex
    select.selectedIndex = index
    close(true)
    if (select.selectedIndex !== previous) {
      select.dispatchEvent(new Event('input', { bubbles: true }))
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    controls.get(select)?.sync()
  }

  function open(owner, direction = 0) {
    if (owner.trigger.disabled) return
    if (opened?.owner === owner) { close(true); return }
    close()
    const dialog = owner.select.closest('dialog')
    const panel = create('div', 'select-enhancer-panel')
    panel.dataset.searchSelectUi = ''
    panel.dataset.searchSelectPanel = ''
    const supportsPopover = typeof panel.showPopover === 'function'
    if (supportsPopover) panel.setAttribute('popover', 'manual')
    const searchRow = create('div', 'select-enhancer-search', panel)
    const search = create('input', 'select-enhancer-input', searchRow)
    search.type = 'search'
    search.setAttribute('role', 'searchbox')
    const searchLabel = owner.select.dataset.selectSearchLabel || '搜索选项'
    search.setAttribute('aria-label', searchLabel)
    search.placeholder = searchLabel
    search.autocomplete = 'off'
    const clear = create('button', 'select-enhancer-clear', searchRow)
    clear.type = 'button'
    clear.textContent = '×'
    clear.setAttribute('aria-label', '清除搜索')
    clear.tabIndex = -1
    const list = create('div', 'select-enhancer-list', panel)
    list.id = owner.id
    list.dataset.searchSelectList = ''
    list.setAttribute('role', 'listbox')
    const name = controlName(owner.select)
    if (name.references) list.setAttribute('aria-labelledby', name.references)
    else list.setAttribute('aria-label', name.name)
    const message = create('div', 'select-enhancer-empty', panel)
    message.setAttribute('role', 'status')
    search.setAttribute('aria-controls', owner.id)
    opened = { owner, panel, list, search, clear, message, rows: new Map(), activeIndex: -1, enabled: [], signature: '' }
    owner.trigger.setAttribute('aria-expanded', 'true')
    owner.trigger.setAttribute('aria-controls', owner.id)

    const host = dialog ?? document.body
    host.append(panel)
    if (supportsPopover) panel.showPopover()
    position()
    if (!opened) return
    renderOptions({ reveal: true })
    if (direction < 0 && owner.select.selectedIndex < 0) highlight(opened.enabled.at(-1), true)
    search.focus({ preventScroll: true })

    search.addEventListener('input', () => { list.scrollTop = 0; renderOptions({ reset: true }) })
    clear.addEventListener('click', () => {
      search.value = ''
      list.scrollTop = 0
      renderOptions({ reset: true })
      search.focus({ preventScroll: true })
    })
    search.addEventListener('keydown', event => {
      if (!opened || opened.owner !== owner || event.isComposing || event.keyCode === 229) return
      const { enabled, activeIndex } = opened
      if (event.key === 'Tab') { close(true); return }
      if (!['Escape', 'Enter', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const current = enabled.indexOf(activeIndex)
      if (event.key === 'Escape') close(true)
      else if (event.key === 'Enter') choose(activeIndex)
      else if (event.key === 'Home') highlight(enabled[0], true)
      else if (event.key === 'End') highlight(enabled.at(-1), true)
      else if (event.key === 'ArrowUp') highlight(enabled[Math.max(0, current - 1)], true)
      else highlight(enabled[Math.min(enabled.length - 1, current + 1)], true)
    })
    list.addEventListener('mousedown', event => { if (event.button === 0) event.preventDefault() })
    list.addEventListener('click', event => {
      const row = event.target.closest('[data-option-index]')
      if (row) choose(Number(row.dataset.optionIndex))
    })
  }

  function attach(select) {
    const style = getComputedStyle(select)
    if (style.display === 'none' || !select.getClientRects().length) return
    const measured = select.getBoundingClientRect()
    const parentWidth = select.parentElement.getBoundingClientRect().width
    const id = 'search-select-' + ++nextId
    const trigger = create('button', 'select-enhancer-trigger')
    const text = create('span', 'select-enhancer-label', trigger)
    text.id = id + '-value'
    const icon = create('span', 'select-enhancer-arrow', trigger)
    trigger.type = 'button'
    trigger.dataset.searchSelectUi = ''
    trigger.dataset.searchSelectTrigger = ''
    trigger.setAttribute('role', 'combobox')
    trigger.setAttribute('aria-expanded', 'false')
    trigger.setAttribute('aria-haspopup', 'listbox')
    trigger.setAttribute('aria-describedby', text.id)
    icon.setAttribute('aria-hidden', 'true')
    trigger.style.setProperty('--select-control-height', Math.max(26, measured.height) + 'px')
    trigger.style.setProperty('--select-control-width', select.style.width || (parentWidth - measured.width < 2 && parentWidth > 175 ? '100%' : Math.ceil(measured.width) + 'px'))
    trigger.style.setProperty('--select-control-font', style.fontSize)
    trigger.style.alignSelf = style.alignSelf
    const saved = Array.from(['tabindex', 'aria-hidden'], name => [name, select.getAttribute(name)])
    trigger.tabIndex = saved[0][1] === '-1' ? -1 : Math.max(0, select.tabIndex)
    select.after(trigger)
    select.dataset.searchSelectNative = ''
    select.tabIndex = -1
    select.setAttribute('aria-hidden', 'true')

    const listeners = new AbortController()
    const settings = { signal: listeners.signal }
    const state = {
      id,
      select, trigger,
      sync() {
        if (select.nextSibling !== trigger) select.after(trigger)
        const selected = select.options[select.selectedIndex]
        const value = (selected?.label || selected?.text || select.dataset.placeholder || '选择选项').trim()
        if (text.textContent !== value) text.textContent = value
        trigger.dataset.placeholder = String(!selected || (selected.disabled && selected.value === ''))
        const disabled = select.matches(':disabled')
        if (trigger.disabled !== disabled) trigger.disabled = disabled
        trigger.hidden = select.hidden || getComputedStyle(select).display === 'none'
        trigger.setAttribute('aria-required', String(select.required))
        if (select.validity.valid) trigger.removeAttribute('aria-invalid')
        const name = controlName(select)
        if (name.references) {
          trigger.setAttribute('aria-labelledby', name.references)
          trigger.removeAttribute('aria-label')
        } else {
          trigger.removeAttribute('aria-labelledby')
          trigger.setAttribute('aria-label', name.name)
        }
        if (opened?.owner === state) {
          if (trigger.hidden || disabled) close()
          else { renderOptions(); position() }
        }
      },
      dispose() {
        if (opened?.owner === state) close()
        listeners.abort()
        unwatch()
        trigger.remove()
        delete select.dataset.searchSelectNative
        saved.forEach(([name, value]) => value === null ? select.removeAttribute(name) : select.setAttribute(name, value))
        states.delete(select)
      },
    }
    const unwatch = watchSelection(select, schedule)
    states.set(select, state)
    select.addEventListener('input', state.sync, settings)
    select.addEventListener('change', state.sync, settings)
    select.addEventListener('invalid', () => {
      trigger.setAttribute('aria-invalid', 'true')
      requestAnimationFrame(() => {
        if (document.activeElement === select && select.matches(':invalid')) trigger.focus({ preventScroll: true })
      })
    }, settings)
    select.addEventListener('click', event => {
      event.preventDefault()
      open(state)
    }, settings)
    trigger.addEventListener('click', () => open(state), settings)
    trigger.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      open(state, event.key === 'ArrowUp' ? -1 : 1)
    }, settings)
    return state
  }

  function refresh() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (cleanup.signal.aborted) return
    for (const [select, state] of controls) {
      if (root.contains(select) && eligible(select)) continue
      state.dispose()
      controls.delete(select)
    }
    for (const select of root.querySelectorAll(CONTROL)) {
      if (!eligible(select)) continue
      let state = controls.get(select)
      if (!state && !states.has(select)) {
        state = attach(select)
        if (state) controls.set(select, state)
      }
      state?.sync()
    }
  }

  const observer = new MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement
      if (!target || target.closest(OWN_UI)) return false
      if (target.closest('select, label')) return true
      if (record.type === 'attributes') return target.matches('fieldset, dialog') || !!target.querySelector('select[data-search-select-native]')
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === Node.ELEMENT_NODE && !node.matches(OWN_UI) && (node.matches('select') || node.querySelector('select')))
    })) schedule()
  })
  observer.observe(root, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['disabled', 'selected', 'label', 'value', 'class', 'style', 'required', 'multiple', 'size', 'hidden', 'open', 'aria-label', 'aria-labelledby', 'data-native-select', 'data-select-search'],
  })
  const settings = { signal: cleanup.signal, capture: true }
  document.addEventListener('reset', schedule, settings)
  document.addEventListener('pointerdown', event => {
    if (opened && !opened.panel.contains(event.target) && !opened.owner.trigger.contains(event.target)) close()
  }, settings)
  document.addEventListener('focusin', event => {
    if (opened && !opened.panel.contains(event.target) && !opened.owner.trigger.contains(event.target)) close()
  }, settings)
  document.addEventListener('scroll', event => {
    if (opened && !opened.panel.contains(event.target)) position()
  }, settings)
  window.addEventListener('resize', () => {
    position()
    schedule()
  }, settings)
  window.visualViewport?.addEventListener('resize', position, settings)
  window.visualViewport?.addEventListener('scroll', position, settings)
  refresh()

  return {
    refresh: schedule,
    destroy() {
      cleanup.abort()
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
      close()
      for (const state of controls.values()) state.dispose()
      controls.clear()
    },
  }
}
