// PowerPoint export, with no libraries: one slide per screen. The screen
// without its words is the slide's picture; the words are real text boxes on
// top, so people can change them in PowerPoint, Keynote or Google Slides.
import { draw, download, pngOf, zip } from './export'
import { hexOf } from './props'

interface Run {
  text: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  alpha: number
  /** Space between letters, in pixels. */
  gap: number
  font: string
  /** Office's font family number: what to use when the font isn't there. */
  family: number
}
interface TextBox {
  x: number
  y: number
  w: number
  h: number
  align: 'l' | 'ctr' | 'r'
  wrap: boolean
  runs: Run[]
}

const GENERIC = /^(system-ui|-apple-system|blinkmacsystemfont|ui-|sans-serif|serif|monospace|inherit)/i

/** Fonts that come with PowerPoint or the computer it runs on. */
const COMMON = /^(aptos|arial|avenir|calibri|cambria|candara|century gothic|consolas|constantia|corbel|courier|didot|futura|garamond|georgia|gill sans|helvetica|impact|menlo|monaco|optima|palatino|rockwell|segoe ui|tahoma|times|trebuchet|tw cen|verdana)/i

/** A web font (Inter, Geist) isn't on the reader's computer, and PowerPoint would put any font in its place: name a close one that is. */
function fontOf(family: string): string {
  const names = family.split(',').map((f) => f.trim().replace(/^["']|["']$/g, ''))
  const near = /mono/i.test(family) ? 'Courier New' : /(^|[^-])serif/i.test(family.replace(/sans-serif/gi, '')) ? 'Georgia' : 'Arial'
  return names.find((f) => f && !GENERIC.test(f) && COMMON.test(f)) ?? near
}

/** The words on a drawn screen, one box for each paragraph, title or label. */
export function textBoxes(doc: Document): TextBox[] {
  const win = doc.defaultView
  if (!win) return []
  const groups = new Map<Element, Text[]>()
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!n.data.trim()) continue
    let el = n.parentElement
    if (!el || el.closest('script,style,noscript,svg,textarea,select,option')) continue
    if (win.getComputedStyle(el).visibility === 'hidden') continue
    while (el.parentElement && win.getComputedStyle(el).display === 'inline') el = el.parentElement
    groups.set(el, [...(groups.get(el) ?? []), n])
  }
  const pen = doc.createElement('canvas').getContext('2d')
  const out: TextBox[] = []
  for (const [block, nodes] of groups) {
    const css = win.getComputedStyle(block)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    const lines = new Set<number>()
    const runs: Run[] = []
    let was = 0
    let will = 0
    for (const t of nodes) {
      const range = doc.createRange()
      range.selectNodeContents(t)
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
      if (!rects.length) continue
      const c = win.getComputedStyle(t.parentElement!)
      // Words filled with a picture or a gradient stay in the slide's picture.
      if (hexOf(c.webkitTextFillColor).alpha === 0) continue
      for (const r of rects) {
        x0 = Math.min(x0, r.left)
        y0 = Math.min(y0, r.top)
        x1 = Math.max(x1, r.right)
        y1 = Math.max(y1, r.bottom)
        lines.add(Math.round(r.top / 4))
      }
      let text = t.data.replace(/\s+/g, ' ')
      if (c.textTransform === 'uppercase') text = text.toUpperCase()
      else if (c.textTransform === 'lowercase') text = text.toLowerCase()
      else if (c.textTransform === 'capitalize') text = text.replace(/(^|\s)\S/g, (m) => m.toUpperCase())
      const { hex, alpha } = hexOf(c.color)
      const size = parseFloat(c.fontSize) || 16
      const gap = parseFloat(c.letterSpacing) || 0
      const font = fontOf(c.fontFamily)
      if (pen) {
        const wide = (f: string) => {
          pen.font = `${c.fontStyle} ${c.fontWeight} ${size}px ${f}`
          return pen.measureText(text).width + gap * text.length
        }
        was += wide(c.fontFamily)
        will += wide(`"${font}"`)
      }
      runs.push({ text, size, gap, bold: Number(c.fontWeight) >= 600, italic: c.fontStyle === 'italic', color: hex.slice(1), alpha: alpha * (Number(css.opacity) || 1), font, family: /mono/i.test(c.fontFamily) ? 49 : /(^|[^-])serif/i.test(c.fontFamily.replace(/sans-serif/gi, '')) ? 18 : 34 })
    }
    if (!runs.length) continue
    runs[0]!.text = runs[0]!.text.trimStart()
    runs.at(-1)!.text = runs.at(-1)!.text.trimEnd()
    // A wider font in place of the design's own would break the line early: it gets smaller by as much.
    const fit = will > was && was > 0 ? Math.max(0.75, was / will) : 1
    for (const r of runs) r.size *= fit
    const wrap = lines.size > 1
    // Centered or right-aligned words keep their middle or their end: the box is as wide as the words.
    out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, align: /center/.test(css.textAlign) ? 'ctr' : /right|end/.test(css.textAlign) ? 'r' : 'l', wrap, runs })
  }
  return out
}

