// Exports for the design canvas, with no libraries: standalone HTML, PNG
// (the page drawn through an SVG foreignObject), PDF (the browser's own
// Save as PDF) and a ZIP of the whole design (stored, uncompressed).
import type { Design, Tweak } from '@/lib/design'

/** The tweak values as a :root rule. */
export function tweakCss(tweaks: Tweak[]): string {
  const decls = tweaks
    .filter((t) => /^--[\w-]+$/.test(t.var))
    .map((t) => `${t.var}:${String(t.value ?? '')}${t.kind === 'range' && t.unit ? t.unit : ''};`)
    .join('')
  return decls ? `:root{${decls}}` : ''
}

/** The page with the current tweak values written into it. */
export function bake(html: string, tweaks: Tweak[]): string {
  const css = tweakCss(tweaks)
  if (!css) return html
  const tag = `<style data-lovecode-tweaks>${css}</style>`
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}</head>`) : tag + html
}

/** The page's background to the bottom of its frame. A browser gives the whole
 * window the body's color; inside a picture only the body itself has it. */
export function grounded(html: string, live: Document | null | undefined): string {
  const css = live?.defaultView
  if (!live?.body || !css) return html
  const clear = /^(transparent|rgba\(0, 0, 0, 0\))$/
  const color = [live.documentElement, live.body].map((e) => css.getComputedStyle(e).backgroundColor).find((c) => !clear.test(c))
  if (!color) return html
  const tag = `<style>html{min-height:100%;background-color:${color}}</style>`
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}</head>`) : tag + html
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const exportHtml = (name: string, html: string) => download(`${name}.html`, new Blob([html], { type: 'text/html' }))

/** Draws the page at its size (×2 for sharpness) on a canvas. Web fonts
 * the page loads from elsewhere fall back to system fonts here. */
export async function draw(html: string, width: number, height: number): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = new Image()
  img.decoding = 'async'
  img.src = svgOf(html, width, height)
  await img.decode()
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not available')
  ctx.scale(scale, scale)
  ctx.drawImage(img, 0, 0)
  return { canvas, ctx }
}

/** The page as an SVG picture's address. */
function svgOf(html: string, width: number, height: number): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,link[rel="stylesheet"]').forEach((n) => n.remove())
  const xhtml = new XMLSerializer().serializeToString(doc.documentElement)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

export const pngOf = async (canvas: HTMLCanvasElement) => {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
  if (!blob) throw new Error('Could not draw the artboard')
  return blob
}

/** Saves the page as a PNG. */
export async function exportPng(name: string, html: string, width: number, height: number) {
  const { canvas } = await draw(html, width, height)
  download(`${name}.png`, await pngOf(canvas))
}

/** The page with the strokes drawn over it (SVG path data in page pixels),
 * as a PNG file for the next message. */
export async function sketchPng(name: string, html: string, width: number, height: number, strokes: string[]): Promise<File> {
  const { canvas, ctx } = await draw(html, width, height)
  ctx.strokeStyle = '#ff3d7f'
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const d of strokes) ctx.stroke(new Path2D(d))
  return new File([await pngOf(canvas)], `${name}.png`, { type: 'image/png' })
}

/** Every screen on a page of its own size, with the print dialog (Save as
 * PDF). Text stays text-sharp: each page is an SVG, not a picture. */
export function exportPdf(title: string, screens: { html: string; width: number; height: number }[]) {
  const w = window.open('', '_blank')
  if (!w) throw new Error('Allow pop-ups to save a PDF')
  const d = w.document
  d.title = title
  const css = d.createElement('style')
  css.textContent =
    'html,body{margin:0}img{display:block;break-after:page}img:last-child{break-after:auto}' +
    screens.map((s, i) => `@page s${i}{size:${s.width}px ${s.height}px;margin:0}#s${i}{page:s${i};width:${s.width}px;height:${s.height}px}`).join('')
  d.head.append(css)
  const all = screens.map((s, i) => {
    const img = d.createElement('img')
    img.id = `s${i}`
    img.src = svgOf(s.html, s.width, s.height)
    d.body.append(img)
    return img.decode()
  })
  void Promise.all(all).then(() => w.print())
}

// CRC-32 (IEEE), for ZIP entries.
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(b: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A ZIP with stored (uncompressed) entries. */
export function zip(files: { name: string; text: string | Uint8Array }[], type = 'application/zip'): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = typeof f.text === 'string' ? enc.encode(f.text) : f.text
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint16(12, 0x21, true) // Jan 1, 1980: the format's first day
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, data)
    const cd = new DataView(new ArrayBuffer(46))
    cd.setUint32(0, 0x02014b50, true)
    cd.setUint16(4, 20, true)
    cd.setUint16(6, 20, true)
    cd.setUint16(8, 0x0800, true)
    cd.setUint16(14, 0x21, true)
    cd.setUint32(16, crc, true)
    cd.setUint32(20, data.length, true)
    cd.setUint32(24, data.length, true)
    cd.setUint16(28, name.length, true)
    cd.setUint32(42, offset, true)
    central.push(new Uint8Array(cd.buffer), name)
    offset += 30 + name.length + data.length
  }
  const size = central.reduce((s, p) => s + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type })
}

export function exportZip(design: Design, pages: Record<string, string>) {
  const files = design.artboards.map((a) => ({ name: `${design.slug}/${a.id}.html`, text: bake(pages[a.id] ?? '', design.tweaks) }))
  files.push({ name: `${design.slug}/design.json`, text: JSON.stringify(design, null, 2) })
  download(`${design.slug}.zip`, zip(files))
}

/** A text the person can paste into any coding agent to build the pick. */
export function asPrompt(design: Design, id: string): string {
  const a = design.artboards.find((x) => x.id === id)
  return [
    `Build "${a?.name ?? id}" from the design "${design.title}".`,
    `The artboard is at .lovecode/designs/${design.slug}/${id}.html and its brief at .lovecode/designs/${design.slug}/HANDOFF.md.`,
    design.brief && `What it is for: ${design.brief}`,
    a?.notes && `Designer's notes: ${a.notes}`,
    'Use the app\u2019s own components and tokens, match the artboard exactly, and keep it responsive.',
  ]
    .filter(Boolean)
    .join('\n')
}
