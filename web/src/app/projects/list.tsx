import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useWorkspaces } from '@/app/org/workspace'
import { ago } from '@/lib/time'
import { bare, projectsQuery, said, type ProjectRow } from './data'
import { Failed, Mark, ProjectsFrame } from './frame'

// /projects: every app the workspace works on, newest work first.
export function ProjectsList() {
  const { current } = useWorkspaces()
  const q = useQuery({ ...projectsQuery(current?.id ?? ''), enabled: !!current })
  return (
    <ProjectsFrame title="Projects" sub={current?.name}>
      <div className="phead">
        <div className="tx">
          <h1>Projects</h1>
          <p>Each app in one place: its tasks, deploys, secrets and connections. A project appears by itself when you start a task in a repository, or when the agent builds something new.</p>
        </div>
        <div className="acts">
          <Link className="btn pri" to="/chat">
            New task
          </Link>
        </div>
      </div>
      {q.isError ? (
        <Failed error={q.error} retry={() => void q.refetch()} />
      ) : !q.data ? (
        <div className="pgrid" aria-busy="true" aria-label="Loading projects">
          {[0, 1, 2].map((i) => (
            <div key={i} className="sk pcard0" />
          ))}
        </div>
      ) : q.data.length === 0 ? (
        <div className="card">
          <div className="empty">No projects yet. Start a task and describe the app you want, or pick one of your repositories.</div>
        </div>
      ) : (
        <div className="pgrid">
          {q.data.map((p) => (
            <Card key={p.id} p={p} />
          ))}
        </div>
      )}
    </ProjectsFrame>
  )
}

function Card({ p }: { p: ProjectRow }) {
  return (
    <Link className="pcard" to="/projects/$id" params={{ id: p.id }}>
      <span className="ph">
        <Mark name={p.name} />
        <span className="pn">
          <b>{p.name}</b>
          <small>{p.site?.url ? bare(p.site.url) : (p.repo ?? 'Kept in your account')}</small>
        </span>
        {p.site && <span className="tag ok">Live</span>}
      </span>
      <span className="pl">{p.last ?? 'No tasks yet'}</span>
      <span className="pf">
        {p.busy > 0 ? (
          <span className="pb">
            <span className="spin" /> {p.busy} working
          </span>
        ) : p.ready > 0 ? (
          <span>{p.ready} ready for review</span>
        ) : (
          <span>
            {p.tasks} {p.tasks === 1 ? 'task' : 'tasks'}
          </span>
        )}
        <span>{said(ago(p.at))}</span>
      </span>
    </Link>
  )
}
