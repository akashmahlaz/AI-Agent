import { useRef, useState, type KeyboardEvent } from 'react'
import { highlight } from './code'
import { useCopy } from './use-copy'

/** A code sample with a file name and a Copy button. */
export function CodeBlock({ name, code }: { name: string; code: string }) {
  const pre = useRef<HTMLPreElement>(null)
  const { text, copy } = useCopy()
  return (
    <div className="code">
      <div className="ch">
        <span className="fn">{name}</span>
        <button className="copy" type="button" onClick={() => copy(pre.current?.textContent ?? '', pre.current)}>
          {text}
        </button>
      </div>
      <pre ref={pre}>{highlight(code)}</pre>
    </div>
  )
}

export type CodeTab = { id: string; label: string; code: string }

/** A code sample in several languages, one tab each, with a Copy button for the open tab. */
export function CodeTabs({ tabs, label }: { tabs: CodeTab[]; label: string }) {
  const [open, setOpen] = useState(0)
  const pre = useRef<HTMLPreElement>(null)
  const btns = useRef<(HTMLButtonElement | null)[]>([])
  const { text, copy } = useCopy()
  const onKey = (e: KeyboardEvent, i: number) => {
    const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!k) return
    const n = (i + k + tabs.length) % tabs.length
    setOpen(n)
    btns.current[n]?.focus()
  }
  return (
    <div className="code">
      <div className="ch" role="tablist" aria-label={label}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              btns.current[i] = el
            }}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={i === open}
            aria-controls={t.id}
            tabIndex={i === open ? 0 : -1}
            onClick={() => setOpen(i)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
        <button className="copy" type="button" onClick={() => copy(pre.current?.textContent ?? '', pre.current)}>
          {text}
        </button>
      </div>
      {tabs.map((t, i) => (
        <pre key={t.id} id={t.id} role="tabpanel" aria-labelledby={`tab-${t.id}`} hidden={i !== open} ref={i === open ? pre : undefined}>
          {highlight(t.code)}
        </pre>
      ))}
    </div>
  )
}
