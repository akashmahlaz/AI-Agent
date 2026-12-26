import '@/app/board/team-base'
import './analytics.css'
// Analytics (design: analytics.html): what the agents shipped with the team,
// for a group and a time range. The idea of the page is "Where the time
// goes": the agents finish in minutes, and most of a task's life is the
// pull request waiting for a person. Team and People views; every chart has
// a table view. Preview states (the ⋯ menu): Filled, Loading, New workspace,
// A group with nothing merged, What if reviews took 30 minutes, People view,
// Analytics failed to load. Filled shows the workspace's real numbers from
// its stored tasks and runs; the other states show the design's sample,
// labelled as such. Export CSV saves the series shown on this computer.
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getUser } from '@/lib/api'
import { useWorkspaces } from '@/app/org/workspace'
import { setDirectory } from '@/app/board/board.data'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { DESIGN_TOOLS, usePreview } from '@/app/ui-kit/preview'
import { MenuButton, StateMenu, WarnIc, useRichToast } from '@/app/board/team-base'
import { GROUP_NAMES, RNAME, series, setLive, totals, type ApiAnalytics, type Range } from './analytics.data'
import { TipProvider } from './charts'
import { Flow, GroupsCard, Head, PRCard, PassCard, People, ReposCard, type View } from './sections'

