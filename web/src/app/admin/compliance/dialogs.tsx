// The compliance page's three dialogs: place a legal hold (on a person or a
// repository, with a warning when it would stop a deletion clock), run a
// deletion (type "delete", then the receipt) and log a deletion request.
// Everything happens in the page; nothing is sent anywhere.
import { useEffect, useRef, useState } from 'react'
import { Seg } from '@/app/ui-kit/controls'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { daysBetween, HOLD_REPOS, NAMES, REVIEW_DATES, TODAY, type DeletionRequest, type Hold } from './compliance.data'
import { Snow, Tick } from './icons'

const PEOPLE = NAMES
const MATTER_HINT = 'Shown to admins and in the audit log. Keep details out; a name or number is enough.'

export interface NewHold {
  kind: Hold['kind']
  who: string
  matter: string
  review: string
}

/** Place a legal hold. `forReq` opens it on the person (or repository) of a request. */
export function HoldDialog({
  open,
  forReq,
  reqs,
  holds,
  onClose,
  onPlace,
}: {
  open: boolean
  forReq: DeletionRequest | null
  reqs: DeletionRequest[]
  holds: Hold[]
  onClose: () => void
  onPlace: (h: NewHold) => void
}) {
  const [kind, setKind] = useState<Hold['kind']>('person')
  const [who, setWho] = useState(PEOPLE[0]!)
  const [matter, setMatter] = useState('')
  const [bad, setBad] = useState(false)
  const [review, setReview] = useState(REVIEW_DATES[0]!)
  const matterRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setMatter('')
    setBad(false)
    setReview(REVIEW_DATES[0]!)
    if (forReq?.who === 'A shopper') {
      setKind('repo')
      setWho('data-pipelines')
    } else {
      setKind('person')
      setWho(forReq?.who ?? PEOPLE[0]!)
    }
    const t = setTimeout(() => matterRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [open, forReq])

  const pickKind = (k: Hold['kind']) => {
    setKind(k)
    setWho(k === 'person' ? PEOPLE[0]! : HOLD_REPOS[0]!)
  }

  const open1 = reqs.find((x) => x.who === who && (x.st === 'ready' || x.st === 'finding'))
  const dup = holds.find((h) => h.who === who)

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Place a legal hold"
      sub="Everything it covers is kept exactly as it is: transcripts, logs, audit events and exports. Retention and deletion requests wait."
      left="The person isn't told"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" value="go" disabled={!!dup}>
            Place hold
          </button>
        </>
      }
      onSubmit={(v) => {
        if (v !== 'go') return
        const m = matter.trim()
        if (!m) {
          setBad(true)
          matterRef.current?.focus()
          return false
        }
        onPlace({ kind, who, matter: m, review })
      }}
    >
      <div className="fld">
        <span className="lb">Hold</span>
        <Seg
          options={[
            ['person', 'A person'],
            ['repo', 'A repository'],
          ]}
          value={kind}
          onChange={pickKind}
        />
      </div>
      <div className="fld">
        <label htmlFor="hWho">{kind === 'person' ? 'Person' : 'Repository'}</label>
        <select className="sel" id="hWho" value={who} onChange={(e) => setWho(e.target.value)}>
          {(kind === 'person' ? PEOPLE : HOLD_REPOS).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <span className="hint">{kind === 'person' ? 'Covers everything they started, wrote or changed, even after they leave.' : 'Covers every task, transcript and audit event in this repository.'}</span>
      </div>
      <div className="fld">
        <label htmlFor="hMatter">Matter</label>
        <input
          ref={matterRef}
          className={cx('inp', bad && 'bad')}
          id="hMatter"
          placeholder="Vendor dispute, 2026-14"
          autoComplete="off"
          value={matter}
          onChange={(e) => setMatter(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        <span className={bad ? 'err' : 'hint'}>{bad ? 'Name the matter, so whoever lifts it knows why it’s there.' : MATTER_HINT}</span>
      </div>
      <div className="fld">
        <label htmlFor="hReview">Review on</label>
        <select className="sel" id="hReview" value={review} onChange={(e) => setReview(e.target.value)}>
          {REVIEW_DATES.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <span className="hint">We remind you to check it. It never lifts on its own.</span>
      </div>
      {(dup || open1) && (
        <div className="warnbox">
          {dup ? (
            <span>
              {who} is already under a hold ({dup.matter}).
            </span>
          ) : (
            <>
              <span>
                <Snow />
              </span>
              <span>
                {who} has an open deletion request with {open1!.days - daysBetween(open1!.on, TODAY)} days left. This hold stops its clock.
              </span>
            </>
          )}
        </div>
      )}
    </Dialog>
  )
}

type RunPhase = 'confirm' | 'busy' | 'done'

/** Run a deletion: what it removes, type "delete", then the receipt. */
export function RunDialog({ r, open, onClose, onDone, run }: { r: DeletionRequest | undefined; open: boolean; onClose: () => void; onDone: (id: string) => void; /** The live workspace deletes on the server and gives back the receipt. */ run?: (id: string) => Promise<DeletionRequest> }) {
  const [err, setErr] = useState('')
  const [res, setRes] = useState<DeletionRequest | null>(null)
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState<RunPhase>('confirm')
  const inp = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    setTyped('')
    setPhase('confirm')
    setErr('')
    setRes(null)
    const t = setTimeout(() => inp.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [open])

  if (!r) return null
  const ok = typed.trim().toLowerCase() === 'delete'
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Delete ${r.who}'s data?`}
      sub="This removes it from the workspace and from our backups within 30 days. It can't be brought back."
      left={phase === 'done' ? 'The receipt is in the deletion log report' : 'You get a deletion receipt for your records'}
      actions={
        <>
          {phase !== 'done' && (
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          )}
          {phase === 'done' ? (
            <button className="btn pri" value="close">
              Close
            </button>
          ) : (
            <button className="btn redfill" value="go" disabled={phase === 'busy' || !ok}>
              {phase === 'busy' ? (
                <>
                  <span className="spin" />
                  Deleting
                </>
              ) : (
                'Delete for good'
              )}
            </button>
          )}
        </>
      }
      onSubmit={(v) => {
        if (v !== 'go') return
        setPhase('busy')
        if (run) {
          run(r.id).then(
            (done) => {
              setRes(done)
              onDone(r.id)
              setPhase('done')
            },
            (e: unknown) => {
              setErr(e instanceof Error ? e.message : 'The deletion didn’t run. Try again.')
              setPhase('confirm')
            },
          )
          return false
        }
        timer.current = setTimeout(() => {
          onDone(r.id)
          setPhase('done')
        }, 1100)
        return false
      }}
    >
      {phase === 'done' ? (
        <div className="okbox">
          <Tick />
          <span>
            {res
              ? `Deleted on ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}.${res.backupsClear ? ` Backups roll off by ${res.backupsClear.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.` : ''}`
              : 'Deleted from the workspace on Dec 25 at 10:41. Backups roll off by Jan 24.'}
            <br />
            <span className="mono" style={{ fontSize: 12 }}>
              Receipt {res?.receipt ?? 'del_7c41a9e2'}
            </span>
          </span>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gap: 6 }}>
            {(r.scope ?? []).map(([l, n]) => (
              <div key={l} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5, padding: '8px 12px', border: '1px solid var(--line2)', borderRadius: 10 }}>
                <span>{l}</span>
                <span className="mono" style={{ color: 'var(--soft)' }}>
                  {n}
                </span>
              </div>
            ))}
          </div>
          {r.note && (
            <div className="warnbox">
              <span>{r.note}</span>
            </div>
          )}
          {err && (
            <div className="errbox">
              <span>{err}</span>
            </div>
          )}
          <div className="fld">
            <label htmlFor="rType">
              Type <b>delete</b> to confirm
            </label>
            <input ref={inp} className="inp mono" id="rType" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
        </>
      )}
    </Dialog>
  )
}

