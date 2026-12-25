// The pieces every state is built from: the task's top bar, the thread
// (your message, agent turns, plans, tool rows, diff cards), the state card
// (calm, specific, one next step), the composer and the timers a state's
// moment uses. Drawn exactly as site/states.html draws them.
import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Link, type LinkProps } from '@tanstack/react-router'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { NAME } from '@/lib/brand'
import { Icon, type IconName } from './icons'
import s from './states.module.css'

export { s, cx, Icon, route }

/* ---------- agents ---------- */

export type Agent = 'p' | 'c' | 't' | 'r'
export const AGENTS: Record<Agent, { letter: string; name: string; cls: string }> = {
  p: { letter: 'P', name: 'Planner', cls: s.p1! },
  c: { letter: 'C', name: 'Coder', cls: s.p2! },
  t: { letter: 'T', name: 'Tester', cls: s.p3! },
  r: { letter: 'R', name: 'Reviewer', cls: s.p4! },
}
const ORDER: Agent[] = ['p', 'c', 't', 'r']

/** An agent's round mark, as used in turns, steps and queues. */
export function AgentTag({ a, className }: { a: Agent; className?: string }) {
  return <span className={cx(s.tag, AGENTS[a].cls, className)}>{AGENTS[a].letter}</span>
}

export type Seat = '' | 'busy' | 'off'
export type TeamState = Record<Agent, Seat>
export const team = (p: Seat, c: Seat, t: Seat, r: Seat): TeamState => ({ p, c, t, r })

/** The overlapped team in the top bar: busy agents pulse, idle ones are grey. */
export function Team({ state }: { state: TeamState }) {
  return (
    <div className={s.team}>
      {ORDER.map((a) => (
        <span key={a} className={cx(AGENTS[a].cls, state[a] === 'busy' && s.busy, state[a] === 'off' && s.off)}>
          {AGENTS[a].letter}
        </span>
      ))}
    </div>
  )
}

/* ---------- small things ---------- */

export function Spin({ still, className, style }: { still?: boolean; className?: string; style?: CSSProperties }) {
  return <span className={cx(s.spin, still && s.still, className)} style={style} />
}
export const DotOk = () => <span className={s.dotg} />
export const DotWarn = () => <span className={s.dotw} />
export const Code = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <code style={style}>{children}</code>
export const Add = ({ children }: { children: ReactNode }) => <span className={s.a}>{children}</span>
export const Del = ({ children }: { children: ReactNode }) => <span className={s.d}>{children}</span>

/** A text link in a state card ("Edit setup commands"). */
export function Lnk({ to, search, params, children }: { to: LinkProps['to']; search?: LinkProps['search']; params?: LinkProps['params']; children: ReactNode }) {
  return (
    <Link className={s.lnk} to={to} search={search} params={params}>
      {children}
    </Link>
  )
}

/** A button that shows a spinner and a new label while its action runs. */
export function BusyLabel({ busy, busyText, children }: { busy: boolean; busyText: string; children: ReactNode }) {
  return busy ? (
    <>
      <Spin />
      {busyText}
    </>
  ) : (
    <>{children}</>
  )
}

/** The product's node in a connection diagram: the mark, the name, the workspace. */
export function NameNode() {
  return (
    <>
      <span className={s.mark} />
      <span>
        <span>{NAME}</span>
        <small>Kirana Labs</small>
      </span>
    </>
  )
}

/* ---------- the task's top bar ---------- */

export type Tone = '' | 'warn' | 'ok' | 'blue' | 'vio'
export function Status({ tone = '', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx(s.stt, tone && s[tone])}>
      <i />
      {children}
    </span>
  )
}

