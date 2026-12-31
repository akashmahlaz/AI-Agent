import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog, Switch, useToast } from '@/app/ui-kit'
import { drop, post, put, say, type Job } from '../api'
import { Actions, Failed, Skeleton, useRead } from '../bits'
import { SiteHead, lines } from './head'

const PATH = '/platform/site/jobs'
const EMPTY = { title: '', team: '', loc: 'Remote', type: 'Full time', about: '', do: [], bring: [], nice: [], open: false }

export function JobsPage() {
  const q = useRead<{ jobs: Job[] }>(PATH)
  const qc = useQueryClient()
  const [edit, setEdit] = useState<Job | 'new' | null>(null)
  const [node, toast] = useToast()
  const list = q.data?.jobs
  const again = () => Promise.all([qc.invalidateQueries({ queryKey: ['platform', PATH] }), qc.invalidateQueries({ queryKey: ['site', 'jobs'] })])
  const turn = async (j: Job, open: boolean) => {
    try {
      await put(`${PATH}/${j.id}`, { ...j, open })
      await again()
      toast(open ? `${j.title} is on the site` : `${j.title} is closed`)
    } catch (e) {
      toast(say(e))
    }
  }
  return (
    <>
      <SiteHead
        at="Jobs"
        acts={
          <button type="button" className="btn pri" onClick={() => setEdit('new')}>
            New job
          </button>
        }
      >
        The careers page lists what is open. Close a job and it leaves the page; who applied for it stays under Applications.
      </SiteHead>
      {q.isError && !list ? <Failed q={q} /> : !list ? <Skeleton /> : !list.length ? (
        <div className="card">
          <div className="empty">No jobs yet. The careers page asks people to write to you anyway.</div>
        </div>
      ) : (
        <div className="card">
          {list.map((j) => (
            <div key={j.id} className={j.open ? 'row' : 'row off'}>
              <button type="button" className="rl st-job" onClick={() => setEdit(j)}>
                <b>{j.title}</b>
                <small>
                  {j.team}, {j.loc}
                </small>
              </button>
              <small className="muted">
                {j.applied === 0 ? 'Nobody yet' : `${j.applied} applied`}
                {j.waiting > 0 && `, ${j.waiting} unread`}
              </small>
              <Switch checked={j.open} onChange={(v) => void turn(j, v)} label={`${j.title} is open`} />
            </div>
          ))}
        </div>
      )}
      {edit && (
        <JobForm
          job={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onDone={async (t) => {
            await again()
            setEdit(null)
            toast(t)
          }}
        />
      )}
      {node}
    </>
  )
}

function JobForm({ job, onClose, onDone }: { job: Job | null; onClose: () => void; onDone: (say: string) => Promise<void> }) {
  const from = job ?? EMPTY
  const [f, setF] = useState({ ...from, do: from.do.join('\n'), bring: from.bring.join('\n'), nice: from.nice.join('\n') })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const act = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      await go()
      await onDone(done)
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  const save = () => {
    const b = { title: f.title, team: f.team, loc: f.loc, type: f.type, about: f.about, do: lines(f.do), bring: lines(f.bring), nice: lines(f.nice), open: f.open }
    return act(() => (job ? put(`${PATH}/${job.id}`, b) : post(PATH, b)), job ? 'Saved' : f.open ? 'It’s on the careers page' : 'Saved, not open yet')
  }
  const line = (k: 'title' | 'team' | 'loc' | 'type', label: string, hint?: string) => (
    <div className="fld">
      <label htmlFor={`jb-${k}`}>{label}</label>
      <input id={`jb-${k}`} className="inp" required maxLength={120} placeholder={hint} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
    </div>
  )
  const list = (k: 'do' | 'bring' | 'nice', label: string) => (
    <div className="fld">
      <label htmlFor={`jb-${k}`}>{label}</label>
      <textarea id={`jb-${k}`} className="inp" rows={k === 'nice' ? 2 : 4} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
    </div>
  )
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={job ? job.title : 'New job'}
      left={
        job && !job.open ? (
          <button type="button" className="btn red sm" disabled={busy} onClick={() => confirm(`Delete “${job.title}”? Its applications stay.`) && void act(() => drop(`${PATH}/${job.id}`), 'Deleted')}>
            Delete
          </button>
        ) : undefined
      }
      actions={<Actions busy={busy} ok={job ? 'Save' : 'Create job'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      {line('title', 'Title', 'Senior Engineer, Runtime')}
      <div className="grid3">
        {line('team', 'Team', 'Engineering')}
        {line('loc', 'Where')}
        {line('type', 'Type')}
      </div>
      <div className="fld">
        <label htmlFor="jb-about">About the role</label>
        <textarea id="jb-about" className="inp" rows={3} maxLength={4000} value={f.about} onChange={(e) => set({ about: e.target.value })} />
      </div>
      {list('do', 'What they’ll do, one on each line')}
      {list('bring', 'What they’ll bring, one on each line')}
      {list('nice', 'Nice to have, one on each line')}
      <div className="st-mail">
        <span>
          <b>Open</b>
          <small>The careers page shows it and people can apply.</small>
        </span>
        <Switch checked={f.open} onChange={(open) => set({ open })} label="Open" />
      </div>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
