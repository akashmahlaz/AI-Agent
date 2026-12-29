// Where a secret went: the tasks, setups and publishes that got its value.
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Dialog } from '@/app/ui-kit/dialog'
import { api } from '@/lib/api'
import { ago } from '@/lib/time'
import { said } from './data'

interface Use {
  kind: 'task' | 'setup' | 'preview' | 'publish'
  env: 'test' | 'live'
  source: 'project' | 'workspace'
  times: number
  at: string
  who: string | null
  project: string | null
  host: string | null
  task: string | null
  title: string | null
}
const WHAT: Record<Use['kind'], string> = { task: 'The agent, in', setup: 'Setup of', preview: 'Preview of', publish: 'Published from' }

/** `of`: a project's id, or none for a secret the workspace shares. */
export function UsesDialog({ name, of, onClose }: { name: string; of?: string; onClose: () => void }) {
  const at = `${of ? `/projects/${of}` : ''}/secrets/${encodeURIComponent(name)}/uses`
  const q = useQuery({ queryKey: ['secret-uses', at], queryFn: () => api<{ uses: Use[] }>(at) })
  return (
    <Dialog open title={`Where ${name} was used`} sub="Every task, setup and publish that got the value. The value itself is never shown." onClose={onClose} actions={<button className="btn" value="cancel">Close</button>}>
      {q.isError ? (
        <div className="empty">This didn’t load. Close it and try again.</div>
      ) : !q.data ? (
        <div className="sk" style={{ height: 90, borderRadius: 10 }} aria-label="Loading" />
      ) : !q.data.uses.length ? (
        <div className="empty">Nothing has used it yet.</div>
      ) : (
        <ul className="uses">
          {q.data.uses.map((u, i) => (
            <li key={i}>
              <span>
                <b>
                  {WHAT[u.kind]}{' '}
                  {u.task ? (
                    <Link to="/chat/$id" params={{ id: u.task }} onClick={onClose}>
                      {u.title}
                    </Link>
                  ) : (
                    'a task'
                  )}
                </b>
                <small>
                  {[u.who, !of && u.project, u.host && `to ${u.host}`, u.times > 1 && `${u.times} times`, said(ago(u.at))].filter(Boolean).join(' · ')}
                </small>
              </span>
              <span className={u.env === 'live' ? 'tag warn' : 'tag'}>{u.env === 'live' ? 'Live value' : 'Test value'}</span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