export function TopBar({
  title,
  repo,
  branch,
  extra,
  status,
  team: seats,
  review,
  pr,
  right,
  onMenu,
}: {
  title: ReactNode
  /** The first part of the line under the title. */
  repo: ReactNode
  /** The branch, hidden on phones. */
  branch?: string
  /** A second plain part instead of a branch ("started by Meera Iyer"). */
  extra?: string
  status?: ReactNode
  team?: TeamState
  review?: [add: number, del: number]
  /** Open PR: `false` greyed out, a string is its tooltip while greyed out, `true` live. */
  pr?: boolean | string
  right?: ReactNode
  onMenu: () => void
}) {
  return (
    <div className={s.top}>
      <button type="button" className={cx(s.iconbtn, s.menu)} aria-label="Open sidebar" onClick={onMenu}>
        <Icon n="menu" />
      </button>
      <div className={s.title}>
        <b>{title}</b>
        <small>
          <span>{repo}</span>
          {(branch || extra) && <span className={s.sep2}>·</span>}
          {branch && (
            <span className={cx(s.mono, s.br)} style={{ fontSize: '11.5px' }}>
              {branch}
            </span>
          )}
          {extra && <span>{extra}</span>}
          {status && <>·{status}</>}
        </small>
      </div>
      {seats && <Team state={seats} />}
      {review && (
        <Link className={s.review} to="/review/$id" params={{ id: 'sample' }}>
          <span className={s.lbl}>Review</span>
          <span className={s.a}>+{review[0]}</span>
          <span className={s.d}>−{review[1]}</span>
        </Link>
      )}
      {pr !== undefined &&
        (pr === true ? (
          <Link className={s.pr} to="/review/$id" params={{ id: 'sample' }}>
            <Icon n="pr" />
            Open PR
          </Link>
        ) : (
          <a className={s.pr} aria-disabled="true" title={typeof pr === 'string' ? pr : undefined}>
            <Icon n="pr" />
            Open PR
          </a>
        ))}
      {right}
    </div>
  )
}

/* ---------- the thread ---------- */

/** The scrolling thread. It starts at its end, and `scrollEnd` follows new turns. */
export function Thread({ children, scroller, id }: { children: ReactNode; scroller?: React.RefObject<HTMLDivElement | null>; id?: string }) {
  const own = useRef<HTMLDivElement>(null)
  const ref = scroller ?? own
  useLayoutEffect(() => {
    const sc = ref.current
    if (!sc) return
    sc.style.scrollBehavior = 'auto'
    sc.scrollTop = sc.scrollHeight
    sc.style.scrollBehavior = ''
  }, [ref])
  return (
    <div className={s.scroll} ref={ref}>
      <div className={s.thread} id={id}>
        {children}
      </div>
    </div>
  )
}

export function You({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(s.u, className)}>{children}</div>
}

export function Turn({ a, children, appear }: { a: Agent; children: ReactNode; appear?: boolean }) {
  return (
    <div className={cx(s.turn, appear && s.appear)}>
      <div className={s.who}>
        <AgentTag a={a} />
        {AGENTS[a].name}
      </div>
      {children}
    </div>
  )
}

export type Mark = 'ok' | 'no' | 'wait'
export function Plan({ items }: { items: [Mark, ReactNode][] }) {
  return (
    <ul className={s.plan}>
      {items.map(([m, t], i) => (
        <li key={i} className={cx(m === 'wait' && s.wait)}>
          {m === 'wait' ? <Spin /> : <Icon n={m === 'ok' ? 'check' : 'x'} className={s[m]} />}
          {t}
        </li>
      ))}
    </ul>
  )
}

