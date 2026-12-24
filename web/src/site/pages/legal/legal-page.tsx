import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useScrollSpy } from '../use-scroll-spy'
import { NAME } from '@/lib/brand'
import { CookiePrefs } from './cookie-prefs'
import { EFFECTIVE, LAST_UPDATED, LEGAL_INDEX, legalEntry } from './docs'
import type { Block, LegalDoc } from './legal.types'
import { plain, Rich } from './rich-text'
import './legal.css'

const num = (i: number) => String(i + 1).padStart(2, '0')

/** One legal document in the shared reading layout. */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { doc: entry, prev, next } = legalEntry(doc.key)
  const active = useScrollSpy(
    doc.sections.map((s) => s.id),
    '-20% 0px -70% 0px',
  )
  const minutes = useMemo(() => readingMinutes(doc), [doc])
  const articleRef = useRef<HTMLElement>(null)
  const barRef = useRef<HTMLElement>(null)
  useReadingProgress(articleRef, barRef)

  return (
    <main className="pg-legal">
      <section className="atmos lhead">
        <div className="wrap">
          <nav className="crumb" aria-label="Breadcrumb">
            <Link to="/">{NAME}</Link>
            <span aria-hidden="true">/</span>
            <span>Legal</span>
          </nav>
          <h1 className="h1">{entry.title}</h1>
          <p className="lead">
            <Rich nodes={doc.lead} />
          </p>
          <div className="meta">
            <span>
              Last updated <b>{LAST_UPDATED}</b>
            </span>
            <span>
              Effective <b>{EFFECTIVE}</b>
            </span>
            <span>About {minutes} min read</span>
          </div>
          <p className="draft" role="note">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M8 2l6.5 11.5h-13z" />
              <path d="M8 6.5v3M8 11.5v.5" />
            </svg>
            <span>
              <b style={{ fontWeight: 500 }}>Draft.</b> To be reviewed by counsel before launch.
            </span>
          </p>
          <nav className="docs" aria-label="Legal documents">
            {LEGAL_INDEX.map((d) => (
              <Link key={d.key} to={d.to} aria-current={d.key === doc.key ? 'page' : undefined}>
                {d.shortName}
              </Link>
            ))}
          </nav>
        </div>
        <div className="fade" />
      </section>

      <div className="wrap layout">
        <aside className="toc" aria-label="On this page">
          <div className="p" aria-hidden="true">
            <i ref={barRef} />
          </div>
          <h2>On this page</h2>
          <ol>
            {doc.sections.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className={active === s.id ? 'on' : undefined}>
                  <span>{num(i)}</span>
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
          <div className="tools">
            <button type="button" onClick={() => window.print()}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M4.5 6V2.5h7V6M4.5 11.5h-2v-5h11v5h-2" />
                <path d="M4.5 9.5h7v4h-7z" />
              </svg>
              Print
            </button>
            <Link to="/contact" hash="support">
              Ask a question
            </Link>
          </div>
        </aside>

        <article ref={articleRef}>
          <MobileToc sections={doc.sections} />
          <div className="paint p4 short">
            <h2>In short</h2>
            <ul>
              {doc.short.map((s, i) => (
                <li key={i}>
                  <span>
                    <Rich nodes={s} />
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {doc.sections.map((s, i) => (
            <section key={s.id} className="s" id={s.id} aria-labelledby={`${s.id}-h`}>
              <h2 className="t" id={`${s.id}-h`}>
                <span className="n">{num(i)}</span>
                <span>{s.title}</span>
                <a className="anchor" href={`#${s.id}`} aria-label={`Link to ${s.title}`}>
                  #
                </a>
              </h2>
              {s.blocks.map((b, k) => (
                <LegalBlock key={k} block={b} />
              ))}
            </section>
          ))}

          <div className="paint p3 end">
            <p>
              <b>Questions about this {doc.noun}?</b>We answer in plain words. Write to us and a person will reply.
            </p>
            <Link className="btn" to="/contact" hash="support">
              Contact us
            </Link>
          </div>
          <nav className="next" aria-label="Other legal documents">
            <Link to={prev.to}>
              <small>Previous</small>
              <b>{prev.title}</b>
            </Link>
            <Link to={next.to}>
              <small>Next</small>
              <b>{next.title}</b>
            </Link>
          </nav>
        </article>
      </div>
    </main>
  )
}

function LegalBlock({ block }: { block: Block }) {
  if ('p' in block) {
    return (
      <p>
        <Rich nodes={block.p} />
      </p>
    )
  }
  if ('h3' in block) return <h3>{block.h3}</h3>
  if ('ul' in block) {
    return (
      <ul>
        {block.ul.map((li, i) => (
          <li key={i}>
            <Rich nodes={li} />
          </li>
        ))}
      </ul>
    )
  }
  if ('table' in block) {
    return (
      <div className="tbl">
        <table>
          <thead>
            <tr>
              {block.table.head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c}>
                    <Rich nodes={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  return <CookiePrefs />
}

/** The contents list for narrow screens; it closes when a section is picked. */
function MobileToc({ sections }: { sections: LegalDoc['sections'] }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="mtoc" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>On this page</summary>
      <ol>
        {sections.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} onClick={() => setOpen(false)}>
              {s.title}
            </a>
          </li>
        ))}
      </ol>
    </details>
  )
}

/** Fills the bar above the contents as the article is read. */
function useReadingProgress(article: React.RefObject<HTMLElement | null>, bar: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const update = () => {
      const art = article.current
      if (!art || !bar.current) return
      const r = art.getBoundingClientRect()
      const t = Math.min(1, Math.max(0, -r.top / (r.height - window.innerHeight * 0.6)))
      bar.current.style.width = `${t * 100}%`
    }
    window.addEventListener('scroll', update, { passive: true })
    update()
    return () => window.removeEventListener('scroll', update)
  }, [article, bar])
}

/** About how long the document takes to read, at 230 words a minute. */
function readingMinutes(doc: LegalDoc) {
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length
  let n = doc.short.reduce((sum, s) => sum + words(plain(s)), 0)
  doc.sections.forEach((s, i) => {
    n += words(`${num(i)} ${s.title} #`)
    s.blocks.forEach((b) => {
      if ('p' in b) n += words(plain(b.p))
      else if ('h3' in b) n += words(b.h3)
      else if ('ul' in b) n += b.ul.reduce((sum, li) => sum + words(plain(li)), 0)
      else if ('table' in b) n += words(b.table.head.join(' ')) + b.table.rows.flat().reduce((sum, c) => sum + words(plain(c)), 0)
    })
  })
  return Math.max(3, Math.round(n / 230))
}
