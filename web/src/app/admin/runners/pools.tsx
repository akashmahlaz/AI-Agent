// Runner pools: one card per pool with its health, capacity, queue and,
// opened, each runner's CPU, memory, tasks, version and heartbeat.
import { useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { NAME } from '@/lib/brand'
import { CLOUD, type Cloud, type Pool } from './runners.data'

const MARK: Record<Cloud, string> = { aws: 'AWS', gcp: 'GC', az: 'Az', own: '' }

/** A cloud's square mark (`.cm`). */
export function CloudMark({ c, sm }: { c: Cloud; sm?: boolean }) {
  return (
    <span className={cx('cm', c, sm && 'sm')} aria-hidden>
      {c === 'own' ? (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="2" y="2.5" width="12" height="4.5" rx="1.4" />
          <rect x="2" y="9" width="12" height="4.5" rx="1.4" />
        </svg>
      ) : (
        MARK[c]
      )}
    </span>
  )
}

export function Pools({
  pools,
  loading,
  regionLabel,
  open,
  onToggle,
  soon,
  onConnect,
  onInstall,
  onDrain,
  onRemove,
  onPing,
}: {
  pools: Pool[]
  loading: boolean
  regionLabel: string
  open: Set<string>
  onToggle: (id: string) => void
  /** Runners aren't out yet for real workspaces. */
  soon?: boolean
  onConnect: () => void
  onInstall: (p: Pool) => void
  onDrain: (p: Pool) => void
  onRemove: (p: Pool) => void
  onPing: () => void
}) {
  return (
    <section className="sec" id="pools" aria-labelledby="hPools">
      <div className="shead">
        <div className="tx">
          <h2 id="hPools">Runner pools</h2>
          <p>A pool is a group of runners in one place. Runners only dial out: no inbound ports, nothing to expose.</p>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {loading ? (
          [0, 1].map((i) => (
            <div key={i} className="card">
              <div className="phd">
                <span className="cm sk" />
                <span style={{ display: 'grid', gap: 6 }}>
                  <span className="sk" style={{ height: 14, width: 200 }} />
                  <span className="sk" style={{ height: 10, width: 260 }} />
                </span>
                <span />
              </div>
              <div className="pst">
                {[0, 1, 2, 3].map((j) => (
                  <div key={j}>
                    <span className="sk" style={{ height: 10, width: 80 }} />
                    <span className="sk" style={{ height: 14, width: 60 }} />
                  </div>
                ))}
              </div>
            </div>
          ))
        ) : pools.length === 0 ? (
          <div className="card">
            <div className="empty" style={{ padding: '40px 18px' }}>
              <b style={{ fontWeight: 500, color: 'var(--ink)', display: 'block', fontSize: 15 }}>No company runners yet</b>
              <span style={{ display: 'block', margin: '6px auto 16px', maxWidth: '56ch' }}>
                Every task runs on {NAME}'s cloud in {regionLabel}, each in its own sandbox.{soon ? '' : ' Connect a pool to run them in your own account instead.'}
              </span>
              <button type="button" className="btn pri" onClick={onConnect}>
                {soon ? 'Ask for early access' : 'Connect a runner pool'}
              </button>
            </div>
          </div>
        ) : (
          pools.map((p) => (
            <PoolCard
              key={p.id}
              p={p}
              open={open.has(p.id)}
              onToggle={() => onToggle(p.id)}
              onInstall={() => onInstall(p)}
              onDrain={() => onDrain(p)}
              onRemove={() => onRemove(p)}
              onPing={onPing}
            />
          ))
        )}
      </div>
    </section>
  )
}

function PoolCard({
  p,
  open,
  onToggle,
  onInstall,
  onDrain,
  onRemove,
  onPing,
}: {
  p: Pool
  open: boolean
  onToggle: () => void
  onInstall: () => void
  onDrain: () => void
  onRemove: () => void
  onPing: () => void
}) {
  const [checking, setChecking] = useState(false)
  const down = p.down
  return (
    <div className="card pool" data-p={p.id}>
      <div className="phd">
        <CloudMark c={p.c} />
        <span>
          <b>
            <span className="mono" style={{ fontSize: 14 }}>
              {p.id}
            </span>
            {down ? (
              <span className="tag red">
                <i />
                Not reporting
              </span>
            ) : p.standby ? (
              <span className="tag">
                <i />
                Standby
              </span>
            ) : (
              <span className="tag ok">
                <i />
                Healthy
              </span>
            )}
          </b>
          <small>
            {CLOUD[p.c]} · {p.where} · {p.scale}
          </small>
        </span>
        <span className="rc">
          <button type="button" className="btn sm" onClick={onInstall}>
            Install command
          </button>
          <button type="button" className="btn sm" onClick={onDrain}>
            {p.draining ? 'Resume' : 'Drain'}
          </button>
          <button type="button" className="iconbtn" aria-label={`Remove pool ${p.id}`} onClick={onRemove}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />
            </svg>
          </button>
        </span>
      </div>
      {down && (
        <div className="errbox" style={{ margin: '0 18px 14px', fontSize: 13 }}>
          <span className="sp">
            <b style={{ fontWeight: 500 }}>No heartbeat from any runner since 14:10.</b> Tasks for this pool are queued, not lost. Usually the runners' outbound connection is blocked;
            check that control.{NAME}.example on port 443 is allowed.
          </span>
          <button
            type="button"
            className="btn sm"
            disabled={checking}
            onClick={() => {
              setChecking(true)
              onPing()
            }}
          >
            {checking ? (
              <>
                <span className="spin" />
                Checking
              </>
            ) : (
              'Check again'
            )}
          </button>
        </div>
      )}
      <div className="pst">
        <div>
          <small>Capacity</small>
          <b>{p.standby ? 'Starts when needed' : down ? `0 of ${p.slots} slots` : `${p.run} of ${p.slots} slots`}</b>
          {p.slots ? (
            <div className="cap" role="img" aria-label={`${p.run} of ${p.slots} slots busy`}>
              <i style={{ flex: p.run }} />
              <i style={{ flex: p.slots - p.run, background: 'transparent' }} />
            </div>
          ) : (
            <div className="cap">
              <i style={{ flex: 1, background: 'transparent' }} />
            </div>
          )}
        </div>
        <div>
          <small>Runners</small>
          <b>{p.standby ? '0 running' : down ? `0 of ${p.runners.length} reporting` : `${p.runners.filter((r) => r[1] !== 'x').length} online`}</b>
        </div>
        <div>
          <small>Queued</small>
          <b style={p.queue ? { color: 'var(--warn)' } : undefined}>{p.queue}</b>
        </div>
        <div>
          <small>Oldest wait</small>
          <b style={p.queue ? { color: 'var(--warn)' } : undefined}>{p.wait}</b>
        </div>
      </div>
      {p.runners.length ? (
        <>
          <button type="button" className="rtog" aria-expanded={open} onClick={onToggle}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M6 3.5L10.5 8 6 12.5" />
            </svg>
            {open ? 'Hide' : 'Show'} {p.runners.length} runners
            <span style={{ marginLeft: 'auto', color: 'var(--faint)', fontSize: 12 }}>Added by {p.added}</span>
          </button>
          <div className={cx('rlist', !open && 'hidden')}>
            <div className="rr hd">
              <span>Runner</span>
              <span>Health</span>
              <span className="c3">CPU</span>
              <span className="c4">Memory</span>
              <span className="c5">Tasks</span>
              <span className="c6">Version</span>
              <span className="c7">Heartbeat</span>
            </div>
            {p.runners.map(([n, h, cpu, mem, t, v, hb]) => {
              const hh = down ? 'x' : h
              return (
                <div key={n} className="rr">
                  <span className="mono">{n}</span>
                  <span className={cx('hdot', hh === 'upd' && 'w', hh === 'x' && 'x')}>
                    <i />
                    {hh === 'upd' ? 'Updating' : hh === 'x' ? 'Silent' : 'Healthy'}
                  </span>
                  <Mini cls="c3" v={cpu} down={down} />
                  <Mini cls="c4" v={mem} down={down} />
                  <span className="mono c5">
                    {down ? 0 : t} / {p.c === 'own' ? 3 : 4}
                  </span>
                  <span className="mono c6" style={{ color: 'var(--faint)' }}>
                    {v}
                  </span>
                  <span className="mono c7" style={{ color: down ? 'var(--del)' : 'var(--faint)' }}>
                    {down ? '22 min ago' : hb}
                  </span>
                </div>
              )
            })}
          </div>
        </>
      ) : (
        <div className="rtog" style={{ cursor: 'default' }}>
          No runners while idle. If the other pools can't take a company-only task within 5 minutes, up to 8 start here.
          <span style={{ marginLeft: 'auto', color: 'var(--faint)', fontSize: 12, whiteSpace: 'nowrap' }}>Added by {p.added}</span>
        </div>
      )}
    </div>
  )
}

function Mini({ cls, v, down }: { cls: string; v: number; down?: boolean }) {
  return (
    <span className={cx('mini', cls)}>
      {down ? '—' : v + '%'}
      <span className="bar">
        <i className={cx(v >= 80 && 'hot')} style={{ width: `${down ? 0 : v}%` }} />
      </span>
    </span>
  )
}
