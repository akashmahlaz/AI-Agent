import '@/app/ui-kit/kit.css'
import './workspaces.css'
// The enterprise account (design: workspaces.html): Kirana Group above its
// four workspaces. Tiles, the workspaces table, the drift map (the special
// moment: each workspace's rules against the company baseline), company
// policies every workspace inherits, moving people and repositories with a
// preview of what changes, and one combined bill. Its own tab bar under the
// admin tabs follows the scroll. Four preview states: Filled, Loading, One
// workspace and Error. Sample data until the server has enterprise accounts.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { route } from '@/app/org/routes'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { AdminTop, useAdminScroller } from '../shell'
import { Svg } from './bits'
import { CombinedBill } from './bill'
import { CompanyPolicies } from './policies'
import { DriftLoading, DriftMap } from './drift'
import { ListLoading, ListOne, WorkspaceList } from './list'
import { Moves, type MoveRequest } from './moves'
import { Tiles, TilesLoading, TilesOne } from './tiles'
import { freshWorld, MODES, RULES, type Mode, type RuleKey, type World, type WsId } from './workspaces.data'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'One workspace'],
  ['error', 'Error'],
] as const
type State = (typeof STATES)[number][0]

type Sec = 'top' | 'drift' | 'policies' | 'moves' | 'bill'

