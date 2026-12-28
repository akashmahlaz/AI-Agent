// Properties of the part you clicked: its text, colors, spacing, border and
// size, changed right on the screen. No message and no model: every change
// shows at once and is saved a moment after you stop.
import { useMemo } from 'react'
import * as Ic from '@/components/icons'

/** One change to the part's own style ('' takes it off again). */
export type StyleChange = Record<string, string>

let pen: CanvasRenderingContext2D | null = null
/** Any CSS color as #rrggbb, with its opacity from 0 to 1. */
export function hexOf(color: string): { hex: string; alpha: number } {
  if (!pen) {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    pen = c.getContext('2d', { willReadFrequently: true })
  }
  if (!pen) return { hex: '#000000', alpha: 1 }
  pen.clearRect(0, 0, 1, 1)
  pen.fillStyle = '#000'
  pen.fillStyle = color
  pen.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
  return { hex: '#' + [r!, g!, b!].map((n) => n.toString(16).padStart(2, '0')).join(''), alpha: a! / 255 }
}

/** The design's own colors: the variables its pages define on :root. */
export function paletteOf(doc: Document): { name: string; value: string }[] {
  const names = new Set<string>()
  for (const sheet of doc.styleSheets) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue // a font service's sheet: not readable, and holds no colors
    }
    for (const r of rules) {
      const rule = r as CSSStyleRule
      if (!/^(:root|html|body)$/.test(rule.selectorText ?? '')) continue
      for (const n of rule.style) if (n.startsWith('--')) names.add(n)
    }
  }
  const css = getComputedStyle(doc.documentElement)
  const seen = new Set<string>()
  const out: { name: string; value: string }[] = []
  for (const name of names) {
    const value = css.getPropertyValue(name).trim()
    if (!value || !CSS.supports('color', value) || seen.has(value)) continue
    seen.add(value)
    out.push({ name, value })
  }
  return out.slice(0, 12)
}

function Num({ label, value, onChange, min = 0, max, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min, n))
  return (
    <label className="dz-num">
      <span>{label}</span>
      <input
        type="number"
        value={Math.round(value * 100) / 100}
        min={min}
        max={max}
        step={step}
        onChange={(e) => e.target.value !== '' && Number.isFinite(Number(e.target.value)) && onChange(clamp(Number(e.target.value)))}
      />
    </label>
  )
}

function Color({ label, value, palette, onChange, onClear }: { label: string; value: string; palette: { name: string; value: string }[]; onChange: (v: string) => void; onClear?: () => void }) {
  const { hex, alpha } = hexOf(value)
  return (
    <div className="dz-col">
      <div className="r">
        <span>{label}</span>
        <label className="sw" style={{ background: alpha ? value : undefined }} data-none={alpha ? undefined : ''}>
          <input type="color" value={hex} aria-label={label} onChange={(e) => onChange(e.target.value)} />
        </label>
        <code>{alpha ? hex : 'None'}</code>
        {onClear && alpha > 0 && (
          <button type="button" onClick={onClear} aria-label={`Remove ${label.toLowerCase()}`} title="Remove">
            <Ic.Close s={10} />
          </button>
        )}
      </div>
      {palette.length > 0 && (
        <div className="pal">
          {palette.map((c) => (
            <button key={c.name} type="button" style={{ background: c.value }} title={c.name} aria-label={`${label}: ${c.name}`} onClick={() => onChange(`var(${c.name})`)} />
          ))}
        </div>
      )}
    </div>
  )
}

const ALIGN = ['left', 'center', 'right'] as const

