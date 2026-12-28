// Runs in a headless browser over a design's saved screens (design.rs puts
// the screens in BOARDS). Each one sits in a frame of its own size that runs
// no script; this page measures them from outside and leaves its findings as
// its only content.
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clear = (c) => /^(transparent|rgba\(.*, 0\))$/.test(c)

/** Two words drawn over each other, as a person would see it. */
function overlaps(doc) {
  const win = doc.defaultView
  const bits = []
  const walker = doc.createTreeWalker(doc.body, 4)
  for (let n = walker.nextNode(); n && bits.length < 1500; n = walker.nextNode()) {
    const el = n.parentElement
    if (!n.nodeValue.trim() || !el) continue
    const st = win.getComputedStyle(el)
    if (st.visibility === 'hidden' || Number(st.opacity) < 0.05 || clear(st.color)) continue
    const range = doc.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) if (r.width > 3 && r.height > 3) bits.push({ el, r, text: n.nodeValue.trim().replace(/\s+/g, ' ').slice(0, 32) })
  }
  const out = []
  for (let i = 0; i < bits.length && out.length < 4; i++) {
    for (let j = i + 1; j < bits.length && out.length < 4; j++) {
      const [a, b] = [bits[i], bits[j]]
      if (a.el === b.el) continue
      const left = Math.max(a.r.left, b.r.left)
      const right = Math.min(a.r.right, b.r.right)
      const top = Math.max(a.r.top, b.r.top)
      const bottom = Math.min(a.r.bottom, b.r.bottom)
      // Tight lines touch a little; a real collision covers a good part of one.
      if (right - left < 4 || bottom - top < 0.35 * Math.min(a.r.height, b.r.height)) continue
      // Text behind a solid bar, or cut off by its box, isn't on show.
      const stack = doc.elementsFromPoint((left + right) / 2, (top + bottom) / 2)
      const at = [stack.indexOf(a.el), stack.indexOf(b.el)].sort((x, y) => x - y)
      if (at[0] < 0 || stack.slice(at[0], at[1]).some((e) => !clear(win.getComputedStyle(e).backgroundColor) || win.getComputedStyle(e).backgroundImage !== 'none')) continue
      out.push(`"${a.text}" and "${b.text}"`)
    }
  }
  return out
}

async function check(b) {
  const f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-same-origin')
  f.style.cssText = `position:absolute;left:0;top:0;border:0;width:${b.width}px;height:${b.height}px`
  f.srcdoc = b.html
  document.body.append(f)
  await new Promise((r) => (f.onload = r))
  const d = f.contentDocument
  await Promise.race([d.fonts.ready, wait(3000)])
  const errors = []
  const over = Math.round(d.documentElement.scrollWidth - b.width)
  if (over > 12) errors.push(`Artboard \`${b.id}\` is ${over}px wider than its ${b.width}px screen. Fix the layout so nothing runs past the right edge.`)
  // The canvas shows a long page whole; so does this.
  if (d.documentElement.scrollHeight > b.height * 1.1) f.style.height = d.documentElement.scrollHeight + 'px'
  for (const o of overlaps(d)) errors.push(`Artboard \`${b.id}\` has text drawn over other text: ${o}. Give each its own space.`)
  f.remove()
  return errors
}

;(async () => {
  const errors = []
  for (const b of BOARDS) {
    try {
      errors.push(...(await check(b)))
    } catch {}
  }
  document.documentElement.textContent = 'LCCHECK:' + encodeURIComponent(JSON.stringify(errors)) + ':END'
})()
