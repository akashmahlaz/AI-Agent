import { useRef } from 'react'
import { highlight } from '../docs/code'
import { useCopy } from '../docs/use-copy'

/** A code sample in the article, with its file name and a Copy button. */
export function ArticleCode({ name, code, label }: { name: string; code: string; label?: string }) {
  const pre = useRef<HTMLPreElement>(null)
  const { text, copy } = useCopy()
  return (
    <div className="codeblock" aria-label={label}>
      <div className="ch">
        <span>{name}</span>
        <button type="button" onClick={() => copy(pre.current?.textContent ?? '')}>
          {text}
        </button>
      </div>
      <pre ref={pre}>{highlight(code)}</pre>
    </div>
  )
}
