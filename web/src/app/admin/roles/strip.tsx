// The strip of role cards: built-in roles, custom roles, the draft being
// built and "New role". Picking a card opens it in the builder.
import { AvatarStack } from '@/app/ui-kit/avatar'
import { DRAFT_COLOR, countRole, peopleIn, type Role } from './roles.data'
import { Plus } from './icons'

export function RoleStrip({
  roles,
  draft,
  sel,
  onPick,
  onNew,
}: {
  roles: Role[]
  /** The draft card, unless the draft was just saved. */
  draft: { name: string; people: string[] } | null
  sel: string
  onPick: (n: string) => void
  onNew: () => void
}) {
  return (
    <div className="rstrip">
      {roles.map((r) => {
        const ms = peopleIn(r)
        const ct = r.custom ? ms.length : countRole(r.n)
        return (
          <button key={r.n} type="button" className="rc2" aria-pressed={sel === r.n} onClick={() => onPick(r.n)}>
            <span className="rn">
              <i style={{ background: r.c }} />
              {r.n}
            </span>
            {r.fixed ? <span className="tg lockd">Built in</span> : <span className="tg">Custom</span>}
            <small>{r.d}</small>
            <span className="ft">
              <AvatarStack names={ms.slice(0, 4)} size="sm" />
              <span className="n">{`${ct} ${ct === 1 ? 'person' : 'people'}`}</span>
            </span>
          </button>
        )
      })}
      {draft && (
        <button type="button" className="rc2" aria-pressed={sel === 'draft'} onClick={() => onPick('draft')}>
          <span className="rn">
            <i style={{ background: DRAFT_COLOR }} />
            <span>{draft.name}</span>
          </span>
          <span className="tg" style={{ color: 'var(--blue)', borderColor: 'var(--bluebg)', background: 'var(--bluebg)' }}>
            Draft
          </span>
          <small>Being built below. Not given to anyone yet.</small>
          <span className="ft">
            <AvatarStack names={draft.people.slice(0, 4)} size="sm" />
            <span className="n">{`${draft.people.length} picked`}</span>
          </span>
        </button>
      )}
      <button type="button" className="rc2 add" onClick={onNew}>
        <Plus />
        New role
      </button>
    </div>
  )
}
