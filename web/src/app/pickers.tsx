// The composer's chips: repository, branch (pick one or create a new one
// from the base), and the model with its effort.
import { Bones } from '@/components/boot'
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import * as Ic from '@/components/icons'
import { baseModel, githubBranchesQuery, githubReposQuery, providersQuery } from '@/lib/queries'
import { connectGitHub } from '@/lib/github'
import { modelSupportsReasoning, type ReasoningLevel } from '@/lib/reasoning'
import { useMenu } from './use-menu'

export const REPO_RE = /^[\w.-]+\/[\w.-]+$/
const BRANCH_RE = /^(?!-)(?!.*\.\.)[\w./-]+$/
export const EFFORT: Record<ReasoningLevel, string> = { none: 'Fast', auto: 'Medium effort', high: 'High effort' }

/** How many models show before a search. */
const MANY = 30

const check = <Ic.Check className="ck" />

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
        <div className={'pop' + (props.popClass ? ' ' + props.popClass : '')} role={props.role ?? 'listbox'} aria-label={props.label}>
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
  return (
    <Picker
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

function RepoList({ value, manageUrl, onPick }: { value: string; manageUrl?: string | null; onPick: (r: string) => void }) {
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery(githubReposQuery)
  const query = q.trim().toLowerCase()
  const repos = (data?.repos ?? []).filter((r) => !query || r.full_name.toLowerCase().includes(query)).slice(0, 100)
  return (
    <>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (repos[0]) onPick(repos[0].full_name)
          else if (REPO_RE.test(q.trim())) onPick(q.trim())
        }}
        placeholder="Find a repository"
        aria-label="Find a repository"
        autoFocus
      />
      <div className="lab">Your repositories</div>
      <div className="list">
        {isLoading && <Bones rows={5} label="Loading your repositories" />}
        {error && <div className="lab">Couldn't load your repositories. Type owner/name and press Enter.</div>}
        {repos.map((r) => (
          <button key={r.full_name} type="button" className="opt" role="option" aria-selected={r.full_name === value} onClick={() => onPick(r.full_name)}>
            <span>{r.full_name.split('/')[1]}</span>
            {r.full_name === value ? check : <small>{r.full_name.split('/')[0] + (r.private ? ' · private' : '')}</small>}
          </button>
        ))}
        {data && repos.length === 0 && (
          <div className="lab">{REPO_RE.test(q.trim()) ? 'Press Enter to use this repository' : 'No repository matches'}</div>
        )}
        {value && (
          <button type="button" className="opt" onClick={() => onPick('')}>
            <span>Work without a repository</span>
          </button>
        )}
      </div>
      <hr />
      <button
        type="button"
        className="opt create"
        onClick={() => (manageUrl ? void window.open(manageUrl, '_blank', 'noopener') : void connectGitHub())}
      >
        <Ic.Plus s={14} />
        Connect more repositories on GitHub
      </button>
    </>
  )
}

