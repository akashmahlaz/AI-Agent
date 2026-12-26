import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { NAME } from '@/lib/brand'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import {
  AGS,
  ANY,
  APPR,
  BRANCHES,
  EV,
  PR_BRANCH,
  REPO_CHOICES,
  TRIG,
  cap,
  type AgentSet,
  type ApproverId,
  type Automation,
  type Draft,
  type TrigId,
} from './automations.data'
import { Ags, Check, SRC_ICON } from './icons'

// The builder, the page's special moment: the automation written as one
// sentence whose underlined parts open a menu, beside a dry run that plays
// it against a real event from the last week.

type TokKey = 'trig' | 'repo' | 'br' | 'ag' | 'appr'
type Saved = Pick<Automation, 'trig' | 'p' | 'repo' | 'br' | 'ag' | 'appr' | 'instr' | 'max' | 'hrs' | 'dup'>

export interface BuilderStart {
  st: Draft
  instr: string
  max: number
  hrs: number
  dup: boolean
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))

type StepKind = 'step' | 'team' | 'hold'
type Step = [title: string, sub: string, time: string, kind: StepKind]

function stepList(st: Draft): Step[] {
  const E = EV[st.trig]
  const A = APPR[st.appr]
  const planOnly = st.ag === 'P'
  const repo = st.repo === ANY ? 'dukaan-web' : st.repo
  return [
    ['Matched', `${TRIG[st.trig].short(st.p, NAME)} · ${st.repo === ANY ? 'in ' + repo : repo}`, '0s', 'step'],
    ['Sandbox ready', `From the ${repo} environment, then the network closed`, '1m 34s', 'step'],
    ['Team at work', '', planOnly ? '6m' : '14m', 'team'],
    planOnly
      ? ['Plan posted', 'On the item, for a person to pick up', '7m', 'step']
      : ['Pull request drafted', `${st.br === PR_BRANCH ? 'New commit on ' + E.br : E.br} · +86 −12 · 9 tests added`, '16m', 'step'],
    [`Waiting for ${A.t}`, `In their inbox. Nothing reaches ${repo} until they open the pull request.`, '', 'hold'],
  ]
}

type StepState = '' | 'run' | 'done' | 'hold'
interface Dry {
  pending: boolean
  steps: StepState[]
  lit: number
  would: ReactNode | null
  busy: boolean
}
const DRY0: Dry = { pending: true, steps: ['', '', '', '', ''], lit: 0, would: null, busy: false }
const WOULD0 = 'Plays this automation against a real event from the last 7 days. Nothing runs and nobody is notified.'

const HOLD_IC = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M8 4.5V8l2 1.5" />
  </svg>
)
const DONE_IC = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export const Builder = forwardRef<
  HTMLElement,
  { editing: boolean; start: BuilderStart; onSave: (rec: Saved) => void; onClose: () => void; fetchDry?: (s: Draft) => Promise<void> }
