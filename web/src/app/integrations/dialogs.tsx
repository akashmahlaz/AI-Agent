import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { DD_SITES, WEBHOOK_EVENTS, type Integration } from './integrations.data'

// The page's dialogs: connecting a tool (consent, waiting, done or the
// admin-approval failure; a form for webhooks), disconnecting one, and
// asking for a tool that isn't in the directory. Nothing is sent anywhere.

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))
const YES = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const NO = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)
const DONE_IC = (
  <span className="done-ic">
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  </span>
)

function Wait({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="wait">
      {icon}
      <b>{title}</b>
      <p>{text}</p>
    </div>
  )
}

type Phase = { k: 'form' } | { k: 'wait'; t: string; p: string } | { k: 'done'; t: string; p: string } | { k: 'fail' }

export function ConnectDialog({
  x,
  failFirst,
  onClose,
  onConnected,
  onFailed,
  onChoose,
  onToast,
  doConnect,
}: {
  /** The real connect: a webhook made and tested, or the tool's OAuth page. Throws why it failed. */
  doConnect?: (x: Integration, hook?: { url: string; events: string[] }) => Promise<{ status?: number } | void>
  x: Integration | null
  /** The first Teams connect needs an admin's approval. */
  failFirst: boolean
  onClose: () => void
  onConnected: (x: Integration, hookUrl?: string) => void
  onFailed: () => void
  onChoose: (x: Integration) => void
  onToast: (t: string) => void
}) {
  const [phase, setPhase] = useState<Phase>({ k: 'form' })
  const [url, setUrl] = useState('')
  const [urlErr, setUrlErr] = useState('')
  const [events, setEvents] = useState(() => WEBHOOK_EVENTS.map((e) => e[1]))
  const [site, setSite] = useState(DD_SITES[3]!)
  const [shownFor, setShownFor] = useState<string | null>(null)
  const live = useRef(0)
  if (x && shownFor !== x.id) {
    setShownFor(x.id)
    setPhase({ k: 'form' })
    setUrl('')
    setUrlErr('')
    setEvents(WEBHOOK_EVENTS.map((e) => e[1]))
  }
  if (!x && shownFor) setShownFor(null)

  const go = async () => {
    if (!x) return
    const my = ++live.current
    if (x.hook) {
      const v = url.trim()
      const err = !v ? 'Add the address that should receive events.' : !/^https:\/\/[^\s/]+\.[^\s]+/.test(v) ? 'Use a full https:// address. Plain http is refused.' : ''
      setUrlErr(err)
      if (err) return
      setPhase({ k: 'wait', t: 'Sending a test event', p: `To ${v}` })
      let code = 200
      if (doConnect) {
        try {
          const r = await doConnect(x, { url: v, events: WEBHOOK_EVENTS.filter((_, i) => events[i]).map((e) => e[0]) })
          code = r?.status ?? 0
        } catch (e) {
          if (my !== live.current) return
          setPhase({ k: 'form' })
          setUrlErr(e instanceof Error ? e.message : 'Couldn’t save the webhook')
          return
        }
      } else await wait(1300)
      if (my !== live.current) return
      onConnected(x, v)
      setPhase({
        k: 'done',
        t: 'Webhook is on',
        p: code >= 200 && code < 300
          ? `The test event came back with ${code} OK. Your endpoint will get the events you chose.`
          : `The test event didn't arrive${code ? ` (${code})` : ''}. Events are retried for 24 hours, so fix the endpoint and they'll follow.`,
      })
      return
    }
    setPhase({ k: 'wait', t: `Waiting for ${x.n}`, p: 'Finish in the window that opened. We’ll pick it up from there.' })
    if (doConnect && !x.fail) {
      try {
        await doConnect(x)
      } catch (e) {
        if (my !== live.current) return
        setPhase({ k: 'form' })
        onToast(e instanceof Error ? e.message : `Couldn’t start connecting ${x.n}`)
      }
      return
    }
    await wait(1600)
    if (my !== live.current) return
    if (x.fail && failFirst) {
      setPhase({ k: 'fail' })
      onFailed()
      return
    }
    onConnected(x)
    setPhase({
      k: 'done',
      t: `${x.n} is connected`,
      p: x.site ? 'Choose which services the agents may read. Until you do, they can read nothing.' : 'Choose the channels it may post in. Until you do, it posts nowhere.',
    })
  }

  let body: React.ReactNode = null
  let actions: React.ReactNode = null
  if (x && phase.k === 'form' && x.hook) {
    body = (
      <>
        <div className="fld">
          <label htmlFor="ig-whUrl">Endpoint</label>
          <input
            className={cx('inp mono', urlErr && 'bad')}
            id="ig-whUrl"
            placeholder="https://hooks.kirana.example/agents"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          {urlErr && <span className="err">{urlErr}</span>}
        </div>
        <div className="fld">
          <label>Events</label>
          <div className="radios">
            {WEBHOOK_EVENTS.map(([t], i) => (
              <label key={t} className="radio" style={{ padding: '9px 12px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  className="chk"
                  checked={events[i]}
                  style={{ margin: 0 }}
                  onChange={(e) => setEvents((l) => l.map((v, k) => (k === i ? e.target.checked : v)))}
                />
                <b>{t}</b>
              </label>
            ))}
          </div>
        </div>
      </>
    )
    actions = (
      <>
        <button className="btn" value="cancel">
          Cancel
        </button>
        <button className="btn pri" value="go">
          Send a test event
        </button>
      </>
    )
  } else if (x && phase.k === 'form') {
    body = (
      <>
        <div className="consent">
          <div className="cl yes">
            <b>The agents will be able to</b>
            {x.yes!.map((y) => (
              <div key={y}>
                {YES}
                {y}
              </div>
            ))}
          </div>
          <div className="cl no">
            <b>They will never</b>
            {x.no!.map((y) => (
              <div key={y}>
                {NO}
                {y}
              </div>
            ))}
          </div>
        </div>
        {x.site && (
          <div className="fld">
            <label htmlFor="ig-ddSite">Datadog site</label>
            <select className="sel" id="ig-ddSite" value={site} onChange={(e) => setSite(e.target.value)}>
              {DD_SITES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <span className="hint">Where your Datadog account lives.</span>
          </div>
        )}
        <p className="muted" style={{ fontSize: 12.5 }}>
          Only owners and admins can connect integrations. This is recorded in the audit log.
        </p>
      </>
    )
    actions = (
      <>
        <button className="btn" value="cancel">
          Cancel
        </button>
        <button className="btn pri" value="go">
          Continue to {x.n}
        </button>
      </>
    )
  } else if (phase.k === 'wait') {
    body = <Wait icon={<span className="spin" />} title={phase.t} text={phase.p} />
    actions = (
      <button className="btn" value="cancel">
        Cancel
      </button>
    )
  } else if (phase.k === 'done') {
    body = <Wait icon={DONE_IC} title={phase.t} text={phase.p} />
    actions = x?.hook ? (
      <button className="btn pri" value="done">
        Done
      </button>
    ) : (
      <>
        <button className="btn" value="later">
          Later
        </button>
        <button className="btn pri" value="choose">
          Choose {(x?.site ? 'Services' : x?.scope?.lab ?? 'Channels').toLowerCase()}
        </button>
      </>
    )
  } else if (phase.k === 'fail') {
    body = (
      <Wait
        icon={
          <span className="fail-ic">
            <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.8v3.6M8 10.8v.2" />
            </svg>
          </span>
        }
        title="Your Microsoft admin needs to approve this app"
        text="Nothing was connected. Send the approval link to an admin of your Microsoft tenant, then try again."
      />
    )
    actions = (
      <>
        <button className="btn" value="close">
          Close
        </button>
        <button className="btn" value="copy">
          Copy approval link
        </button>
        <button className="btn pri" value="again">
          Try again
        </button>
      </>
    )
  }

  const sub = !x
    ? ''
    : x.hook
      ? 'We sign each event with a secret you can check, and retry for 24 hours if your endpoint is down.'
      : `You'll finish in ${x.n}, then come back here.`

  return (
    <Dialog
      open={x != null}
      className="setup-dlg"
      title={x ? `Connect ${x.n}` : ''}
      sub={sub}
      noValidate
      onClose={() => {
        live.current++
        onClose()
      }}
      onSubmit={(v) => {
        if (v === 'go') {
          void go()
          return false
        }
        if (v === 'copy') {
          onToast('Approval link copied.')
          return false
        }
        if (v === 'again') {
          setPhase({ k: 'form' })
          return false
        }
        if (v === 'choose' && x) setTimeout(() => onChoose(x))
      }}
      actions={actions}
    >
      {body}
    </Dialog>
  )
}

export function DisconnectDialog({ x, onClose, onGo }: { x: Integration | null; onClose: () => void; onGo: () => void }) {
  const deps = x?.deps ?? []
  return (
    <Dialog
      open={x != null}
      className="setup-dlg"
      title={x ? `Disconnect ${x.n}?` : ''}
      sub="Agents lose everything listed under “What crosses over” at once. Tasks keep running without it."
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'go') onGo()
      }}
      actions={
        <>
          <button className="btn" value="cancel">
            Cancel
          </button>
          <button className="btn redfill" value="go">
            Disconnect
          </button>
        </>
      }
    >
      {deps.length ? (
        <div className="callout warn">
          <span>
            <b>
              {deps.length} automation{deps.length === 1 ? '' : 's'} will stop:
            </b>{' '}
            {deps.map((d) => d.replace('{N}', NAME)).join(', ')}.{' '}
            <Link className="lnk" to="/automations">
              Open automations
            </Link>
          </span>
        </div>
      ) : (
        <div className="callout info">No automations use it.</div>
      )}
    </Dialog>
  )
}

