// Step 4: enforce company sign-in. Who would be signed out (one square per
// person), the rollout with its warning period and timeline, enforcing now,
// and the break-glass account.
import { useRef, useState } from 'react'
import { MEMBERS, ago } from '@/app/org/data'
import { Avatar } from '@/app/ui-kit/avatar'
import { Seg, Switch } from '@/app/ui-kit/controls'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { GRACE, OUTSIDER, dayAfter } from './sso.data'
import { useTimers } from './parts'
import { Padlock, Warn } from './icons'

/** People who still sign in with GitHub only (suspended people don't count). */
const GH = MEMBERS.filter((m) => m.signin === 'github' && m.status !== 'suspended')

export function Enforce({
  grace,
  setGrace,
  enforced,
  setEnforced,
  ready,
  domOk,
  loading,
  toast,
}: {
  grace: number
  setGrace: (g: number) => void
  enforced: boolean
  setEnforced: (v: boolean) => void
  /** Single sign-on is connected and a domain verified. */
  ready: boolean
  domOk: boolean
  loading: boolean
  toast: (msg: string) => void
}) {
  const [fixed, setFixed] = useState<Set<string>>(new Set())
  const [sent, setSent] = useState<Set<string>>(new Set())
  const [ext, setExt] = useState(true)
  const [dialog, setDialog] = useState(false)
  const [typed, setTyped] = useState('')
  const [typeErr, setTypeErr] = useState(false)
  const [bgTesting, setBgTesting] = useState(false)
  const { later } = useTimers()
  const typeRef = useRef<HTMLInputElement>(null)

  const end = dayAfter(grace)
  const left = GH.filter((m) => !fixed.has(m.n))
  const squares = [
    ...MEMBERS.map((m) => [m.n, m.status === 'suspended' ? 'sus' : m.signin === 'github' ? (fixed.has(m.n) ? 'fixd' : 'gh') : ''] as const),
    [OUTSIDER.e, 'ext'] as const,
  ]

  const remind = (n: string) => {
    setSent((s) => new Set(s).add(n))
    toast('Sent ' + n.split(' ')[0] + ' a link to connect Okta')
    later(() => setFixed((f) => new Set(f).add(n)), 1800)
  }
  const openEnforce = () => {
    setTyped('')
    setTypeErr(false)
    setDialog(true)
  }
  const testBg = () => {
    setBgTesting(true)
    later(() => {
      setBgTesting(false)
      toast('Break-glass sign-in works. Logged to the audit log and emailed to 4 admins.')
    }, 1600)
  }

  const dot = <i style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />
  const lockWhy = !domOk ? 'Verify a domain and connect single sign-on before you enforce it.' : 'Connect single sign-on before you enforce it.'

  return (
    <section className="sec" id="enforce" aria-labelledby="hEnf">
      <div className="shead">
        <div className="tx">
          <h2 id="hEnf">
            <span className="k">4</span>Enforce company sign-in{' '}
            <span className={cx('state-badge', enforced && 'ok')}>
              {dot}
              {loading ? 'Starts January 6' : enforced ? 'Enforced' : grace ? `Starts ${end}` : 'Not scheduled'}
            </span>
          </h2>
          <p>Make Okta the only way into Kirana Labs for anyone with a verified address. Roll it out with a warning period, and keep one way in for the owner if Okta ever goes down.</p>
        </div>
      </div>
      <div className={cx('card enf', !loading && !ready && 'locked')} data-why={lockWhy}>
        <div>
          <div className="big1">
            {loading ? (
              <>
                4 <em>people would be signed out today</em>
              </>
            ) : enforced ? (
              <>
                0 <em>people locked out · enforced</em>
              </>
            ) : left.length ? (
              <>
                {left.length}{' '}
                <em>
                  {left.length === 1 ? 'person' : 'people'} would be signed out {grace ? 'on ' + end : 'today'}
                </em>
              </>
            ) : (
              <>
                0 <em>people affected. Everyone is ready.</em>
              </>
            )}
          </div>
          <div className="who48" aria-hidden="true">
            {!loading && squares.map(([n, c]) => <i key={n} className={c || undefined} title={n} />)}
          </div>
          <div className="wkey">
            <span>
              <i />
              Signs in with Okta
            </span>
            <span>
              <i className="gh" />
              GitHub only
            </span>
            <span>
              <i className="ext" />
              Outside your domain, unaffected
            </span>
            <span>
              <i className="sus" />
              Suspended
            </span>
          </div>
          <div className="lock">
            {!loading && (
              <>
                {GH.map((m) => {
                  const done = fixed.has(m.n)
                  return (
                    <div className={cx('lr', done && 'done')} key={m.n}>
                      <Avatar name={m.n} size="sm" />
                      <span className="lgrow">
                        {m.n}
                        <small>{done ? 'Signed in with Okta just now' : 'GitHub only · last active ' + ago(m.last).toLowerCase()}</small>
                      </span>
                      {done ? (
                        <span className="tag ok">
                          <i />
                          Ready
                        </span>
                      ) : (
                        <button type="button" className="btn sm" disabled={sent.has(m.n)} onClick={() => remind(m.n)}>
                          {sent.has(m.n) ? 'Sent' : 'Remind'}
                        </button>
                      )}
                    </div>
                  )
                })}
                {!ext && (
                  <div className="lr">
                    <Avatar name={OUTSIDER.n} size="sm" />
                    <span className="lgrow">
                      {OUTSIDER.e}
                      <small>Outside collaborator · would need an Okta account</small>
                    </span>
                    <span className="tag warn">Affected</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <div>
          <b style={{ fontWeight: 500, display: 'block', marginBottom: 12 }}>Rollout</b>
          <div className="fld" style={{ marginBottom: 14 }}>
            <span className="lb">Warning period</span>
            <Seg options={GRACE} value={String(loading ? 12 : grace)} onChange={(g) => setGrace(+g)} />
          </div>
          <div className="tl">{!loading && <Timeline grace={grace} />}</div>
          <div className="row" style={{ padding: 0, gap: 14, marginBottom: 12 }}>
            <div className="rl">
              <b>Outside collaborators keep GitHub</b>
              <small>dev.patel@contractor.example and other non-kirana.example addresses.</small>
            </div>
            <Switch checked={ext} onChange={setExt} label="Outside collaborators keep GitHub sign-in" />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn pri"
              disabled={enforced}
              onClick={() => toast(grace ? `Saved. Okta becomes required on ${end}; reminders go out automatically.` : 'Saved. Use Enforce now when you\u2019re ready.')}
            >
              Save rollout
            </button>
            <button type="button" className="btn red" disabled={enforced} onClick={openEnforce}>
              Enforce now
            </button>
          </div>
        </div>
      </div>
      <div className={cx('card bg', !loading && !ready && 'locked')} data-why="Set up after single sign-on.">
        <span className="gi">
          <Padlock />
        </span>
        <span>
          <b>Break-glass account</b>
          <small>
            If Okta goes down, <b style={{ fontWeight: 500, color: 'var(--ink)' }}>Akashdeep</b> can still sign in with a password and a security key. 8 of 10 recovery codes left. Every use is written to the audit log and emails every admin.
          </small>
        </span>
        <span className="rc">
          <button type="button" className="btn" disabled={bgTesting} onClick={testBg}>
            {bgTesting ? (
              <>
                <span className="spin" />
                Waiting for your key
              </>
            ) : (
              'Test it'
            )}
          </button>
          <button type="button" className="btn ghost" onClick={() => toast('10 new recovery codes are ready to download. The old ones stopped working.')}>
            New recovery codes
          </button>
        </span>
      </div>

      <Dialog
        open={dialog}
        noValidate
        onClose={() => setDialog(false)}
        onSubmit={(v) => {
          if (v !== 'ok') return
          if (typed.trim().toLowerCase() !== 'kirana.example') {
            setTypeErr(true)
            typeRef.current?.focus()
            return false
          }
          setEnforced(true)
          toast('Okta is now the only way into Kirana Labs. The break-glass account still works.')
        }}
        title="Enforce Okta sign-in now?"
        sub="Everyone with a kirana.example address must sign in through Okta from this moment."
        left="Running tasks keep going."
        actions={
          <>
            <button className="btn" value="cancel" formNoValidate>
              Cancel
            </button>
            <button className="btn redfill" value="ok">
              Enforce now
            </button>
          </>
        }
      >
        <div className="warnbox">
          <Warn s={15} style={{ marginTop: 1, flex: 'none' }} />
          <span>
            {left.length ? (
              <>
                <b style={{ fontWeight: 500 }}>{left.map((m) => m.n).join(', ')}</b> will be signed out and can{'\u2019'}t get back in until they have Okta.
              </>
            ) : (
              'Everyone already signs in with Okta. Nobody will be signed out.'
            )}
          </span>
        </div>
        <div className="fld">
          <label htmlFor="enfType">
            Type <b className="mono">kirana.example</b> to confirm
          </label>
          <input
            ref={typeRef}
            className={cx('inp mono', typeErr && 'bad')}
            id="enfType"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          {typeErr && <span className="err">That doesn't match the domain.</span>}
        </div>
      </Dialog>
    </section>
  )
}

function Timeline({ grace }: { grace: number }) {
  if (grace === 0)
    return (
      <div className="now">
        <b>The moment you enforce</b>
        <small>Everyone without Okta is signed out. Their running tasks keep going.</small>
      </div>
    )
  return (
    <>
      <div className="past">
        <b>December 23</b>
        <small>Heads-up email sent to the {GH.length} people still on GitHub.</small>
      </div>
      <div className="now">
        <b>Today</b>
        <small>A banner in their sidebar shows the date and a one-click Okta link.</small>
      </div>
      {grace > 5 && (
        <div>
          <b>{dayAfter(grace - 4)}</b>
          <small>Second reminder to anyone not ready.</small>
        </div>
      )}
      <div className="end">
        <b>{dayAfter(grace)}</b>
        <small>Okta becomes the only way in for kirana.example.</small>
      </div>
    </>
  )
}
