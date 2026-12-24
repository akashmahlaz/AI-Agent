// Small text helpers for the review screen: syntax colours for diff lines,
// inline `code`, and the few Markdown blocks a pull request description uses.
import type { ReactNode } from 'react'
import s from './review.module.css'

const KW = new Set(
  'import from export const let var function return if else type interface await async new throw try catch of in as default typeof null undefined true false'.split(' '),
)
const TOKEN =
  /(\/\/.*$)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|((?<![\w$)\]])\/(?![/*\s])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+\/[gimsuy]*)|((?<![\w$])<[A-Za-z][\w.]*|<\/[A-Za-z][\w.]*|\/>)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g

/** The design's highlighter: comments, strings, regexes, tags, numbers, keywords, calls and types. */
export function highlight(src: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = new RegExp(TOKEN.source, 'g')
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index))
    last = re.lastIndex
    const t = m[0]
    let cls: string | undefined
    if (m[1]) cls = s.cm
    else if (m[2] || m[3]) cls = s.st
    else if (m[4]) cls = s.tg
    else if (m[5]) cls = s.nu
    else if (KW.has(t)) cls = s.k
    else if (/^\s*\(/.test(src.slice(last))) cls = s.fn
    else if (/^[A-Z]/.test(t)) cls = s.ty
    out.push(
      cls ? (
        <span key={k++} className={cls}>
          {t}
        </span>
      ) : (
        t
      ),
    )
  }
  if (last < src.length) out.push(src.slice(last))
  return out
}

/** Text with `inline code`. */
export function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : part,
  )
}

/** Headings, paragraphs and "- " lists, as the description preview shows them. */
export function MarkdownPreview({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: string[] | null = null
  const flush = () => {
    if (list) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>)
    list = null
  }
  for (const l of text.split('\n')) {
    if (l.startsWith('- ')) {
      ;(list ??= []).push(l.slice(2))
      continue
    }
    flush()
    if (/^#{1,3} /.test(l)) blocks.push(<h3 key={blocks.length}>{inline(l.replace(/^#+ /, ''))}</h3>)
    else if (l.trim()) blocks.push(<p key={blocks.length}>{inline(l)}</p>)
  }
  flush()
  return <>{blocks.length ? blocks : <p>Nothing to preview yet.</p>}</>
}