const HIDE = '<style>*{-webkit-text-fill-color:transparent!important}input,textarea,select{-webkit-text-fill-color:currentcolor!important}</style>'

const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (list: [string, string][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${to}"/>`).join('')}</Relationships>`
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Design"><a:themeElements><a:clrScheme name="Design"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="333333"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2>${[1, 2, 3, 4, 5, 6].map((n) => `<a:accent${n}><a:srgbClr val="3B6CFF"/></a:accent${n}>`).join('')}<a:hlink><a:srgbClr val="3B6CFF"/></a:hlink><a:folHlink><a:srgbClr val="3B6CFF"/></a:folHlink></a:clrScheme><a:fontScheme name="Design"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Design"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${'<a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`

export interface Slide {
  name: string
  html: string
  width: number
  height: number
  boxes: TextBox[]
}

const PX = 9525 // one CSS pixel in EMU
const MOST = 51_206_400 // PowerPoint's largest slide side

export async function pptxOf(title: string, slides: Slide[]): Promise<Blob> {
  // One size for the whole deck: the first screen's. Others fit inside it.
  const W = slides[0]!.width
  const H = slides[0]!.height
  const deck = Math.min(1, MOST / PX / Math.max(W, H))
  const E = (n: number) => Math.round(n * PX * deck)
  const files: { name: string; text: string | Uint8Array }[] = []
  const add = (name: string, text: string | Uint8Array) => files.push({ name, text })
  const ids = slides.map((_, i) => i + 1)
  add(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${ids.map((n) => `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`,
  )
  add(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  )
  add('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title></cp:coreProperties>`)
  add(
    'ppt/presentation.xml',
    `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids.map((n) => `<p:sldId id="${255 + n}" r:id="rId${n + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${E(W)}" cy="${E(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  )
  add('ppt/_rels/presentation.xml.rels', rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ...ids.map((n): [string, string] => ['slide', `slides/slide${n}.xml`]), ['theme', 'theme/theme1.xml']]))
  add('ppt/theme/theme1.xml', THEME)
  add(
    'ppt/slideMasters/slideMaster1.xml',
    `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  )
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]))
  add('ppt/slideLayouts/slideLayout1.xml', `${HEAD}<p:sldLayout ${NS} type="blank"><p:cSld name="Blank"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['slideMaster', '../slideMasters/slideMaster1.xml']]))

  for (const [i, s] of slides.entries()) {
    const n = i + 1
    const k = Math.min(W / s.width, H / s.height)
    const ox = (W - s.width * k) / 2
    const oy = (H - s.height * k) / 2
    const X = (v: number) => E(ox + v * k)
    const Y = (v: number) => E(oy + v * k)
    const bare = /<\/head>/i.test(s.html) ? s.html.replace(/<\/head>/i, HIDE + '</head>') : HIDE + s.html
    const { canvas } = await draw(bare, s.width, s.height)
    add(`ppt/media/image${n}.png`, new Uint8Array(await (await pngOf(canvas)).arrayBuffer()))
    const shapes = s.boxes
      .map((b, j) => {
        // Fonts differ a little from the browser's: some room on the side the words may grow to.
        const room = b.w * 0.06 + 4
        const x = b.align === 'l' ? b.x : b.align === 'r' ? b.x - room : b.x - room / 2
        const runs = b.runs
          .map(
            (r) =>
              `<a:r><a:rPr lang="en-US" sz="${Math.max(100, Math.round(r.size * k * deck * 75))}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''}${r.gap ? ` spc="${Math.round(r.gap * k * deck * 75)}"` : ''} dirty="0"><a:solidFill><a:srgbClr val="${r.color}">${r.alpha < 1 ? `<a:alpha val="${Math.round(r.alpha * 100_000)}"/>` : ''}</a:srgbClr></a:solidFill><a:latin typeface="${xml(r.font)}" pitchFamily="${r.family}" charset="0"/><a:cs typeface="${xml(r.font)}" pitchFamily="${r.family}" charset="0"/></a:rPr><a:t>${xml(r.text)}</a:t></a:r>`,
          )
          .join('')
        return `<p:sp><p:nvSpPr><p:cNvPr id="${j + 3}" name="Text ${j + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${X(x)}" y="${Y(b.y)}"/><a:ext cx="${E((b.w + room) * k)}" cy="${E(b.h * k)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${b.wrap ? 'square' : 'none'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="${b.align}"/>${runs}</a:p></p:txBody></p:sp>`
      })
      .join('')
    add(
      `ppt/slides/slide${n}.xml`,
      `${HEAD}<p:sld ${NS}><p:cSld name="${xml(s.name)}"><p:spTree>${TREE}<p:pic><p:nvPicPr><p:cNvPr id="2" name="${xml(s.name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${X(0)}" y="${Y(0)}"/><a:ext cx="${E(s.width * k)}" cy="${E(s.height * k)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    )
    add(`ppt/slides/_rels/slide${n}.xml.rels`, rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['image', `../media/image${n}.png`]]))
  }
  return zip(files, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
}

export async function exportPptx(name: string, title: string, slides: Slide[]) {
  download(`${name}.pptx`, await pptxOf(title, slides))
}
