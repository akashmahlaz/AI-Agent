import '@/app/ui-kit/kit.css'
import './workspaces.css'
// The enterprise account (design: workspaces.html): the company account
// above its workspaces. Tiles, the workspaces table, the drift map (the
// special moment: each workspace's rules against the company baseline),
// company policies every workspace inherits, moving people and repositories
// with a preview of what changes, and one combined bill. Its own tab bar
// takes the admin tabs' place and follows the scroll. Four preview states:
// Filled, Loading, One workspace and Error. Filled is the live company
// account (GET /enterprise/world); every change goes to the server and the
// page draws it at once, the way the design does, then reads it back.
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { route } from '@/app/org/routes'
import { enterpriseQuery, type EntWs } from '@/app/org/api'
import { planLabel, useWorkspace, useWorkspaceId } from '@/app/org/workspace'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { AdminTop, useAdminScroller } from '../shell'
import { Svg } from './bits'
import { CombinedBill } from './bill'
import { CompanyPolicies } from './policies'
import { DriftLoading, DriftMap } from './drift'
import { ListLoading, ListOne, WorkspaceList } from './list'
import { Moves, type MoveRequest } from './moves'
import { Tiles, TilesLoading, TilesOne } from './tiles'
import { applyRuleText, freshWorld, MODES, RULES, type Mode, type RuleKey, type World, type Workspace, type WsId } from './workspaces.data'
import { createMove, resetDrift, restoreDrift, setBilling, setCostCenter, setRuleMode, toWorld, undoMove, worldQuery, type UndoItem } from './workspaces.api'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'One workspace'],
  ['error', 'Error'],
] as const
type State = (typeof STATES)[number][0]

type Sec = 'top' | 'drift' | 'policies' | 'moves' | 'bill'

/** A workspace with no company account around it, in the list's shape. */
function toWs(w: EntWs): Workspace {
  return {
    id: w.id as Workspace['id'],
    ab: w.name[0] ?? '?',
    n: w.name,
    sub: w.location ?? planLabel(w.plan),
    q: 'q1',
    c: 'wc1',
    owner: w.ownerName ?? '',
    members: w.members,
    hours: w.hours,
    cc: '',
    you: w.current,
    groups: Array.from({ length: w.groups }, () => ''),
    repos: Array.from({ length: w.repos }, () => ''),
    eff: { parallel: 6, time: 120, review: 'one teammate' },
    d: {},
  }
}

/** "Four workspaces, …": the count as the subtitle's first word. */
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']

const why = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Couldn\u2019t save that. Try again.')

