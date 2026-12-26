// Open a ticket: how bad it is (and who will reply by when), what's
// affected, and the case file that assembles itself from the task you pick
// (the special moment: its lines arrive one by one, secrets sealed). On the
// live workspace the case file comes from the server and the ticket is sent.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { AFFECTED, CASES, PROMISES, repoCase, SEVS, SUPPORT_REPOS, TUNDE_BG, type Affected, type CaseFile, type ItemIcon, type Sev } from './support.data'

export const Lock = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

export const Folder = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M2 4.5A1.5 1.5 0 013.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5z" />
  </svg>
)

const ICON: Record<ItemIcon, ReactNode> = {
  task: <path d="M3 4.5h10M3 8h10M3 11.5h6" />,
  repo: <path d="M4 2.5h8v11l-4-2.5-4 2.5z" />,
  box: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" />
      <path d="M6 7V6a2 2 0 014 0v1M5.5 7h5v3.5h-5z" />
    </>
  ),
  agents: (
    <>
      <circle cx="5" cy="6" r="2" />
      <circle cx="11" cy="6" r="2" />
      <path d="M2 13c.4-1.8 1.5-2.7 3-2.7s2.6.9 3 2.7c.4-1.8 1.5-2.7 3-2.7s2.6.9 3 2.7" />
    </>
  ),
  log: (
    <>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
      <path d="M4.5 6.5l2 1.6-2 1.6M8 10h3.5" />
    </>
  ),
}

/** The four agents as the design's small marks. */
const Agents = () => (
  <span className="ag">
    <i className="p1">P</i>
    <i className="p2">C</i>
    <i className="p3">T</i>
    <i className="p4">R</i>
  </span>
)

const sealedCount = (c: CaseFile) => (c.log ?? []).flat().filter((p) => typeof p === 'object' && 'sealed' in p).length

