// The composer's chips: repository, branch (pick one or create a new one
// from the base), and the model with its effort.
import { Bones } from '@/components/boot'
import { Fragment, useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import * as Ic from '@/components/icons'
import { baseModel, githubBranchesQuery, githubReposQuery, providersQuery, type OurModel } from '@/lib/queries'
import { connectGitHub } from '@/lib/github'
import { modelSupportsReasoning, type ReasoningLevel } from '@/lib/reasoning'
import { REPO_RE, RepoList } from './repo-list'
import { useMenu } from './use-menu'

export { REPO_RE }

// The server's own rule (publish::valid_branch): no odd characters, and no
// part that is empty or starts or ends with a dot.
const BRANCH_RE = /^(?![-/])(?!@$)(?!.*(\.\.|\/\/|\/\.|\.\/))(?!\.)[\w./@+#=,-]{1,200}(?<![/.])(?<!\.lock)$/
export const EFFORT: Record<ReasoningLevel, string> = { none: 'Fast', auto: 'Medium effort', high: 'High effort' }

/** How many of one shelf show when there are hundreds. */
const MANY = 40
const SHELVES = [
  ['frontier', 'Frontier'],
  ['best', 'Best'],
  ['normal', 'Normal'],
] as const

const check = <Ic.Check className="ck" />

type Way = NonNullable<OurModel['providers']>[number]
const usd = (n: number) => `$${+(n / 1e6).toFixed(n < 100_000 ? 3 : 2)}`
/** "$2 / $10": for a million tokens in, and out. */
const price = (w?: Way) => (w?.priceIn == null || w.priceOut == null ? '' : w.priceIn + w.priceOut === 0 ? 'Free' : `${usd(w.priceIn)} / ${usd(w.priceOut)}`)
const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)}s`
/** What an agent would pay: it reads far more than it writes. */
const weight = (w: Way) => (w.priceIn == null || w.priceOut == null ? Infinity : w.priceIn * 4 + w.priceOut)
interface Row {
  m: OurModel
  w?: Way
  id: string
}

/** A chip that opens a popover above it. */
function Picker(props: {
  label: string
  chip: ReactNode
  className?: string
  popClass?: string
  role?: 'listbox' | 'menu' | 'dialog'
  children: (close: () => void) => ReactNode
}) {
  const menu = useMenu()
  // Above or below the chip, whichever has more room, and never past the window's edge.
  const right = !!props.popClass?.includes('right')
  const [room, setRoom] = useState({ below: false, px: 480, shift: 0 })
  useLayoutEffect(() => {
    if (!menu.open) return
    const fit = () => {
      const chip = menu.ref.current?.getBoundingClientRect()
      if (!chip) return
      const [over, under] = [chip.top - 20, window.innerHeight - chip.bottom - 20]
      const below = over < 420 && under > over
      const w = menu.ref.current?.querySelector<HTMLElement>('.pop')?.offsetWidth ?? 300
      const left = right ? chip.right - w : chip.left
      const shift = Math.max(10, Math.min(left, window.innerWidth - 10 - w)) - left
      setRoom({ below, px: Math.max(200, Math.min(560, below ? under : over)), shift })
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [menu.open, menu.ref, right])
  return (
    <div className="cw" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        className={'chip' + (props.className ? ' ' + props.className : '')}
        aria-haspopup={props.role ?? 'listbox'}
        aria-expanded={menu.open}
        aria-label={props.label}
        onClick={() => menu.setOpen((o) => !o)}
      >
        {props.chip}
      </button>
      {menu.open && (
        <div className={'pop' + (props.popClass ? ' ' + props.popClass : '') + (room.below ? ' below' : '')} style={{ '--room': `${room.px}px`, '--shift': `${room.shift}px` } as CSSProperties} role={props.role ?? 'listbox'} aria-label={props.label}>
          {props.children(() => menu.setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function ConnectGitHub({ app }: { app: boolean }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  async function connect() {
    if (!app) return setState({ error: "The GitHub App isn't set up on this server yet" })
    setState({ busy: true })
    try {
      await connectGitHub()
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : 'Could not connect GitHub' })
    }
  }
  return (
    <button type="button" className="chip" onClick={() => void connect()} disabled={state.busy} title={state.error}>
      {state.busy ? <span className="spin" /> : <Ic.GitHub />}
      <b>Connect GitHub</b>
      {state.error && <span className="err">{state.error}</span>}
    </button>
  )
}

export function RepoChip({ value, onChange, manageUrl }: { value: string; onChange: (v: string) => void; manageUrl?: string | null }) {
  // Read before it is opened, so it opens with everything in it.
  const client = useQueryClient()
  useEffect(() => void client.prefetchQuery(githubReposQuery), [client])
  return (
    <Picker
      popClass="wide"
      label={value ? `Repository ${value}` : 'Choose a repository'}
      chip={
        <>
          <Ic.GitHub />
          <b>{value ? value.split('/')[1] : 'Choose repository'}</b>
          <Ic.ChevD />
        </>
      }
    >
      {(close) => <RepoList value={value} manageUrl={manageUrl} onPick={(r) => (onChange(r), close())} />}
    </Picker>
  )
}

/** Pick the base branch, or type a name to create a new branch from it. */
export function BranchChip({ repo, base, work, onPick }: { repo: string; base: string; work: string; onPick: (b: string, created: boolean) => void }) {
  const { data } = useQuery(githubBranchesQuery(repo))
  // The list of repositories already says which branch is the default.
  const known = useQuery({ ...githubReposQuery, enabled: false }).data?.repos.find((r) => r.full_name === repo)?.default_branch
  const from = base || data?.default || known || 'main'
  return (
    <Picker
      label={`Branch ${work || from}`}
      chip={
        <>
          <Ic.Branch />
          <b className="mono">{work || from}</b>
          <Ic.ChevD />
        </>
      }
    >
      {(close) => <BranchList repo={repo} from={from} work={work} onPick={(b, created) => (onPick(b, created), close())} />}
    </Picker>
  )
}

function BranchList({ repo, from, work, onPick }: { repo: string; from: string; work: string; onPick: (b: string, created: boolean) => void }) {
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery(githubBranchesQuery(repo))
  const typed = q.trim()
  const all = data?.branches ?? []
  const list = all.filter((b) => !typed || b.toLowerCase().includes(typed.toLowerCase())).slice(0, 100)
  const canCreate = !!typed && BRANCH_RE.test(typed) && !all.includes(typed) && typed !== work
  return (
    <>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          // The name as typed first: "dev" is not "old-dev", the first match.
          if (all.includes(typed)) onPick(typed, false)
          else if (canCreate) onPick(typed, true)
          else if (typed && list[0]) onPick(list[0], false)
        }}
        placeholder="Find or create a branch"
        aria-label="Find or create a branch"
        autoFocus
      />
      <div className="lab">Branches in {repo.split('/')[1]}</div>
      <div className="list">
        {isLoading && <Bones rows={4} label="Loading branches" />}
        {error && <div className="lab">Couldn't load branches. Type a name to create one.</div>}
        {work && (
          <button type="button" className="opt mono" role="option" aria-selected onClick={() => onPick(work, true)}>
            <span>{work}</span>
            <small>new, from {from}</small>
            {check}
          </button>
        )}
        {list.map((b) => (
          <button key={b} type="button" className="opt mono" role="option" aria-selected={!work && b === from} onClick={() => onPick(b, false)}>
            <span>{b}</span>
            {!work && b === from ? check : b === data?.default ? <small>default</small> : null}
          </button>
        ))}
      </div>
      {canCreate ? (
        <>
          <hr />
          <button type="button" className="opt create" onClick={() => onPick(typed, true)}>
            <Ic.Plus s={14} />
            <span>
              Create branch <b className="mono">{typed}</b> from {from}
            </span>
          </button>
        </>
      ) : (
        !typed && (
          <>
            <hr />
            <div className="lab">Type a name to create a new branch</div>
          </>
        )
      )}
    </>
  )
}

/** The open task's repository or branch: set when the task started. */
export function FixedChip({ kind, value, repo }: { kind: 'repo' | 'branch'; value: string; repo: string }) {
  return (
    <Picker
      label={kind === 'repo' ? `Repository ${value}` : `Branch ${value}`}
      role="dialog"
      chip={
        <>
          {kind === 'repo' ? <Ic.GitHub /> : <Ic.Branch />}
          <b className={kind === 'branch' ? 'mono' : undefined}>{kind === 'repo' ? value.split('/')[1] : value}</b>
          <Ic.ChevD />
        </>
      }
    >
      {(close) => (
        <>
          <div className="lab">{kind === 'repo' ? 'This task works on' : 'This task works on, and pushes to'}</div>
          <div className={'opt' + (kind === 'branch' ? ' mono' : '')}>
            <span>{kind === 'repo' ? repo : value}</span>
            {check}
          </div>
          <hr />
          <Link to="/chat" className="opt create" onClick={close}>
            <Ic.Plus s={14} />
            {kind === 'repo' ? 'Start a new task on another repository' : 'Start a new task on another branch'}
          </Link>
        </>
      )}
    </Picker>
  )
}

/** "Auto · High effort": the model and how hard it thinks. */
export function EffortChip(props: {
  models: string[]
  model: string
  chosenModel: string
  onModel: (m: string) => void
  level: ReasoningLevel
  onLevel: (l: ReasoningLevel) => void
}) {
  const thinks = !!props.chosenModel && modelSupportsReasoning(props.chosenModel)
  const offer = useQuery(providersQuery).data
  const [find, setFind] = useState('')
  const [everything, setEverything] = useState(false)
  const words = find.trim().toLowerCase().split(/\s+/)
  const fits = (m: string) => words.every((w) => m.toLowerCase().includes(w))
  const ours = offer?.lovecode
  const team = offer?.workspace ?? []
  // There may be several ways to one model: `lovecode/x@code` is one of them.
  const plain = baseModel(props.model)
  const short = (m: string) => ours?.models.find((o) => o.id === baseModel(m))?.name ?? m.slice(m.indexOf('/') + 1)
  const own = props.models.filter((m) => !m.startsWith('lovecode/') && !team.some((t) => t.id === m))
  if (props.models.length === 0) return null
  const searching = !!find.trim()
  // A model stands once for every way there is to it. People choose by price
  // and speed; the way that is asked first carries the model's own id.
  const rows: Row[] = (ours?.models ?? [])
    .filter((m) => (searching ? fits(`${m.name} ${m.id.split('@')[0]} ${m.description}`) : everything || m.known !== false || m.id === plain))
    .flatMap((m): Row[] => (m.providers?.length ? m.providers.map((w) => ({ m, w, id: m.providers!.length > 1 ? w.id : m.id })) : [{ m, id: m.id }]))
  // One picked before by its model alone is the way asked first.
  const at = rows.some((r) => r.id === props.model) ? props.model : (rows.find((r) => r.m.id === plain)?.id ?? '')
  const hidden = searching || everything ? 0 : (ours?.models.length ?? 0) - new Set(rows.map((r) => r.m.id)).size
  const cost = (r: Row) => (r.m.locked ? Number.MAX_VALUE : r.w ? weight(r.w) : Infinity)
  const shelves = SHELVES.map(([tier, title]) => ({
    title,
    rows: rows.filter((r) => (r.m.tier ?? 'best') === tier).sort((a, b) => (cost(a) === cost(b) ? 0 : cost(a) - cost(b)) || (a.w?.firstMs ?? 1e9) - (b.w?.firstMs ?? 1e9)),
  })).filter((g) => g.rows.length > 0)
  const mine = own.filter(fits)
  const teams = team.filter((m) => fits(`${m.id} ${m.from}`))
  const option = (m: string, note: string) => (
    <button key={m} type="button" className="opt" role="menuitemradio" aria-checked={plain === m} onClick={() => props.onModel(m)}>
      <span>{short(m)}</span>
      {plain === m ? check : <small>{note}</small>}
    </button>
  )
  const oursRow = ({ m, w, id }: Row) =>
    m.locked ? (
      <Link key={id} to="/settings" search={{ section: 'billing' }} className="opt mrow">
        <span style={{ opacity: 0.55 }}>{m.name}</span>
        <small>needs {m.minPlan === 'team' ? 'Team' : 'Pro'}</small>
      </Link>
    ) : (
      <button
        key={id}
        type="button"
        className="opt mrow"
        role="menuitemradio"
        aria-checked={at === id}
        title={w?.perSecond ? `${m.name}: about ${w.perSecond} tokens a second` : m.description || undefined}
        aria-label={[m.name, w?.firstMs != null && `starts in ${secs(w.firstMs)}`, w && price(w) && `${price(w)} for a million tokens in and out`].filter(Boolean).join(', ')}
        onClick={() => props.onModel(id)}
      >
        <span>{m.name}</span>
        <i className="lat">{w?.firstMs != null ? secs(w.firstMs) : ''}</i>
        <i className="usd">{price(w)}</i>
        {at === id ? check : <i className="ck" />}
      </button>
    )
  return (
    <Picker
      label="Model and effort"
      className="effort"
      popClass="right wide models"
      role="menu"
      chip={
        <>
          <span>
            {props.model ? short(props.model) : 'Auto'}
          </span>
          {thinks && (
            <>
              <span className="ef" style={{ opacity: 0.5 }}>
                ·
              </span>
              <span className="ef">{EFFORT[props.level]}</span>
            </>
          )}
          <Ic.ChevD />
        </>
      }
    >
      {() => (
        <>
          {props.models.length > 8 ? <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a model" aria-label="Find a model" autoFocus /> : <div className="lab">Model</div>}
          <div className="list">
            {!find.trim() && (
              <button type="button" className="opt" role="menuitemradio" aria-checked={!props.model} onClick={() => props.onModel('')}>
                <span>Auto</span>
                {!props.model ? check : <small>your default</small>}
              </button>
            )}
            {shelves.map((g, n) => (
              <Fragment key={g.title}>
                <div className={'lab shelf' + (n ? '' : ' first')}>
                  <span>{g.title}</span>
                  {n === 0 && (
                    <>
                      <span className="lat" title="How soon the first word comes, from the last week's requests">
                        First word
                      </span>
                      <span className="usd" title="Dollars for a million tokens in, and out">
                        1M in / out
                      </span>
                    </>
                  )}
                </div>
                {g.rows.slice(0, searching || everything ? MANY : undefined).map(oursRow)}
                {(searching || everything) && g.rows.length > MANY && <div className="lab">{g.rows.length - MANY} more. Type a name to find one.</div>}
              </Fragment>
            ))}
            {hidden > 0 && (
              <button type="button" className="opt create" onClick={() => setEverything(true)}>
                Show {hidden} more {hidden === 1 ? 'model' : 'models'}
              </button>
            )}
            {teams.length > 0 && (
              <>
                <div className="lab">Your workspace</div>
                {teams.map((m) => option(m.id, m.from))}
              </>
            )}
            {mine.length > 0 && (!!ours?.models.length || team.length > 0) && <div className="lab">Your own keys</div>}
            {mine.slice(0, MANY).map((m) => option(m, m.slice(0, m.indexOf('/'))))}
            {!shelves.length && !teams.length && !mine.length && <div className="lab">No model has that in its name.</div>}
          </div>
          {thinks && (
            <>
              <hr />
              <div className="lab">Effort</div>
              {(['none', 'auto', 'high'] as const).map((l) => (
                <button key={l} type="button" className="opt" role="menuitemradio" aria-checked={props.level === l} onClick={() => props.onLevel(l)}>
                  <span>{EFFORT[l]}</span>
                  {props.level === l && check}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </Picker>
  )
}
