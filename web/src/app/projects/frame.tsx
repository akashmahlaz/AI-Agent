import '@/app/ui-kit/kit.css'
import './projects.css'
import type { ReactNode } from 'react'
import * as Ic from '@/components/icons'
import { useSidebar } from '@/lib/sidebar'

/** The top bar and scrolling body both project pages share. */
export function ProjectsFrame({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  const sidebar = useSidebar()
  return (
    <div className="kit kpage pg-projects">
      <div className="top">
        <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
          <Ic.Menu />
        </button>
        <div className="title">
          <b>{title}</b>
          {sub && <small>{sub}</small>}
        </div>
      </div>
      <div className="sbody">
        <div className="wrap">{children}</div>
      </div>
    </div>
  )
}

/** The project's mark: its first letter on a tint of its own. */
export function Mark({ name, big }: { name: string; big?: boolean }) {
  const tint = ([...name].reduce((n, c) => n + c.charCodeAt(0), 0) % 4) + 1
  return (
    <span className={`pmark p${tint}${big ? ' big' : ''}`} aria-hidden>
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  )
}

export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="errbox" role="alert">
      <span className="sp">{error instanceof Error ? error.message : 'That didn’t load.'}</span>
      <button type="button" className="btn sm" onClick={retry}>
        Try again
      </button>
    </div>
  )
}
