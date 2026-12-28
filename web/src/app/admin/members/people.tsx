// The People tab: search, the three filter menus, the applied filter chips
// and the members table (with its loading, error, "just you" and no-match
// states).
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { ago, type OrgRole } from '@/app/org/data'
import { EMPTY_FACES, type GroupMap, type Person, type StatusFilter } from './members.data'
import { GitHub, More, Okta, SearchIcon, SortArrow, Warn, X } from './icons'
import { useMembersCtx } from './members-ctx'

export type FilterKey = 'group' | 'role' | 'status'
export interface Filters {
  q: string
  group: string[]
  role: OrgRole[]
  status: StatusFilter[]
}
export type SortKey = 'n' | 'role' | 'last' | 'hrs'
export interface Sort {
  k: SortKey
  dir: 1 | -1
}
export interface FilterOption {
  v: string
  l: string
  c: number
  col?: string
}

/** The search box, the three filter menus and the row count. */
export function Tools({
  q,
  onQuery,
  searchRef,
  menus,
  open,
  onOpen,
  filters,
  onToggle,
  onClear,
  count,
}: {
  q: string
  onQuery: (q: string) => void
  searchRef: React.RefObject<HTMLInputElement | null>
  menus: Record<FilterKey, FilterOption[]>
  open: FilterKey | null
  onOpen: (k: FilterKey | null) => void
  filters: Filters
  onToggle: (k: FilterKey, v: string, on: boolean) => void
  onClear: (k: FilterKey) => void
  count: string
}) {
  const labels: Record<FilterKey, [string, string]> = { group: ['Group', 'Filter by group'], role: ['Role', 'Filter by role'], status: ['Status', 'Filter by status'] }
  return (
    <div className="tools">
      <label className="sbox">
        <SearchIcon />
        <input ref={searchRef} className="inp" type="search" placeholder="Search name or email" aria-label="Search members" autoComplete="off" value={q} onChange={(e) => onQuery(e.target.value)} />
        <kbd>/</kbd>
      </label>
      {(['group', 'role', 'status'] as const).map((k) => {
        const sel = filters[k] as string[]
        const isOpen = open === k
        return (
          <div className="dd" key={k}>
            <button
              type="button"
              className={cx('ddb', sel.length > 0 && 'act')}
              aria-haspopup="true"
              aria-expanded={isOpen}
              onClick={(e) => {
                e.stopPropagation()
                onOpen(isOpen ? null : k)
              }}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M8 3v10M3 8h10" />
              </svg>
              {labels[k][0]}
              {sel.length > 0 && <span className="n">{sel.length}</span>}
            </button>
            <div className={cx('ddm', isOpen && 'open')} role="group" aria-label={labels[k][1]} onClick={(e) => e.stopPropagation()}>
              {menus[k].map((o) => (
                <label key={o.v}>
                  <input type="checkbox" className="cb" value={o.v} checked={sel.includes(o.v)} onChange={(e) => onToggle(k, o.v, e.target.checked)} />
                  {o.col && <i style={{ width: 8, height: 8, borderRadius: 2, background: o.col }} />}
                  {o.l}
                  <span className="c">{o.c}</span>
                </label>
              ))}
              <hr />
              <button
                type="button"
                className="clr"
                onClick={() => {
                  onClear(k)
                  onOpen(null)
                }}
              >
                Clear
              </button>
            </div>
          </div>
        )
      })}
      <span className="rcount" aria-live="polite">
        {count}
      </span>
    </div>
  )
}

