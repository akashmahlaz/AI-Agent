// Step 3: SCIM provisioning. The address and token to paste into the
// identity provider, the groups it pushes, and the sync log.
import { useState } from 'react'
import { G } from '@/app/org/data'
import { Dialog } from '@/app/ui-kit/dialog'
import { Seg } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { GROUP_PUSH, LOG, LOG_ERROR, LOG_SYNC, SCIM_URL, newToken, type LogLine } from './sso.data'
import { CopyField, useTimers } from './parts'
import { Again, Arrow, No, Ok } from './icons'

export function Scim({
  sso,
  on,
  setOn,
  loading,
  failed,
  toast,
}: {
  /** Single sign-on is connected (SCIM uses the same app). */
  sso: boolean
  on: boolean
  setOn: (on: boolean) => void
  loading: boolean
  /** The "Something failed" state: the token was rejected. */
  failed: boolean
  toast: (msg: string, undo?: () => void) => void
}) {
  const [log, setLog] = useState<LogLine[]>(() => (failed ? [LOG_ERROR, ...LOG] : LOG))
  const [filter, setFilter] = useState<'all' | 'bad'>('all')
  const [syncing, setSyncing] = useState(false)
  const [synced, setSynced] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const { wait } = useTimers()

  const problems = log.filter((l) => l.kind === 'bad').length
  const rows = log.filter((l) => filter === 'all' || l.kind === 'bad')
  const pickFilter = (f: 'all' | 'bad') => {
    setFilter(f)
    setLog((ls) => ls.map((l) => (l.fresh ? { ...l, fresh: false } : l)))
  }

  const sync = async () => {
    setSyncing(true)
    await wait(1400)
    setLog((ls) => [LOG_SYNC, ...ls.map((l) => ({ ...l, fresh: false }))])
    setSyncing(false)
    setSynced(true)
    setFilter('all')
  }

  const toggle = (next: boolean) => {
    setOn(next)
    toast(next ? 'SCIM is on. Okta can add and remove people again.' : 'SCIM is off. People who leave keep access until you remove them in Members.', next ? undefined : () => toggle(true))
  }

  // Locked until single sign-on is connected; dimmed while switched off.
  const bodyStyle = !sso ? { pointerEvents: 'none' as const } : on ? {} : { opacity: 0.45, pointerEvents: 'none' as const }

  return (
    <section className="sec" id="scim" aria-labelledby="hScim">
      <div className="shead">
        <div className="tx">
          <h2 id="hScim">
            <span className="k">3</span>SCIM provisioning
          </h2>
          <p>Your identity provider adds people, updates names and groups, and removes leavers within minutes. Removed people lose their seat on the next invoice.</p>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
          <span>{on ? 'On' : 'Off'}</span>
          <input type="checkbox" className="sw" checked={on} disabled={!loading && !sso} aria-label="SCIM provisioning" onChange={(e) => toggle(e.target.checked)} />
        </label>
      </div>
      <div
        className={cx(!loading && !sso && 'locked')}
        id="scimBody"
        data-why="Connect single sign-on first. SCIM uses the same app in your identity provider."
        style={{ display: 'grid', gap: 12, ...(loading ? {} : bodyStyle) }}
      >
        <div className="card" style={{ padding: '16px 18px', display: 'grid', gap: 14 }}>
          <div className="kv">
            <span>Base URL</span>
            <CopyField value={SCIM_URL} />
            <span>Bearer token</span>
            <div>
              <div className="tokrow">
                <div className="copyf">
                  <code>lcs_••••••••••••••••••••{token ? token.slice(-4) : '7f2a'}</code>
                </div>
                <button type="button" className="btn" onClick={() => setDialog(true)}>
                  Generate new token
                </button>
              </div>
              <small className="muted" style={{ fontSize: 12.5, display: 'block', marginTop: 6 }}>
                {token ? 'Created just now by Akashdeep · not used yet' : 'Created Sep 4 by Akashdeep · last used by Okta 4 minutes ago'}
              </small>
              <div>
                {token && (
                  <div className="reveal" style={{ marginTop: 10 }}>
                    <p>Copy this now. It won{'\u2019'}t be shown again.</p>
                    <CopyField value={token} style={{ background: 'var(--card)' }} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="card">
          <div className="logh">
            <b style={{ fontWeight: 500, fontSize: 14 }}>Group push</b>
            <span className="muted" style={{ fontSize: 12.5 }}>
              Okta groups become groups here
            </span>
            <span className="sp" />
          </div>
          <div>
            {GROUP_PUSH.map(([a, g, n]) => (
              <div className="gm" key={a}>
                <code>{a}</code>
                <Arrow />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <i style={{ width: 8, height: 8, borderRadius: 2, background: G[g].c }} />
                  {G[g].n}
                </span>
                <small>{n} people</small>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="logh">
            <b style={{ fontWeight: 500, fontSize: 14 }}>Sync log</b>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {syncing ? 'Asking Okta for changes\u2026' : synced ? 'Last sync just now' : 'Last sync 4 minutes ago'}
            </span>
            <span className="sp" />
            <Seg
              options={[
                ['all', 'All'],
                [
                  'bad',
                  <>
                    Problems <span className="mono">{problems}</span>
                  </>,
                ],
              ]}
              value={filter}
              onChange={pickFilter}
            />
            <button type="button" className="btn sm" disabled={syncing} onClick={sync}>
              {syncing ? (
                <>
                  <span className="spin" />
                  Syncing
                </>
              ) : (
                'Sync now'
              )}
            </button>
          </div>
          <div>
            {loading ? (
              <div className="empty">
                <span className="spin" />
              </div>
            ) : rows.length ? (
              rows.map((l, i) => (
                <div className={cx('lg', l.fresh && 'new')} key={l.time + l.pre + (l.who ?? '') + i}>
                  <time>{l.time}</time>
                  <span className={cx('li', l.kind)}>{l.kind === 'ok' ? <Ok /> : l.kind === 'bad' ? <No /> : <Again />}</span>
                  <span>
                    <span>
                      {l.pre}
                      {l.who && <b>{l.who}</b>}
                      {l.post}
                    </span>
                    <small>{l.sub}</small>
                  </span>
                  <span className="src">{l.src}</span>
                </div>
              ))
            ) : (
              <div className="empty">No problems in the last 30 days.</div>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={dialog}
        onClose={(v) => {
          setDialog(false)
          if (v !== 'ok') return
          setToken(newToken())
          toast('The old token has stopped working. Paste the new one into Okta.')
        }}
        title="Generate a new SCIM token?"
        sub="The current token stops working straight away. Paste the new one into Okta right after, or provisioning pauses until you do."
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className="btn pri" value="ok">
              Generate token
            </button>
          </>
        }
      />
    </section>
  )
}
