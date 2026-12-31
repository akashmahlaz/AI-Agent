import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Head, useRead } from '../bits'
import './site.css'

const PARTS = [
  ['/console/site', 'Blog'],
  ['/console/site/jobs', 'Jobs'],
  ['/console/site/applications', 'Applications'],
] as const

/** The head the three parts of Site share. A number beside Applications: nobody has read those yet. */
export function SiteHead({ at, acts, children }: { at: (typeof PARTS)[number][1]; acts?: ReactNode; children: ReactNode }) {
  const jobs = useRead<{ applications: unknown[]; total: number; counts: Record<string, number> }>('/platform/site/applications?status=&page=0')
  const fresh = jobs.data?.counts.new ?? 0
  return (
    <>
      <Head title="Site" acts={acts}>
        {children}
      </Head>
      <nav className="seg st-parts" aria-label="Site">
        {PARTS.map(([to, label]) => (
          <Link key={to} to={to} aria-current={label === at ? 'page' : undefined} activeProps={{}} activeOptions={{ exact: true }}>
            {label}
            {label === 'Applications' && fresh > 0 && <b>{fresh}</b>}
          </Link>
        ))}
      </nav>
    </>
  )
}

export const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean)
