import type { ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api'
import { api, say } from './api'

/** One of the console's reads. `list` keeps the last page on screen while the next loads. */
export const useRead = <T,>(path: string) => useQuery({ queryKey: ['platform', path], queryFn: () => api<T>(path), placeholderData: keepPreviousData, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500) })

export function Head({ title, children, acts }: { title: string; children: ReactNode; acts?: ReactNode }) {
  return (
    <div className="phead">
      <div className="tx">
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
      {acts && <div className="acts">{acts}</div>}
    </div>
  )
}

export function Failed({ q }: { q: { error: unknown; refetch: () => unknown } }) {
  return (
    <div className="errbox" role="alert">
      <span className="sp">{say(q.error)}</span>
      <button type="button" className="btn sm" onClick={() => void q.refetch()}>
        Try again
      </button>
    </div>
  )
}

export function Skeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="card" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="row">
          <span className="sk cs-sk" style={{ width: `${34 + ((i * 17) % 30)}%` }} />
        </div>
      ))}
    </div>
  )
}

export function Pages({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null
  return (
    <div className="cfoot">
      <small>
        {page * size + 1}–{Math.min(total, (page + 1) * size)} of {total.toLocaleString('en-US')}
      </small>
      <button type="button" className="btn sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <button type="button" className="btn sm" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  )
}

/** A search box whose value settles before it asks the server. */
export function useSearch(): [string, string, (v: string) => void] {
  const [typed, set] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 250)
    return () => clearTimeout(t)
  }, [typed])
  return [typed, q, set]
}

/** A form's button row: Cancel and the action, which shows that it is working. */
export function Actions({ busy, ok, red, onCancel }: { busy: boolean; ok: string; red?: boolean; onCancel?: () => void }) {
  return (
    <>
      <button className="btn" value="cancel" formNoValidate onClick={onCancel}>
        Cancel
      </button>
      <button className={red ? 'btn redfill' : 'btn pri'} value="ok" disabled={busy}>
        {busy && <span className="spin" />}
        {ok}
      </button>
    </>
  )
}

const short = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** One measure over the last days, a column a day. */
export function Days({ title, days, say = (v) => v.toLocaleString('en-US'), total = days.reduce((a, d) => a + d[1], 0) }: { title: string; days: [string, number][]; say?: (v: number) => string; total?: number }) {
  const top = Math.max(1, ...days.map((d) => d[1]))
  return (
    <section className="card plot">
      <h2>
        {title}
        <small>
          {say(total)} in {days.length} days · most in a day {say(Math.max(...days.map((d) => d[1])))}
        </small>
      </h2>
      <div className="cols" role="img" aria-label={`${title}, last ${days.length} days: ${days.map(([d, v]) => `${short(d)} ${say(v)}`).join(', ')}`}>
        {days.map(([d, v]) => (
          <i key={d} title={`${short(d)}: ${say(v)}`} style={{ '--h': v ? `max(3px, ${(v / top) * 100}%)` : '0px' } as never} />
        ))}
      </div>
      <div className="ax" aria-hidden="true">
        <span>{short(days[0]![0])}</span>
        <span>Today</span>
      </div>
    </section>
  )
}
