// The search box, the person, group, repository and date filters, the time
// zone switch, and the chips of the filters in use.
import { forwardRef, useEffect, useRef, useState } from 'react'
import { GROUPS, REPOS, type GroupId } from '@/app/org/data'
import { FilterChip } from '@/app/ui-kit/chips'
import { cx } from '@/app/ui-kit/cx'
import { chipsOf, type ChipKey, type Filters, type Tz, LOCAL_TZ, zoneShort } from './audit.logic'
import { Svg } from './bits'

export const FilterBar = forwardRef<
  HTMLInputElement,
  {
    F: Filters
    people: string[]
    /** The live workspace's groups and repositories (else the sample's). */
    groups?: { id: string; n: string }[]
    repos?: string[]
    tz: Tz
    onChange: (patch: Partial<Filters>) => void
    onTz: (tz: Tz) => void
  }
>(function FilterBar({ F, people, groups = GROUPS, repos = REPOS, tz, onChange, onTz }, qRef) {
  // The search waits a moment after typing, as the design does.
  const [q, setQ] = useState(F.q)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => setQ(F.q), [F.q])
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <div className="filters" role="search">
      <label className="q">
        <Svg size={15}>
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" />
        </Svg>
        <input
          ref={qRef}
          className="inp"
          type="search"
          placeholder="Search people, repositories, IPs, IDs"
          aria-label="Search the audit log"
          autoComplete="off"
          value={q}
          onChange={(e) => {
            const v = e.target.value
            setQ(v)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => onChange({ q: v.trim() }), 140)
          }}
        />
        <kbd>/</kbd>
      </label>
      <select className={cx('sel', F.person && 'on')} aria-label="Person" value={F.person} onChange={(e) => onChange({ person: e.target.value })}>
        <option value="">Anyone</option>
        <option value="@agents">Agents and systems</option>
        <optgroup label="People">
          {people.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </optgroup>
      </select>
      <select className={cx('sel', F.group && 'on')} aria-label="Group" value={F.group} onChange={(e) => onChange({ group: e.target.value as GroupId | '' })}>
        <option value="">All groups</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.n}
          </option>
        ))}
      </select>
      <select className={cx('sel', F.repo && 'on')} aria-label="Repository" value={F.repo} onChange={(e) => onChange({ repo: e.target.value })}>
        <option value="">All repositories</option>
        {repos.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
      <select className="sel" aria-label="Date" value={F.days} onChange={(e) => onChange({ days: +e.target.value, range: null })}>
        <option value="1">Last 24 hours</option>
        <option value="7">Last 7 days</option>
        <option value="30">Last 30 days</option>
      </select>
      <span className="sp" />
      <div className="seg" role="group" aria-label="Time zone">
        {(
          (LOCAL_TZ === 'UTC' ? [['UTC', 'UTC']] : [[LOCAL_TZ, zoneShort(LOCAL_TZ)], ['UTC', 'UTC']]) as [Tz, string][]
        ).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={tz === k} onClick={() => onTz(k)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
})

export function Chips({ F, tz, onClear }: { F: Filters; tz: Tz; onClear: (k: ChipKey | 'all') => void }) {
  const c = chipsOf(F, tz)
  return (
    <div className="chips">
      {c.map(([k, l, v]) => (
        <FilterChip key={k} label={l} value={v} onRemove={() => onClear(k)} />
      ))}
      {c.length > 1 && (
        <button type="button" className="clearall" onClick={() => onClear('all')}>
          Clear all
        </button>
      )}
    </div>
  )
}
