// The one way into the shared thread, in the top bar: Share while you are
// alone, then who is here (full colour), who visited (dimmed) and how many
// comments are open.
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { ago } from '@/lib/time'
import { threadCommentsQuery, type Person } from './api'
import { useThread } from './use-thread'
import './delta.css'

const initials = (name: string) =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'

export const ROLE: Record<string, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer', reader: 'Can read' }

export function Avatar({ p, size = 26 }: { p: Person; size?: number }) {
  const visited = !p.here && p.lastSeen && Date.now() - Date.parse(p.lastSeen) < 86_400_000
  return (
    <span
      className={'dl-av' + (p.here ? ' here' : visited ? ' seen' : ' away')}
      style={{ width: size, height: size }}
      title={`${p.name} · ${ROLE[p.role]}${p.here ? ' · here now' : p.lastSeen ? ` · last here ${ago(p.lastSeen)} ago` : ''}`}
    >
      {initials(p.name)}
      {p.verdict && <i className={'dl-verdict ' + p.verdict}>{p.verdict === 'approve' ? <Ic.Check /> : '!'}</i>}
    </span>
  )
}

export function ThreadBar({ id, open, onOpen }: { id: string; open: boolean; onOpen: (alone: boolean) => void }) {
  const { data } = useThread(id)
  const comments = useQuery(threadCommentsQuery(id))
  if (!data) return null
  const n = (comments.data ?? []).filter((c) => !c.parentId && c.state === 'open').length
  const alone = data.people.length === 1
  const shown = data.people.slice(0, 4)
  return (
    <button
      type="button"
      className={alone ? 'review' : 'dl-people'}
      aria-pressed={open}
      aria-label={alone ? 'Share' : 'Shared thread'}
      title={alone ? 'Work on this task with someone, and see who wrote each line' : 'Who is here, the code as it is written, comments and steps'}
      onClick={() => onOpen(alone)}
    >
      {alone ? (
        <>
          <Ic.People />
          <span className="lbl">Share</span>
        </>
      ) : (
        shown.map((p) => <Avatar key={p.userId} p={p} />)
      )}
      {data.people.length > shown.length && <span className="dl-more">+{data.people.length - shown.length}</span>}
      {n > 0 && (
        <span className="dl-count" title={`${n} open comment${n === 1 ? '' : 's'}`}>
          <Ic.Bubble />
          {n}
        </span>
      )}
    </button>
  )
}
