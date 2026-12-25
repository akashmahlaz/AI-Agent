// 12. Search with no results: instead of a dead end, it says what each
// filter is hiding and lets you drop one; or start a task for the words.
import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { cx, DotOk, Icon, route, s, Section, type StateProps } from './parts'
import { FILTER_WORDS, HITS, type Filter } from './states.data'

const CHIPS: [Filter, string, string, string][] = [
  ['repo', 'Repository', 'billing-api', 'Remove repository filter'],
  ['me', 'Started by', 'me', 'Remove started by filter'],
  ['days', 'Last', '30 days', 'Remove date filter'],
]

export function SearchState({ onMenu }: StateProps) {
  const navigate = useNavigate()
  const [q, setQ] = useState('refund webhook retry')
  const [active, setActive] = useState<Set<Filter>>(() => new Set(['repo', 'me', 'days']))
  const words = q.trim()

  const hits = HITS.filter((r) => (!active.has('me') || r.f.includes('me')) && (!active.has('days') || r.f.includes('days')))
  // The design keeps the empty view until a removed filter brings results.
  const found = hits.length > 0 && active.size < 3
  const rm = (f: Filter) =>
    setActive((a) => {
      const n = new Set(a)
      n.delete(f)
      return n
    })
  const order: Filter[] = ['repo', 'me', 'days']

  return (
    <Section>
      <div className={s.top}>
        <button type="button" className={cx(s.iconbtn, s.menu)} aria-label="Open sidebar" onClick={onMenu}>
          <Icon n="menu" />
        </button>
        <label className={s.sbar}>
          <Icon n="search" style={{ color: 'var(--faint)' }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" />
          <kbd>esc</kbd>
        </label>
      </div>
      <div className={s.filt}>
        {CHIPS.map(([f, label, value, aria]) => (
          <span key={f} className={cx(s.fchip, !active.has(f) && s.hidden)}>
            {label} <b>{value}</b>
            <button type="button" aria-label={aria} onClick={() => rm(f)}>
              <Icon n="x" />
            </button>
          </span>
        ))}
      </div>
      <div className={s.center} style={{ isolation: 'auto' }}>
        <div className={s.cin} style={{ paddingTop: '5vh', maxWidth: 620 }}>
          {!found && (
            <span className={s.bigic}>
              <Icon n="search" style={{ color: 'var(--faint)' }} />
            </span>
          )}
          <h1 style={{ fontSize: 26 }}>
            {found ? (
              `${hits.length} task${hits.length > 1 ? 's' : ''} match “refund webhook retry”`
            ) : (
              <>
                No tasks match <span>“{words}”</span>
              </>
            )}
          </h1>
          <p className={s.lead}>
            {found
              ? active.size
                ? `Still filtered by ${order
                    .filter((f) => active.has(f))
                    .map((f) => FILTER_WORDS[f])
                    .join(' and ')}.`
                : 'No filters on.'
              : 'With these 3 filters on, we looked through 14 tasks. Here is what each filter is hiding.'}
          </p>
          {found ? (
            <ul className={cx(s.wide, s.bx, s.res)}>
              {hits.map((r) => (
                <li key={r.sub} className={s.appear}>
                  {r.merged ? <Icon n="merge" className={s.merged} /> : <DotOk />}
                  <span>
                    {r.pre}
                    <mark>{r.m}</mark>
                    {r.post}
                    <small>{r.sub}</small>
                  </span>
                  {r.merged ? (
                    <Link className={cx(s.btn, s.sm)} to={route('/share/sample')}>
                      Open
                    </Link>
                  ) : (
                    <Link className={cx(s.btn, s.sm)} to="/review/$id" params={{ id: 'sample' }}>
                      Open
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className={cx(s.wide, s.bx)}>
              <ul className={s.would}>
                <li>
                  <span>
                    Without <b>Started by me</b>
                  </span>
                  <em>3 tasks</em>
                  <button type="button" className={cx(s.btn, s.sm)} onClick={() => rm('me')}>
                    Show them
                  </button>
                </li>
                <li>
                  <span>
                    Without <b>Last 30 days</b>
                  </span>
                  <em>1 task</em>
                  <button type="button" className={cx(s.btn, s.sm)} onClick={() => rm('days')}>
                    Show it
                  </button>
                </li>
                <li>
                  <span>
                    Without <b>billing-api</b>
                  </span>
                  <em>0 tasks</em>
                  <button type="button" className={cx(s.btn, s.sm)} disabled>
                    Nothing more
                  </button>
                </li>
              </ul>
            </div>
          )}
          <div className={s.acts}>
            <button type="button" className={cx(s.btn, s.pri)} onClick={() => void navigate({ to: '/chat' })}>
              <Icon n="plus" />
              <span>Start a task for “{words}”</span>
            </button>
          </div>
        </div>
      </div>
    </Section>
  )
}
