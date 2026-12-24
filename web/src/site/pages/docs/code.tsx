import { Fragment, type ReactNode } from 'react'

/**
 * Code samples are written as plain text with colour marks: ‹k›keyword‹/›, ‹s›string‹/›,
 * ‹c›comment‹/›, ‹f›function‹/› and ‹n›number‹/›. `highlight` turns that into spans with
 * the class names the page CSS colours (.k, .s, .c, .f, .n). Whitespace is kept exactly.
 */
export type Tone = 'k' | 's' | 'c' | 'f' | 'n'

const MARK = /‹([kscfn])›([\s\S]*?)‹\/›/g

export function highlight(src: string): ReactNode {
  const out: ReactNode[] = []
  let last = 0
  for (const m of src.matchAll(MARK)) {
    if (m.index > last) out.push(src.slice(last, m.index))
    out.push(
      <span key={m.index} className={m[1] as Tone}>
        {m[2]}
      </span>,
    )
    last = m.index + m[0].length
  }
  if (last < src.length) out.push(src.slice(last))
  return <Fragment>{out}</Fragment>
}