/** The applied filters, each removable, and "Clear all" past one. */
export function FilterChips({ chips, onRemove, onClearAll }: { chips: { k: FilterKey; v: string; l: string }[]; onRemove: (k: FilterKey, v: string) => void; onClearAll: () => void }) {
  if (!chips.length) return null
  return (
    <div className="fchips">
      {chips.map((c) => (
        <span className="fchip" key={c.k + c.v}>
          {c.l}
          <button type="button" aria-label={`Remove filter ${c.l}`} onClick={() => onRemove(c.k, c.v)}>
            <X />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button type="button" className="btn sm ghost" onClick={onClearAll}>
          Clear all
        </button>
      )}
    </div>
  )
}

const SORTS: [SortKey, string, string?][] = [
  ['n', 'Member'],
  ['role', 'Role', 'c-role'],
]

/** A member's role with its coloured square. */
export const RoleMark = ({ role, style }: { role: OrgRole; style?: React.CSSProperties }) => (
  <span className={cx('role', role)} style={style}>
    <i />
    {role}
  </span>
)

/** A group tag with its colour. */
export const GroupTag = ({ id, gm }: { id: string; gm: GroupMap }) => (
  <span className="gt">
    <i style={{ background: gm[id]?.c }} />
    {gm[id]?.n ?? id}
  </span>
)

export const StatusTag = ({ m }: { m: Person }) =>
  m.status === 'suspended' ? <span className="tag red">Suspended</span> : m.status === 'new' ? <span className="tag blue">New</span> : null

/** The members table: sticky head, rows, and the page's states. */
export function MembersTable({
  view,
  rows,
  gm,
  sort,
  onSort,
  selected,
  onPick,
  onPickAll,
  onOpen,
  filtered,
  q,
  onClearFilters,
  onInvite,
  onRetry,
  retrying,
}: {
  view: 'filled' | 'loading' | 'empty' | 'error'
  rows: Person[]
  gm: GroupMap
  sort: Sort
  onSort: (k: SortKey) => void
  selected: Set<number>
  onPick: (id: number, on: boolean) => void
  onPickAll: (on: boolean) => void
  onOpen: (id: number) => void
  filtered: boolean
  q: string
  onClearFilters: () => void
  onInvite: (pre: string[]) => void
  onRetry: () => void
  retrying: boolean
}) {
  const all = useRef<HTMLInputElement>(null)
  const pickable = rows.filter((m) => m.role !== 'Owner')
  // The hours bars are drawn against the busiest person shown.
  const maxHrs = Math.max(1, ...rows.map((m) => m.hrs))
  const n = pickable.filter((m) => selected.has(m.id)).length
  const allOn = n > 0 && n === pickable.length
  useEffect(() => {
    if (all.current) all.current.indeterminate = n > 0 && n < pickable.length
  })
  const sortBtn = (k: SortKey, label: string, cls?: string) => (
    <button type="button" className={cls} aria-sort={sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined} onClick={() => onSort(k)}>
      {label}
      <SortArrow />
    </button>
  )
  return (
    <div className="card mtable">
      <div className="mt-h" role="row">
        <span>
          <input ref={all} type="checkbox" className="cb" aria-label="Select all shown members" checked={allOn} onChange={(e) => onPickAll(e.target.checked)} />
        </span>
        {SORTS.map(([k, l, c]) => sortBtn(k, l, c))}
        <span className="c-gr">Groups</span>
        <span className="c-sg">Sign-in</span>
        {sortBtn('last', 'Last active', 'c-last')}
        {sortBtn('hrs', 'Hours', 'r c-hr')}
        <span />
      </div>
      <div>
        {view === 'loading' ? (
          Array.from({ length: 8 }, (_, i) => <SkeletonRow key={i} i={i} />)
        ) : view === 'error' ? (
          <div style={{ padding: 16 }}>
            <div className="errbox">
              <Warn s={16} />
              <span>{'We couldn\u2019t load the member list. Nobody has lost access; this page just didn\u2019t refresh.'}</span>
              <span className="sp" />
              <button type="button" className="btn sm" onClick={onRetry}>
                {retrying ? (
                  <>
                    <span className="spin" />
                    Loading
                  </>
                ) : (
                  'Try again'
                )}
              </button>
            </div>
          </div>
        ) : !rows.length ? (
          <div className="noresult">
            <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="var(--faint)" strokeWidth="1.2" aria-hidden>
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L14 14" />
            </svg>
            <b>{`No one matches${q ? ` \u201c${q}\u201d` : ''}`}</b>
            <small>{'Try fewer filters, or invite them if they\u2019re new.'}</small>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn sm" onClick={onClearFilters}>
                Clear filters
              </button>
              <button type="button" className="btn sm pri" onClick={() => onInvite(q.includes('@') ? [q] : [])}>
                {`Invite ${q.includes('@') ? q : 'someone'}`}
              </button>
            </div>
          </div>
        ) : (
          <>
            {rows.map((m) => (
              <Row key={m.id} m={m} gm={gm} maxHrs={maxHrs} picked={selected.has(m.id)} onPick={onPick} onOpen={onOpen} />
            ))}
            {view === 'empty' && !filtered && (
              <div className="noresult" style={{ borderTop: '1px solid var(--line)', padding: '40px 20px 44px' }}>
                <div className="stack" aria-hidden>
                  {EMPTY_FACES.map((f) => (
                    <Avatar key={f} name={f} />
                  ))}
                </div>
                <b style={{ marginTop: 6 }}>{'It\u2019s just you so far'}</b>
                <small style={{ maxWidth: '46ch' }}>Invite your team and put them in groups. Each group gets its own repositories, and every person works with the same agent.</small>
                <button type="button" className="btn pri" style={{ marginTop: 8 }} onClick={() => onInvite([])}>
                  Invite your team
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Row({ m, gm, maxHrs, picked, onPick, onOpen }: { m: Person; gm: GroupMap; maxHrs: number; picked: boolean; onPick: (id: number, on: boolean) => void; onOpen: (id: number) => void }) {
  const ctx = useMembersCtx()
  const gh = m.signin === 'github'
  const open = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('.cbw')) return
    onOpen(m.id)
  }
  const key = (e: KeyboardEvent) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault()
      onOpen(m.id)
    }
  }
  return (
    <div className={cx('mr', m.status === 'suspended' && 'sus', picked && 'picked')} role="row" tabIndex={0} aria-label={`${m.n}, ${m.role}`} onClick={open} onKeyDown={key}>
      <span className="cbw">
        <input
          type="checkbox"
          className="cb"
          checked={picked}
          disabled={m.role === 'Owner'}
          title={m.role === 'Owner' ? 'The owner can\u2019t be changed in bulk' : undefined}
          aria-label={`Select ${m.n}`}
          onChange={(e) => onPick(m.id, e.target.checked)}
        />
      </span>
      <span className="who">
        <Avatar name={m.n} />
        <span>
          <b>
            {m.n}
            {m.id === 0 && <span className="you">You</span>}
            <StatusTag m={m} />
          </b>
          <small>{m.e}</small>
          <span className="mob">
            <RoleMark role={m.role} />
            {`· ${m.groups.map((g) => gm[g]?.n ?? g).join(', ')} · ${ago(m.last)}`}
          </span>
        </span>
      </span>
      <span className="c-role">
        <RoleMark role={m.role} />
      </span>
      <span className="grps c-gr">
        {m.groups.map((g) => (
          <GroupTag key={g} id={g} gm={gm} />
        ))}
      </span>
      <span className="c-sg">
        {m.via ? (
          <span className={cx('sgn', gh && 'gh')} title={`Signs in with ${m.via}${gh && ctx.enforceDay && ctx.idp ? `. ${ctx.idp} is required from ${ctx.enforceDay}.` : ''}`}>
            {gh && <GitHub />}
            {m.via}
          </span>
        ) : (
          <span className={cx('sgn', gh && 'gh')} title={gh ? 'Signs in with GitHub only. Okta is required from January 6.' : 'Signs in through Okta'}>
            {gh ? <GitHub /> : <Okta />}
            {gh ? 'GitHub' : 'Okta'}
          </span>
        )}
      </span>
      <span className={cx('last c-last', m.last < 15 && m.status !== 'suspended' && 'now')}>{m.status === 'new' ? 'Joined today' : ago(m.last)}</span>
      <span className="hrs r c-hr">
        {m.hrs}
        <small>
          <i style={{ width: `${Math.round((m.hrs / Math.max(1, maxHrs)) * 100)}%` }} />
        </small>
      </span>
      <button type="button" className="more" aria-label={`Open ${m.n}`}>
        <More />
      </button>
    </div>
  )
}

function SkeletonRow({ i }: { i: number }) {
  return (
    <div className="mr" style={{ cursor: 'default' }}>
      <span />
      <span className="who">
        <span className="av sk" style={{ background: 'var(--chip)' }} />
        <span style={{ display: 'grid', gap: 6 }}>
          <span className="sk row-sk" style={{ width: 110 + ((i * 37) % 70) }} />
          <span className="sk row-sk" style={{ width: 150 + ((i * 23) % 60), height: 10 }} />
        </span>
      </span>
      <span className="c-role">
        <span className="sk row-sk" style={{ width: 58 }} />
      </span>
      <span className="c-gr">
        <span className="sk row-sk" style={{ width: 84, height: 20 }} />
      </span>
      <span className="c-sg">
        <span className="sk row-sk" style={{ width: 48 }} />
      </span>
      <span className="c-last">
        <span className="sk row-sk" style={{ width: 64 }} />
      </span>
      <span className="c-hr">
        <span className="sk row-sk" style={{ width: 30, marginLeft: 'auto' }} />
      </span>
      <span />
    </div>
  )
}

