// Step 4: enforce company sign-in. Who would be signed out (one square per
// person), the rollout with its warning period and timeline, enforcing now,
// and the break-glass account.
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MEMBERS, ago } from '@/app/org/data'
import { enforceApi, enforcementQuery, providerName, useLiveSso, type ApiEnforcement } from './sso.api'
import { api, getUser, post } from '@/lib/api'
import { errText } from '@/app/org/api'
import { Avatar } from '@/app/ui-kit/avatar'
import { Seg, Switch } from '@/app/ui-kit/controls'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { GRACE, OUTSIDER, dayAfter } from './sso.data'
import { useTimers } from './parts'
import { Padlock, Warn } from './icons'

/** People who still sign in with GitHub only (suspended people don't count). */
const SAMPLE_GH = MEMBERS.filter((m) => m.signin === 'github' && m.status !== 'suspended')

/** A day some days after `from`, as the rollout says it ("January 6"). */
const daysFrom = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
const METHOD: Record<string, string> = { github: 'GitHub', google: 'Google', password: 'A password', none: 'Not signed in yet' }
const minutesAgo = (at: string | null) => (at ? Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)) : 0)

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
  // Live: the workspace's rollout and everyone it touches.
  const liveSso = useLiveSso()
  const qc = useQueryClient()
  const eQ = useQuery({ ...enforcementQuery(liveSso?.ws ?? ''), enabled: !!liveSso })
  const en: ApiEnforcement | undefined = liveSso ? eQ.data : undefined
  const synced = useRef(false)
  useEffect(() => {
    if (!en || synced.current) return
    synced.current = true
    setGrace(en.graceDays)
    setEnforced(!!en.enforcedAt)
    setExt(en.allowExternal)
  }, [en, setGrace, setEnforced])
  const domain = en?.domain ?? (liveSso ? '' : 'kirana.example')
  // The live workspace's own names; the design's sample otherwise.
  const idp = liveSso ? providerName(liveSso.data.connection) : 'Okta'
  const wsn = liveSso ? liveSso.name || 'the workspace' : 'Kirana Labs'
  const owner = en?.people.find((p) => p.owner)?.n ?? (liveSso ? 'The owner' : 'Akashdeep')
  const from = en?.savedAt && en.graceDays === grace ? new Date(en.savedAt) : new Date()
  const after = (d: number) => (en ? daysFrom(from, d) : dayAfter(d))
  // Who would be signed out: not on single sign-on, not suspended, not the owner (the way in if it's down).
  const affected = en ? en.people.filter((p) => p.method !== 'oidc' && !p.suspended && !p.owner && (!p.outside || !ext)) : []
  const GH = en ? affected.map((p) => ({ n: p.n, last: minutesAgo(p.seen), id: p.id, how: METHOD[p.method] ?? 'Another sign-in' })) : liveSso ? [] : SAMPLE_GH.map((m) => ({ n: m.n, last: m.last, id: '', how: 'GitHub' }))

  const end = after(grace)
  const left = GH.filter((m) => !fixed.has(m.n))
  const squares = en
    ? en.people.map((p) => [p.e, p.suspended ? 'sus' : p.method === 'oidc' || p.owner ? '' : p.outside && ext ? 'ext' : 'gh'] as const)
    : liveSso
      ? []
      : [
        ...MEMBERS.map((m) => [m.n, m.status === 'suspended' ? 'sus' : m.signin === 'github' ? (fixed.has(m.n) ? 'fixd' : 'gh') : ''] as const),
        [OUTSIDER.e, 'ext'] as const,
      ]

  const remind = (n: string, id: string) => {
    setSent((s) => new Set(s).add(n))
    if (liveSso && id) {
      enforceApi.remind(liveSso.ws, id).then(
        () => toast('Sent ' + n.split(' ')[0] + ' a link to sign in with single sign-on'),
        (e: unknown) => {
          setSent((s) => {
            const x = new Set(s)
            x.delete(n)
            return x
          })
          toast(e instanceof Error ? e.message : 'Couldn\u2019t send it. Try again.')
        },
      )
      return
    }
    toast('Sent ' + n.split(' ')[0] + ' a link to connect Okta')
    later(() => setFixed((f) => new Set(f).add(n)), 1800)
  }
  const refresh = () => liveSso && void qc.invalidateQueries({ queryKey: ['workspace', liveSso.ws, 'sso-enforcement'] })
  const openEnforce = () => {
    setTyped('')
    setTypeErr(false)
    setDialog(true)
  }
  // Live: the owner's own way in when company sign-in is down: their
  // password with two-step codes, and how many recovery codes are left.
  const meOwner = !!en && en.people.some((p) => p.owner && p.id === getUser()?.id)
  const tsQ = useQuery({ queryKey: ['me-two-step'], queryFn: () => api<{ enabled: boolean; recoveryCodesLeft: number }>('/me/two-step'), enabled: meOwner })
  const ts = meOwner ? tsQ.data : undefined
  const [codesOpen, setCodesOpen] = useState(false)
  const [code, setCode] = useState('')
  const [codeErr, setCodeErr] = useState<string | null>(null)
  const [fresh, setFresh] = useState<string[] | null>(null)
  const testBg = () => {
    if (liveSso) {
      if (!meOwner) return toast('Only the owner can test their own way in.')
      setBgTesting(true)
      void tsQ.refetch().then((r) => {
        setBgTesting(false)
        const d = r.data
        toast(d?.enabled ? `Your way in works: two-step is on, with ${d.recoveryCodesLeft} recovery codes left.` : 'Two-step sign-in is off for you. Turn it on in Security so this way in is protected.')
      })
      return
    }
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
              {loading ? '' : enforced ? 'Enforced' : grace ? `Starts ${end}` : 'Not scheduled'}
            </span>
          </h2>
          <p>Make {idp} the only way into {wsn} for anyone with a verified address. Roll it out with a warning period, and keep one way in for the owner if {idp} ever goes down.</p>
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
              Signs in with {idp}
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
                        <small>{done ? `Signed in with ${idp} just now` : `${m.how} only · last active ` + ago(m.last).toLowerCase()}</small>
                      </span>
                      {done ? (
                        <span className="tag ok">
                          <i />
                          Ready
                        </span>
                      ) : (
                        <button type="button" className="btn sm" disabled={sent.has(m.n)} onClick={() => remind(m.n, m.id)}>
                          {sent.has(m.n) ? 'Sent' : 'Remind'}
                        </button>
                      )}
                    </div>
                  )
                })}
                {!ext && !en && (
                  <div className="lr">
                    <Avatar name={OUTSIDER.n} size="sm" />
                    <span className="lgrow">
                      {OUTSIDER.e}
                      <small>Outside collaborator · would need an {idp} account</small>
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
          <div className="tl">{!loading && <Timeline idp={idp} grace={grace} people={GH.length} after={after} sent={en?.remindedAt ? daysFrom(new Date(en.remindedAt), 0) : en ? null : 'December 23'} domain={domain} />}</div>
          <div className="row" style={{ padding: 0, gap: 14, marginBottom: 12 }}>
            <div className="rl">
              <b>Outside collaborators keep GitHub</b>
              <small>{en ? `Addresses outside ${domain}.` : 'dev.patel@contractor.example and other non-kirana.example addresses.'}</small>
            </div>
            <Switch checked={ext} onChange={setExt} label="Outside collaborators keep GitHub sign-in" />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn pri"
              disabled={enforced}
              onClick={() => {
                const msg = grace ? `Saved. ${idp} becomes required on ${end}; reminders go out automatically.` : 'Saved. Use Enforce now when you\u2019re ready.'
                if (!liveSso) return toast(msg)
                enforceApi.save(liveSso.ws, grace, ext).then(
                  (r) => {
                    qc.setQueryData(['workspace', liveSso.ws, 'sso-enforcement'], r)
                    toast(msg)
                  },
                  (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn\u2019t save it. Try again.'),
                )
              }}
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
            {liveSso ? (
              <>
                If {idp} goes down, <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{owner}</b> can still sign in{' '}
                {ts?.enabled
                  ? `with their password and two-step codes. ${ts.recoveryCodesLeft} of 10 recovery codes left.`
                  : ts
                    ? 'with their password. Turn on two-step sign-in in Security to protect that way in.'
                    : 'their usual way: the owner is never locked out by enforcement.'}{' '}
                Every sign-in is written to the audit log.
              </>
            ) : (
              <>
                If Okta goes down, <b style={{ fontWeight: 500, color: 'var(--ink)' }}>Akashdeep</b> can still sign in with a password and a security key. 8 of 10 recovery codes left. Every use is written to the audit log and emails every admin.
              </>
            )}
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
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              if (!liveSso) return toast('10 new recovery codes are ready to download. The old ones stopped working.')
              if (!meOwner) return toast('Only the owner can renew their own recovery codes.')
              if (!ts?.enabled) return toast('Turn on two-step sign-in in Security first; recovery codes come with it.')
              setCode('')
              setCodeErr(null)
              setFresh(null)
              setCodesOpen(true)
            }}
          >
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
          if (typed.trim().toLowerCase() !== domain.toLowerCase()) {
            setTypeErr(true)
            typeRef.current?.focus()
            return false
          }
          setEnforced(true)
          if (!liveSso) return void toast('Okta is now the only way into Kirana Labs. The break-glass account still works.')
          enforceApi.enforce(liveSso.ws, typed.trim()).then(
            (r) => {
              toast(`Single sign-on is now the only way in. ${r.signedOut ? `${r.signedOut} ${r.signedOut === 1 ? 'session was' : 'sessions were'} signed out. ` : ''}The owner's sign-in still works.`)
              refresh()
            },
            (e: unknown) => {
              setEnforced(false)
              toast(e instanceof Error ? e.message : 'Couldn\u2019t enforce it. Try again.')
            },
          )
        }}
        title={`Enforce ${idp} sign-in now?`}
        sub={`Everyone with a ${domain} address must sign in through ${idp} from this moment.`}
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
                <b style={{ fontWeight: 500 }}>{left.map((m) => m.n).join(', ')}</b> will be signed out and can{'\u2019'}t get back in until they have {idp}.
              </>
            ) : (
              `Everyone already signs in with ${idp}. Nobody will be signed out.`
            )}
          </span>
        </div>
        <div className="fld">
          <label htmlFor="enfType">
            Type <b className="mono">{domain}</b> to confirm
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

      <Dialog
        open={codesOpen}
        noValidate
        onClose={() => setCodesOpen(false)}
        title={fresh ? 'Your new recovery codes' : 'New recovery codes'}
        sub={fresh ? 'Each works once. Keep them somewhere safe; they won\u2019t be shown again.' : 'Enter a code from your authenticator app. The old recovery codes stop working straight away.'}
        actions={
          fresh ? (
            <>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  const a = document.createElement('a')
                  a.href = URL.createObjectURL(new Blob([fresh.join('\n') + '\n'], { type: 'text/plain' }))
                  a.download = 'recovery-codes.txt'
                  a.click()
                  URL.revokeObjectURL(a.href)
                }}
              >
                Download
              </button>
              <button className="btn pri" value="cancel">
                Done
              </button>
            </>
          ) : (
            <>
              <button className="btn" value="cancel" formNoValidate>
                Cancel
              </button>
              <button className="btn pri" value="ok">
                Make new codes
              </button>
            </>
          )
        }
        onSubmit={(v) => {
          if (v !== 'ok' || fresh) return
          if (!/^[\w-]{6,12}$/.test(code.trim())) {
            setCodeErr('Enter the 6-digit code from your app.')
            return false
          }
          post<{ recoveryCodes: string[] }>('/me/two-step/recovery-codes', { code: code.trim() }).then(
            (r) => {
              setFresh(r.recoveryCodes)
              void qc.invalidateQueries({ queryKey: ['me-two-step'] })
              toast('10 new recovery codes are ready. The old ones stopped working.')
            },
            (e: unknown) => setCodeErr(errText(e)),
          )
          return false
        }}
      >
        {fresh ? (
          <div className="reveal">
            <code className="mono" style={{ whiteSpace: 'pre', lineHeight: 1.7 }}>
              {fresh.join('\n')}
            </code>
          </div>
        ) : (
          <div className="fld">
            <label htmlFor="bgCode">Code from your app</label>
            <input className={cx('inp mono', codeErr && 'bad')} id="bgCode" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
            {codeErr && <span className="err">{codeErr}</span>}
          </div>
        )}
      </Dialog>
    </section>
  )
}

function Timeline({ grace, people, after, sent, domain, idp }: { grace: number; people: number; after: (d: number) => string; sent: string | null; domain: string; idp: string }) {
  if (grace === 0)
    return (
      <div className="now">
        <b>The moment you enforce</b>
        <small>Everyone without {idp} is signed out. Their running tasks keep going.</small>
      </div>
    )
  return (
    <>
      <div className="past">
        <b>{sent ?? 'When you save'}</b>
        <small>Heads-up email {sent ? 'sent' : 'goes'} to the {people} people still on GitHub.</small>
      </div>
      <div className="now">
        <b>Today</b>
        <small>A banner in their sidebar shows the date and a one-click {idp} link.</small>
      </div>
      {grace > 5 && (
        <div>
          <b>{after(grace - 4)}</b>
          <small>Second reminder to anyone not ready.</small>
        </div>
      )}
      <div className="end">
        <b>{after(grace)}</b>
        <small>{idp} becomes the only way in for {domain}.</small>
      </div>
    </>
  )
}
