// The sidebar folded to a rail, while a panel is open beside the chat: a new
// task is one click away, and every task that is going or waits for review
// stays in sight, so it is clear that they all run at once.
import { Link, useParams } from '@tanstack/react-router'
import * as Ic from '@/components/icons'
import { usePalette } from './palette/host'
import { useTaskGroups } from './sidebar'

const SHOWN = 8

const letters = (title: string) =>
  title
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => [...w][0]!.toUpperCase())
    .join('') || 'T'

export function Rail({ onShow }: { onShow: () => void }) {
  const { id } = useParams({ strict: false }) as { id?: string }
  const palette = usePalette()
  const { groups } = useTaskGroups()
  const running = groups.find((g) => g.kind === 'running')?.items ?? []
  const ready = groups.find((g) => g.kind === 'ready')?.items ?? []
  const live = [...running, ...ready]
  const more = live.length - SHOWN
  return (
    <nav className="rail" aria-label="Tasks at a glance">
      <button type="button" className="rb" aria-label="Show all tasks" title="All tasks" onClick={onShow}>
        <Ic.Menu />
      </button>
      <Link to="/chat" className="rb new" aria-label="New task" title="New task. It runs beside the others, in any project.">
        <Ic.Plus />
      </Link>
      <button type="button" className="rb" aria-label="Search" title="Search" onClick={() => palette.open()}>
        <Ic.SearchIc s={16} />
      </button>
      <Link to="/projects" className="rb" aria-label="Projects" title="Projects">
        <Ic.Folder />
      </Link>
      {live.length > 0 && <hr />}
      {live.slice(0, SHOWN).map((t) => {
        const state = t.kind === 'running' ? (t.c.taskState === 'needs_you' ? 'needs you' : 'running') : 'ready for review'
        return (
          <Link
            key={t.c._id}
            to="/chat/$id"
            params={{ id: t.c._id }}
            className={'rb rt' + (t.c._id === id ? ' on' : '')}
            aria-label={`${t.c.title}, ${state}`}
            title={`${t.c.title}\n${t.c.repo ? t.c.repo.split('/')[1] + ' · ' : ''}${state}`}
          >
            {letters(t.c.title)}
            <i className={state === 'running' ? 'spin' : state === 'needs you' ? 'you' : 'ok'} />
          </Link>
        )
      })}
      {more > 0 && (
        <button type="button" className="rb" title={`${more} more`} onClick={onShow}>
          +{more}
        </button>
      )}
    </nav>
  )
}
