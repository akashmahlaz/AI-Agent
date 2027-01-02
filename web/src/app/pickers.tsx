// The composer's chips: repository, branch (pick one or create a new one
// from the base), and the model with its effort.
import { Bones } from '@/components/boot'
import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import * as Ic from '@/components/icons'
import { baseModel, githubBranchesQuery, githubReposQuery, providersQuery } from '@/lib/queries'
import { connectGitHub } from '@/lib/github'
import { modelSupportsReasoning, type ReasoningLevel } from '@/lib/reasoning'
import { ModelList } from './model-list'
import { REPO_RE, RepoList } from './repo-list'
import { useMenu } from './use-menu'

export { REPO_RE }

// The server's own rule (publish::valid_branch): no odd characters, and no
// part that is empty or starts or ends with a dot.
const BRANCH_RE = /^(?![-/])(?!@$)(?!.*(\.\.|\/\/|\/\.|\.\/))(?!\.)[\w./@+#=,-]{1,200}(?<![/.])(?<!\.lock)$/
export const EFFORT: Record<ReasoningLevel, string> = { none: 'Fast', auto: 'Medium effort', high: 'High effort' }

const check = <Ic.Check className="ck" />

/** A chip that opens a popover above it. */
function Picker(props: {
  label: string
  chip: ReactNode
  className?: string
  popClass?: string
  role?: 'listbox' | 'menu' | 'dialog'
  /** A small × on the chip that takes the choice back. */
  clear?: { label: string; onClear: () => void }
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
    <div className={props.clear ? 'cw clears' : 'cw'} ref={menu.ref} onKeyDown={menu.onKeyDown}>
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
      {props.clear && (
        <button type="button" className="clear" aria-label={props.clear.label} title={props.clear.label} onClick={() => (menu.setOpen(false), props.clear!.onClear())}>
          <Ic.Close />
        </button>
      )}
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

const nameOf = (repo: string) => repo.split('/')[1] ?? repo

/** The repository of a new task, and the ones beside it. */
export function RepoChip({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  // Read before it is opened, so it opens with everything in it.
  const client = useQueryClient()
  useEffect(() => void client.prefetchQuery(githubReposQuery), [client])
  return (
    <Picker
      popClass="wide"
      label={value.length ? `Repositories: ${value.join(', ')}` : 'Choose a repository'}
      clear={value.length ? { label: value.length > 1 ? 'Work without these repositories' : `Work without ${nameOf(value[0]!)}`, onClear: () => onChange([]) } : undefined}
      chip={
        <>
          <Ic.GitHub />
          <b>{value[0] ? nameOf(value[0]) : 'Choose repository'}</b>
          {value.length > 1 ? <span className="plus">+{value.length - 1}</span> : !value.length && <Ic.ChevD />}
        </>
      }
    >
      {(close) => <RepoList value={value} onChange={onChange} onDone={close} />}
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
export function FixedChip({ kind, value, repo, also = [] }: { kind: 'repo' | 'branch'; value: string; repo: string; also?: string[] }) {
  return (
    <Picker
      label={kind === 'repo' ? `Repository ${value}` : `Branch ${value}`}
      role="dialog"
      chip={
        <>
          {kind === 'repo' ? <Ic.GitHub /> : <Ic.Branch />}
          <b className={kind === 'branch' ? 'mono' : undefined}>{kind === 'repo' ? nameOf(value) : value}</b>
          {also.length > 0 && <span className="plus">+{also.length}</span>}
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
          {also.length > 0 && <div className="lab">With these beside it</div>}
          {also.map((r) => (
            <div key={r} className="opt">
              <span>{r}</span>
            </div>
          ))}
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
  const short = (m: string) => offer?.lovecode?.models.find((o) => o.id === baseModel(m))?.name ?? offer?.modelTiers?.[m]?.name ?? m.slice(m.lastIndexOf('/') + 1)
  if (props.models.length === 0) return null
  return (
    <Picker
      label="Model and effort"
      className="effort"
      popClass="right wide models"
      role="menu"
      chip={
        <>
          <span>{props.model ? short(props.model) : 'Auto'}</span>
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
          <ModelList offer={offer} models={props.models} model={props.model} chosen={props.chosenModel} short={short} onModel={props.onModel} />
          {thinks && (
            <div className="effortbar">
              <span id="effort-l">Effort</span>
              <div role="radiogroup" aria-labelledby="effort-l">
                {(['none', 'auto', 'high'] as const).map((l) => (
                  <button key={l} type="button" role="radio" aria-checked={props.level === l} onClick={() => props.onLevel(l)}>
                    {EFFORT[l].replace(' effort', '')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Picker>
  )
}
