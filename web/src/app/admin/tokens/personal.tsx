// Personal API tokens: the tokens people made for their own scripts, with a
// search, three filters, revoke (with undo) and "Revoke unused".
import { Fragment, useState } from 'react'
import { MEMBERS } from '@/app/org/data'
import { Avatar } from '@/app/ui-kit/avatar'
import { SCOPES, type PersonalToken } from './tokens.data'

type Filter = 'all' | 'stale' | 'wide'
const canStart = (p: PersonalToken) => p.s.includes('start') && p.k !== 2

export function PersonalTokens({
  tokens,
  gone,
  onRevoke,
  onRevokeStale,
}: {
  tokens: PersonalToken[]
  /** Rows fading out before they leave. */
  gone: number[]
  onRevoke: (p: PersonalToken) => void
  onRevokeStale: () => void
}) {
  const [q, setQ] = useState('')
  const [pf, setPf] = useState<Filter>('all')
  const qq = q.trim().toLowerCase()
  const rows = tokens.filter((p) => (pf === 'all' || (pf === 'stale' && p.k === 1) || (pf === 'wide' && canStart(p))) && (!qq || (p.n + ' ' + p.t).toLowerCase().includes(qq)))
  const chip = (k: Filter, label: string, n: number) => (
    <button type="button" className="chipf" aria-pressed={pf === k} onClick={() => setPf(k)}>
      {label} <span className="mono">{n}</span>
    </button>
  )
  return (
    <div className="blk mt" id="personal">
      <h2>
        Personal API tokens <small>Tokens people made for their own scripts. They act as that person and stop when the person is suspended or removed.</small>
      </h2>
      <div className="card">
        <div className="ptools">
          <input className="inp" type="search" placeholder="Search people or token names" aria-label="Search personal tokens" value={q} onChange={(e) => setQ(e.target.value)} />
          {chip('all', 'All', tokens.length)}
          {chip('stale', 'Unused 30+ days', tokens.filter((p) => p.k === 1).length)}
          {chip('wide', 'Can start tasks', tokens.filter(canStart).length)}
        </div>
        <div className="tblwrap">
          <table className="tbl ptbl">
            <thead>
              <tr>
                <th>Person</th>
                <th>Token</th>
                <th className="hm">Can</th>
                <th className="hm">Last used</th>
                <th className="hm">Ends</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((p) => {
                  const m = MEMBERS.find((x) => x.n === p.n)
                  return (
                    <tr key={p.i} className={[p.k === 2 ? 'dead' : '', gone.includes(p.i) ? 'gone' : ''].join(' ').trim() || undefined}>
                      <td>
                        <div className="who">
                          <Avatar name={p.n} />
                          <div>
                            {p.n}
                            <small>{p.email ?? (m ? m.e : '')}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="mono">{p.t}</span>
                        <small className="muted" style={{ display: 'block', font: '11.5px var(--mono)' }}>
                          lcp_••••{p.tail}
                        </small>
                      </td>
                      <td className="hm">
                        {p.s.map((x, i) => (
                          <Fragment key={x}>
                            {i > 0 && ' '}
                            <span className="tag">{SCOPES[x].replace('tasks and transcripts', 'tasks')}</span>
                          </Fragment>
                        ))}
                      </td>
                      <td className="hm">{p.k === 1 ? <span className="tag warn">{p.u}</span> : p.k === 2 ? <span className="tag">{p.u}</span> : p.u}</td>
                      <td className="hm mono">{p.e}</td>
                      <td style={{ textAlign: 'right' }}>
                        {p.k === 2 ? (
                          <span className="muted" style={{ fontSize: 12.5 }}>
                            Already stopped
                          </span>
                        ) : (
                          <button type="button" className="btn sm red" onClick={() => onRevoke(p)}>
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">No personal tokens match.</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="cfoot">
          <small>Admins can see and revoke every token. Nobody can read one back.</small>
          <button type="button" className="btn sm" disabled={!tokens.some((p) => p.k === 1)} onClick={onRevokeStale}>
            Revoke unused
          </button>
        </div>
      </div>
    </div>
  )
}
