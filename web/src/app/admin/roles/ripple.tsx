// "Give it to": the people picked for the draft (add with a type-ahead,
// remove with ×), what each of them gains and loses compared with their
// current role, the guard-rail warnings, and the save bar.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { MEMBERS } from '@/app/org/data'
import { roleOf, shortLabel, type Draft } from './roles.data'
import { Warn, X } from './icons'

export interface Diff {
  g: string[]
  l: string[]
}

/** A person's gains and losses if they move from their role to the draft. */
export const diffFor = (n: string, p: string[], roleP: (r: string) => string[]): Diff => {
  const from = roleP(roleOf(n))
  return { g: p.filter((k) => !from.includes(k)), l: from.filter((k) => !p.includes(k) && k !== 'm.owner') }
}

export function Ripple({
  d,
  name,
  locked,
  diff,
  flash,
  saveNote,
  discardLabel,
  onAdd,
  onRemove,
  onDiscard,
  onSave,
}: {
  d: Draft
  name: string
  locked: boolean
  diff: (n: string) => Diff
  /** People whose gains or losses just changed (their row flashes). */
  flash: Set<string>
  saveNote: string
  discardLabel: string
  onAdd: (n: string) => void
  onRemove: (n: string) => void
  onDiscard: () => void
  onSave: () => void
}) {
  let G = 0
  let L = 0
  const rows = d.people.map((n) => {
    const x = diff(n)
    G += x.g.length
    L += x.l.length
    return { n, x }
  })
  // Guard rails.
  const warns: ReactNode[] = []
  const lostRoles = rows.filter((r) => r.x.l.includes('m.roles')).map((r) => r.n)
  if (lostRoles.length) {
    const others = MEMBERS.filter((m) => ['Owner', 'Admin'].includes(m.role) && !d.people.includes(m.n)).length
    warns.push(
      <>
        <b>{lostRoles.map((n) => n.split(' ')[0]).join(', ')}</b> would lose <b>Change roles and groups</b>
        {`, so they couldn't undo this themselves. ${others} admins and the Owner still can.`}
      </>,
    )
  }
  if (d.p.includes('t.start') && !d.p.includes('t.read'))
    warns.push(
      <>
        They could start tasks they can{'\u2019'}t see. Turn on <b>See tasks in their groups</b> too.
      </>,
    )
  if (d.p.includes('p.approve') && !d.p.includes('t.read'))
    warns.push(
      <>
        Approving needs <b>See tasks in their groups</b>.
      </>,
    )

  return (
    <div className="card ripple">
      <div className="rh">
        <b>Give it to</b>
        <span className={cx('sum', locked && 'hidden')}>
          {d.people.length > 0 && (
            <>
              {`${d.people.length} ${d.people.length === 1 ? 'person' : 'people'} · `}
              <span className="a">{`${G} gains`}</span>
              {' · '}
              <span className="d">{`${L} losses`}</span>
            </>
          )}
        </span>
      </div>
      <div className="pick">
        {d.people.map((n) => (
          <span className="pchip" key={n}>
            <Avatar name={n} />
            {n.split(' ')[0]}
            <button type="button" aria-label={`Remove ${n}`} onClick={() => onRemove(n)}>
              <X />
            </button>
          </span>
        ))}
        <AddPerson className={cx(locked && 'hidden')} taken={d.people} onAdd={onAdd} />
      </div>
      <div className={cx('warnbox pwarn', !warns.length && 'hidden')}>
        {warns.length > 0 && (
          <>
            <Warn style={{ marginTop: 1 }} />
            <span>
              {warns.map((w, i) => (
                <span key={i}>
                  {i > 0 && <br />}
                  {w}
                </span>
              ))}
            </span>
          </>
        )}
      </div>
      <div className={cx('who2', locked && 'hidden')}>
        {rows.length ? (
          rows.map(({ n, x }) => (
            <div className={cx('pr', flash.has(n) && 'flash')} key={n}>
              <Avatar name={n} />
              <div>
                <div className="nm">
                  <b>{n}</b>
                  <span className="arrow">{`${roleOf(n)} → ${name}`}</span>
                </div>
                <div className="chips">
                  {x.g.map((k) => (
                    <span className="dchip g" key={'g' + k}>
                      {`+ ${shortLabel(k)}`}
                    </span>
                  ))}
                  {x.l.map((k) => (
                    <span className="dchip l" key={'l' + k}>
                      {`− ${shortLabel(k)}`}
                    </span>
                  ))}
                  {!x.g.length && !x.l.length && <span className="dchip s">No change</span>}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="empty">Nobody picked yet. You can save the role now and give it out later from Members.</div>
        )}
      </div>
      <div className="savebar">
        <small>{saveNote}</small>
        <button type="button" className="btn sm" onClick={onDiscard}>
          {discardLabel}
        </button>
        <button type="button" className="btn sm pri" disabled={locked} onClick={onSave}>
          Save role
        </button>
      </div>
    </div>
  )
}

/** "+ Add a person": a type-ahead of members who aren't picked yet. */
function AddPerson({ className, taken, onAdd }: { className?: string; taken: string[]; onAdd: (n: string) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const inp = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLSpanElement>(null)
  // Close on a click anywhere outside.
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [open])
  const s = q.trim().toLowerCase()
  const found = MEMBERS.filter((m) => m.role !== 'Owner' && m.status !== 'suspended' && !taken.includes(m.n) && (!s || m.n.toLowerCase().includes(s))).slice(0, 7)
  const buttons = () => [...(list.current?.querySelectorAll('button') ?? [])]
  const onListKey = (e: KeyboardEvent) => {
    const b = buttons()
    const i = b.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      b[(i + 1) % b.length]?.focus()
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (i <= 0) inp.current?.focus()
      else b[i - 1]?.focus()
    }
  }
  return (
    <span className={cx('addp', className)} ref={box}>
      <input
        ref={inp}
        className="inp"
        placeholder="+ Add a person"
        autoComplete="off"
        aria-label="Add a person to this role"
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            buttons()[0]?.focus()
          }
          if (e.key === 'Escape') setOpen(false)
        }}
      />
      <span className={cx('sugg', open && 'open')} role="listbox" ref={list} onKeyDown={onListKey}>
        {found.length ? (
          found.map((m) => (
            <button
              type="button"
              key={m.n}
              onClick={() => {
                onAdd(m.n)
                setQ('')
                inp.current?.focus()
              }}
            >
              <Avatar name={m.n} size="sm" />
              {m.n}
              <small>{m.role}</small>
            </button>
          ))
        ) : (
          <div className="empty" style={{ padding: 10 }}>
            No one by that name
          </div>
        )}
      </span>
    </span>
  )
}
