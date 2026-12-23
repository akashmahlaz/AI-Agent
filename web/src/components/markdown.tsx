import { memo, useEffect, useState } from 'react'

// marked + DOMPurify load on first use, in their own chunk, so the login
// page and the app shell never pay for them.
type Render = (md: string) => string
let renderer: Promise<Render> | null = null
function loadRenderer(): Promise<Render> {
  renderer ??= Promise.all([import('marked'), import('dompurify')]).then(([{ marked }, { default: DOMPurify }]) => {
    marked.setOptions({ gfm: true, breaks: true })
    return (md: string) => DOMPurify.sanitize(marked.parse(md, { async: false }))
  })
  return renderer
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const [render, setRender] = useState<Render | null>(null)
  useEffect(() => {
    let live = true
    void loadRenderer().then((r) => live && setRender(() => r))
    return () => {
      live = false
    }
  }, [])
  if (!render) return <div className="prose-chat whitespace-pre-wrap">{text}</div>
  return <div className="prose-chat" dangerouslySetInnerHTML={{ __html: render(text) }} />
})
