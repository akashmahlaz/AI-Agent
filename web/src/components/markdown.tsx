import { memo, useEffect, useState } from 'react'

type Mod = typeof import('./markdown-render')
let loading: Promise<Mod> | null = null
let loaded: Mod | null = null
const load = () => (loading ??= import('./markdown-render').then((m) => (loaded = m)))

/** Fetch the renderer in the background so the first reply never shows raw text. */
export function preloadMarkdown() {
  if (loaded || loading) return
  if ('requestIdleCallback' in window) requestIdleCallback(() => void load())
  else setTimeout(() => void load(), 200)
}

/** Markdown for chat. `live` hides unfinished syntax while a reply streams. */
export const Markdown = memo(function Markdown({ text, live }: { text: string; live?: boolean }) {
  const [mod, setMod] = useState<Mod | null>(loaded)
  useEffect(() => {
    if (mod) return
    let on = true
    void load().then((m) => on && setMod(m))
    return () => {
      on = false
    }
  }, [mod])
  if (!mod) return <div className="prose-chat whitespace-pre-wrap">{text}</div>
  return (
    <div className="prose-chat">
      <mod.MarkdownBody text={text} live={live} />
    </div>
  )
})