export interface NewRequest {
  who: string
  what: string
  /** Days ago it came in. */
  ago: number
  days: number
}

/** Log a deletion request: whose data, what they asked, when, and the deadline. */
export function RequestDialog({ open, onClose, onLog }: { open: boolean; onClose: () => void; onLog: (q: NewRequest) => void }) {
  const [who, setWho] = useState('')
  const [what, setWhat] = useState('')
  const [ago, setAgo] = useState('0')
  const [days, setDays] = useState('30')
  const [bad, setBad] = useState(false)
  const whoRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    setWho('')
    setWhat('')
    setBad(false)
    const t = setTimeout(() => whoRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [open])

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Log a deletion request"
      sub="Write down what was asked and when, so the clock starts on the right day."
      left="We search for matching data next"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" value="go">
            Start the clock
          </button>
        </>
      }
      onSubmit={(v) => {
        if (v !== 'go') return
        const w = who.trim()
        if (!w) {
          setBad(true)
          whoRef.current?.focus()
          return false
        }
        onLog({ who: w, what: what.trim() || 'Erase my personal data', ago: +ago, days: +days })
      }}
    >
      <div className="fld">
        <label htmlFor="qWho">Whose data</label>
        <input
          ref={whoRef}
          className={cx('inp', bad && 'bad')}
          id="qWho"
          placeholder="A name, or “a shopper” if you don't know it"
          autoComplete="off"
          value={who}
          onChange={(e) => setWho(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        {bad && <span className="err">Say whose data this is.</span>}
      </div>
      <div className="fld">
        <label htmlFor="qWhat">What they asked</label>
        <textarea className="inp" id="qWhat" rows={2} placeholder="Erase my personal data" value={what} onChange={(e) => setWhat(e.target.value)} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="fld">
          <label htmlFor="qOn">Received</label>
          <select className="sel" id="qOn" value={ago} onChange={(e) => setAgo(e.target.value)}>
            <option value="0">Today, Dec 25</option>
            <option value="1">Yesterday, Dec 24</option>
            <option value="3">Dec 22</option>
          </select>
        </div>
        <div className="fld">
          <label htmlFor="qDays">Deadline</label>
          <select className="sel" id="qDays" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">30 days</option>
            <option value="45">45 days</option>
            <option value="14">14 days</option>
          </select>
          <span className="hint">Your lawyer knows which applies.</span>
        </div>
      </div>
    </Dialog>
  )
}