export function Properties(p: {
  el: HTMLElement
  /** Goes up with every change, so the values are read again. */
  rev: number
  name: string
  where: string
  onStyle: (c: StyleChange) => void
  onParent?: () => void
  onDuplicate: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const { el, onStyle } = p
  const doc = el.ownerDocument
  const palette = useMemo(() => paletteOf(doc), [doc])
  const css = (doc.defaultView ?? window).getComputedStyle(el)
  const px = (k: string) => parseFloat(css.getPropertyValue(k)) || 0
  const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
  const lays = /flex|grid/.test(css.display)
  const align = css.textAlign === 'start' ? 'left' : css.textAlign === 'end' ? 'right' : css.textAlign
  return (
    <div className="dz-tweaks dz-props" aria-label="Properties" onPointerDown={(e) => e.stopPropagation()}>
      <h3>
        <span title={p.name}>{p.name}</span>
        <button type="button" aria-label="Close" onClick={p.onClose}>
          <Ic.Close s={12} />
        </button>
      </h3>
      <div className="acts">
        <button type="button" onClick={p.onParent} disabled={!p.onParent} title="Select what this sits in">
          Parent
        </button>
        <button type="button" onClick={p.onDuplicate} title="Duplicate (⌘D)">
          Duplicate
        </button>
        <button type="button" onClick={p.onDelete} title="Delete (⌫)">
          Delete
        </button>
      </div>

      {hasText && (
        <section>
          <h4>Text</h4>
          <div className="g">
            <Num label="Size" value={px('font-size')} min={6} max={300} onChange={(n) => onStyle({ 'font-size': `${n}px` })} />
            <label className="dz-num">
              <span>Weight</span>
              <select value={css.fontWeight} onChange={(e) => onStyle({ 'font-weight': e.target.value })}>
                {[...new Set(['300', '400', '500', '600', '700', '800', css.fontWeight])].sort().map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="seg" role="group" aria-label="Align text">
            {ALIGN.map((a) => (
              <button key={a} type="button" aria-pressed={align === a} onClick={() => onStyle({ 'text-align': a })}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </button>
            ))}
          </div>
          <Color label="Color" value={css.color} palette={palette} onChange={(v) => onStyle({ color: v })} />
        </section>
      )}

      <section>
        <h4>Fill</h4>
        <Color label="Background" value={css.backgroundColor} palette={palette} onChange={(v) => onStyle({ 'background-color': v })} onClear={() => onStyle({ 'background-color': 'transparent' })} />
      </section>

      <section>
        <h4>Layout</h4>
        <div className="g">
          <Num label="Width" value={el.getBoundingClientRect().width} onChange={(n) => onStyle({ width: `${n}px`, 'flex-shrink': '0' })} />
          <Num label="Height" value={el.getBoundingClientRect().height} onChange={(n) => onStyle({ height: `${n}px` })} />
          <Num label="Pad X" value={px('padding-left')} max={400} onChange={(n) => onStyle({ 'padding-left': `${n}px`, 'padding-right': `${n}px` })} />
          <Num label="Pad Y" value={px('padding-top')} max={400} onChange={(n) => onStyle({ 'padding-top': `${n}px`, 'padding-bottom': `${n}px` })} />
          {lays && <Num label="Gap" value={px('column-gap') || px('row-gap')} max={400} onChange={(n) => onStyle({ gap: `${n}px` })} />}
        </div>
      </section>

      <section>
        <h4>Border</h4>
        <div className="g">
          <Num label="Width" value={px('border-top-width')} max={40} onChange={(n) => onStyle({ 'border-width': `${n}px`, 'border-style': n ? 'solid' : 'none' })} />
          <Num label="Radius" value={px('border-top-left-radius')} max={999} onChange={(n) => onStyle({ 'border-radius': `${n}px` })} />
        </div>
        {px('border-top-width') > 0 && <Color label="Color" value={css.borderTopColor} palette={palette} onChange={(v) => onStyle({ 'border-color': v })} />}
      </section>

      <label className="dz-tw">
        <span>
          Opacity<code>{Math.round(Number(css.opacity) * 100)}%</code>
        </span>
        <input type="range" min={0} max={100} value={Math.round(Number(css.opacity) * 100)} onChange={(e) => onStyle({ opacity: String(Number(e.target.value) / 100) })} />
      </label>
      <p>On {p.where}. For anything bigger, type it in the box: the message changes only this part.</p>
    </div>
  )
}
