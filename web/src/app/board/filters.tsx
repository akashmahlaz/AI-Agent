// The board's filter bar: Person, Group, Repository and Agent menus,
// "Only mine", Clear filters and the title or branch search.
import type { ReactNode } from 'react'
import { Svg, usePop } from './team-base'
import { Av } from './bits'
import { AG, AGENT_KEYS, GROUP_NAMES, ME, PEOPLE, REPO_NAMES, type Task } from './board.data'

export type FilterKey = 'person' | 'group' | 'repo' | 'agent'
export interface Filters {
  person: string[]
  group: string[]
  repo: string[]
  agent: string[]
  mine: boolean
  q: string
}
export const NO_FILTERS: Filters = { person: [], group: [], repo: [], agent: [], mine: false, q: '' }

export const filterCount = (f: Filters) => f.person.length + f.group.length + f.repo.length + f.agent.length + (f.mine ? 1 : 0) + (f.q.trim() ? 1 : 0)

export function passes(f: Filters, t: Task) {
  if (f.mine && t.own !== ME) return false
  if (f.person.length && !f.person.includes(t.own)) return false
  if (f.group.length && !f.group.includes(t.g)) return false
  if (f.repo.length && !f.repo.includes(t.repo)) return false
  if (f.agent.length && !f.agent.some((a) => t.ag[a as keyof Task['ag']] === 'busy')) return false
  const q = f.q.trim().toLowerCase()
  if (q && !(t.t + ' ' + t.br + ' ' + t.repo).toLowerCase().includes(q)) return false
  return true
}

const BTN: Record<FilterKey, { label: string; lab: string; icon: ReactNode }> = {
  person: {
    label: 'Person',
    lab: 'Owner',
    icon: (
      <Svg s={13}>
        <circle cx="8" cy="5.5" r="2.6" />
        <path d="M3 13.5c.7-2.6 2.6-3.8 5-3.8s4.3 1.2 5 3.8" />
      </Svg>
    ),
  },
  group: {
    label: 'Group',
    lab: 'Group',
    icon: (
      <Svg s={13} w={1.5}>
        <circle cx="5.5" cy="6" r="2.2" />
        <circle cx="11" cy="6.5" r="1.8" />
        <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" />
      </Svg>
    ),
  },
  repo: {
    label: 'Repository',
    lab: 'Repository',
    icon: (
      <Svg s={13} w={1.5}>
        <path d="M3.5 2.5h8a1 1 0 011 1v9.5h-8a1 1 0 01-1-1z" />
        <path d="M3.5 12a1 1 0 011-1h8" />
      </Svg>
    ),
  },
  agent: {
    label: 'Agent',
    lab: 'Agent working on it',
    icon: (
      <Svg s={13} w={1.5}>
        <rect x="3" y="4.5" width="10" height="8" rx="2.5" />
        <path d="M8 2v2.5M6 8.5h.01M10 8.5h.01" />
      </Svg>
    ),
  },
}

/** The choices in one filter menu: value, what it shows, how many tasks. */
function options(f: FilterKey, tasks: Task[]): [string, ReactNode, number][] {
  if (f === 'person')
    return Object.keys(PEOPLE).map((k) => [
      k,
      <>
        <Av k={k} />
        <span>
          {PEOPLE[k]!.name}
          {k === ME && (
            <>
              {' '}
              <small>you</small>
            </>
          )}
        </span>
      </>,
      tasks.filter((t) => t.own === k).length,
    ])
  if (f === 'group') return GROUP_NAMES.map((g) => [g, <span>{g}</span>, tasks.filter((t) => t.g === g).length])
  if (f === 'repo') return REPO_NAMES.map((r) => [r, <span className="mono">{r}</span>, tasks.filter((t) => t.repo === r).length])
  return AGENT_KEYS.map((k) => [
    k,
    <>
      <span className={`ag ${AG[k].tone}`}>{k}</span>
      <span>
        {AG[k].name} <small>working now</small>
      </span>
    </>,
    tasks.filter((t) => t.ag[k] === 'busy').length,
  ])
}

function FilterMenu({ f, filters, tasks, onToggle }: { f: FilterKey; filters: Filters; tasks: Task[]; onToggle: (f: FilterKey, v: string, on: boolean) => void }) {
  const [open, setOpen, ref] = usePop()
  const c = filters[f].length
  const b = BTN[f]
  return (
    <div className="fb" ref={ref}>
      <button type="button" className={'fbtn' + (c ? ' act' : '')} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {b.icon}
        {b.label}
        {c > 0 && <span className="n">{c}</span>}
        <Svg s={10} w={2} className="dn">
          <path d="M4 6l4 4 4-4" />
        </Svg>
      </button>
      <div className={'pop fpop' + (open ? ' open' : '')}>
        {open && (
          <>
            <div className="lab">{b.lab}</div>
            <div className="scroll">
              {options(f, tasks).map(([v, label, cnt]) => (
                <label key={v} className="opt">
                  <input type="checkbox" value={v} checked={filters[f].includes(v)} onChange={(e) => onToggle(f, v, e.target.checked)} />
                  {label}
                  <span className="cnt">{cnt}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export function FilterBar({ filters, setFilters, tasks }: { filters: Filters; setFilters: (f: Filters) => void; tasks: Task[] }) {
  const toggle = (f: FilterKey, v: string, on: boolean) =>
    setFilters({ ...filters, [f]: on ? [...filters[f], v] : filters[f].filter((x) => x !== v) })
  return (
    <div className="bar">
      {(['person', 'group', 'repo', 'agent'] as const).map((f) => (
        <FilterMenu key={f} f={f} filters={filters} tasks={tasks} onToggle={toggle} />
      ))}
      <button type="button" className="mine" aria-pressed={filters.mine} onClick={() => setFilters({ ...filters, mine: !filters.mine })}>
        <span className="av xs">{PEOPLE[ME]!.initial}</span>
        Only mine
      </button>
      {filterCount(filters) > 0 && (
        <button type="button" className="clear" onClick={() => setFilters(NO_FILTERS)}>
          Clear filters
        </button>
      )}
      <label className="fsearch">
        <Svg s={14}>
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" />
        </Svg>
        <input className="inp" placeholder="Filter by title or branch" aria-label="Filter by title or branch" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
      </label>
    </div>
  )
}