/** A tool row. With `full` it opens to show the whole output. */
export function Tool({
  icon,
  name,
  dur,
  tail,
  full,
  held,
  className,
}: {
  icon: ReactNode
  name: ReactNode
  dur?: ReactNode
  tail?: ReactNode
  full?: ReactNode
  held?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const row = (
    <>
      {icon}
      <span className={s.name}>{name}</span>
      {dur !== undefined && <span className={s.dur}>{dur}</span>}
    </>
  )
  // Rows with a chevron are buttons that toggle the full output, as in the
  // design (the class is toggled so the row keeps its own markup).
  const button = full !== undefined
  return (
    <div className={cx(s.tool, held && s.held, className)} ref={ref}>
      {button ? (
        <button type="button" onClick={() => ref.current?.classList.toggle(s.open!)}>
          {row}
          <Icon n="chevr" className={s.chev} />
        </button>
      ) : (
        <div className={s.tr}>{row}</div>
      )}
      {tail !== undefined && <div className={s.tail}>{tail}</div>}
      {full !== undefined && <div className={s.full}>{full}</div>}
    </div>
  )
}

/** A tool row that is only a button (no output), like "Wrote coupon.test.ts". */
export function ToolButton({ icon, name, dur }: { icon: ReactNode; name: ReactNode; dur: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className={s.tool} ref={ref}>
      <button type="button" onClick={() => ref.current?.classList.toggle(s.open!)}>
        {icon}
        <span className={s.name}>{name}</span>
        <span className={s.dur}>{dur}</span>
        <Icon n="chevr" className={s.chev} />
      </button>
    </div>
  )
}

export function ToolIcon({ n, tone }: { n: IconName; tone?: 'bad' | 'ok' }) {
  return <Icon n={n} className={cx(s.ic, tone && s[tone])} />
}

export function DiffCard({ title, add, del, files, more }: { title: string; add: number; del: number; files: [string, number, number?][]; more?: string }) {
  return (
    <div className={s.diffcard}>
      <div className={s.h}>
        <Icon n="file" />
        <b>{title}</b>
        <span className={s.a}>+{add}</span>
        <span className={s.d}>−{del}</span>
      </div>
      <ul className={s.files}>
        {files.map(([f, a, d]) => (
          <li key={f}>
            <span>{f}</span>
            <span className={s.a}>+{a}</span>
            {d !== undefined && <span className={s.d}>−{d}</span>}
          </li>
        ))}
        {more && <li className={s.more}>{more}</li>}
      </ul>
    </div>
  )
}

/* ---------- the state card ---------- */

export type BadgeTone = 'red' | 'warn' | 'blue' | 'ok' | 'vio' | 'grey'
const BADGE: Record<BadgeTone, string> = { red: s['b-red']!, warn: s['b-warn']!, blue: s['b-blue']!, ok: s['b-ok']!, vio: s['b-vio']!, grey: s['b-grey']! }

export function Badge({ tone, icon, style }: { tone: BadgeTone; icon: ReactNode; style?: CSSProperties }) {
  return (
    <span className={cx(s.badge, BADGE[tone])} style={style}>
      {icon}
    </span>
  )
}

/**
 * The state card: a badge, what happened, why, what was kept, and one next
 * step in the footer. `ok` turns its border green once the state is fixed.
 * `aside` sits beside the heading (the cause switchers).
 */
export function StateCard({
  ok,
  badge,
  title,
  aside,
  cause,
  children,
  foot,
  bodyClass,
}: {
  ok?: boolean
  badge: ReactNode
  title: ReactNode
  aside?: ReactNode
  cause: ReactNode
  children?: ReactNode
  foot?: ReactNode
  bodyClass?: string
}) {
  const head = (
    <>
      <h3>{title}</h3>
      <p className={s.cause}>{cause}</p>
    </>
  )
  return (
    <div className={cx(s.sc, ok && s.ok)}>
      <div className={s.sh}>
        {badge}
        {aside !== undefined ? (
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <h3>{title}</h3>
              {aside}
            </div>
            <p className={s.cause}>{cause}</p>
          </div>
        ) : (
          <div>{head}</div>
        )}
      </div>
      {children !== undefined && <div className={cx(s.sb, bodyClass)}>{children}</div>}
      {foot !== undefined && <div className={s.sf}>{foot}</div>}
    </div>
  )
}

/** "What was kept": the green shield line every failure card carries. */
export function Kept({ children }: { children: ReactNode }) {
  return (
    <div className={s.kept}>
      <Icon n="shield" />
      <span>{children}</span>
    </div>
  )
}

/** The small cause switcher beside a card's heading. */
export function CauseSeg<V extends string>({
  label,
  value,
  options,
  onChange,
  hidden,
}: {
  label: string
  value: V
  options: [V, string][]
  onChange: (v: V) => void
  hidden?: boolean
}) {
  return (
    <div className={cx(s.seg, hidden && s.hidden)} role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  )
}

/* ---------- the composer (as in the main window) ---------- */

export function Composer({
  repo,
  branch,
  mode,
  value,
  onChange,
  onSend,
  sendDisabled,
}: {
  repo: string
  branch: string
  mode?: 'warn' | 'empty'
  value?: string
  onChange?: (v: string) => void
  onSend?: () => void
  sendDisabled?: boolean
}) {
  const ta = useRef<HTMLTextAreaElement>(null)
  const grow = () => {
    const t = ta.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = Math.min(t.scrollHeight, 200) + 'px'
  }
  return (
    <div className={s.composer}>
      <textarea
        ref={ta}
        rows={1}
        placeholder={mode === 'empty' ? 'Describe a task for the team' : 'Ask for a change, or @mention an agent'}
        aria-label="Message"
        value={value}
        onChange={(e) => {
          onChange?.(e.target.value)
          grow()
        }}
      />
      <div className={s.crow}>
        <button type="button" className={cx(s.chip, mode === 'warn' && s.warn)}>
          {mode === 'warn' ? <Icon n="unlink" size={14} /> : <Icon n="gh" />}
          <b>{repo}</b>
          <Icon n="chev" size={12} className={s.dn} />
        </button>
        <button type="button" className={s.chip}>
          <Icon n="branch" size={13} />
          <span className={s.mono} style={{ fontSize: '12.5px' }}>
            {branch}
          </span>
        </button>
        <button type="button" className={cx(s.chip, s.agents)}>
          <Icon n="team" />
          Team · 4
        </button>
        <span className={s.sp} />
        <button type="button" className={cx(s.chip, s.effort)}>
          Auto <span className={s.dn}>·</span> High effort
        </button>
        <button type="button" className={s.iconbtn} aria-label="Attach">
          <Icon n="clip" />
        </button>
        <button type="button" className={s.send} aria-label="Send" disabled={sendDisabled} onClick={onSend}>
          <Icon n="up" />
        </button>
      </div>
    </div>
  )
}

export const HINT = 'Agents work in a private cloud workspace for each task. Nothing reaches your repository until you open the pull request.'

export function Dock({ children }: { children: ReactNode }) {
  return <div className={s.dock}>{children}</div>
}

/* ---------- a state's frame and timers ---------- */

/** One state, filling its stage (the design's <section class="st on">). */
export function Section({ children }: { children: ReactNode }) {
  return <section className={cx(s.st, s.on)}>{children}</section>
}

/**
 * The timers a state's moment uses, cleared when the state goes away. With
 * reduced motion, waits are cut to at most 60 ms, as in the design.
 */
export function useTimers() {
  const list = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => {
    const l = list.current
    return () => l.forEach((t) => (clearTimeout(t), clearInterval(t)))
  }, [])
  const later = useCallback((f: () => void, ms: number) => {
    const t = setTimeout(f, reducedMotion() ? Math.min(ms, 60) : ms)
    list.current.push(t)
    return t
  }, [])
  const every = useCallback((f: () => void, ms: number) => {
    const t = setInterval(f, ms)
    list.current.push(t)
    return t
  }, [])
  return { later, every }
}

/** Scrolls a thread to its end shortly after a new turn appears. */
export function useScrollEnd(ref: React.RefObject<HTMLDivElement | null>, later: (f: () => void, ms: number) => void) {
  return useCallback(() => later(() => ref.current && (ref.current.scrollTop = ref.current.scrollHeight), 30), [ref, later])
}

/** What every state component takes. */
export interface StateProps {
  /** Opens the app's sidebar (phones). */
  onMenu: () => void
  /** Shows a short confirmation at the bottom of the window. */
  toast: (text: string) => void
}