/** Pick the base branch, or type a name to create a new branch from it. */
export function BranchChip({ repo, base, work, onPick }: { repo: string; base: string; work: string; onPick: (b: string, created: boolean) => void }) {
  const { data } = useQuery(githubBranchesQuery(repo))
  const from = base || data?.default || 'main'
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
          if (canCreate) onPick(typed, true)
          else if (list[0]) onPick(list[0], false)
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
          <div className="lab">{kind === 'repo' ? 'This task works on' : 'This task pushes its work to'}</div>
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
  const words = find.trim().toLowerCase().split(/\s+/)
  const fits = (m: string) => words.every((w) => m.toLowerCase().includes(w))
  const ours = offer?.lovecode
  const team = offer?.workspace ?? []
  // One model may come from several providers: `lovecode/x@provider` is one of them.
  const plain = baseModel(props.model)
  const picked = ours?.models.find((o) => o.id === baseModel(props.chosenModel))
  const via = ours?.models.find((o) => o.id === plain)?.providers?.find((p) => p.id === props.model)?.name
  const short = (m: string) => ours?.models.find((o) => o.id === baseModel(m))?.name ?? m.slice(m.indexOf('/') + 1)
  const own = props.models.filter((m) => !m.startsWith('lovecode/') && !team.some((t) => t.id === m))
  if (props.models.length === 0) return null
  // A provider can bring hundreds: the chosen one and the first ones show, the rest by search.
  const all = (ours?.models ?? []).filter((m) => fits(`${m.name} ${m.id} ${m.description} ${(m.providers ?? []).map((p) => p.name).join(' ')}`))
  const some = all.slice(0, MANY)
  const now = all.find((m) => m.id === plain)
  if (now && !some.includes(now)) some.unshift(now)
  const mine = own.filter(fits)
  const teams = team.filter((m) => fits(`${m.id} ${m.from}`))
  const option = (m: string, note: string) => (
    <button key={m} type="button" className="opt" role="menuitemradio" aria-checked={plain === m} onClick={() => props.onModel(m)}>
      <span>{short(m)}</span>
      {plain === m ? check : <small>{note}</small>}
    </button>
  )
  return (
    <Picker
      label="Model and effort"
      className="effort"
      popClass="right"
      role="menu"
      chip={
        <>
          <span>
            {props.model ? short(props.model) : 'Auto'}
            {via && ` via ${via}`}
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
          {props.models.length > 12 ? <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a model" aria-label="Find a model" autoFocus /> : <div className="lab">Model</div>}
          <div className="list">
            {!find.trim() && (
              <button type="button" className="opt" role="menuitemradio" aria-checked={!props.model} onClick={() => props.onModel('')}>
                <span>Auto</span>
                {!props.model ? check : <small>your default</small>}
              </button>
            )}
            {some.length > 0 && (
              <>
                <div className="lab">lovecode{ours?.usedPercent ? ` · ${ours.usedPercent}% used this month` : ''}</div>
                {some.map((m) =>
                  m.locked ? (
                    <Link key={m.id} to="/settings" search={{ section: 'billing' }} className="opt">
                      <span style={{ opacity: 0.55 }}>{m.name}</span>
                      <small>needs {m.minPlan === 'team' ? 'Team' : 'Pro'}</small>
                    </Link>
                  ) : (
                    option(m.id, m.providers?.map((p) => p.name).join(', ') || m.description)
                  ),
                )}
                {all.length > some.length && <div className="lab">{all.length - some.length} more. Type a name to find one.</div>}
              </>
            )}
            {teams.length > 0 && (
              <>
                <div className="lab">Your workspace</div>
                {teams.map((m) => option(m.id, m.from))}
              </>
            )}
            {mine.length > 0 && (!!ours?.models.length || team.length > 0) && <div className="lab">Your own keys</div>}
            {mine.slice(0, MANY).map((m) => option(m, m.slice(0, m.indexOf('/'))))}
            {!some.length && !teams.length && !mine.length && <div className="lab">No model has that in its name.</div>}
          </div>
          {!!picked && !picked.locked && (!find.trim() || !!now) && (picked.providers?.length ?? 0) > 1 && (
            <>
              <hr />
              <div className="lab">Provider for {picked.name}</div>
              <button type="button" className="opt" role="menuitemradio" aria-checked={!props.chosenModel.includes('@')} onClick={() => props.onModel(picked.id)}>
                <span>Automatic</span>
                {!props.chosenModel.includes('@') ? check : <small>moves on if one fails</small>}
              </button>
              {picked.providers!.map((p) => (
                <button key={p.id} type="button" className="opt" role="menuitemradio" aria-checked={props.chosenModel === p.id} onClick={() => props.onModel(p.id)}>
                  <span>{p.name}</span>
                  {props.chosenModel === p.id && check}
                </button>
              ))}
            </>
          )}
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
