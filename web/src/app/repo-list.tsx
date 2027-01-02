// The list in the composer's repository picker: the repositories the person
// is busy with, then the rest, drawn as they scroll.
import { Bones } from '@/components/boot'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { githubQuery, githubReposQuery, type GithubRepo } from '@/lib/queries'
import { addGitHub, chooseRepos, connectGitHub } from '@/lib/github'
import { ago } from '@/lib/time'

export const REPO_RE = /^[\w.-]+\/[\w.-]+$/

/** Rows drawn at first, and with every scroll to the end. */
const STEP = 40
/** How many are the person's busiest, and how lately (days). */
const BUSY = 5
const LATELY = 60

type Seen = 'all' | 'private' | 'public'

// GitHub's own colours, for the languages most repositories are in.
const HUE: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572a5', Rust: '#dea584', Go: '#00add8', Java: '#b07219', Kotlin: '#a97bff', Swift: '#f05138',
  Ruby: '#701516', PHP: '#4f5d95', C: '#555555', 'C++': '#f34b7d', 'C#': '#178600', Dart: '#00b4ab', HTML: '#e34c26', CSS: '#663399', Shell: '#89e051', Vue: '#41b883', Svelte: '#ff3e00',
}

const when = (iso: string) => {
  const t = ago(iso)
  return t === 'now' ? 'just now' : /^\d+[mhd]$/.test(t) ? `${t} ago` : t
}