const STATES = [
  ['live', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace, no data yet'],
  ['quiet', 'A group with nothing merged'],
  ['whatif', 'What if reviews took 30 minutes'],
  ['people', 'People view'],
  ['error', 'Analytics failed to load'],
] as const
type Mode = 'live' | 'loading' | 'empty' | 'error'
type Card = 'pr' | 'pass' | 'groups'
const RANGES: [Range, string][] = [
  [7, '7 days'],
  [30, '30 days'],
  [90, 'Quarter'],
]

/** The signed-in person's id, for "You" on their own card. */
const meId = () => getUser()?.id ?? ''

export function AnalyticsPage() {
  const [state, setState] = usePreview(STATES)
  const [pick, setPick] = useState(0)
  const [mode, setMode] = useState<Mode>('loading')
  const [tab, setTab] = useState<'team' | 'people'>('team')
  const [view, setView] = useState<View>({ grp: 'all', r: 30 })
  const [whatIf, setWhatIf] = useState(false)
  const [table, setTable] = useState<Partial<Record<Card, boolean>>>({})
  const [q, setQ] = useState('')
  // Bumped on the changes that count the headline up again.
  const [anim, setAnim] = useState(0)
  const bump = () => setAnim((n) => n + 1)
  const [toastNode, toast] = useRichToast()
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // The real numbers: the whole workspace (for the groups card) and the
  // group shown, for the range shown.
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const real = state === 'live' && !!ws
  const fetchOne = (grp: string) => api<ApiAnalytics>(`/workspaces/${ws}/analytics?range=${view.r}${grp === 'all' ? '' : '&group=' + encodeURIComponent(grp)}`)
  const allQ = useQuery({ queryKey: ['analytics', ws, view.r, 'all'], queryFn: () => fetchOne('all'), enabled: real })
  const grpQ = useQuery({ queryKey: ['analytics', ws, view.r, view.grp], queryFn: () => fetchOne(view.grp), enabled: real && view.grp !== 'all' })
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!real) return
    if (allQ.isError || grpQ.isError) return setMode('error')
    const all = allQ.data
    const shown = view.grp === 'all' ? all : grpQ.data
    if (!all || !shown) return
    setLive({ all, view: shown, grp: view.grp })
    setDirectory({ me: wsNow?.id ? meId() : '', people: all.names, groups: [], repos: [] })
    setMode(all.tasks ? 'live' : 'empty')
    setTick((n) => n + 1)
    // wsNow is read for the person's id only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [real, allQ.data, grpQ.data, allQ.isError, grpQ.isError, view.grp])
  useEffect(
    () =>
      real
        ? () => {
            setLive()
            setDirectory()
          }
        : undefined,
    [real],
  )

  // A state picked from the ⋯ menu (or the first visit).
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setWhatIf(false)
    setTab('team')
    setView({ grp: 'all', r: 30 })
    const done = () => {
      setMode('live')
      setAnim((n) => n + 1)
    }
    // Outside development the page waits for the workspace; it never draws the sample.
    if (state === 'live' && (ws || !DESIGN_TOOLS)) return setMode('loading')
    if (state === 'loading' || (state === 'live' && pick === 0)) {
      setMode('loading')
      later(done, state === 'loading' ? 1800 : reducedMotion() ? 0 : 500)
      return
    }
    if (state === 'empty' || state === 'error') return setMode(state)
    setMode('live')
    if (state === 'quiet') setView({ grp: 'Security', r: 7 })
    if (state === 'whatif') setWhatIf(true)
    if (state === 'people') setTab('people')
    setAnim((n) => n + 1)
  }, [state, pick, later, ws])

  const t = totals(view.grp, view.r)
  const setGrp = (grp: string) => {
    setView((v) => ({ ...v, grp }))
    bump()
  }
  const setR = (r: Range) => {
    setView((v) => ({ ...v, r }))
    bump()
  }
  const flip = (c: Card) => setTable((x) => ({ ...x, [c]: !x[c] }))

  const exportCsv = () => {
    const sr = series(t, view.grp, view.r)
    const csv = ['date,opened,merged', ...sr.o.map((x, i) => `${x.d.toISOString().slice(0, 10)},${x.v},${sr.m[i]!.v}`)].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `${real ? (wsNow?.slug ?? 'workspace') : 'kirana-labs'}-pull-requests-${view.r}d.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    toast(real ? `Saved ${sr.o.length} rows as CSV` : `Saved ${sr.o.length} rows of sample data as CSV`)
  }

  let body
  if (mode === 'loading') {
    body = (
      <>
        <div className="head">
          <div className="skel skr" style={{ height: 220 }} />
          <div className="tiles">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="skel skr" style={{ height: 102 }} />
            ))}
          </div>
        </div>
        <div className="skel skr" style={{ height: 230 }} />
        <div className="two">
          <div className="skel skr" style={{ height: 300 }} />
          <div className="skel skr" style={{ height: 300 }} />
        </div>
      </>
    )
  } else if (mode === 'empty') {
    body = (
      <div className="statebox glow" style={{ paddingTop: 90 }}>
        <span className="ic">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />
          </svg>
        </span>
        <h2>Analytics start with your first merged pull request</h2>
        <p>Once the agents have finished a task and someone merges it, you’ll see pull requests, hours saved and where the time goes, for the whole workspace and each group.</p>
        <div className="acts">
          <Link className="btn" to={route('/admin/members')}>
            Invite your team
          </Link>
          <Link className="btn pri" to={route('/chat')}>
            Start a task
          </Link>
        </div>
      </div>
    )
  } else if (mode === 'error') {
    body = (
      <div className="statebox" style={{ paddingTop: 90 }}>
        <span className="ic" style={{ color: 'var(--del)' }}>
          <WarnIc s={20} />
        </span>
        <h2>Analytics didn’t load</h2>
        <p>The numbers are recalculated every hour, and this hour’s run failed. Yesterday’s numbers are still safe.</p>
        <div className="acts">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMode('live')
              bump()
              toast('Showing numbers from yesterday, 23:00')
            }}
          >
            Show yesterday’s
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={() => {
              setMode('loading')
              if (real) {
                void Promise.all([allQ.refetch(), view.grp === 'all' ? null : grpQ.refetch()])
                return
              }
              later(() => {
                setMode('live')
                bump()
              }, 900)
            }}
          >
            Try again
          </button>
        </div>
      </div>
    )
  } else if (tab === 'people') {
    body = <People view={view} q={q} onQ={setQ} />
  } else if (!t.m) {
    body = (
      <>
        <Head t={t} view={view} anim={anim} />
        <div className="card statebox">
          <h2>
            No merged pull requests for {view.grp} in {RNAME[view.r]}
          </h2>
          <p>One task is open and waiting on a review. Try a longer range to see trends.</p>
          <div className="acts">
            <button type="button" className="btn" onClick={() => setR(30)}>
              Show 30 days
            </button>
          </div>
        </div>
      </>
    )
  } else {
    body = (
      <>
        <Head t={t} view={view} anim={anim} />
        <Flow t={t} view={view} whatIf={whatIf} onWhatIf={setWhatIf} />
        <div className="two">
          <PRCard t={t} view={view} table={!!table.pr} onTable={() => flip('pr')} />
          <PassCard t={t} view={view} table={!!table.pass} onTable={() => flip('pass')} />
        </div>
        <div className="two even">
          <GroupsCard t={t} view={view} table={!!table.groups} onTable={() => flip('groups')} />
          <ReposCard view={view} />
        </div>
      </>
    )
  }

  return (
    <div className="kit kpage tbase pg-analytics">
      <div className="top">
        <MenuButton />
        <div className="title">
          <b>Analytics</b>
          <small>
            {real || !DESIGN_TOOLS ? wsNow?.name : 'Kirana Labs'} · {view.grp === 'all' ? 'all groups' : view.grp} · {RNAME[view.r]}
          </small>
        </div>
        {!real && (
          <span className="tag warn samp" title="These numbers are made up for the design">
            Sample data
          </span>
        )}
        <button type="button" className="btn sm ghost" onClick={exportCsv}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" />
          </svg>
          <span className="xl">Export CSV</span>
        </button>
        <StateMenu
          states={STATES}
          onPick={(k) => {
            setState(k)
            setPick((n) => n + 1)
          }}
        />
      </div>
      <div className="abar">
        <div className="atabs" role="tablist" aria-label="View">
          {(
            [
              ['team', 'Team'],
              ['people', 'People'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => {
                setTab(k)
                bump()
              }}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="sp" />
        <label className="fl">
          <span className="vh">Group</span>
          <select className="sel" aria-label="Group" value={view.grp} onChange={(e) => setGrp(e.target.value)}>
            <option value="all">All groups</option>
            {GROUP_NAMES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <div className="seg" role="group" aria-label="Time range">
          {RANGES.map(([r, l]) => (
            <button key={r} type="button" aria-pressed={view.r === r} onClick={() => setR(r)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="scroll">
        <TipProvider>
          <div className="awrap">{body}</div>
        </TipProvider>
      </div>
      {toastNode}
    </div>
  )
}
