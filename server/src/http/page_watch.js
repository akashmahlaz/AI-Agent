// Runs first in every page of a preview, and tells the task what goes wrong
// in it: errors, requests to other servers that fail, and a page wider than
// its screen. (What the app itself answers, the server sees on its own.)
;(() => {
  const own = document.currentScript
  // Gone before the app starts, so the page is exactly the app's.
  own?.remove()
  if (window.__lovecodeWatch) return
  Object.defineProperty(window, '__lovecodeWatch', { value: true })
  const began = Date.now()
  const send = window.fetch.bind(window)
  const told = new Map()
  let queue = []
  let timer = 0
  const text = (v) => {
    if (v instanceof Error) return v.stack?.includes(v.message) ? v.stack : `${v.name}: ${v.message}\n${v.stack ?? ''}`
    if (typeof v === 'string') return v
    try {
      return JSON.stringify(v) ?? String(v)
    } catch {
      return String(v)
    }
  }
  const post = () => {
    timer = 0
    const items = queue.splice(0, 20)
    send('/__lovecode/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }), keepalive: true }).then(
      () => window.parent !== window && window.parent.postMessage({ lovecode: 'seen' }, '*'),
      () => {},
    )
  }
  const say = (kind, what) => {
    const line = String(what).slice(0, 1500)
    if (!line.trim() || (told.get(line) ?? 0) > Date.now() - 2000 || queue.length >= 20) return
    if (told.size > 200) told.clear()
    told.set(line, Date.now())
    queue.push({ kind, text: line, page: location.pathname, early: Date.now() - began < 4000 })
    timer ||= setTimeout(post, 250)
  }
  queue.push({ kind: 'open', page: location.pathname })
  timer = setTimeout(post, 0)

  addEventListener(
    'error',
    (e) => {
      const el = e.target
      if (el && el !== window && el.tagName) {
        const from = el.currentSrc || el.src || el.href
        if (from && new URL(from, location.href).origin !== location.origin) say('request', `<${el.tagName.toLowerCase()}> couldn’t load ${from}`)
      } else say('error', `${e.error ? text(e.error) : e.message}${e.filename && !e.error ? ` (${e.filename}:${e.lineno})` : ''}`)
    },
    true,
  )
  addEventListener('unhandledrejection', (e) => say('error', `Unhandled rejection: ${text(e.reason)}`))
  const log = console.error
  console.error = function (...a) {
    // React hands over a pattern with %s and its parts.
    let i = 1
    const first = typeof a[0] === 'string' ? a[0].replace(/%[sdoOc]/g, (m) => (i < a.length ? (m === '%c' ? (i++, '') : text(a[i++])) : m)) : a.length ? text(a[0]) : ''
    say('console', [first, ...a.slice(i).map(text)].join(' '))
    return log.apply(this, a)
  }
  const other = (u) => {
    const url = new URL(u, location.href)
    return /^https?:$/.test(url.protocol) && url.origin !== location.origin ? url.origin + url.pathname : null
  }
  window.fetch = function (input, init) {
    const answer = send(input, init)
    let to = null
    try {
      to = other(input instanceof Request ? input.url : input)
    } catch {}
    if (to) {
      const how = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      answer.then(
        (r) => r.status >= 400 && say('request', `${how} ${to} answered ${r.status}`),
        (e) => e?.name !== 'AbortError' && say('request', `${how} ${to} failed: ${e?.message ?? e}`),
      )
    }
    return answer
  }
  const width = () => {
    const d = document.documentElement
    if (!document.body || d.clientWidth < 300 || d.scrollWidth <= d.clientWidth + 4) return
    let worst = null
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect()
      if (r.width && r.right > d.clientWidth + 4 && (!worst || r.right > worst.r.right)) worst = { el, r }
    }
    const name = worst && `<${worst.el.tagName.toLowerCase()}${worst.el.id ? ` id="${worst.el.id}"` : ''}${typeof worst.el.className === 'string' && worst.el.className ? ` class="${worst.el.className.slice(0, 120)}"` : ''}>`
    say('layout', `The page is wider than its screen (${d.scrollWidth} px on ${d.clientWidth} px)${name ? `: ${name} sticks out` : ''}`)
  }
  let sized = 0
  const measure = () => {
    clearTimeout(sized)
    sized = setTimeout(width, 1200)
  }
  addEventListener('load', measure)
  addEventListener('resize', measure)
})()