/** The case file: lines arrive one by one; each can be left out. */
function CaseFileView({ c, off, setOff }: { c: CaseFile | null; off: number[]; setOff: (f: (o: number[]) => number[]) => void }) {
  const [shown, setShown] = useState(0)
  const [log, setLog] = useState(false)
  useEffect(() => {
    setShown(0)
    setLog(false)
    if (!c) return
    const ts = c.items.map((_, n) => setTimeout(() => setShown((s) => Math.max(s, n + 1)), reducedMotion() ? 0 : 120 + n * 140))
    return () => ts.forEach(clearTimeout)
  }, [c])

  if (!c)
    return (
      <div className="case">
        <div className="ch">
          <b>Nothing attached</b>
          <span className="sp" />
        </div>
        <div className="none">Fine for questions. If something broke, picking the task saves a round of back-and-forth.</div>
      </div>
    )
  const sealed = sealedCount(c)
  return (
    <div className="case">
      <div className="ch">
        <Folder />
        <span>
          Case file for <b>{c.t}</b>
        </span>
        <span className="sp" />
        <span className="seal">
          <Lock />
          {sealed ? `${sealed} secret${sealed > 1 ? 's' : ''} sealed` : 'Secrets never included'}
        </span>
      </div>
      {c.items.map((it, n) => (
        <label key={it.b + n} className={cx('ci', n < shown && 'in', off.includes(n) && 'off')}>
          <input type="checkbox" checked={!off.includes(n)} aria-label={`Attach ${it.b}`} onChange={(e) => setOff((o) => (e.target.checked ? o.filter((x) => x !== n) : [...o, n]))} />
          <span className="ii">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              {ICON[it.i]}
            </svg>
          </span>
          <span>
            <b>{it.b}</b>
            <small>{it.s}</small>
          </span>
          <span className="x">
            {it.x === 'show' ? (
              <button
                type="button"
                className="btn sm ghost"
                onClick={(e) => {
                  e.preventDefault()
                  setLog((v) => !v)
                }}
              >
                {log ? 'Hide' : 'Preview'}
              </button>
            ) : it.x === 'agents' ? (
              <Agents />
            ) : (
              it.x
            )}
          </span>
        </label>
      ))}
      {c.log && (
        <div className={cx('logbox', !log && 'hidden')}>
          {c.log.map((line, i) => (
            <span key={i}>
              {i > 0 && '\n'}
              {line.map((p, j) =>
                typeof p === 'string' ? (
                  p
                ) : 'err' in p ? (
                  <span key={j} className="e">
                    {p.err}
                  </span>
                ) : (
                  <span key={j} className="s">
                    <Lock /> sealed
                  </span>
                ),
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export interface Sent {
  sev: Sev
  subject: string
  body: string
  /** The repository the ticket is about, if any. */
  repo: string
  /** How many case file lines went with it (0 for none). */
  items: number
  /** The task it's about (live), and the case file lines kept. */
  task?: string | null
  keep?: string[]
}

/** The live workspace: case files from the server, and who gets copies. */
export interface LiveComposer {
  load: (aff: string, repo: string) => Promise<CaseFile | null>
  copies: string
}

/** `sev` lives in the page: the side column lights its reply target. */
export function Composer({ sev, onSev, onSend, live }: { sev: Sev; onSev: (s: Sev) => void; onSend: (s: Sent) => void | Promise<void>; live?: LiveComposer }) {
  const [aff, setAff] = useState<Affected>(live ? (AFFECTED[0]![0]) : 'gst')
  const [repo, setRepo] = useState(SUPPORT_REPOS[0] ?? '')
  const [off, setOff] = useState<number[]>([])
  const [subj, setSubj] = useState('')
  const [body, setBody] = useState('')
  const [bad, setBad] = useState(false)
  const [busy, setBusy] = useState(false)
  const subjRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const [c, setC] = useState<CaseFile | null>(CASES.gst)
  // "Nothing specific" keeps the last placeholder, as the design does.
  const [placeholder, setPlaceholder] = useState('The Coder agent has been installing for 18 minutes')
  useEffect(() => {
    setOff([])
    if (live) {
      let on = true
      setC(null)
      live.load(aff, repo).then(
        (next) => {
          if (!on) return
          setC(next)
          if (next) setPlaceholder(aff === 'repo' ? 'Something is off in ' + next.t : 'What went wrong with “' + next.t + '”')
        },
        () => on && setC(null),
      )
      return () => {
        on = false
      }
    }
    const next = aff === 'repo' ? repoCase(repo) : aff === 'none' ? null : CASES[aff as keyof typeof CASES]
    setC(next)
    if (next) setPlaceholder(aff === 'gst' ? 'The Coder agent has been installing for 18 minutes' : aff === 'repo' ? 'Something is off in ' + next.t : 'What went wrong with “' + next.t + '”')
  }, [aff, repo, live])

  const p = PROMISES[sev]

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const s = subj.trim()
    if (!s) {
      setBad(true)
      subjRef.current?.focus()
      return
    }
    setBusy(true)
    if (live) {
      const keep = c ? c.items.filter((_, n) => !off.includes(n)).map((it) => it.k ?? it.b) : []
      Promise.resolve(onSend({ sev, subject: s, body: body.trim(), repo: aff === 'repo' ? repo : '', items: keep.length, task: aff === 'repo' || aff === 'none' ? null : aff, keep })).then(
        () => {
          setBusy(false)
          setSubj('')
          setBody('')
        },
        () => setBusy(false),
      )
      return
    }
    timer.current = setTimeout(() => {
      const items = c ? c.items.length - off.length : 0
      onSend({ sev, subject: s, body: body.trim(), repo: aff === 'repo' ? repo : c ? c.items[1]!.b : '', items })
      setBusy(false)
      setSubj('')
      setBody('')
    }, 900)
  }

  return (
    <div className="blk">
      <h2>Open a ticket</h2>
      <div className="card">
        <form className="comp" noValidate onSubmit={submit}>
          <div className="fld">
            <span className="lb">How bad is it?</span>
            <div className="sev">
              {SEVS.map((s) => (
                <label key={s.v}>
                  <input type="radio" name="sev" value={s.v} checked={sev === s.v} onChange={() => onSev(s.v)} />
                  <b>
                    <i style={{ background: s.color }} />
                    Sev {s.v}
                  </b>
                  <small>{s.d}</small>
                </label>
              ))}
            </div>
          </div>
          <div className="promise" aria-live="polite">
            <span className="face">
              <span className="av sup" style={p.who === 'TA' || (live && sev <= '2') ? { background: TUNDE_BG } : undefined}>
                {p.who}
              </span>
              <i />
            </span>
            <span className="tx">
              <b key={sev} className="in">
                {p.t}
              </b>
              <small>{p.s}</small>
            </span>
            <span className="when">
              {p.when}
              <small>{p.whenSub}</small>
            </span>
          </div>
          <div className="fld">
            <label htmlFor="aff">What's affected</label>
            <select className="sel" id="aff" value={aff} onChange={(e) => setAff(e.target.value as Affected)}>
              {AFFECTED.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className={cx('fld', aff !== 'repo' && 'hidden')}>
            <label htmlFor="repo">Repository</label>
            <select className="sel" id="repo" value={repo} onChange={(e) => setRepo(e.target.value)}>
              {SUPPORT_REPOS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </div>
          <CaseFileView c={c} off={off} setOff={setOff} />
          <div className="fld">
            <label htmlFor="subj">In one line</label>
            <input
              ref={subjRef}
              className={cx('inp', bad && 'bad')}
              id="subj"
              placeholder={placeholder}
              autoComplete="off"
              value={subj}
              onChange={(e) => {
                setSubj(e.target.value)
                setBad(false)
              }}
            />
            {bad && <span className="err">Say what's wrong in a few words.</span>}
          </div>
          <div className="fld">
            <label htmlFor="body">What you expected, and what happened</label>
            <textarea
              className="inp"
              id="body"
              rows={3}
              placeholder="It usually finishes setup in under two minutes. We added an allowlist entry this morning."
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn pri" type="submit" disabled={busy}>
              {busy ? (
                <>
                  <span className="spin" />
                  Sending
                </>
              ) : (
                'Send to support'
              )}
            </button>
            <small className="muted" style={{ fontSize: 12.5 }}>
              {live ? live.copies : 'Copies go to you and the Payments lead, Meera Iyer.'}
            </small>
          </div>
        </form>
      </div>
    </div>
  )
}
