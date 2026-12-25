// The pieces every phone screen is built from: the screen itself (status bar,
// home bar, tap rings), the tab bar, the task nav bar with the team, thread
// turns, tool rows and the composer. Drawn exactly as site/mobile.html draws
// them.
import { createContext, useContext, type CSSProperties, type ReactNode, type Ref } from 'react'
import s from './mobile.module.css'

/** Maps the design's class names to this module's: c('nt', open && 'open'). */
export const c = (...names: (string | false | null | undefined)[]) =>
  names
    .filter(Boolean)
    .flatMap((n) => (n as string).split(' '))
    .map((n) => s[n] ?? n)
    .join(' ')

export const wait = (ms: number, reduce: boolean) => new Promise<void>((r) => setTimeout(r, reduce ? Math.min(ms, 120) : ms))

/* ---------- tap rings ---------- */

/** A ring where the story taps for you, in the screen's own pixels. */
export interface Tap {
  id: number
  x: number
  y: number
}
/** The rings the storyboard is showing on this screen right now. */
export const TapContext = createContext<Tap[]>([])

/* ---------- the screen ---------- */

const Bars = () => (
  <>
    <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
      <rect x="0" y="8" width="3" height="4" rx="1" />
      <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
      <rect x="10" y="3" width="3" height="9" rx="1" />
      <rect x="15" y="0" width="3" height="12" rx="1" />
    </svg>
    <svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M1.5 4.2a9.5 9.5 0 0113 0M4 7a6 6 0 018 0" />
      <circle cx="8" cy="10" r="1" fill="currentColor" />
    </svg>
    <svg width="26" height="13" viewBox="0 0 26 13" fill="none">
      <rect x=".5" y=".5" width="22" height="12" rx="3.5" stroke="currentColor" opacity=".4" />
      <rect x="2.5" y="2.5" width="15" height="8" rx="2" fill="currentColor" />
      <path d="M24 4.5v4" stroke="currentColor" strokeWidth="1.5" opacity=".4" strokeLinecap="round" />
    </svg>
  </>
)

/** A 390 by 844 phone screen: status bar with the time, the content, the home bar. */
export function Screen({ time, className, scrRef, children }: { time: string; className?: string; scrRef?: Ref<HTMLDivElement>; children: ReactNode }) {
  const taps = useContext(TapContext)
  return (
    <div className={c('scr', className)} ref={scrRef}>
      <div className={s.sb}>
        <span>{time}</span>
        <i className={s.island} />
        <span className={s.ind}>
          <Bars />
        </span>
      </div>
      {children}
      <div className={s.hb} />
      {taps.map((t) => (
        <i key={t.id} className={s.tap} style={{ left: t.x, top: t.y }} />
      ))}
    </div>
  )
}

/* ---------- tab bar ---------- */

export type TabId = 'tasks' | 'inbox' | 'board' | 'settings'
const TABS: [TabId, string, ReactNode][] = [
  ['tasks', 'Tasks', <path key="t" d="M3 3.5h10M3 8h10M3 12.5h6" />],
  ['inbox', 'Inbox', <path key="i" d="M2 9.5l1.6-6h8.8l1.6 6v3.5H2zM2 9.5h3.5l1 1.5h3l1-1.5H14" />],
  [
    'board',
    'Board',
    <g key="b">
      <rect x="2" y="2.5" width="3.5" height="11" rx="1" />
      <rect x="6.3" y="2.5" width="3.5" height="7" rx="1" />
      <rect x="10.6" y="2.5" width="3.5" height="9" rx="1" />
    </g>,
  ],
  [
    'settings',
    'Settings',
    <g key="s">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </g>,
  ],
]

/** The app's tab bar. `badge` is the inbox count (hidden at 0). Tabs are
 *  drawn as links; in the storyboard they don't navigate. */
const HREF: Record<TabId, string> = { tasks: '/chat', inbox: '/inbox', board: '/board', settings: '/settings' }

export function Tabs({ on, badge, onTab }: { on: TabId; badge: number; onTab?: (t: TabId) => void }) {
  return (
    <nav className={s.tabs}>
      {TABS.map(([id, label, icon]) => (
        <a
          key={id}
          href={HREF[id]}
          className={id === on ? s.on : undefined}
          onClick={(e) => {
            e.preventDefault()
            onTab?.(id)
          }}
        >
          <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
            {icon}
          </svg>
          {label}
          {id === 'inbox' && <span className={c('bd', !badge && 'hidden')}>{badge}</span>}
        </a>
      ))}
    </nav>
  )
}

