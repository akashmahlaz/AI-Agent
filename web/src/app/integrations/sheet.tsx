import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import type { Integration } from './integrations.data'
import { Gl } from './glyphs'
import { GitHubAccounts } from '@/app/github-accounts'

// The manage sheet: a panel from the right with what crosses over between
// the agents and the tool (each permission a line you can cut),
// what is never allowed, the scope, a preview of what the team sees in
// Slack, and the last week's numbers.

const X9 = (
  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)
const X11 = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)
const X12 = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)
const LOCK = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="1.6" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)
const strong = { color: 'var(--ink)', fontWeight: 500 } as const

export function Sheet({
  x,
  onClose,
  onSave,
  onDisconnect,
  onReconnect,
}: {
  x: Integration | null
  onClose: () => void
  onSave: (perms: boolean[], scope: string[]) => void
  onDisconnect: () => void
  onReconnect: () => Promise<void>
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<{ id: string; perms: boolean[]; scope: string[] } | null>(null)
  const [recon, setRecon] = useState(false)
  // A fresh draft each time the sheet opens on an integration.
  if (x?.perms && draft?.id !== x.id) {
    setDraft({ id: x.id, perms: x.perms.map((p) => p.on), scope: [...x.scope!.list] })
    setRecon(false)
  }
  if (!x && draft) setDraft(null)
  const perms = draft?.perms ?? []
  const scope = draft?.scope ?? []
  const setPerms = (f: (l: boolean[]) => boolean[]) => setDraft((d) => d && { ...d, perms: f(d.perms) })
  const setScope = (s: string[]) => setDraft((d) => d && { ...d, scope: s })
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (x && !d.open) {
      d.showModal()
      body.current?.focus()
    }
    if (!x && d.open) d.close()
  }, [x])

  const dirty = !!x && perms.length > 0 && (perms.some((v, i) => v !== x.perms![i]!.on) || scope.join() !== x.scope!.list.join())
  const on = (i: number) => !!perms[i]

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="ig-shT"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close()
      }}
    >
      {x && x.perms && (
        <>
          <div className="sh">
            <Gl id={x.gl} />
            <div>
              <h3 id="ig-shT">
                {x.n}{' '}
                {x.st === 'attn' ? (
                  <span className="tag red">
                    <i />
                    Needs attention
                  </span>
                ) : (
                  <span className="tag ok">
                    <i />
                    Connected
                  </span>
                )}
              </h3>
              <p>{x.by}</p>
            </div>
            <button type="button" className="iconbtn" aria-label="Close" onClick={() => ref.current?.close()}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
          <div className="sbd" ref={body} tabIndex={-1}>
            {x.st === 'attn' && (
              <div className="callout red">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 1 }} aria-hidden>
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 4.8v3.6M8 10.8v.2" />
                </svg>
                <span>
                  <b>Jira revoked our access at 08:12.</b> Someone removed the app or its token in Jira. One automation is waiting with 2 events.
                </span>
                <button
                  type="button"
                  className="btn sm"
                  disabled={recon}
                  onClick={async () => {
                    setRecon(true)
                    await onReconnect()
                    setRecon(false)
                  }}
                >
                  {recon ? (
                    <>
                      <span className="spin" />
                      Waiting for Jira
                    </>
                  ) : (
                    'Reconnect'
                  )}
                </button>
              </div>
            )}
            {x.id === 'github' && (
              <div className="blk" style={{ gap: 8 }}>
                <span className="lab2">Accounts</span>
                <GitHubAccounts c={{ card: 'card', row: 'row', rl: 'rl', rc: 'rc', btn: 'btn sm', red: 'red', foot: 'cfoot' }} />
              </div>
            )}
            <div className="blk" style={{ gap: 8 }}>
              <span className="lab2">
                What crosses over
                <span className="sp" />
                <span className="muted" style={{ fontWeight: 400 }}>
                  Agents can't reach {x.n} on their own
                </span>
              </span>
              <div className="cross">
                <div className="ends">
                  <span>Agents, without the key</span>
                  <span>{x.n}</span>
                </div>
                {x.perms.map((p, i) => (
                  <div key={i} className={cx('perm', !on(i) && 'offp')}>
                    <div>
                      <b>{p.t}</b>
                      <small>{p.s}</small>
                    </div>
                    <div className={'line ' + p.d}>
                      <span className="dotm" />
                      <span className="cut">{X9}</span>
                    </div>
                    {p.lock ? (
                      <span className="lock">
                        {LOCK}
                        {p.lock}
                      </span>
                    ) : (
                      <input
                        type="checkbox"
                        className="sw"
                        checked={on(i)}
                        aria-label={p.t}
                        onChange={(e) => setPerms((l) => l.map((v, k) => (k === i ? e.target.checked : v)))}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div className="blk" style={{ gap: 8 }}>
              <span className="lab2">Never, whatever the settings</span>
              <div className="never">
                {x.never!.map((n) => (
                  <div key={n}>
                    {X12}
                    {n}
                  </div>
                ))}
              </div>
            </div>
            <div className="blk" style={{ gap: 8 }}>
              <span className="lab2">
                {x.scope!.lab}
                <span className="sp" />
                <span className="muted" style={{ fontWeight: 400 }}>
                  {scope.length ? `${scope.length} added` : 'None: nothing can be read'}
                </span>
              </span>
              <Chips x={x} scope={scope} onScope={setScope} />
            </div>
            {x.preview && (
              <div className="blk" style={{ gap: 8 }}>
                <span className="lab2">What your team sees</span>
                <SlackPreview on={on} />
              </div>
            )}
            <div className="blk" style={{ gap: 8 }}>
              <span className="lab2">Last 7 days</span>
              <div className="card">
                <div className="row" style={{ padding: '11px 14px' }}>
                  <div className="rl">
                    <small>
                      <b style={strong}>{x.stats![0].toLocaleString('en-US')}</b> reads · <b style={strong}>{x.stats![1]}</b> actions ·{' '}
                      <b style={{ ...strong, color: x.stats![2] ? 'var(--del)' : 'var(--ink)' }}>{x.stats![2]}</b> refused
                    </small>
                  </div>
                  <div className="rc">
                    <Link className="lnk" style={{ fontSize: 13 }} to={route('/admin/audit')}>
                      See each one
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="sft">
            <button type="button" className="btn red" onClick={onDisconnect}>
              {x.id === 'github' ? 'Disconnect GitHub' : 'Disconnect'}
            </button>
            <span className="sp" />
            {dirty && (
              <span className="muted" style={{ fontSize: 12.5 }}>
                Unsaved changes
              </span>
            )}
            <button type="button" className="btn" onClick={() => ref.current?.close()}>
              Close
            </button>
            <button type="button" className="btn pri" disabled={!dirty} onClick={() => onSave(perms, scope)}>
              Save
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}

function Chips({ x, scope, onScope }: { x: Integration; scope: string[]; onScope: (s: string[]) => void }) {
  const s = x.scope!
  const left = s.more.filter((m) => !scope.includes(m))
  return (
    <div className="chips">
      {scope.map((c) => (
        <span key={c} className={cx('tag', s.mono && 'mono')} style={s.mono ? { fontSize: 12 } : undefined}>
          {c}
          <button type="button" aria-label={`Remove ${c}`} onClick={() => onScope(scope.filter((v) => v !== c))}>
            {X11}
          </button>
        </span>
      ))}
      {left.length > 0 && (
        <select
          className="tag add sel"
          aria-label="Add"
          style={{ width: 'auto', height: 26, padding: '0 26px 0 10px', borderRadius: 7 }}
          value=""
          onChange={(e) => e.target.value && onScope([...scope, e.target.value])}
        >
          <option value="">Add</option>
          {left.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      )}
    </div>
  )
}

/** Slack only: the message the team would see, built from the post, reply and direct-message permissions. */
function SlackPreview({ on }: { on: (i: number) => boolean }) {
  if (!on(2) && !on(3) && !on(4))
    return (
      <div className="card">
        <div className="empty">Nothing is posted to Slack. Tasks still show on the board and in each person’s inbox.</div>
      </div>
    )
  return (
    <div className="prev">
      <span className="bot" />
      <div style={{ flex: 1 }}>
        <div>
          <b>{NAME}</b>
          <span className="apptag">APP</span>
          <span className="tmv">11:24</span>
        </div>
        {on(2) ? (
          <>
            <div className="msg">
              Ready for review in <span className="mono">dukaan-web</span>: <b style={{ fontWeight: 500 }}>Search shows nothing for “atta” on phones</b>
            </div>
            <div className="att">
              <b>+64 −8 · 6 tests added.</b> Search now normalises Hindi and English spellings before matching.
            </div>
            <div className="pbtns">
              <span>Review</span>
              <span>Open pull request</span>
            </div>
          </>
        ) : (
          <div className="msg" style={{ color: 'var(--faint)' }}>
            Task updates are off.
          </div>
        )}
        {on(3) && <div className="thread">1 reply in the thread that started it</div>}
        {on(4) && (
          <div className="thread" style={{ color: 'var(--soft)' }}>
            Also sent directly to Ananya Rao when a decision is needed
          </div>
        )}
      </div>
    </div>
  )
}