const few = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`)

/** Better matches first: the name starts with it, then has it, then the owner or description. */
function rank(r: GithubRepo, q: string) {
  const [owner = '', name = ''] = r.full_name.toLowerCase().split('/')
  if (r.full_name.toLowerCase() === q || name === q) return 0
  if (name.startsWith(q)) return 1
  if (name.includes(q)) return 2
  if (r.full_name.toLowerCase().includes(q) || owner.includes(q)) return 3
  return r.description?.toLowerCase().includes(q) ? 4 : 9
}

/** How many a task may have (agent/also.rs). */
const MOST = 5

/** The first one picked is the one the task works on: its branches, its pull
 * request. More can be added beside it. */
export function RepoList({ value, onChange, onDone }: { value: string[]; onChange: (r: string[]) => void; onDone: () => void }) {
  const main = value[0]
  /** A press on a name: take it, or give it back. */
  const onPick = (r: string) => {
    if (value.includes(r)) return onChange(value.filter((x) => x !== r))
    onChange([r, ...value.slice(1)])
    onDone()
  }
  const [q, setQ] = useState('')
  const [seen, setSeen] = useState<Seen>('all')
  const [shown, setShown] = useState(STEP)
  // The server shows the list it kept and reads a newer one meanwhile.
  const { data, isLoading, error, refetch } = useQuery({ ...githubReposQuery, refetchInterval: (s) => (s.state.data?.refreshing ? 2000 : false) })

  const gh = useQuery(githubQuery).data
  const accounts = (gh?.accounts ?? []).filter((a) => a.manageUrl)
  const all = data?.repos ?? []
  const query = q.trim().toLowerCase()
  const secret = all.filter((r) => r.private).length
  const owners = new Set(all.map((r) => r.full_name.split('/')[0])).size
  const fits = all.filter((r) => seen === 'all' || r.private === (seen === 'private'))
  const list = query
    ? fits
        .map((r) => ({ r, n: rank(r, query) }))
        .filter((x) => x.n < 9)
        .sort((a, b) => a.n - b.n)
        .map((x) => x.r)
    : fits
  const lately = Date.now() - LATELY * 86_400_000
  const busy = !query && list.length > BUSY + 3 ? list.slice(0, BUSY).filter((r) => !r.archived && r.active_at && Date.parse(r.active_at) > lately).length : 0

  const row = (r: GithubRepo, rich = false) => {
    const [owner, name] = r.full_name.split('/')
    const at = r.active_at ?? r.pushed_at
    const tasks = r.tasks ? `${r.tasks} ${r.tasks === 1 ? 'task' : 'tasks'} here` : ''
    const on = value.includes(r.full_name)
    return (
      <div key={r.full_name} className="orow" role="presentation">
      <button type="button" className={rich ? 'opt two rich' : 'opt two'} role="option" aria-selected={on} title={on ? `Remove ${r.full_name}` : r.description || r.full_name} onClick={() => onPick(r.full_name)}>
        <span className="tw">
          <span>
            {owners > 1 && <i>{owner}/</i>}
            {name}
            {r.archived ? <u>Archived</u> : r.permissions?.push === false ? <u title="Your GitHub account can’t push here">Read only</u> : r.fork ? <u>Fork</u> : null}
          </span>
          {rich && r.description && <small className="about">{r.description}</small>}
          <small>
            {r.language && (
              <>
                <b className="lang" style={{ background: HUE[r.language] ?? 'var(--faint)' }} />
                {r.language}
              </>
            )}
            {at && <span>{when(at)}</span>}
            {!!r.stargazers_count && <span title="Stars">★ {few(r.stargazers_count)}</span>}
            {!!r.open_issues_count && <span title="Open issues and pull requests">{few(r.open_issues_count)} open</span>}
            {tasks && <span className="mine">{tasks}</span>}
          </small>
        </span>
        {on ? <Ic.Check className="ck" /> : <em>{r.private ? 'Private' : 'Public'}</em>}
      </button>
      {main && !on && value.length < MOST && (
        <button type="button" className="add" aria-label={`Add ${r.full_name} beside ${main}`} title={`Add it beside ${main.split('/')[1]}`} onClick={() => onChange([...value, r.full_name])}>
          <Ic.Plus s={14} />
        </button>
      )}
      </div>
    )
  }

  return (
    <>
      {main && (
        <div className="picked" role="group" aria-label="Picked">
          {value.map((r, i) => (
            <div key={r}>
              <span title={r}>
                {r}
                <small>{i === 0 ? (value.length > 1 ? 'Works here' : '') : 'Beside it'}</small>
              </span>
              {i > 0 && (
                <button type="button" onClick={() => onChange([r, ...value.filter((x) => x !== r)])}>
                  Work here
                </button>
              )}
              <button type="button" aria-label={`Remove ${r}`} title="Remove" onClick={() => onChange(value.filter((x) => x !== r))}>
                <Ic.Close />
              </button>
            </div>
          ))}
          <p>{value.length >= MOST ? `A task can have ${MOST} repositories.` : value.length > 1 ? 'Branches and the pull request are for the first. The agent can read and change the others too.' : 'Press + to add more repositories to this task.'}</p>
        </div>
      )}
      <input
        value={q}
        onChange={(e) => (setQ(e.target.value), setShown(STEP))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (list[0]) value.includes(list[0].full_name) ? onDone() : onPick(list[0].full_name)
          else if (REPO_RE.test(q.trim())) onPick(q.trim())
        }}
        placeholder={all.length > 20 ? `Find in ${all.length} repositories` : 'Find a repository'}
        aria-label="Find a repository"
        autoFocus
      />
      {secret > 0 && secret < all.length && (
        <div className="seen" role="radiogroup" aria-label="Which repositories">
          {(['all', 'private', 'public'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={seen === s} onClick={() => (setSeen(s), setShown(STEP))}>
              {s[0]!.toUpperCase() + s.slice(1)} <small>{s === 'all' ? all.length : s === 'private' ? secret : all.length - secret}</small>
            </button>
          ))}
        </div>
      )}
      <div
        className="list"
        onScroll={(e) => {
          const el = e.currentTarget
          if (shown < list.length && el.scrollHeight - el.scrollTop - el.clientHeight < 300) setShown((n) => n + STEP)
        }}
      >
        {isLoading && <Bones rows={7} label="Loading your repositories" />}
        {error && !data && (
          <div className="lab">
            {error.message || "Couldn't load your repositories."}{' '}
            <button type="button" className="again" onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        )}
        {busy > 0 && <div className="lab">Most active</div>}
        {list.slice(0, busy).map((r) => row(r, true))}
        {busy > 0 && <div className="lab">All repositories</div>}
        {list.slice(busy, Math.max(shown, busy)).map((r) => row(r))}
        {data && list.length === 0 && (
          <div className="lab">{REPO_RE.test(q.trim()) ? 'Press Enter to use this repository' : all.length === 0 ? "The app can't reach any repository yet. Choose some on GitHub." : 'No repository matches'}</div>
        )}
      </div>
      <hr />
      {/* A few by name; more than that are in Settings. */}
      {accounts.slice(0, 3).map((a) => (
        <button key={a.installationId} type="button" className="opt create" onClick={() => chooseRepos(a.manageUrl!)}>
          <Ic.Sliders s={14} />
          <span>Choose repositories of @{a.login}</span>
          {a.problem && <small>{a.problem}</small>}
        </button>
      ))}
      <button type="button" className="opt create" onClick={() => void (gh?.accounts?.length ? addGitHub() : connectGitHub())}>
        <Ic.Plus s={14} />
        {gh?.accounts?.length ? 'Add another GitHub account' : 'Connect GitHub'}
      </button>
    </>
  )
}