/* ---------- agents ---------- */

export type Agent = 'p' | 'c' | 't' | 'r'
export const AGENTS: Record<Agent, { letter: string; name: string; cls: string }> = {
  p: { letter: 'P', name: 'Planner', cls: 'p1' },
  c: { letter: 'C', name: 'Coder', cls: 'p2' },
  t: { letter: 'T', name: 'Tester', cls: 'p3' },
  r: { letter: 'R', name: 'Reviewer', cls: 'p4' },
}

/** An agent's round mark. */
export const AgentTag = ({ a }: { a: Agent }) => <span className={c('tag', AGENTS[a].cls)}>{AGENTS[a].letter}</span>

/** The overlapped team in the nav bar; busy agents pulse. */
export function Team({ busy }: { busy: Agent[] }) {
  return (
    <div className={s.team}>
      {(['p', 'c', 't', 'r'] as Agent[]).map((a) => (
        <span key={a} className={c(AGENTS[a].cls, busy.includes(a) && 'busy')}>
          {AGENTS[a].letter}
        </span>
      ))}
    </div>
  )
}

/** A task's nav bar: back, title and line under it, and the team. */
export function Nav({ title, sub, team }: { title: string; sub: ReactNode; team?: ReactNode }) {
  return (
    <div className={s.nav}>
      <span className={s.bk}>
        <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10 3.5L5.5 8l4.5 4.5" />
        </svg>
      </span>
      <div className={s.tt}>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      {team}
    </div>
  )
}

/* ---------- thread ---------- */

/** One agent's turn: who, then what they did. */
export function Turn({ a, className, children }: { a: Agent; className?: string; children: ReactNode }) {
  return (
    <div className={c('turn', className)}>
      <div className={s.who}>
        <AgentTag a={a} />
        {AGENTS[a].name}
      </div>
      {children}
    </div>
  )
}

export type ToolIcon = 'edit' | 'run' | 'read'
const TOOL_ICON: Record<ToolIcon, ReactNode> = {
  edit: <path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" />,
  run: <path d="M2.5 4l3.5 4-3.5 4M8 12h5.5" />,
  read: (
    <>
      <path d="M3 2.5h6l4 4v7H3z" />
      <path d="M9 2.5v4h4" />
    </>
  ),
}

/** A tool row: icon (or a spinner), what happened, and a time or result. */
export function Tool({ icon, spin, end, endStyle, style, children }: { icon?: ToolIcon; spin?: boolean; end?: ReactNode; endStyle?: CSSProperties; style?: CSSProperties; children: ReactNode }) {
  return (
    <div className={s.tool} style={style}>
      {spin ? (
        <span className={s.spin} />
      ) : (
        <svg className={s.ic} width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          {TOOL_ICON[icon ?? 'edit']}
        </svg>
      )}
      <span>{children}</span>
      {end != null && (
        <span className={s.d} style={endStyle}>
          {end}
        </span>
      )}
    </div>
  )
}

export const Add = ({ children }: { children: ReactNode }) => <span className={s.a}>{children}</span>
export const Del = ({ children }: { children: ReactNode }) => <span className={s.d2}>{children}</span>

/* ---------- icons ---------- */

export const Check = ({ size = 14, className }: { size?: number; className?: string }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
export const Up = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" />
  </svg>
)
export const Mic = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" />
    <path d="M3 7.5a5 5 0 0010 0M8 12.5v2" />
  </svg>
)
export const Shield = ({ size = 16, w = 1.6 }: { size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w}>
    <path d="M8 1.8l5 2v4c0 3.2-2.2 5.3-5 6.4-2.8-1.1-5-3.2-5-6.4v-4z" />
  </svg>
)
export const PrIcon = ({ size = 20, back = true, w = 1.6 }: { size?: number; back?: boolean; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w}>
    <circle cx="4" cy="3.5" r="1.6" />
    <circle cx="4" cy="12.5" r="1.6" />
    <circle cx="12" cy="12.5" r="1.6" />
    <path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" />
    {back && <path d="M8.5 3L7 4.5 8.5 6" />}
  </svg>
)
export const Chev = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M6 3.5L10.5 8 6 12.5" />
  </svg>
)