export function WorkspacesPage() {
  const [state, setState] = usePreview(STATES)
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const root = useRef<HTMLDivElement>(null)

  // What is drawn: the preview state, with a short load on the first Filled.
  const [phase, setPhase] = useState<State>(state)
  const [rise, setRise] = useState(0)
  const loaded = useRef(false)
  const [retrying, setRetrying] = useState(false)

  // Everything the person can change. `lag` follows `world` a moment later
  // after a dot is brought back, so the dot lands before the counts change.
  const [world, setWorld] = useState<World>(freshWorld)
  const [lag, setLag] = useState<World>(world)
  const [landed, setLanded] = useState<Set<string>>(new Set())
  const lagTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(
    () => () => {
      clearTimeout(lagTimer.current)
      timers.current.forEach(clearTimeout)
    },
    [],
  )
  const apply = useCallback((next: World, landing?: string[]) => {
    clearTimeout(lagTimer.current)
    setWorld(next)
    if (landing) {
      setLanded((l) => new Set([...l, ...landing]))
      lagTimer.current = setTimeout(() => setLag(next), 650)
    } else {
      setLanded(new Set())
      setLag(next)
    }
  }, [])
  const undoTo = (snap: World) => () => apply(snap)

  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    apply(freshWorld())
    setRetrying(false)
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      setPhase('loading')
      timers.current.push(
        setTimeout(() => {
          setPhase('filled')
          setRise((r) => r + 1)
        }, 700),
      )
    } else {
      setPhase(state)
      setRise((r) => (state === 'filled' ? r + 1 : 0))
    }
  }, [state, apply])

  const one = phase === 'empty'
  const loading = phase === 'loading'

  // The inner tabs scroll to a section and follow the scroll.
  const [on, setOn] = useState<Sec>('top')
  const offset = useCallback(
    (el: HTMLElement) => (scroller ? el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0),
    [scroller],
  )
  const adminTabsH = () => scroller?.querySelector<HTMLElement>(':scope > .atabs')?.offsetHeight ?? 0
  const goTo = (sec: Sec) => {
    const el = root.current?.querySelector<HTMLElement>('#' + sec)
    if (!scroller || !el) return
    const bars = adminTabsH() + (root.current?.querySelector<HTMLElement>('.etabs')?.offsetHeight ?? 0) + 7
    scroller.scrollTo({ top: sec === 'top' ? 0 : offset(el) - bars, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  useEffect(() => {
    if (!scroller) return
    const spy = () => {
      const y = scroller.scrollTop + 120 + adminTabsH()
      let cur: Sec = 'top'
      for (const s of ['top', 'drift', 'policies', 'moves', 'bill'] as Sec[]) {
        const el = root.current?.querySelector<HTMLElement>('#' + s)
        if (el && offset(el) <= y) cur = s
      }
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4 && !one) cur = 'bill'
      setOn(cur)
    }
    scroller.addEventListener('scroll', spy, { passive: true })
    return () => scroller.removeEventListener('scroll', spy)
  }, [scroller, offset, one])

  // Drift: bring one rule, or every looser rule, back to the baseline.
  const fix = (ws: WsId, k: RuleKey) => {
    const snap = world
    const next = structuredClone(world)
    delete next.wss.find((w) => w.id === ws)!.d[k]
    apply(next, [ws + ':' + k])
    const w = world.wss.find((x) => x.id === ws)!
    toast(`${RULES.find((r) => r.k === k)!.short} in ${w.n} is back on the baseline`, undoTo(snap))
  }
  const allBack = () => {
    const snap = world
    const next = structuredClone(world)
    const ids: string[] = []
    next.wss.forEach((w) =>
      (Object.keys(w.d) as RuleKey[]).forEach((k) => {
        if (w.d[k]!.dir === 'up') {
          delete w.d[k]
          ids.push(w.id + ':' + k)
        }
      }),
    )
    apply(next, ids)
    toast('Every workspace is back on the baseline', undoTo(snap))
  }
  const setMode = (k: RuleKey, m: Mode) => {
    const snap = world
    apply({ ...world, modes: { ...world.modes, [k]: m } })
    toast(`${RULES.find((r) => r.k === k)!.short}: ${MODES[m].toLowerCase()} for every workspace`, undoTo(snap))
  }
  const move = ({ kind, index, to, group }: MoveRequest) => {
    const snap = world
    const next = structuredClone(world)
    const from = next.wss.find((w) => w.id === (kind === 'person' ? next.people : next.repos)[index]!.ws)!
    const dest = next.wss.find((w) => w.id === to)!
    let n: string
    if (kind === 'person') {
      const p = next.people[index]!
      n = p.n
      p.ws = to
      p.g = group
      from.members--
      dest.members++
    } else {
      const r = next.repos[index]!
      n = r.n
      r.ws = to
      r.g = [group.startsWith('All') ? dest.groups.join(', ') : group]
    }
    next.moves.unshift({ kind, n, from: from.n, to: dest.n, by: 'Akashdeep', when: 'now' })
    apply(next)
    toast(`${n} moved to ${dest.n}`, undoTo(snap))
  }

  const tabs: { sec: Sec; label: string; icon: React.ReactNode; ct?: number }[] = [
    { sec: 'top', label: 'Workspaces', ct: one ? 1 : 4, icon: <><rect x="2" y="2" width="5" height="5" rx="1.4" /><rect x="9" y="2" width="5" height="5" rx="1.4" /><rect x="2" y="9" width="5" height="5" rx="1.4" /><rect x="9" y="9" width="5" height="5" rx="1.4" /></> },
    { sec: 'drift', label: 'Drift', icon: <><path d="M1.5 9h13" /><circle cx="4.5" cy="9" r="1.4" /><circle cx="8" cy="5" r="1.4" /><path d="M8 6.4V9" /><circle cx="11.5" cy="9" r="1.4" /></> },
    { sec: 'policies', label: 'Company policies', icon: <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" /> },
    { sec: 'moves', label: 'Move people and repos', icon: <path d="M2.5 5.5h10l-2.5-2.5M13.5 10.5h-10l2.5 2.5" /> },
    { sec: 'bill', label: 'Combined bill', icon: <><rect x="1.8" y="3.5" width="12.4" height="9" rx="2" /><path d="M1.8 6.5h12.4M4.5 10h2.5" /></> },
  ]

  return (
    <div className="pg-ws" ref={root}>
      <AdminTop title="Enterprise account" sub={one ? 'Kirana Group · 1 workspace' : 'Kirana Group · 4 workspaces'}>
        <Link className="btn" to={route('/workspace/new')}>
          <Svg size={14}>
            <path d="M8 3v10M3 8h10" />
          </Svg>
          New workspace
        </Link>
      </AdminTop>
      <nav className="atabs etabs" aria-label="Enterprise account">
        {tabs.map((t) => (
          <a
            key={t.sec}
            href={'#' + t.sec}
            aria-current={on === t.sec ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault()
              goTo(t.sec)
            }}
          >
            <Svg size={15} sw={1.5}>
              {t.icon}
            </Svg>
            {t.label}
            {t.ct !== undefined && <span className="ct">{t.ct}</span>}
          </a>
        ))}
        <span className="sp" />
        <Link className="out" to={route('/admin')} activeOptions={{ exact: true }}>
          <Svg size={15} sw={1.5}>
            <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
            <path d="M5.8 8l1.6 1.6 3-3.2" />
          </Svg>
          Kirana Labs admin
        </Link>
      </nav>

      <div className="wrap" id="top">
        <div className="phead">
          <div className="tx">
            <div className="ttl">
              <span className="entmark" aria-hidden>
                <i />
                <i />
                <i />
                <i />
              </span>
              <div>
                <h1>Kirana Group</h1>
              </div>
            </div>
            <p>
              {one
                ? 'Your enterprise account holds every workspace your company runs. Today it holds one. Add another for a new country or business unit, and it inherits the company rules from its first minute.'
                : 'Four workspaces, one set of company rules, one bill. Each workspace runs itself; none of them can go past what the company sets here.'}
            </p>
          </div>
          <div className="acts">
            <Link className="btn" to={route('/admin/audit')}>
              Company audit log
            </Link>
          </div>
        </div>

        {loading ? <TilesLoading /> : one ? <TilesOne /> : <Tiles wss={lag.wss} share={lag.share} onGo={goTo} />}

        <div className="blk mt">
          <h2>
            Workspaces <small>{one ? '1 workspace · 48 people' : '4 workspaces · 101 people'}</small>
            <span className="sp" />
          </h2>
          {loading ? (
            <ListLoading />
          ) : one ? (
            <ListOne />
          ) : (
            <WorkspaceList
              wss={lag.wss}
              share={lag.share}
              error={phase === 'error'}
              retrying={retrying}
              onRetry={() => {
                setRetrying(true)
                timers.current.push(setTimeout(() => setState('filled'), 900))
              }}
              onOpen={(w) => toast('Opening the ' + w.n + ' admin console')}
            />
          )}
        </div>

        {!one && (
          <div className={cx('blk mt')} id="drift">
            {loading ? (
              <DriftLoading />
            ) : (
              <DriftMap key={phase} wss={world.wss} lag={lag.wss} modes={world.modes} rise={phase === 'filled' ? rise : 0} landed={landed} scroller={scroller} onFix={fix} onAllBack={allBack} />
            )}
          </div>
        )}

        <CompanyPolicies wss={one ? freshWorld().wss.map((w) => ({ ...w, d: {} })) : lag.wss} modes={world.modes} one={one} loading={loading} onMode={setMode} />

        {!one && <Moves key={phase} world={world} loading={loading} onMove={move} />}

        {!one && (
          <CombinedBill
            wss={world.wss}
            share={world.share}
            loading={loading}
            onShare={(v) => {
              apply({ ...world, share: v })
              toast(v ? 'Unused hours now cover Kirana Payments’ 380 extra hours' : 'Each workspace pays for its own extra hours')
            }}
            onCostCenter={(ws, cc) => apply({ ...world, wss: world.wss.map((w) => (w.id === ws ? { ...w, cc } : w)) })}
            toast={toast}
          />
        )}
      </div>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
