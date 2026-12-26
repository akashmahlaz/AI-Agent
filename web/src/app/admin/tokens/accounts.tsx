// The service accounts: the list on the left (a listbox, arrow keys move
// the selection) and the chosen account's details on the right.
import { Link } from '@tanstack/react-router'
import type { KeyboardEvent, Ref } from 'react'
import { G, type GroupId } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Tag } from '@/app/ui-kit/chips'
import { Check, Lock, UseIconSvg } from './icons'
import { CHART_DAYS, SCOPE_KEYS, SCOPES, type Rich, type ServiceAccount } from './tokens.data'

/** The owning group's name and colour. */
export const grp = (s: ServiceAccount) => (s.gn != null ? { n: s.gn, c: s.gc ?? 'var(--soft)' } : G[s.g as GroupId])
const quietDays = (s: ServiceAccount) => s.quiet ?? 41

function Spark({ a }: { a: number[] }) {
  const m = Math.max(...a, 1)
  return (
    <span className="spark" aria-hidden>
      {a.map((v, i) => (
        <i key={i} className={v ? 'on' : undefined} style={{ height: Math.max(2, (v / m) * 22) }} />
      ))}
    </span>
  )
}

export function AccountList({ accounts, cur, onPick }: { accounts: ServiceAccount[]; cur: string | null; onPick: (id: string, focus?: boolean) => void }) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = accounts.findIndex((s) => s.id === cur)
    const n = accounts[(i + (e.key === 'ArrowDown' ? 1 : -1) + accounts.length) % accounts.length]
    if (n) onPick(n.id, true)
  }
  return (
    <div className="salist" role="listbox" aria-label="Service accounts" onKeyDown={onKey}>
      {accounts.map((s) => (
        <button key={s.id} type="button" className="sa" role="option" aria-selected={s.id === cur} data-id={s.id} onClick={() => onPick(s.id)}>
          <span className={'bot ' + s.st}>{s.ab}</span>
          <span>
            <b>{s.id}</b>
            <small>
              {grp(s).n} · {s.st === 'off' ? `quiet for ${quietDays(s)} days` : 'used ' + s.last}
            </small>
          </span>
          <span className="sp">
            <Spark a={s.spark} />
            {s.left <= 14 && (
              <span className="tag warn" style={{ height: 18, fontSize: 11 }}>
                ends in {s.left}d
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  )
}

export function RichText({ r }: { r: Rich }) {
  return (
    <>
      {r.map((x, i) => (typeof x === 'string' ? x : 'b' in x ? <b key={i}>{x.b}</b> : <code key={i}>{x.code}</code>))}
    </>
  )
}

export function AccountDetail({
  s,
  onRotate,
  onRevoke,
  detRef,
  days = CHART_DAYS,
}: {
  s: ServiceAccount | undefined
  onRotate: (id: string) => void
  onRevoke: (id: string) => void
  detRef: Ref<HTMLDivElement>
  /** The chart's day labels. */
  days?: string[]
}) {
  if (!s)
    return (
      <div className="det" ref={detRef} aria-live="polite">
        <div className="empty">Pick a service account.</div>
      </div>
    )
  const m = Math.max(...s.spark, 1)
  const g = grp(s)
  return (
    <div className="det" ref={detRef} aria-live="polite">
      <div className="dtop">
        <span className={'bot lg ' + s.st}>{s.ab}</span>
        <div className="nm">
          <h3>
            {s.id}
            {s.st === 'off' ? (
              <Tag tone="warn">Quiet {quietDays(s)} days</Tag>
            ) : s.left <= 14 ? (
              <Tag tone="warn">Ends in {s.left} days</Tag>
            ) : (
              <Tag tone="ok" dot>
                Active
              </Tag>
            )}
          </h3>
          <p>
            {s.desc} · owned by{' '}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span className="gdot" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: g.c }} />
              {g.n}
            </span>{' '}
            · made by {s.owner} on {s.created}
          </p>
        </div>
        <div className="acts">
          <button type="button" className="btn sm" onClick={() => onRotate(s.id)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M13 8a5 5 0 01-8.7 3.4M3 8a5 5 0 018.7-3.4" />
              <path d="M11.8 1.8v2.8H9M4.2 14.2v-2.8H7" />
            </svg>
            Rotate
          </button>
          <button type="button" className="btn sm red" onClick={() => onRevoke(s.id)}>
            Revoke
          </button>
        </div>
      </div>
      <div className="facts">
        <div>
          <small>Role</small>
          <span className="v">
            <Link className="role" to={route('/admin/roles')}>
              {s.role} <span className="muted">→</span>
            </Link>
          </span>
        </div>
        <div>
          <small>Repositories</small>
          <span className="v">
            {s.repos.map((r) => (
              <span key={r} className="repo">
                {r}
              </span>
            ))}
          </span>
        </div>
        <div>
          <small>Ends</small>
          <span className="v">
            {s.ends} <span className="muted">· {s.left} days</span>
          </span>
          <div className={'life' + (s.left <= 14 ? ' warn' : '')}>
            <i style={{ width: Math.round((s.left / s.total) * 100) + '%' }} />
          </div>
        </div>
        <div>
          <small>Last heard from</small>
          <span className="v">{s.last}</span>
          <span className="muted" style={{ font: '11.5px var(--mono)' }}>
            {s.from}
          </span>
        </div>
      </div>
      <div className="dsec">
        <h4>
          Calls in the last 14 days <small>{s.calls} calls</small>
        </h4>
        <div className="heart">
          <div className="hbars" role="img" aria-label={`${s.calls} calls in 14 days`}>
            {s.spark.map((v, i) => (
              <i key={i} className={[v ? 'on' : '', i === 13 ? 'today' : ''].join(' ').trim() || undefined} style={{ height: v ? Math.max(4, (v / m) * 54) : 3 }} title={`${v} calls`} />
            ))}
          </div>
          <div className="hmeta">
            {s.calls ? (
              <>
                <b>{s.last}</b>
                <span>{s.from}</span>
              </>
            ) : (
              <>
                <b>Silent since {s.silent ?? 'Nov 14'}</b>
                <span>Last from {s.from}</span>
              </>
            )}
          </div>
          <div className="hlab">
            {days.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="dsec">
        <h4>It may</h4>
        <div className="scopes">
          {SCOPE_KEYS.filter((k) => s.scopes.includes(k)).map((k) => (
            <span key={k} className="scope">
              <Check />
              {SCOPES[k]}
            </span>
          ))}
          <span className="scope no" title="Only a person can open a pull request">
            <Lock />
            Open pull requests · always a person
          </span>
        </div>
      </div>
      <div className="dsec">
        <h4>
          Where it's used <small>seen in the last 7 days</small>
        </h4>
        <div className="uses">
          {s.uses.length ? (
            s.uses.map(([i, k, p, n]) => (
              <div key={k + p} className="use">
                <span className="ui">
                  <UseIconSvg icon={i} />
                </span>
                <span>
                  <b>{k}</b>
                  <small>{p}</small>
                </span>
                <span className="n">{n}</span>
              </div>
            ))
          ) : (
            <div className="use">
              <span className="ui">
                <UseIconSvg icon="term" />
              </span>
              <span>
                <b>Nothing this week</b>
                <small>The last call came from a laptop, not a pipeline.</small>
              </span>
              <span className="n" />
            </div>
          )}
        </div>
      </div>
      <div className="dsec">
        <h4>
          Tokens <small>{s.tokens.length} live · shown once when made</small>
        </h4>
        <div className="toks">
          {s.tokens.map((t) => (
            <div key={t.n + t.end} className={'tok ' + t.st}>
              <span className="lk">
                <Lock />
              </span>
              <span className="tv">
                lcsa_••••••••••••••••{t.end}
                <small>
                  {t.n} · made {t.created} · used {t.used}
                </small>
              </span>
              {t.st === 'grace' ? (
                <>
                  <span className="fade" title="Old token fading out">
                    <i style={{ width: ((t.h ?? 0) / 24) * 100 + '%' }} />
                  </span>
                  <span className="when tag warn">Stops in {t.h}h</span>
                </>
              ) : (
                <>
                  <span />
                  <span className="when tag ok">
                    <i />
                    Live
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="dsec">
        <h4>
          What it did recently <span className="sp" />
          <Link className="btn sm ghost" to={route('/admin/audit')}>
            Open in audit log →
          </Link>
        </h4>
        <div className="acts2">
          {s.log.map(([t, w, ip], i) => (
            <div key={i} className="act">
              <time>{t}</time>
              <span>
                <RichText r={w} />
              </span>
              <small>{ip}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