export function WorkspacesPage() {
  const [state, setState] = usePreview(STATES)
  const wsId = useWorkspaceId()
  const navigate = useNavigate()
  const [, switchWs] = useWorkspace()
  const live = state === 'filled' && !!wsId
  // Is there a company account? Then everything on the page is its world.
  const eQ = useQuery({ ...enterpriseQuery, enabled: live })
  const hasEnt = !!eQ.data?.enterprise
  const wQ = useQuery({ ...worldQuery, enabled: live && hasEnt })
  const liveWorld = useMemo(() => (live && wQ.data ? toWorld(wQ.data) : null), [live, wQ.data])
  const single = live && eQ.data && !hasEnt ? toWs(eQ.data.workspaces.find((w) => w.current) ?? eQ.data.workspaces[0]!) : null
  const entName = live ? (liveWorld?.ent ?? single?.n ?? null) : null
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const root = useRef<HTMLDivElement>(null)

  // What is drawn: the preview state, with a short load on the first Filled.
  const [phase, setPhase] = useState<State>(DESIGN_TOOLS ? state : 'loading')
  const [rise, setRise] = useState(0)
  const loaded = useRef(false)
  const risen = useRef(false)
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
      applyRuleText()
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
  // Read the server's copy back once the page's own animation is done.
  const reread = () => {
    if (live) timers.current.push(setTimeout(() => void wQ.refetch(), 900))
  }

  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    applyRuleText()
    apply(freshWorld())
    setRetrying(false)
    risen.current = false
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (state === 'filled' && (live || !DESIGN_TOOLS)) {
      loaded.current = true
      setPhase('loading')
    } else if (state === 'filled' && !loaded.current) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, apply])

  // Live: the server's world. The dots rise the first time it arrives.
  useEffect(() => {
    if (!live) return
    if (eQ.isError || wQ.isError) return setPhase('error')
    if (single) return setPhase('empty')
    if (!liveWorld) return
    applyRuleText(liveWorld.rules)
    apply(liveWorld)
    setPhase(liveWorld.wss.length < 2 ? 'empty' : 'filled')
    if (!risen.current) {
      risen.current = true
      setRise((r) => r + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, liveWorld, single?.id, eQ.isError, wQ.isError, apply])

  const one = phase === 'empty'
  const loading = phase === 'loading'
  const oneWs = single ?? (live ? liveWorld?.wss[0] : undefined)

  // The inner tabs scroll to a section and follow the scroll.
  const [on, setOn] = useState<Sec>('top')
  const offset = useCallback(
    (el: HTMLElement) => (scroller ? el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0),
    [scroller],
  )
  const adminTabsH = () => scroller?.querySelector<HTMLElement>(':scope > .atabs:not(.etabs)')?.offsetHeight ?? 0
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

  // Undo of a reset on the server: put each rule back, then read it again.
  const serverUndo = (snap: World, p: Promise<{ undo: UndoItem[] }>) => () => {
    apply(snap)
    p.then((r) => restoreDrift(r.undo)).then(
      () => void wQ.refetch(),
      (e) => {
        toast(why(e))
        void wQ.refetch()
      },
    )
  }

  // Drift: bring one rule, or every looser rule, back to the baseline.
  const fix = (ws: WsId, k: RuleKey) => {
    const snap = world
    const next = structuredClone(world)
    delete next.wss.find((w) => w.id === ws)!.d[k]
    apply(next, [ws + ':' + k])
    const w = world.wss.find((x) => x.id === ws)!
    const msg = `${RULES.find((r) => r.k === k)!.short} in ${w.n} is back on the baseline`
    if (!live) return toast(msg, undoTo(snap))
    const p = resetDrift([{ ws, rule: k }])
    toast(msg, serverUndo(snap, p))
    p.then(reread, (e) => {
      apply(snap)
      toast(why(e))
    })
  }
  const allBack = () => {
    const snap = world
    const next = structuredClone(world)
    const ids: string[] = []
    next.wss.forEach((w) =>
      (Object.keys(w.d) as RuleKey[]).forEach((k) => {
        if (w.d[k]!.dir === 'up' && w.d[k]!.fix) {
          delete w.d[k]
          ids.push(w.id + ':' + k)
        }
      }),
    )
    apply(next, ids)
    const msg = 'Every workspace is back on the baseline'
    if (!live) return toast(msg, undoTo(snap))
    const p = resetDrift()
    toast(msg, serverUndo(snap, p))
    p.then(reread, (e) => {
      apply(snap)
      toast(why(e))
    })
  }
  const setMode = (k: RuleKey, m: Mode) => {
    const snap = world
    const was = world.modes[k]
    apply({ ...world, modes: { ...world.modes, [k]: m } })
    const msg = `${RULES.find((r) => r.k === k)!.short}: ${MODES[m].toLowerCase()} for every workspace`
    if (!live) return toast(msg, undoTo(snap))
    const p = setRuleMode(k, m)
    toast(msg, () => {
      apply(snap)
      void p.then(() => setRuleMode(k, was)).then(() => wQ.refetch(), (e) => toast(why(e)))
    })
    p.then(reread, (e) => {
      apply(snap)
      toast(why(e))
    })
  }
  const move = ({ kind, index, to, group, when }: MoveRequest) => {
    const snap = world
    const next = structuredClone(world)
    const from = next.wss.find((w) => w.id === (kind === 'person' ? next.people : next.repos)[index]!.ws)!
    const dest = next.wss.find((w) => w.id === to)!
    let n: string
    let id = ''
    if (kind === 'person') {
      const p = next.people[index]!
      n = p.n
      id = p.id ?? ''
      p.ws = to
      p.g = group
      from.members--
      dest.members++
    } else {
      const r = next.repos[index]!
      n = r.n
      id = r.n
      r.ws = to
      r.g = [group.startsWith('All') ? dest.groups.join(', ') : group]
    }
    next.moves.unshift({ kind, n, from: from.n, to: dest.n, by: 'You', when: 'now' })
    apply(next)
    if (!live) return toast(`${n} moved to ${dest.n}`, undoTo(snap))
    const gid = group.startsWith('All groups') ? 'all' : dest.gids?.[dest.groups.indexOf(group)]
    createMove({ kind, id, from: from.id, to: dest.id, group: gid, when: when === 'jan' ? 'next_bill' : 'now' }).then(
      (r) => {
        const text = r.state === 'done' ? `${n} moved to ${dest.n}` : r.running ? `${n} moves to ${dest.n} once ${r.running > 1 ? `${r.running} running tasks finish` : 'its running task finishes'}` : `${n} moves to ${dest.n} with the next bill`
        toast(text, () => {
          apply(snap)
          undoMove(r.id).then(
            () => void wQ.refetch(),
            (e) => toast(why(e)),
          )
        })
        reread()
      },
      (e) => {
        apply(snap)
        toast(why(e))
      },
    )
  }

  const tabs: { sec: Sec; label: string; icon: React.ReactNode; ct?: number }[] = [
    { sec: 'top', label: 'Workspaces', ct: one ? 1 : world.wss.length, icon: <><rect x="2" y="2" width="5" height="5" rx="1.4" /><rect x="9" y="2" width="5" height="5" rx="1.4" /><rect x="2" y="9" width="5" height="5" rx="1.4" /><rect x="9" y="9" width="5" height="5" rx="1.4" /></> },
    { sec: 'drift', label: 'Drift', icon: <><path d="M1.5 9h13" /><circle cx="4.5" cy="9" r="1.4" /><circle cx="8" cy="5" r="1.4" /><path d="M8 6.4V9" /><circle cx="11.5" cy="9" r="1.4" /></> },
    { sec: 'policies', label: 'Company policies', icon: <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" /> },
    { sec: 'moves', label: 'Move people and repos', icon: <path d="M2.5 5.5h10l-2.5-2.5M13.5 10.5h-10l2.5 2.5" /> },
    { sec: 'bill', label: 'Combined bill', icon: <><rect x="1.8" y="3.5" width="12.4" height="9" rx="2" /><path d="M1.8 6.5h12.4M4.5 10h2.5" /></> },
  ]

  return (
    <div className="pg-ws" ref={root}>
      <AdminTop title="Enterprise account" sub={`${entName ?? 'Kirana Group'} · ${one ? '1 workspace' : `${world.wss.length} workspaces`}`}>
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
          {(live ? liveWorld?.wss.find((w) => w.you)?.n ?? oneWs?.n : undefined) ?? 'Workspace'} admin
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
                <h1>{entName ?? 'Kirana Group'}</h1>
              </div>
            </div>
            <p>
              {one
                ? 'Your enterprise account holds every workspace your company runs. Today it holds one. Add another for a new country or business unit, and it inherits the company rules from its first minute.'
                : `${COUNT[world.wss.length] ?? world.wss.length} workspaces, one set of company rules, one bill. Each workspace runs itself; none of them can go past what the company sets here.`}
            </p>
          </div>
          <div className="acts">
            {/* The company log reads every workspace's events (GET /enterprise/audit/events). */}
            <Link className="btn" to={route('/admin/audit')} search={(live && hasEnt ? { scope: 'enterprise' } : {}) as never}>
              Company audit log
            </Link>
          </div>
        </div>

        {loading ? <TilesLoading /> : one ? <TilesOne w={oneWs} /> : <Tiles wss={lag.wss} share={lag.share} onGo={goTo} />}

        <div className="blk mt">
          <h2>
            Workspaces{' '}
            <small>
              {one ? `1 workspace · ${oneWs?.members ?? 48} people` : `${lag.wss.length} workspaces · ${lag.wss.reduce((a, w) => a + w.members, 0)} people`}
            </small>
            <span className="sp" />
          </h2>
          {loading ? (
            <ListLoading />
          ) : one ? (
            <ListOne name={oneWs?.n} ent={entName ?? undefined} />
          ) : (
            <WorkspaceList
              wss={lag.wss}
              share={lag.share}
              error={phase === 'error'}
              retrying={retrying}
              onRetry={() => {
                setRetrying(true)
                if (live) return void Promise.all([eQ.refetch(), hasEnt ? wQ.refetch() : null]).finally(() => setRetrying(false))
                timers.current.push(setTimeout(() => setState('filled'), 900))
              }}
              onOpen={(w) => {
                toast('Opening the ' + w.n + ' admin console')
                const target = live ? wQ.data?.workspaces.find((x) => x.id === w.id) : undefined
                if (!target) return
                if (!target.canOpen) return toast(`You're not an admin in ${w.n}`)
                switchWs(target.id).then(
                  () => void navigate({ to: route('/admin') }),
                  () => toast('Couldn\u2019t open it. Try again.'),
                )
              }}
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

        <CompanyPolicies ent={live ? (world.ent ?? entName ?? undefined) : undefined} wss={one ? (oneWs ? [{ ...oneWs, d: {} }] : freshWorld().wss.map((w) => ({ ...w, d: {} }))) : lag.wss} modes={world.modes} one={one} loading={loading} onMode={setMode} />

        {!one && <Moves key={phase} world={world} loading={loading} onMove={move} />}

        {!one && (
          <CombinedBill
            key={live ? 'live:' + (world.po ?? '') : 'sample'}
            wss={world.wss}
            share={world.share}
            loading={loading}
            po={live ? world.po || undefined : undefined}
            billedTo={live ? world.billedTo : undefined}
            rates={live ? world.rates : undefined}
            onPo={live ? (po) => setBilling({ po }).then(reread) : undefined}
            onShare={(v) => {
              const snap = world
              apply({ ...world, share: v })
              const over = world.wss.map((w) => ({ w, x: Math.max(0, w.hours - w.members * 250) })).sort((a, b) => b.x - a.x)[0]
              toast(v ? (over && over.x > 0 ? `Unused hours now cover ${over.w.n}’ ${Math.round(over.x)} extra hours` : 'Unused hours are now shared across workspaces') : 'Each workspace pays for its own extra hours')
              if (live)
                setBilling({ shareHours: v }).then(reread, (e) => {
                  apply(snap)
                  toast(why(e))
                })
            }}
            onCostCenter={(ws, cc) => {
              const snap = world
              apply({ ...world, wss: world.wss.map((w) => (w.id === ws ? { ...w, cc } : w)) })
              if (live)
                setCostCenter(ws, cc).then(reread, (e) => {
                  apply(snap)
                  toast(why(e))
                })
            }}
            toast={toast}
          />
        )}
      </div>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