export function RequestDialog({ open, name, onClose, onSend }: { open: boolean; name: string; onClose: () => void; onSend?: (tool: string, what: string) => Promise<unknown> }) {
  const [tool, setTool] = useState('')
  const [why, setWhy] = useState('')
  const [errs, setErrs] = useState({ tool: false, why: false })
  const [sent, setSent] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  const toolRef = useRef<HTMLInputElement>(null)
  const whyRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => (name ? whyRef : toolRef).current?.focus())
    return () => clearTimeout(t)
  }, [open, name])
  if (open && !wasOpen) {
    setWasOpen(true)
    setTool(name)
    setWhy('')
    setErrs({ tool: false, why: false })
    setSent(null)
  }
  if (!open && wasOpen) setWasOpen(false)
  return (
    <Dialog
      open={open}
      className="setup-dlg"
      title="Ask for an integration"
      sub="Tell us which tool and what the agents should do there. We read every request."
      noValidate
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'send') return
        const n = tool.trim()
        const w = why.trim()
        setErrs({ tool: !n, why: !w })
        if (n && w) {
          if (onSend) void onSend(n, w).then(() => setSent(n), () => setErrs({ tool: false, why: true }))
          else setSent(n)
        }
        return false
      }}
      actions={
        <>
          <button className="btn" value="cancel" type="submit" formNoValidate>
            {sent ? 'Done' : 'Cancel'}
          </button>
          {!sent && (
            <button className="btn pri" value="send">
              Send request
            </button>
          )}
        </>
      }
    >
      {sent ? (
        <Wait icon={DONE_IC} title="Thanks, we have it" text={`We'll email you when ${sent} is ready, and ask you to try it first.`} />
      ) : (
        <>
          <div className="fld">
            <label htmlFor="ig-rqName">Tool</label>
            <input
              className={cx('inp', errs.tool && 'bad')}
              id="ig-rqName"
              placeholder="For example, Bitbucket or Asana"
              value={tool}
              ref={toolRef}
              onChange={(e) => setTool(e.target.value)}
            />
            {errs.tool && <span className="err">Which tool should we connect?</span>}
          </div>
          <div className="fld">
            <label htmlFor="ig-rqWhy">What should the agents do there?</label>
            <textarea
              className={cx('inp', errs.why && 'bad')}
              id="ig-rqWhy"
              rows={3}
              placeholder="Read failing builds and link pull requests to them."
              value={why}
              ref={whyRef}
              onChange={(e) => setWhy(e.target.value)}
            />
            {errs.why && <span className="err">A sentence helps us build the right permissions.</span>}
          </div>
        </>
      )}
    </Dialog>
  )
}
