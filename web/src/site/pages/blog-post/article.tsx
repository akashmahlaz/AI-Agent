import { useEffect, useState, type Ref } from 'react'

type Mod = typeof import('@/components/markdown-render')
let loaded: Mod | null = null

/** A post written in Markdown, in the article's own type. `onSections` hears its headings, for the contents beside it. */
export function Article({ ref, text, onSections }: { ref?: Ref<HTMLElement>; text: string; onSections?: (s: { id: string; label: string }[]) => void }) {
  const [mod, setMod] = useState<Mod | null>(loaded)
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!mod) void import('@/components/markdown-render').then((m) => setMod((loaded = m)))
  }, [mod])
  useEffect(() => {
    if (mod && el) onSections?.([...el.querySelectorAll('h2[id]')].map((h) => ({ id: h.id, label: h.textContent ?? '' })))
  }, [mod, el, text, onSections])
  return (
    <article
      className="written"
      ref={(n) => {
        setEl(n)
        if (typeof ref === 'function') ref(n)
        else if (ref) ref.current = n
      }}
      aria-busy={!mod || undefined}
    >
      {mod && <mod.ArticleBody text={text} />}
    </article>
  )
}
