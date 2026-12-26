// Step 3: SCIM provisioning. The address and token to paste into the
// identity provider, the groups it pushes, and the sync log.
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { errText } from '@/app/org/api'
import { providerName, scimApi, scimQuery, useLiveSso, type ApiScim } from './sso.api'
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
  // Live: the workspace's own switch, token, groups and log.
  const live = useLiveSso()
  const qc = useQueryClient()
  const q = useQuery({ ...scimQuery(live?.ws ?? ''), enabled: !!live })
  const d = live ? q.data : undefined
  const idp = live ? providerName(live.data.connection) : 'Okta'
  const [log, setLog] = useState<LogLine[]>(() => (live ? [] : failed ? [LOG_ERROR, ...LOG] : LOG))
  useEffect(() => {
    if (d) {
      setLog(d.log.map(toLine))
      setOn(d.enabled)
    }
  }, [d, setOn])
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
    if (live) {
      // SCIM is pushed by the provider: this reads the latest of it again.
      await q.refetch()
      setSyncing(false)
      setSynced(true)
      setFilter('all')
      return
    }
    await wait(1400)
    setLog((ls) => [LOG_SYNC, ...ls.map((l) => ({ ...l, fresh: false }))])
    setSyncing(false)
    setSynced(true)
    setFilter('all')
  }

  const toggle = (next: boolean) => {
    setOn(next)
    const said = next ? `SCIM is on. ${idp === 'your identity provider' ? 'Your identity provider' : idp} can add and remove people again.` : 'SCIM is off. People who leave keep access until you remove them in Members.'
    if (live)
      return void scimApi.enable(live.ws, next).then(
        () => {
          toast(said, next ? undefined : () => toggle(true))
          void qc.invalidateQueries({ queryKey: ['workspace', live.ws, 'scim'] })
        },
        (e: unknown) => {
          setOn(!next)
          toast(errText(e))
        },
      )
    toast(said, next ? undefined : () => toggle(true))
  }
  const last = d?.log[0]?.at
  const tokenNote = !live
    ? token
      ? 'Created just now by Akashdeep · not used yet'
      : 'Created Sep 4 by Akashdeep · last used by Okta 4 minutes ago'
    : token
      ? 'Created just now · not used yet'
      : d?.token
        ? `Created ${new Date(d.token.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${d.token.by ? ` by ${d.token.by}` : ''} · ${d.token.lastUsedAt ? `last used by ${idp} ${agoWords(d.token.lastUsedAt)}` : 'not used yet'}`
        : 'No token yet. Generate one and paste it into your identity provider.'
  const pushed = d ? d.groups.filter((g) => g.idpGroup) : null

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
            <CopyField value={live ? (d?.baseUrl ?? 'Give the workspace an address first') : SCIM_URL} />
            <span>Bearer token</span>
            <div>
              <div className="tokrow">
                <div className="copyf">
                  <code>{live && !token && !d?.token ? 'No token yet' : `lcs_••••••••••••••••••••${token ? token.slice(-4) : live ? (d?.token?.last4 ?? '') : '7f2a'}`}</code>
                </div>
                <button type="button" className="btn" onClick={() => setDialog(true)}>
                  Generate new token
                </button>
              </div>
              <small className="muted" style={{ fontSize: 12.5, display: 'block', marginTop: 6 }}>
                {tokenNote}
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
              {live ? `${idp === 'your identity provider' ? 'Your provider\u2019s' : idp} groups become groups here` : 'Okta groups become groups here'}
            </span>
            <span className="sp" />
          </div>
          <div>
            {pushed && !pushed.length && <div className="empty">No groups pushed yet. Push groups from your identity provider and they show up here.</div>}
            {pushed?.map((g) => (
              <div className="gm" key={g.id}>
                <code>{g.idpGroup}</code>
                <Arrow />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <i style={{ width: 8, height: 8, borderRadius: 2, background: g.colour }} />
                  {g.name}
                </span>
                <small>{g.members} {g.members === 1 ? 'person' : 'people'}</small>
              </div>
            ))}
            {!pushed && GROUP_PUSH.map(([a, g, n]) => (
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
              {live
                ? syncing
                  ? 'Reading the latest\u2026'
                  : last
                    ? `Last sync ${agoWords(last)}`
                    : 'Nothing synced yet'
                : syncing
                  ? 'Asking Okta for changes\u2026'
                  : synced
                    ? 'Last sync just now'
                    : 'Last sync 4 minutes ago'}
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
              <div className="empty">{filter === 'bad' || !live ? 'No problems in the last 30 days.' : 'Nothing yet. Each request your provider sends shows up here.'}</div>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={dialog}
        onClose={(v) => {
          setDialog(false)
          if (v !== 'ok') return
          if (live)
            return void scimApi.token(live.ws).then(
              (t) => {
                setToken(t.token)
                toast(`The old token has stopped working. Paste the new one into ${idp}.`)
                void qc.invalidateQueries({ queryKey: ['workspace', live.ws, 'scim'] })
              },
              (e: unknown) => toast(errText(e)),
            )
          setToken(newToken())
          toast('The old token has stopped working. Paste the new one into Okta.')
        }}
        title="Generate a new SCIM token?"
        sub={`The current token stops working straight away. Paste the new one into ${idp} right after, or provisioning pauses until you do.`}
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

/** "4 minutes ago", "yesterday". */
function agoWords(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 1440 ? `${Math.round(m / 60)} hours ago` : m < 2880 ? 'yesterday' : `${Math.round(m / 1440)} days ago`
}

/** A server log line as the design draws it. */
function toLine(l: ApiScim['log'][number]): LogLine {
  const d = new Date(l.at)
  const today = d.toDateString() === new Date().toDateString()
  return {
    time: today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    kind: l.kind === 'ok' ? 'ok' : l.kind === 'problem' ? 'bad' : 'inf',
    pre: l.text,
    sub: l.detail,
    src: l.request,
  }
}