>(function Builder({ editing, start, onSave, onClose, fetchDry }, ref) {
  const [st, setSt] = useState<Draft>(start.st)
  const [instr, setInstr] = useState(start.instr)
  const [max, setMax] = useState(String(start.max))
  const [hrs, setHrs] = useState(String(start.hrs))
  const [dup, setDup] = useState(start.dup)
  const [errs, setErrs] = useState({ instr: false, lim: false, max: false, hrs: false })
  const [changed, setChanged] = useState<{ k: TokKey; n: number } | null>(null)
  const [pop, setPop] = useState<TokKey | null>(null)
  const [popPos, setPopPos] = useState({ left: 0, top: 0 })
  const [param, setParam] = useState('')
  const [dry, setDry] = useState<Dry>(DRY0)
  const runId = useRef(0)
  const secRef = useRef<HTMLElement | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const toks = useRef<Partial<Record<TokKey, HTMLSpanElement | null>>>({})
  const instrRef = useRef<HTMLTextAreaElement>(null)
  const maxRef = useRef<HTMLInputElement>(null)

  const setRefs = (el: HTMLElement | null) => {
    secRef.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }

  const resetDry = useCallback(() => {
    runId.current++
    setDry(DRY0)
  }, [])

  const dryRun = useCallback(async (s: Draft) => {
    const my = ++runId.current
    const ok = () => my === runId.current
    setDry({ ...DRY0, busy: true })
    // The newest real event from the last week, when the server has one.
    if (fetchDry) await fetchDry(s).catch(() => undefined)
    await wait(200)
    if (!ok()) return
    setDry((d) => ({ ...d, pending: false }))
    const S = stepList(s)
    const set = (i: number, v: StepState) => setDry((d) => ({ ...d, steps: d.steps.map((x, k) => (k === i ? v : x)) }))
    for (let i = 0; i < S.length; i++) {
      await wait(300)
      if (!ok()) return
      if (S[i]![3] === 'hold') {
        set(i, 'hold')
        break
      }
      set(i, 'run')
      if (S[i]![3] === 'team') {
        for (let g = 0; g < s.ag.length; g++) {
          await wait(340)
          if (!ok()) return
          setDry((d) => ({ ...d, lit: g + 1 }))
        }
        await wait(250)
      } else await wait(420)
      if (!ok()) return
      set(i, 'done')
    }
    const W = EV[s.trig].week
    const mult = fetchDry ? 1 : s.repo === ANY ? 1 : s.trig === 'comment' ? 0.4 : 1
    const n = fetchDry ? W[0] : Math.max(1, Math.round(W[0] * mult))
    const h = (W[1] * mult * (s.ag === 'P' ? 0.4 : s.ag === 'CT' ? 0.7 : 1)).toFixed(1)
    setDry((d) => ({
      ...d,
      busy: false,
      would: (
        <>
          In the last 7 days this would have started{' '}
          <b>
            {n} task{n === 1 ? '' : 's'}
          </b>{' '}
          and used about <b>{h} workspace hours</b>.
        </>
      ),
    }))
  }, [fetchDry])

  // Opening plays the dry run once.
  useEffect(() => {
    const t = setTimeout(() => void dryRun(start.st), 650)
    return () => {
      clearTimeout(t)
      runId.current++
    }
  }, [dryRun, start.st])

  // ---------- the menus ----------
  const closePop = useCallback(() => setPop(null), [])
  const openPop = (k: TokKey) => {
    if (pop === k) return closePop()
    setParam(st.p)
    setPop(k)
  }
  useLayoutEffect(() => {
    if (!pop) return
    const b = secRef.current?.getBoundingClientRect()
    const t = toks.current[pop]?.getBoundingClientRect()
    const w = popRef.current?.offsetWidth ?? 0
    if (b && t) setPopPos({ left: Math.max(12, Math.min(t.left - b.left, b.width - w - 12)), top: t.bottom - b.top + 6 })
    popRef.current?.querySelector<HTMLElement>('.opt[aria-checked=true]')?.focus()
  }, [pop])
  useEffect(() => {
    if (!pop) return
    const click = (e: MouseEvent) => {
      const el = e.target as Element
      if (!el.closest('.pg-automations .pop') && !el.closest('.pg-automations .tok')) closePop()
    }
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      closePop()
      toks.current[pop]?.focus()
    }
    document.addEventListener('click', click)
    addEventListener('keydown', key)
    return () => {
      document.removeEventListener('click', click)
      removeEventListener('keydown', key)
    }
  }, [pop, closePop])

  const choose = (k: TokKey, v: string) => {
    const next = { ...st }
    if (k === 'trig') {
      const id = v as TrigId
      next.trig = id
      next.p = TRIG[id].def || ''
      if (id === 'comment') {
        next.br = PR_BRANCH
        next.repo = ANY
        next.appr = 'trig'
      } else if (next.br === PR_BRANCH) next.br = 'main'
      if (id === 'cron' && next.appr === 'trig') next.appr = 'rohan'
    } else if (k === 'ag') next.ag = v as AgentSet
    else if (k === 'appr') next.appr = v as ApproverId
    else next[k] = v
    closePop()
    setSt(next)
    setChanged((c) => ({ k, n: (c?.n ?? 0) + 1 }))
    resetDry()
    setTimeout(() => void dryRun(next), 250)
  }

  // ---------- the sentence ----------
  const T = TRIG[st.trig]
  const G = AGS[st.ag]
  const A = APPR[st.appr]
  const [pre, code, post] = T.say(st.p, NAME)
  const tok = (k: TokKey, body: ReactNode) => (
    <span
      key={changed?.k === k ? `${k}${changed.n}` : k}
      ref={(el) => {
        toks.current[k] = el
      }}
      className={cx('tok', changed?.k === k && 'changed')}
      role="button"
      tabIndex={0}
      aria-haspopup="menu"
      aria-expanded={pop === k}
      onClick={() => openPop(k)}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openPop(k)
        }
      }}
    >
      {body}
    </span>
  )

  const opt = (k: TokKey, v: string, icon: ReactNode, title: ReactNode, sub?: ReactNode) => {
    const on = st[k] === v
    return (
      <button key={v} type="button" className="opt" role="menuitemradio" aria-checked={on} onClick={() => choose(k, v)}>
        {icon}
        <span>
          <span>{title}</span>
          {sub && <small>{sub}</small>}
        </span>
        {on && (
          <span className="ck">
            <Check />
          </span>
        )}
      </button>
    )
  }

  let menu: ReactNode = null
  if (pop === 'trig')
    menu = (
      <>
        <div className="lab">Start when</div>
        {(Object.keys(TRIG) as TrigId[]).map((id) =>
          opt('trig', id, <span className={'src ' + TRIG[id].src}>{SRC_ICON[TRIG[id].ic]}</span>, TRIG[id].name, TRIG[id].desc),
        )}
        {T.param && (
          <div className="param">
            <label htmlFor="am-pIn">{T.param}</label>
            <input
              className="inp mono"
              id="am-pIn"
              value={param}
              onChange={(e) => {
                setParam(e.target.value)
                const v = e.target.value.trim()
                if (v) {
                  setSt((s) => ({ ...s, p: v }))
                  resetDry()
                }
              }}
            />
            {!param.trim() && <span style={{ fontSize: 12, color: 'var(--del)' }}>This can't be empty.</span>}
          </div>
        )}
      </>
    )
  if (pop === 'repo')
    menu = (
      <>
        <div className="lab">Repository</div>
        {REPO_CHOICES.map((r) =>
          opt('repo', r, null, r === ANY ? 'Any repository' : <span className="mono">{r}</span>, r === ANY ? 'Where the event happens' : undefined),
        )}
      </>
    )
  if (pop === 'br')
    menu = (
      <>
        <div className="lab">Start from</div>
        {BRANCHES.map((b) =>
          opt('br', b, null, b.includes(' ') ? cap(b) : <span className="mono">{b}</span>, b.includes(' ') ? 'Only for pull request comments' : undefined),
        )}
      </>
    )
  if (pop === 'ag')
    menu = (
      <>
        <div className="lab">Agents</div>
        {(Object.keys(AGS) as AgentSet[]).map((id) => opt('ag', id, <Ags set={id} />, cap(AGS[id][0]), AGS[id][2]))}
      </>
    )
  if (pop === 'appr')
    menu = (
      <>
        <div className="lab">Approves before the pull request opens</div>
        {(Object.keys(APPR) as ApproverId[]).map((id) =>
          opt(
            'appr',
            id,
            <span className={'av ' + APPR[id].g} style={{ width: 24, height: 24, fontSize: 10 }}>
              {APPR[id].av}
            </span>,
            cap(APPR[id].t),
            APPR[id].sub,
          ),
        )}
      </>
    )

  // ---------- save ----------
  const save = () => {
    const text = instr.trim()
    const mx = +max
    const hr = +hrs
    const maxBad = !(mx >= 1 && mx <= 50)
    const hrsBad = !(hr >= 1 && hr <= 8)
    setErrs({ instr: !text, lim: maxBad || hrsBad, max: maxBad, hrs: hrsBad })
    if (!text || maxBad || hrsBad) {
      ;(text ? maxRef : instrRef).current?.focus()
      return
    }
    onSave({ ...st, instr: text, max: mx, hrs: hr, dup })
  }

  // ---------- dry run ----------
  const E = EV[st.trig]
  const lbl = st.trig === 'label' || st.trig === 'jira' || st.trig === 'linear' ? st.p : E.l
  const S = stepList(st)

  return (
    <section className="builder" ref={setRefs} aria-labelledby="am-bTitle">
      <div className="bh">
        <b id="am-bTitle">{editing ? 'Edit automation' : 'New automation'}</b>
        <small>Click any underlined part to change it.</small>
        <span className="sp" />
        <button type="button" className="iconbtn" aria-label="Close the builder" onClick={onClose}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div className="bgrid">
        <div className="bleft">
          <p className="sentence">
            {tok(
              'trig',
              <>
                {pre}
                <code>{code}</code>
                {post}
              </>,
            )}{' '}
            in {tok('repo', st.repo)}, {tok('ag', G[0])} {G[1]} from {tok('br', st.br)}, and {tok('appr', A.t)} approves it before the pull request
            opens.
          </p>
          <div className="bfields">
            <div className="fld">
              <label htmlFor="am-bInstr">What should the agents do?</label>
              <textarea
                ref={instrRef}
                className={cx('inp', errs.instr && 'bad')}
                id="am-bInstr"
                rows={4}
                placeholder="Reproduce the bug from the issue, fix it with a test that fails before the fix, and keep the change small."
                value={instr}
                onChange={(e) => {
                  setInstr(e.target.value)
                  setErrs((x) => ({ ...x, instr: false }))
                }}
              />
              {errs.instr && <span className="err">Tell the agents what to do. One or two sentences is enough.</span>}
              <span className="hint">The event's title, body and comments are added after your words. The repository's AGENTS.md rules always apply.</span>
            </div>
            <div className="fld">
              <label>Limits</label>
              <div className="glist">
                <label>
                  At most{' '}
                  <input
                    ref={maxRef}
                    className={cx('inp', errs.max && 'bad')}
                    type="number"
                    min={1}
                    max={50}
                    value={max}
                    aria-label="Runs a day"
                    onChange={(e) => setMax(e.target.value)}
                  />{' '}
                  runs a day
                </label>
                <label>
                  Stop a run after{' '}
                  <input
                    className={cx('inp', errs.hrs && 'bad')}
                    type="number"
                    min={1}
                    max={8}
                    value={hrs}
                    aria-label="Hours per run"
                    onChange={(e) => setHrs(e.target.value)}
                  />{' '}
                  hours
                </label>
                <label>
                  <input type="checkbox" className="chk" checked={dup} onChange={(e) => setDup(e.target.checked)} /> Skip if a task is already open for
                  the same item
                </label>
              </div>
              {errs.lim && <span className="err">Use 1 to 50 runs a day and 1 to 8 hours a run.</span>}
            </div>
          </div>
        </div>
        <aside className="bright" aria-label="Dry run">
          <div className="dry-h">
            <b>Dry run</b>
            <span className="sp" />
            <button type="button" className="btn sm" disabled={dry.busy} onClick={() => void dryRun(st)}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                <path d="M4.5 2.8v10.4L13 8z" />
              </svg>
              Try a past event
            </button>
          </div>
          <div className={cx('evc', dry.pending && 'pending')}>
            <span className={'src ' + T.src}>{SRC_ICON[T.ic]}</span>
            <div>
              <b>{E.t}</b>
              <small>{E.s.replace('{N}', NAME)}</small>
              {lbl && <span className="lbl">{lbl}</span>}
            </div>
          </div>
          <ol className="steps">
            {S.map((s, i) => (
              <li key={i} className={dry.steps[i] || undefined}>
                <span className="ic">{s[3] === 'hold' ? HOLD_IC : DONE_IC}</span>
                <span>
                  {s[0]}
                  {s[1] && <span className="sub">{s[1]}</span>}
                  {s[3] === 'team' && <Ags set={st.ag} lit={dry.lit} />}
                </span>
                <span className="tm">{dry.steps[i] === 'done' ? s[2] : ''}</span>
              </li>
            ))}
          </ol>
          <p className="would">{dry.would ?? WOULD0}</p>
        </aside>
      </div>
      <div className="bfoot">
        <small>Nothing runs until you turn it on. Runs use workspace hours like any task.</small>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn pri" onClick={save}>
          {editing ? 'Save changes' : 'Turn on'}
        </button>
      </div>
      <div ref={popRef} className={cx('pop', pop && 'open')} role="menu" style={{ left: popPos.left, top: popPos.top }}>
        {menu}
      </div>
    </section>
  )
})
