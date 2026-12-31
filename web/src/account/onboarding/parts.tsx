import type { ReactNode, Ref } from 'react'
import { STEPS } from './onboarding.data'

/** One step of setup: its kicker, heading and line, then its blocks. */
export function Step({ n, title, sub, headingRef, children }: { n: number; title: string; sub: string; headingRef: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <section className="step on" aria-labelledby={`s${n}`}>
      <span className="kicker">STEP {n} OF {STEPS.length}</span>
      <h1 className="st-h" id={`s${n}`} ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      <p className="st-sub">{sub}</p>
      {children}
    </section>
  )
}

/** A radio card: the dot, a bold line, a small line and an optional tag. */
export function Radio({
  name,
  value,
  checked,
  onChange,
  title,
  note,
  rec,
  tag,
}: {
  name: string
  value: string
  checked: boolean
  onChange: () => void
  title: ReactNode
  note?: string
  rec?: boolean
  tag?: string
}) {
  return (
    <label className="opt">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} />
      <span className="dot" />
      <span>
        <b>{title}</b>
        {note && <small>{note}</small>}
      </span>
      {rec && <span className="tag rec">Recommended</span>}
      {tag && <span className="tag">{tag}</span>}
    </label>
  )
}
