import '@/site/site.css'
import '@/site/pages/blog/blog.css'
import { MotifView } from '@/site/pages/blog/cover'
import type { Cover, Motif } from '@/site/pages/blog/blog.data'

/** A post's cover as the blog paints it. */
export function CoverView({ cover, motif }: { cover: Cover; motif: Motif | null }) {
  return (
    <span className="site st-cover" aria-hidden="true">
      <span className="pg-blog">
        <span className={`cover cv-${cover}`}>{motif && <MotifView motif={motif} />}</span>
      </span>
    </span>
  )
}

/** The words on a cover, as one types them: a line that starts with + is green, with - red. */
export const wordsOf = (m: Motif | null) => (!m || m === 'agents' ? '' : m.map((l) => l.map((p) => (typeof p === 'string' ? p : p.text)).join('')).join('\n'))
export const motifOf = (s: string): Motif | null => {
  const rows = s.split('\n').filter((l) => l.trim())
  return rows.length ? rows.map((l) => [l.startsWith('+') ? { text: l, tone: 'a' as const } : l.startsWith('-') ? { text: l, tone: 'd' as const } : l]) : null
}
