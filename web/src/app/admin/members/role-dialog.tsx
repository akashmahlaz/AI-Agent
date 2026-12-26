// Change one or more people's role, with a clear list of what they gain,
// lose and keep; and the small "add to a group" dialog for bulk actions.
import { useMembersCtx } from './members-ctx'
import { useState, type ReactNode } from 'react'
import { short } from '@/app/org/api'
import { Dialog } from '@/app/ui-kit/dialog'
import type { OrgRole } from '@/app/org/data'
import { CAPS, ROLES, ROLE_D, aRole, first, groupNames, has, names, type GroupMap, type PGroup, type Person } from './members.data'

export function RoleDialog({ targets, gm, onClose, onSave }: { targets: Person[]; gm: GroupMap; onClose: () => void; onSave: (to: OrgRole) => void }) {
  const ctx = useMembersCtx()
  const cur = [...new Set(targets.map((m) => m.role))]
  const [to, setTo] = useState<OrgRole | null>(cur.length === 1 ? cur[0]! : null)
  const one = targets.length === 1 ? targets[0]! : null
  const from = one?.role ?? null
  const same = !to || targets.every((m) => m.role === to)
  const left = !to || !from || same ? 'Takes effect on their next click. Running tasks keep going.' : to === 'Viewer' && from !== 'Viewer' ? 'Their running tasks finish; they can\u2019t start new ones.' : to === 'Admin' ? 'Admins are listed in the audit log for every change they make.' : 'Takes effect on their next click. Running tasks keep going.'

  let diff: ReactNode
  if (!to) diff = <div className="none">Pick a role to see what changes.</div>
  else if (!from)
    diff = (
      <>
        <div className="rh">As {to === 'Admin' ? 'admins' : to.toLowerCase() + 's'} they can</div>
        <ul>
          {CAPS.filter((c) => has(to, c)).map((c) => (
            <li className="g" key={c.l}>
              <span className="s">{'\u2713'}</span>
              <span>{c.l}</span>
            </li>
          ))}
        </ul>
      </>
    )
  else if (same)
    diff = (
      <>
        <div className="rh">
          What {first(one!)} can do as {from === 'Admin' ? 'an' : 'a'} {from.toLowerCase()}
        </div>
        <ul>
          {CAPS.filter((c) => has(from, c)).map((c) => (
            <li className="k" key={c.l}>
              <span className="s">{'\u00b7'}</span>
              <span>{c.l}</span>
            </li>
          ))}
        </ul>
      </>
    )
  else {
    const gain = CAPS.filter((c) => has(to, c) && !has(from, c))
    const lose = CAPS.filter((c) => !has(to, c) && has(from, c))
    const keep = CAPS.filter((c) => has(to, c) && has(from, c))
    diff = (
      <>
        <div className="rh">
          What changes for {first(one!)}: {from} {'\u2192'} {to}
        </div>
        <ul>
          {gain.map((c) => (
            <li className="g" key={c.l}>
              <span className="s">+</span>
              <span>
                {c.l}
                {c.note && <span className="muted"> · {c.note}</span>}
              </span>
            </li>
          ))}
          {lose.map((c) => (
            <li className="l" key={c.l}>
              <span className="s">{'\u2212'}</span>
              <span>{c.l}</span>
            </li>
          ))}
          {keep.map((c) => (
            <li className="k" key={c.l}>
              <span className="s">{'\u00b7'}</span>
              <span>{c.l}</span>
            </li>
          ))}
        </ul>
      </>
    )
  }

  return (
    <Dialog
      open
      title={one ? 'Change ' + first(one) + '\u2019s role' : 'Change role for ' + targets.length + ' people'}
      sub={one ? `${one.n} is ${aRole(one.role)} in ${groupNames(one.groups, gm)}.` : 'Now: ' + cur.join(', ') + '.'}
      left={left}
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'save' && to) onSave(to)
      }}
      actions={
        <>
          <button className="btn" value="cancel">
            Cancel
          </button>
          <button className="btn pri" value="save" disabled={same}>
            Change role
          </button>
        </>
      }
    >
      <div className="radios">
        {ROLES.map((r) => {
          const now = cur.length === 1 && cur[0] === r
          return (
            <label key={r} className="radio" style={r === 'Owner' ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}>
              <input type="radio" name="nr" value={r} checked={to === r} disabled={r === 'Owner'} onChange={() => setTo(r)} />
              <span>
                <b>
                  {r}
                  {now && (
                    <>
                      {' '}
                      <span className="muted" style={{ fontWeight: 400 }}>
                        · now
                      </span>
                    </>
                  )}
                </b>
                <small>{r === 'Owner' ? `One per workspace. ${ctx.ws ? 'The owner' : 'Akashdeep'} can hand it over from their own profile.` : ROLE_D[r]}</small>
              </span>
            </label>
          )
        })}
      </div>
      <div className="rdiff">{diff}</div>
    </Dialog>
  )
}

/** Bulk: add the picked people to one more group. */
export function BulkGroupDialog({ targets, groups, onClose, onSave }: { targets: Person[]; groups: PGroup[]; onClose: () => void; onSave: (g: string) => void }) {
  const [sel, setSel] = useState<string | null>(null)
  const g = groups.find((x) => x.id === sel)
  return (
    <Dialog
      open
      title="Add to a group"
      sub={'For ' + names(targets) + '. They keep their current groups.'}
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'save' && sel) onSave(sel)
      }}
      actions={
        <>
          <button className="btn" value="cancel">
            Cancel
          </button>
          <button className="btn pri" value="save" disabled={!sel}>
            Add
          </button>
        </>
      }
    >
      <div className="gpick">
        {groups.map((x) => (
          <button key={x.id} type="button" aria-pressed={x.id === sel} onClick={() => setSel(x.id)}>
            <i style={{ background: x.c }} />
            {x.n}
          </button>
        ))}
      </div>
      <span className="hint">
        {g ? (
          <>
            Their agents can also open{' '}
            {g.repos.map((r, i) => (
              <span key={r}>
                {i > 0 && ' and '}
                <code>{short(r)}</code>
              </span>
            ))}
            .
          </>
        ) : (
          'Pick a group to see which repositories it adds.'
        )}
      </span>
    </Dialog>
  )
}

/** A yes/no question before something that's hard to take back. */
export interface Confirm {
  title: string
  text: string
  body?: ReactNode
  ok: string
  run: () => void
}
export function ConfirmDialog({ c, onClose }: { c: Confirm; onClose: () => void }) {
  return (
    <Dialog
      open
      title={c.title}
      sub={c.text}
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'ok') c.run()
      }}
      actions={
        <>
          <button className="btn" value="cancel">
            Cancel
          </button>
          <button className="btn redfill" value="ok">
            {c.ok}
          </button>
        </>
      }
    >
      {c.body}
    </Dialog>
  )
}
