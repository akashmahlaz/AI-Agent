// "Company keys" and "Health, last 30 days": one row per sealed key.
import type { CSSProperties } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { SealedValue } from '@/app/ui-kit/chips'
import { G, POOL, fmt, money } from '@/app/org/data'
import { Glyph } from './glyph'
import { ERRORS, HEALTH, PROVS, keyName, type CompanyKey } from './providers.data'
import type { Mode } from './providers-page'
import { PROV_ID, type ApiHealth } from './providers.api'

const sk = (height: number, width: number | string, more?: CSSProperties) => <span className="sk" style={{ height, width, display: 'block', ...more }} />

export function KeyList({
  mode,
  keys,
  failed,
  newId,
  onAdd,
  onRotate,
  onRemove,
}: {
  mode: Mode
  keys: CompanyKey[]
  failed: string[]
  newId: string | null
  onAdd: () => void
  onRotate: (id: string) => void
  onRemove: (id: string) => void
}) {
  if (mode === 'loading')
    return (
      <div className="card">
        {[0, 1, 2].map((i) => (
          <div className="krow" key={i}>
            <div className="kn">
              <span className="pg sk" />
              <span style={{ display: 'grid', gap: 6 }}>
                <span className="sk" style={{ height: 13, width: 150 }} />
                <span className="sk" style={{ height: 10, width: 110 }} />
              </span>
            </div>
            <div className="kg">{sk(20, 120)}</div>
            <div className="meter">{sk(10, '100%')}</div>
            <div className="req">{sk(12, 70)}</div>
            <div />
          </div>
        ))}
      </div>
    )
  if (!keys.length)
    return (
      <div className="card">
        <div className="empty" style={{ padding: '44px 18px' }}>
          <b style={{ fontWeight: 500, color: 'var(--ink)', display: 'block', fontSize: 15 }}>No company keys yet</b>
          <span style={{ display: 'block', margin: '6px auto 16px', maxWidth: '52ch' }}>
            Until you add one, tasks use the plan’s credits: {fmt(POOL)} a month for each member, shared by everyone. With your own key they use none.
          </span>
          <button type="button" className="btn pri" onClick={onAdd}>
            Add the first key
          </button>
        </div>
      </div>
    )
  return (
    <div className="card">
      <div className="krow hd">
        <span>Key</span>
        <span className="kg">Who may use it</span>
        <span>This month</span>
        <span>Requests</span>
        <span />
      </div>
      {keys.map((k) => {
        const pct = k.bud ? Math.min(100, Math.round((k.spend / k.bud) * 100)) : 0
        const out = failed.includes(k.id) && mode === 'error'
        return (
          <div className={cx('krow', k.id === newId && 'new')} key={k.id} data-row={k.id}>
            <div className="kn">
              <Glyph p={k.p} />
              <span>
                <b>
                  {keyName(k)}{' '}
                  {out && (
                    <span className="tag red">
                      <i />
                      Out of credit
                    </span>
                  )}
                </b>
                <small>
                  <SealedValue tail={k.tail} /> · {k.by}, {k.on}
                </small>
              </span>
            </div>
            <div className="kg chips">
              {k.groups.length === 6 ? (
                <span className="tag">All groups</span>
              ) : (
                k.groups.map((g) => (
                  <span className="tag" key={g}>
                    <i style={{ color: G[g].c }} />
                    {G[g].n}
                  </span>
                ))
              )}
            </div>
            <div className="meter">
              {k.bud ? (
                <>
                  <div className="mt1">
                    <b>{money(k.spend)}</b>
                    <span>of {money(k.bud)}</span>
                  </div>
                  <div className={cx('bar', out ? 'r' : pct >= 80 && 'w')} role="img" aria-label={`${pct}% of budget used`}>
                    <i style={{ width: `${out ? 100 : pct}%` }} />
                  </div>
                  <small>{out ? 'Provider says the credit ran out' : `${pct}% · then: ${k.at.toLowerCase()}`}</small>
                </>
              ) : (
                <>
                  <div className="mt1">
                    <b>Your servers</b>
                    <span>no spend here</span>
                  </div>
                  <small>{fmt(k.req)} requests served in-house</small>
                </>
              )}
            </div>
            <div className="req">
              <b>{fmt(k.req)}</b>
              <small>{k.lat} ms typical</small>
            </div>
            <div className="kact">
              <button type="button" className="btn sm" onClick={() => onRotate(k.id)}>
                Rotate
              </button>
              <button type="button" className="iconbtn" aria-label={`Remove ${keyName(k)}`} onClick={() => onRemove(k.id)}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />
                </svg>
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

const MAINT = 'repeating-linear-gradient(135deg,var(--faint) 0 2px,transparent 2px 4px)'

/** The 30 days from Nov 26, 2026 to today (Dec 25). */
const DAYS = Array.from({ length: 30 }, (_, i) => {
  const dt = new Date(2026, 10, 26 + i)
  return { lab: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), dec: dt.getMonth() === 11 ? dt.getDate() : -1 }
})

/** The live workspace's last 30 days, ending today. */
const liveDays = () =>
  Array.from({ length: 30 }, (_, i) => {
    const dt = new Date(Date.now() - (29 - i) * 864e5)
    return { lab: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }), iso: dt.toISOString().slice(0, 10) }
  })

export function HealthList({ mode, keys, failed, health }: { mode: Mode; keys: CompanyKey[]; failed: string[]; health?: ApiHealth | null }) {
  if (health && mode !== 'loading') return <LiveHealth keys={keys} failed={failed} health={health} />
  if (mode === 'loading')
    return (
      <div className="card">
        {[0, 1, 2].map((i) => (
          <div className="hrow" key={i}>
            <span className="sk" style={{ height: 14, width: 140 }} />
            <span className="sk" style={{ height: 26 }} />
            <span />
            <span />
            <span />
          </div>
        ))}
      </div>
    )
  return (
    <div className="card">
      <div className="hrow hd">
        <span>Provider</span>
        <span>Nov 26 to today</span>
        <span className="hl2" style={{ textAlign: 'right' }}>
          Up
        </span>
        <span className="hl2" style={{ textAlign: 'right' }}>
          Typical
        </span>
        <span className="hp" style={{ textAlign: 'right' }}>
          Errors
        </span>
      </div>
      {keys.map((k) => {
        const h = HEALTH[k.p]
        const live = failed.includes(k.id) && mode === 'error'
        const n = PROVS[k.p].n
        const what = h.x.length ? 'one outage' : h.d.length ? 'one slow day' : h.m.length ? 'one planned maintenance' : 'no problems'
        return (
          <div className="hrow" key={k.id}>
            <span className="kn">
              <Glyph p={k.p} sm />
              <span>
                <b style={{ fontSize: 13.5 }}>{n}</b>
              </span>
            </span>
            <div className="strip" role="img" aria-label={`Daily health for ${n}: ${what}${live ? ', out of credit today' : ''}`}>
              {DAYS.map((d, i) =>
                live && i === DAYS.length - 1 ? (
                  <i key={i} className="x" title="Today: out of credit since 13:48" />
                ) : h.x.includes(d.dec) ? (
                  <i key={i} className="x" title={`${d.lab}: down for 42 min`} />
                ) : h.d.includes(d.dec) ? (
                  <i key={i} className="d" title={`${d.lab}: slow, replies took 3.2 s for 2 hours`} />
                ) : h.m.includes(d.dec) ? (
                  <i key={i} className="m" title={`${d.lab}: planned maintenance, 20 min`} />
                ) : (
                  <i key={i} title={`${d.lab}: answering normally`} />
                ),
              )}
            </div>
            <span className="num hl2">{live ? '99.71' : k.up}%</span>
            <span className="num hl2">{fmt(k.lat)} ms</span>
            <span className="num hp">{k.p === 'an' && live ? '1.92' : ERRORS[k.p]}%</span>
          </div>
        )
      })}
      <div className="hleg">
        <span>
          <i style={{ background: 'color-mix(in srgb,var(--add) 70%,var(--card))' }} />
          Normal
        </span>
        <span>
          <i style={{ background: 'var(--warn)' }} />
          Slow
        </span>
        <span>
          <i style={{ background: 'var(--del)' }} />
          Down
        </span>
        <span>
          <i style={{ background: MAINT }} />
          Planned maintenance
        </span>
        <span style={{ marginLeft: 'auto' }}>Hover a day for details</span>
      </div>
    </div>
  )
}

function LiveHealth({ keys, failed, health }: { keys: CompanyKey[]; failed: string[]; health: ApiHealth }) {
  const days = liveDays()
  // One row per provider, as in the design; several keys of one provider share it.
  const seen = new Set<string>()
  const rows = keys.filter((k) => !seen.has(k.p) && seen.add(k.p))
  return (
    <div className="card">
      <div className="hrow hd">
        <span>Provider</span>
        <span>{days[0]!.lab} to today</span>
        <span className="hl2" style={{ textAlign: 'right' }}>
          Up
        </span>
        <span className="hl2" style={{ textAlign: 'right' }}>
          Typical
        </span>
        <span className="hp" style={{ textAlign: 'right' }}>
          Errors
        </span>
      </div>
      {rows.map((k) => {
        const h = health.providers.find((x) => x.provider === PROV_ID[k.p])
        const cells = new Map((h?.cells ?? []).map((c) => [c.day, c]))
        const down = keys.some((x) => x.p === k.p && failed.includes(x.id))
        const n = PROVS[k.p].n
        const bad = h?.cells.filter((c) => c.state !== 'ok').length ?? 0
        const typical = h?.cells.map((c) => c.typicalMs).filter((v): v is number => v != null).sort((a, b) => a - b)
        const mid = typical && typical.length ? typical[Math.floor(typical.length / 2)]! : null
        return (
          <div className="hrow" key={k.p}>
            <span className="kn">
              <Glyph p={k.p} sm />
              <span>
                <b style={{ fontSize: 13.5 }}>{n}</b>
              </span>
            </span>
            <div className="strip" role="img" aria-label={`Daily health for ${n}: ${h ? (bad ? `${bad} day${bad > 1 ? 's' : ''} with problems` : 'no problems') : 'no requests yet'}${down ? ', failing now' : ''}`}>
              {days.map((d, i) => {
                const c = cells.get(d.iso)
                if (down && i === days.length - 1) return <i key={i} className="x" title="Today: failing now" />
                if (!c) return <i key={i} title={`${d.lab}: no requests`} style={{ opacity: 0.35 }} />
                if (c.state === 'down') return <i key={i} className="x" title={`${d.lab}: down for ${c.downMinutes} min`} />
                if (c.state === 'slow') return <i key={i} className="d" title={`${d.lab}: slow, replies took ${((c.typicalMs ?? 0) / 1000).toFixed(1)} s`} />
                return <i key={i} title={`${d.lab}: answering normally · ${fmt(c.requests)} requests`} />
              })}
            </div>
            <span className="num hl2">{h ? h.up.toFixed(2) : '—'}%</span>
            <span className="num hl2">{mid != null ? `${fmt(mid)} ms` : '—'}</span>
            <span className="num hp">{h ? h.errors.toFixed(2) : '—'}%</span>
          </div>
        )
      })}
      <div className="hleg">
        <span>
          <i style={{ background: 'color-mix(in srgb,var(--add) 70%,var(--card))' }} />
          Normal
        </span>
        <span>
          <i style={{ background: 'var(--warn)' }} />
          Slow
        </span>
        <span>
          <i style={{ background: 'var(--del)' }} />
          Down
        </span>
        <span>
          <i style={{ background: MAINT }} />
          Planned maintenance
        </span>
        <span style={{ marginLeft: 'auto' }}>Hover a day for details</span>
      </div>
    </div>
  )
}
