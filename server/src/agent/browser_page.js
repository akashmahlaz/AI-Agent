// Runs in the page, in a world of its own (agent/browser.rs): says what a
// person sees as short text, with a number for everything they can press.
(() => {
  const S = (globalThis.__lc ??= { n: 0, els: new Map(), ids: new WeakMap() })
  const clean = (t, n = 120) => {
    t = (t || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n - 1) + '…' : t
  }
  const shown = (el) => {
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return false
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  }
  const ref = (el) => {
    let id = S.ids.get(el)
    if (!id) {
      id = 'e' + ++S.n
      S.ids.set(el, id)
      S.els.set(id, new WeakRef(el))
    }
    return id
  }
  const PRESS = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[role=radio],[role=combobox],[onclick]'
  const name = (el) => {
    const by = el.getAttribute('aria-labelledby')
    const labelled = by && by.split(/\s+/).map((i) => el.getRootNode().getElementById?.(i)?.textContent).join(' ')
    const pic = el.querySelector?.('img[alt],svg title')
    return clean(
      el.getAttribute('aria-label') || labelled || (el.labels?.length ? [...el.labels].map((l) => l.innerText).join(' ') : '') || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? '' : el.innerText) || el.getAttribute('title') || el.getAttribute('placeholder') || (pic && (pic.alt || pic.textContent)) || (/^(submit|button|reset)$/.test(el.type) ? el.value : ''),
      90,
    )
  }
  const kind = (el) => {
    const role = el.getAttribute('role')
    if (role) return role
    const t = el.tagName
    if (t === 'A') return 'link'
    if (t === 'SELECT') return 'select'
    if (t === 'TEXTAREA' || el.isContentEditable) return 'text box'
    if (t === 'INPUT') return /^(checkbox|radio|file|range|color)$/.test(el.type) ? el.type : /^(submit|button|reset|image)$/.test(el.type) ? 'button' : `${el.type} field`
    return 'button'
  }
  const line = (el) => {
    let out = `[${ref(el)}] ${kind(el)} "${name(el)}"`
    if (el.tagName === 'A') {
      const u = new URL(el.href, location.href)
      out += ` -> ${u.origin === location.origin ? u.pathname + u.search + u.hash : clean(u.href, 100)}`
    }
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|submit|button|reset|password)$/.test(el.type) && el.value) out += ` = "${clean(el.value, 80)}"`
    if (el.tagName === 'SELECT') out += ` = "${clean(el.selectedOptions[0]?.text, 60)}" (${[...el.options].slice(0, 12).map((o) => clean(o.text, 30)).join(' | ')})`
    if (el.checked || el.getAttribute('aria-checked') === 'true') out += ' (on)'
    if (el.getAttribute('aria-expanded') === 'true') out += ' (open)'
    if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current')) out += ' (current)'
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') out += ' (off)'
    if (el === el.getRootNode().activeElement) out += ' (focused)'
    return out
  }

  const snapshot = (most) => {
    const out = []
    let text = ''
    let size = 0
    const flush = () => {
      const t = clean(text, 400)
      text = ''
      if (t) add(t)
    }
    const add = (l) => {
      size += l.length + 1
      if (size <= most) out.push(l)
    }
    const walk = (node) => {
      if (size > most) return
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          text += c.data
          continue
        }
        if (c.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|OPTION)$/.test(c.tagName)) continue
        const style = getComputedStyle(c)
        if (style.display === 'none') continue
        if (style.display !== 'contents' && !shown(c) && !c.children.length) continue
        if (c.matches(PRESS)) {
          if (shown(c)) {
            flush()
            add(line(c))
          }
          continue
        }
        const h = /^H([1-6])$/.exec(c.tagName)
        if (h) {
          flush()
          if (shown(c)) add('#'.repeat(+h[1]) + ' ' + clean(c.innerText, 200))
          if (c.querySelector(PRESS)) c.querySelectorAll(PRESS).forEach((e) => shown(e) && add(line(e)))
          continue
        }
        if (c.tagName === 'IMG' || c.tagName === 'VIDEO' || c.tagName === 'CANVAS' || c.tagName === 'IFRAME') {
          flush()
          if (shown(c)) add(`(${c.tagName === 'IMG' ? 'picture' : c.tagName.toLowerCase()}${c.alt || c.title ? `: ${clean(c.alt || c.title, 80)}` : ''})`)
          continue
        }
        if (c.tagName === 'DIALOG' || c.getAttribute('role') === 'dialog') {
          flush()
          if (shown(c)) add('--- a dialog is open:')
        }
        const block = !/^(inline|contents)/.test(style.display)
        if (block) flush()
        else text += ' '
        walk(c.shadowRoot ?? c)
        if (block) flush()
        else text += ' '
      }
    }
    if (document.body) walk(document.body)
    flush()
    return { text: out.join('\n'), cut: size > most }
  }

  const problems = () => {
    const out = []
    const wide = document.documentElement.clientWidth
    if (!document.body || !(document.body.innerText.trim() || document.querySelector('img,canvas,video,svg'))) out.push('The page is empty.')
    if (wide > screen.width + 1) out.push(`It is laid out ${wide}px wide and shrunk to fit a ${screen.width}px phone: the page needs <meta name="viewport" content="width=device-width, initial-scale=1">.`)
    const over = document.scrollingElement ? document.scrollingElement.scrollWidth - wide : 0
    if (over > 1) {
      const far = [...document.body.querySelectorAll('*')].filter((e) => shown(e) && e.getBoundingClientRect().right > wide + 1)
      const last = far.filter((e) => !far.some((o) => o !== e && e.contains(o))).slice(0, 3)
      out.push(`The page is ${over}px wider than the screen, so it scrolls sideways${last.length ? `: ${last.map((e) => `<${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? ` class="${clean(e.className, 60)}"` : ''}>`).join(', ')}` : ''}.`)
    }
    const broken = [...document.images].filter((i) => i.complete && !i.naturalWidth && i.currentSrc)
    if (broken.length) out.push(`${broken.length} picture${broken.length > 1 ? 's' : ''} didn't load: ${broken.slice(0, 3).map((i) => clean(i.currentSrc, 100)).join(', ')}.`)
    const nameless = [...document.querySelectorAll(PRESS)].filter((e) => shown(e) && !name(e))
    if (nameless.length) out.push(`${nameless.length} control${nameless.length > 1 ? 's have' : ' has'} no name for a screen reader: ${nameless.slice(0, 4).map((e) => `[${ref(e)}] ${kind(e)}`).join(', ')}.`)
    const over2 = document.querySelector('vite-error-overlay, nextjs-portal [data-nextjs-dialog]')
    if (over2) out.push(`The dev server shows an error over the page: ${clean((over2.shadowRoot ?? over2).textContent, 600)}`)
    return out
  }

  const find = (t) => {
    if (/^\[?e\d+\]?$/.test(t)) {
      const el = S.els.get(t.replace(/[[\]]/g, ''))?.deref()
      return el?.isConnected ? el : null
    }
    const want = clean(t).toLowerCase()
    const all = [...document.querySelectorAll(PRESS)].filter(shown)
    const has = (e) => name(e).toLowerCase()
    return all.find((e) => has(e) === want) ?? all.find((e) => has(e).includes(want)) ?? [...document.querySelectorAll('body *')].filter(shown).reverse().find((e) => clean(e.innerText).toLowerCase() === want) ?? null
  }

  /** Brings it on screen; where to press, or why that can't be. */
  const aim = (t) => {
    const el = find(t)
    if (!el) return { no: `there is no "${t}" on the page now` }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { no: `${line(el)} can't be pressed: it is turned off` }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const r = [...el.getClientRects()].find((r) => r.width > 0 && r.height > 0)
    if (!r) return { no: `${line(el)} isn't visible` }
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1)
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1)
    let top = document.elementFromPoint(x, y)
    while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y)
    const label = top?.closest?.('label')
    if (top && !el.contains(top) && !top.contains(el) && label?.control !== el) return { no: `${line(el)} is under something else: <${top.tagName.toLowerCase()}> "${clean(top.innerText, 60)}"` }
    return { x, y, what: line(el) }
  }

  const focus = (t) => {
    const el = find(t)
    if (!el) return { no: `there is no "${t}" on the page now` }
    if (el.disabled || el.readOnly) return { no: `${line(el)} can't be typed in` }
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    el.focus()
    if (el.select) el.select()
    else if (el.isContentEditable) getSelection().selectAllChildren(el)
    else return { no: `${line(el)} isn't a field` }
    return { what: line(el), date: /^(date|time|month|week|datetime-local|color|range)$/.test(el.type) }
  }

  /** Picks an option, or sets a field that isn't typed into, as a person's change. */
  const set = (t, v) => {
    const el = find(t)
    if (!el) return { no: `there is no "${t}" on the page now` }
    let to = v
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find((o) => clean(o.text).toLowerCase() === clean(v).toLowerCase() || o.value === v)
      if (!o) return { no: `${line(el)} has no option "${v}"` }
      to = o.value
    }
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    if (!(el instanceof HTMLSelectElement || el instanceof HTMLInputElement)) return { no: `${line(el)} has no options; press it and then the option` }
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, to)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { what: line(el) }
  }

  const look = (most) => ({ ...snapshot(most), problems: problems(), title: document.title, url: location.href, tall: Math.round(document.documentElement.scrollHeight), at: Math.round(scrollY) })
  const has = (t) => (document.body?.innerText ?? '').toLowerCase().includes(t.toLowerCase())
  return { look, aim, focus, set, has }
})()
