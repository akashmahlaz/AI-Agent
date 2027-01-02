import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useMemo, useState, type ReactNode } from 'react'
import * as Ic from '@/components/icons'
import { Dialog } from '@/app/ui-kit/dialog'
import { useToast } from '@/app/ui-kit/toast'
import { connectGitHub } from '@/lib/github'
import { ago } from '@/lib/time'
import { parseEnv } from './env'
import { actionsQuery, bare, deploysQuery, projectQuery, projectsApi, said, type Deploy, type Project, type ProjectTask, type Value } from './data'
import { LaunchLine, stepsOf, type StepId } from './launch-line'
import { Need, where } from './needs'
import { UsesDialog } from './uses'
import { domainsQuery, fixPrompt, hostsApi, hostsQuery, openPublish, targetName } from '@/app/hosts/data'
import { ConnectHost } from '@/app/hosts/connect-host'
import { useWorkspaceId } from '@/app/org/workspace'
import { Failed, Mark, ProjectsFrame } from './frame'

const DomainDialog = lazy(() => import('@/app/hosts/domain-dialog'))

// /projects/$id: one app. The line from its code to its live site, the tasks
// that change it and its deploys.

export function ProjectHome({ id }: { id: string }) {
  const q = useQuery({ ...projectQuery(id), refetchInterval: (s) => (s.state.data?.tasks.some((t) => t.state === 'running') ? 5000 : false) })
  const p = q.data
  return (
    <ProjectsFrame title={<Link to="/projects">Projects</Link>} sub={p?.name}>
      {p ? <Body p={p} /> : q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <div className="sk pcard0" aria-busy="true" aria-label="Loading the project" />}
    </ProjectsFrame>
  )
}

function Body({ p }: { p: Project }) {
  const qc = useQueryClient()
  const [toastNode, toast] = useToast()
  const [naming, setNaming] = useState(false)
  const [secret, setSecret] = useState<Value | 'new' | 'many' | null>(null)
  const d = useQuery({ ...deploysQuery(p.id), refetchInterval: (s) => (s.state.data?.deploys.some((x) => x.state === 'pending' && Date.now() - Date.parse(x.at) < 30 * 60_000) ? 8000 : false) })
  const site = d.data?.site ?? p.site
  // "Not live" only when GitHub was asked and said so.
  const asked = !p.repo || p.hosts.length > 0 || (!!d.data && !d.data.why)
  const going = !!d.data?.deploys.some((x) => x.id && x.state === 'pending')
  const steps = stepsOf(p, site, asked, going)
  const left = (p.values ?? []).filter((v) => v.left)
  // What is missing shows without a press.
  const [opened, setOpened] = useState<StepId | null | undefined>()
  const step = opened === undefined ? (left.length ? 'secrets' : null) : opened
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['project', p.id] })
    void qc.invalidateQueries({ queryKey: ['projects'] })
    void qc.invalidateQueries({ queryKey: ['publish'] })
  }
  const rename = useMutation({
    mutationFn: (name: string) => projectsApi.rename(p.id, name),
    onSuccess: () => {
      setNaming(false)
      refresh()
    },
  })
  return (
    <>
      <div className="phero">
        <Mark name={p.name} big />
        <div className="tx">
          <h1>
            {p.name}
            {p.canRename && (
              <button type="button" className="iconbtn" aria-label="Rename the project" onClick={() => setNaming(true)}>
                <Ic.Pencil />
              </button>
            )}
          </h1>
          <p>
            {site ? <span className="tag ok">Live</span> : asked && <span className="tag">Not live yet</span>}
            {site?.url ? (
              <a href={site.url} target="_blank" rel="noreferrer">
                {bare(site.url)}
              </a>
            ) : (
              <span>{p.repo ?? 'The code is kept in your account'}</span>
            )}
          </p>
        </div>
        <div className="acts">
          {site?.url && (
            <a className="btn" href={site.url} target="_blank" rel="noreferrer">
              Open site
            </a>
          )}
          {!site && asked && !going && p.canStart && <GoLive p={p} left={left.length} onLeft={() => {
              setOpened('secrets')
              requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.lneed input')?.focus())
            }} />}
          {p.canStart && <StartTask p={p} main={!!site || !asked || going || !from(p)} />}
        </div>
      </div>

      <LaunchLine steps={steps} open={step} onOpen={setOpened}>
        {step === 'code' && <CodePanel p={p} />}
        {step === 'secrets' && <SecretsPanel p={p} left={left} onEdit={setSecret} refresh={refresh} />}
        {step === 'runs' && <RunsPanel p={p} />}
        {step === 'live' && <LivePanel p={p} site={site} asked={asked} loading={!!p.repo && d.isPending} />}
      </LaunchLine>

      <div className="pcols">
        <div className="pcol">
          <Block title="Tasks">
            {p.tasks.length ? p.tasks.slice(0, 12).map((t) => <TaskLine key={t.id} t={t} />) : <div className="empty">No tasks yet.</div>}
          </Block>
        </div>
        <div className="pcol">
          <Block title="Deploys">
            <DeployList p={p} data={d.data} failed={d.isError} />
          </Block>
          {p.repo && <Checks p={p} />}
        </div>
      </div>

      <Dialog
        open={naming}
        title="Rename the project"
        onClose={() => setNaming(false)}
        onSubmit={(v, e) => {
          if (v !== 'save') return
          rename.mutate(String(new FormData(e.currentTarget).get('name') ?? ''))
          return false
        }}
        actions={
          <>
            <button className="btn" value="cancel" formNoValidate>
              Cancel
            </button>
            <button className="btn pri" value="save" disabled={rename.isPending}>
              Rename
            </button>
          </>
        }
      >
        <div className="fld">
          <label htmlFor="pname">Name</label>
          <input id="pname" name="name" className="inp" defaultValue={p.name} maxLength={80} required autoFocus />
          {rename.error && <span className="err">{rename.error.message}</span>}
        </div>
      </Dialog>
      {secret === 'many' && (
        <EnvDialog
          p={p}
          onClose={() => setSecret(null)}
          onDone={(msg) => {
            setSecret(null)
            refresh()
            toast(msg)
          }}
        />
      )}
      {secret && secret !== 'many' && (
        <SecretDialog
          key={secret === 'new' ? 'new' : secret.name}
          p={p}
          secret={secret === 'new' ? null : secret}
          onClose={() => setSecret(null)}
          onDone={(msg) => {
            setSecret(null)
            refresh()
            toast(msg)
          }}
        />
      )}
      {toastNode}
    </>
  )
}

function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="blk" aria-label={title}>
      <h2>
        {title}
        <span className="sp" />
        {action}
      </h2>
      <div className="card">{children}</div>
    </section>
  )
}

/** The task whose code goes live: its starter publishes it. */
const from = (p: Project) => p.task ?? p.tasks.find((t) => t.mine)?.id

/** Not live yet: what is missing first, then Publish. */
function GoLive({ p, left, onLeft }: { p: Project; left: number; onLeft: () => void }) {
  const task = from(p)
  if (!task) return null
  if (left && p.canSecrets)
    return (
      <button type="button" className="btn pri" onClick={onLeft}>
        Add {left} {left === 1 ? 'secret' : 'secrets'} to publish
      </button>
    )
  return (
    <Link className="btn pri" to="/chat/$id" params={{ id: task }} onClick={() => openPublish(task)}>
      Publish
    </Link>
  )
}

/** A repository takes many tasks; code without one lives in its own task. */
function StartTask({ p, main }: { p: Project; main: boolean }) {
  return p.repo ? (
    <Link className={main ? 'btn pri' : 'btn'} to="/chat" search={{ repo: p.repo }}>
      New task
    </Link>
  ) : (
    <Link className={main ? 'btn pri' : 'btn'} to="/chat/$id" params={{ id: p.task! }}>
      Continue building
    </Link>
  )
}

const STATE: Record<string, [string, string]> = {
  needs_you: ['Needs you', 'tag warn'],
  ready_for_review: ['Ready for review', 'tag blue'],
  merged: ['Merged', 'tag ok'],
  closed: ['Closed', 'tag'],
}

function TaskLine({ t }: { t: ProjectTask }) {
  const s = t.state === 'pr_open' ? ([t.pr ? `PR #${t.pr}` : 'PR open', 'tag blue'] as const) : (STATE[t.state] ?? (t.pushed ? (['Pushed', 'tag ok'] as const) : null))
  return (
    <Link className="prow" to="/chat/$id" params={{ id: t.id }}>
      <span className="rl">
        <b>{t.title}</b>
        <small>
          {!t.mine && `${t.who} · `}
          {said(ago(t.at))}
          {t.added + t.removed > 0 && ` · +${t.added} −${t.removed}`}
        </small>
      </span>
      {t.state === 'running' ? (
        <span className="tag">
          <span className="spin" /> Working
        </span>
      ) : (
        s && <span className={s[1]}>{s[0]}</span>
      )}
    </Link>
  )
}

const DEPLOY: Record<Deploy['state'], [string, string]> = {
  live: ['Live', 'tag ok'],
  replaced: ['Replaced', 'tag'],
  sent: ['Sent', 'tag'],
  failed: ['Failed', 'tag red'],
  pending: ['Deploying', 'tag'],
}

function DeployList({ p, data, failed }: { p: Project; data?: { deploys: Deploy[]; why: string | null }; failed: boolean }) {
  const navigate = useNavigate()
  if (failed) return <div className="empty">The deploys couldn’t be read. Open the page again in a moment.</div>
  if (!data) return <div className="sk pwait" aria-busy="true" aria-label="Loading deploys" />
  if (!data.deploys.length && data.why === 'github') return <div className="empty">GitHub didn’t answer. Open the page again in a moment.</div>
  if (!data.deploys.length && data.why === 'connect_github')
    return (
      <div className="empty">
        <p>Connect GitHub to see this repository’s deploys.</p>
        <button type="button" className="btn sm" onClick={() => void connectGitHub()}>
          Connect GitHub
        </button>
      </div>
    )
  if (!data.deploys.length) return <div className="empty">Not on the web yet. Open {p.repo ? 'a task' : 'its task'} and press Publish, or ask the agent to publish it.{p.repo && ' Deploys that a host makes from this repository show here too.'}</div>
  // Only the newest of its kind is worth fixing: an older failure is history.
  const newest = (d: Deploy) => data.deploys.find((x) => x.production === d.production) === d
  const fix = (d: Deploy) => {
    const text = d.id ? fixPrompt(d.host, true) : `The ${d.host} deploy of commit ${d.sha!.slice(0, 7)} ("${d.title}") failed${d.log ? `, log: ${d.log}` : ''}. Run the same build here, find the cause and fix it.`
    try {
      sessionStorage.setItem('lovecode:draft', text)
    } catch {
      // The new task opens without the text.
    }
    void (p.repo ? navigate({ to: '/chat', search: { repo: p.repo } }) : navigate({ to: '/chat/$id', params: { id: p.task! } }))
  }
  return data.deploys.slice(0, 8).map((d) => (
    <div className="prow" key={d.id ?? `${d.sha}${d.at}${d.production}`}>
      <span className="rl">
        <b>{d.title}</b>
        <small>
          {d.sha && (
            <>
              <a href={d.commit} target="_blank" rel="noreferrer" className="mono">
                {d.sha.slice(0, 7)}
              </a>{' '}
              ·{' '}
            </>
          )}
          {d.host}
          {!d.production && ' preview'} · {said(ago(d.at))}
        </small>
      </span>
      {d.state === 'pending' ? (
        <span className="tag">
          <span className="spin" /> Deploying
        </span>
      ) : (
        <span className={DEPLOY[d.state][1]}>{!d.production && d.state === 'live' ? 'Preview' : DEPLOY[d.state][0]}</span>
      )}
      {d.state === 'failed' && p.canStart && newest(d) ? (
        <button type="button" className="btn sm" onClick={() => fix(d)}>
          Fix it
        </button>
      ) : (
        (d.url ?? d.log) && (
          <a className="btn sm ghost" href={(d.state === 'failed' ? (d.log ?? d.url) : (d.url ?? d.log))!} target="_blank" rel="noreferrer">
            {d.state === 'failed' || !d.url ? 'Log' : 'Visit'}
          </a>
        )
      )}
    </div>
  ))
}

const RUN: Record<string, [string, string]> = { passed: ['Passed', 'tag ok'], failed: ['Failed', 'tag red'], stopped: ['Stopped', 'tag'] }

/** GitHub Actions: how the last runs went, and the machines that run them. */
function Checks({ p }: { p: Project }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const q = useQuery({ ...actionsQuery(p.id), refetchInterval: (s) => (s.state.data?.runs.some((r) => r.state === 'running') ? 10_000 : false) })
  const again = useMutation({
    mutationFn: (run: number) => projectsApi.runAgain(p.id, run),
    // GitHub shows it as running a moment later.
    onSuccess: () => setTimeout(() => void qc.invalidateQueries({ queryKey: actionsQuery(p.id).queryKey }), 2500),
  })
  const a = q.data
  const ask = (text: string) => {
    try {
      sessionStorage.setItem('lovecode:draft', text)
    } catch {
      // The new task opens without the text.
    }
    void navigate({ to: '/chat', search: { repo: p.repo! } })
  }
  const own = a?.runners ?? []
  return (
    <Block title="Automatic checks">
      {q.isError || a?.why === 'github' ? (
        <div className="empty">GitHub didn’t answer. Open the page again in a moment.</div>
      ) : !a ? (
        <div className="sk pwait" aria-busy="true" aria-label="Loading the checks" />
      ) : a.why === 'connect_github' ? (
        <div className="empty">
          <p>Connect GitHub to see this repository’s checks.</p>
          <button type="button" className="btn sm" onClick={() => void connectGitHub()}>
            Connect GitHub
          </button>
        </div>
      ) : a.why ? (
        <div className="empty">{a.why}</div>
      ) : !a.runs.length ? (
        <div className="empty">
          <p>GitHub can build and test every change by itself.</p>
          {p.canStart && (
            <button type="button" className="btn sm" onClick={() => ask('Set up GitHub Actions for this repository: a workflow that installs, builds and runs the tests on every push and pull request. Run the same commands here first so it passes.')}>
              Let the agent set it up
            </button>
          )}
        </div>
      ) : (
        a.runs.map((r, i) => (
          <div className="prow" key={r.id}>
            <span className="rl">
              <b>{r.title}</b>
              <small>
                {r.workflow} · {r.branch} · {said(ago(r.at))}
              </small>
            </span>
            {r.state === 'running' ? (
              <span className="tag">
                <span className="spin" /> Running
              </span>
            ) : (
              <span className={RUN[r.state]![1]}>{RUN[r.state]![0]}</span>
            )}
            {/* Only a workflow's newest run is worth acting on. */}
            {r.state === 'failed' && a.canRun && a.runs.findIndex((x) => x.workflow === r.workflow && x.branch === r.branch) === i ? (
              <>
                <button type="button" className="btn sm ghost" disabled={again.isPending} onClick={() => again.mutate(r.id)}>
                  Run again
                </button>
                <button type="button" className="btn sm" onClick={() => ask(`The GitHub Actions run ${r.id} ("${r.workflow}" on ${r.branch}) failed. Read why, fix it, and check with the same command here.`)}>
                  Fix it
                </button>
              </>
            ) : (
              <a className="btn sm ghost" href={r.url} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
          </div>
        ))
      )}
      {again.error && (
        <div className="empty" role="alert">
          {again.error.message}
        </div>
      )}
      {own.map((r) => (
        <div className="prow" key={r.name}>
          <span className="rl">
            <b>{r.name}</b>
            <small>Your own runner · {r.labels.join(', ')}</small>
          </span>
          <span className={r.online ? 'tag ok' : 'tag'}>{!r.online ? 'Offline' : r.busy ? 'Working' : 'Ready'}</span>
        </div>
      ))}
      {!!a?.runs.length && !own.length && (
        <div className="cfoot">
          <small>{a.runnersWhy ?? 'They run on GitHub’s own machines.'}</small>
        </div>
      )}
    </Block>
  )
}

const RUNNER: Record<string, string> = { cloud: 'lovecode’s cloud', only: 'your company’s runners only', first: 'your company’s runners first' }
const SETUP: Record<string, string> = { ok: 'Works', fail: 'Setup is failing', draft: 'Not finished', none: 'Standard, nothing to set up' }

function CodePanel({ p }: { p: Project }) {
  return (
    <div className="prow">
      <span className="rl">
        <b>{p.repo ? p.repo : 'Kept in your account'}</b>
        <small>{p.repo ? 'A task works on the branch you pick' : 'Download it or put it on GitHub from its task'}</small>
      </span>
      {p.repo ? (
        <a className="btn sm" href={`https://github.com/${p.repo}`} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
      ) : (
        <Link className="btn sm" to="/chat/$id" params={{ id: p.task! }}>
          Get the code
        </Link>
      )}
    </div>
  )
}

function SecretsPanel({ p, left, onEdit, refresh }: { p: Project; left: Value[]; onEdit: (s: Value | 'new' | 'many') => void; refresh: () => void }) {
  const canLive = p.canLive ?? p.canSecrets
  const [uses, setUses] = useState<string | null>(null)
  const rest = (p.values ?? []).filter((v) => !v.left && (v.own || v.needed || v.live))
  const flip = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: refresh })
  return (
    <>
      {left.length > 0 && (
        <>
          <p className="lhead">{canLive ? 'The code reads these. Without them, what they are for won’t work on the live site.' : 'The code reads these, and they have no live value yet. A workspace admin can add them.'}</p>
          {left.map((v) =>
            canLive ? (
              <Need key={v.name} project={p.id} v={v} canShare={!!p.canShare} onChanged={refresh} />
            ) : (
              <div className="lneed" key={v.name}>
                <div className="t">
                  <code>{v.name}</code>
                  <small>{where(v)}</small>
                </div>
              </div>
            ),
          )}
        </>
      )}
      {rest.map((v) => (
        <div className="prow" key={v.name}>
          <span className="rl">
            <code>{v.name}</code>
            <small>
              {v.skipped && !v.live ? (
                <span>Not needed, you said</span>
              ) : (
                <>
                  <span className={v.test ? 'sv on' : 'sv'}>Test {v.test === 'shared' ? 'from the workspace' : v.test ? 'set' : 'missing'}</span>
                  <span className={v.live ? 'sv on' : 'sv'}>Live {v.live === 'shared' ? 'from the workspace' : v.live ? 'set' : 'missing'}</span>
                  {v.at && <span>Changed {said(ago(v.at))}</span>}
                  {v.used && (
                    <button type="button" className="lnk" onClick={() => setUses(v.name)}>
                      Used {said(ago(v.used))}
                    </button>
                  )}
                </>
              )}
            </small>
          </span>
          {p.canSecrets && v.skipped && !v.live && (
            <button type="button" className="btn sm ghost" disabled={flip.isPending} aria-label={`${v.name} is needed after all`} onClick={() => flip.mutate(() => projectsApi.skip(p.id, v.name, false))}>
              It is needed
            </button>
          )}
          {p.canShare && v.live === 'shared' && (
            <button type="button" className="btn sm ghost" disabled={flip.isPending} aria-label={`Stop using the workspace’s ${v.name}`} onClick={() => flip.mutate(() => projectsApi.share(p.id, v.name, false))}>
              Stop using it
            </button>
          )}
          {(p.canSecrets || canLive) && !(v.skipped && !v.live) && (
            <button type="button" className="btn sm ghost" aria-label={`Change ${v.name}`} onClick={() => onEdit(v)}>
              Change
            </button>
          )}
        </div>
      ))}
      {!left.length && !rest.length && <div className="empty">{p.looked ? 'The code asks for no keys or passwords.' : 'No keys or passwords yet.'} When the code reads one, like for payments or a database, they show here by themselves.</div>}
      {flip.error && (
        <p className="lhead" role="alert" style={{ color: 'var(--del)', paddingBottom: 14 }}>
          {flip.error.message}
        </p>
      )}
      <div className="cfoot">
        <small>
          {p.shared.length > 0 ? (
            <>
              The agent also gets from your workspace: <span className="mono">{p.shared.join(', ')}</span>. <Link to="/secrets">Manage</Link>
            </>
          ) : (
            'The agent only ever gets test values.'
          )}
        </small>
        {uses && <UsesDialog name={uses} of={p.id} onClose={() => setUses(null)} />}
        {(p.canSecrets || canLive) && (
          <>
            <button type="button" className="btn sm ghost" onClick={() => onEdit('many')}>
              Paste .env
            </button>
            <button type="button" className="btn sm" onClick={() => onEdit('new')}>
              Add
            </button>
          </>
        )}
      </div>
    </>
  )
}

function RunsPanel({ p }: { p: Project }) {
  return (
    <>
      <div className="prow">
        <span className="rl">
          <b>Tasks run on {RUNNER[p.runner] ?? p.runner}</b>
          <small>Where the agent works, builds and tests</small>
        </span>
      </div>
      {p.repo && (
        <div className="prow">
          <span className="rl">
            <b>Setup before a task</b>
            <small>{SETUP[p.environment] ?? p.environment}</small>
          </span>
          <Link className="btn sm" to="/environments">
            Open
          </Link>
        </div>
      )}
    </>
  )
}

function LivePanel({ p, site, asked, loading }: { p: Project; site: Project['site']; asked: boolean; loading: boolean }) {
  const ws = useWorkspaceId() ?? ''
  const { data: h } = useQuery({ ...hostsQuery(ws), enabled: !!ws })
  const [open, setOpen] = useState<'host' | 'hook' | 'domain' | null>(null)
  const dom = useQuery(domainsQuery(p.id)).data
  const to = [...new Set(p.hosts.filter((x) => x !== 'hook').map((x) => targetName(x, h?.customHosts)))]
  const hooked = p.hosts.includes('hook')
  return (
    <>
      <div className="prow">
        <span className="rl">
          <b>Host</b>
          <small>{site?.host ? `${site.host} · ${site.url ? 'live there' : 'found through GitHub'}` : loading ? 'Looking…' : !asked ? 'Not known: GitHub couldn’t be asked' : p.repo ? 'None found on GitHub' : 'None yet'}</small>
        </span>
      </div>
      <div className="prow">
        <span className="rl">
          <b>Domain</b>
          <small>{dom?.domains.length ? dom.domains.map((x) => (x.state === 'live' ? x.name : `${x.name} (waiting for its records)`)).join(', ') : dom?.whyNot ? 'Your own domain, once it is published' : 'Only the free address'}</small>
        </span>
        {dom?.canEdit && (!dom.whyNot || dom.domains.length > 0 || dom.ours?.online) && (
          <button type="button" className="btn sm ghost" onClick={() => setOpen('domain')}>
            {dom.domains.length ? 'Open' : 'Connect'}
          </button>
        )}
      </div>
      <div className="prow">
        <span className="rl">
          <b>Publish to</b>
          <small>{[...to, ...(hooked ? ['a deploy hook'] : [])].join(', ') || 'No host connected'}</small>
        </span>
        {p.repo && p.canSecrets && (
          <button type="button" className="btn sm ghost" onClick={() => setOpen('hook')}>
            {hooked ? 'Hook' : 'Add hook'}
          </button>
        )}
        {h?.canEdit && (
          <button type="button" className="btn sm ghost" onClick={() => setOpen('host')}>
            Connect
          </button>
        )}
      </div>
      {open === 'host' && h && (
        <ConnectHost hosts={h.hosts} onClose={() => setOpen(null)} onDone={() => setOpen(null)} />
      )}
      {open === 'domain' && (
        <Suspense fallback={null}>
          <DomainDialog project={p.id} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      {open === 'hook' && <HookDialog id={p.id} hooked={hooked} onClose={() => setOpen(null)} />}
    </>
  )
}

/** Any other host: the secret address it gives to start a build. */
function HookDialog({ id, hooked, onClose }: { id: string; hooked: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [url, setUrl] = useState('')
  const save = useMutation({
    mutationFn: (to: string | null) => (to ? hostsApi.setHook(id, to) : hostsApi.deleteHook(id)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', id] })
      void qc.invalidateQueries({ queryKey: ['publish'] })
      onClose()
    },
  })
  return (
    <Dialog
      open
      title="Deploy hook"
      sub="For Render, Cloudflare, Railway or any other host that builds this repository."
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'cancel') return
        if (!save.isPending) save.mutate(v === 'drop' ? null : url)
        return false
      }}
      left={
        hooked && (
          <button className="btn red sm" value="drop" formNoValidate disabled={save.isPending}>
            Remove
          </button>
        )
      }
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="save" disabled={save.isPending || !url}>
            Save
          </button>
        </>
      }
    >
      <div className="fld">
        <label htmlFor="hook">The hook’s address</label>
        <input id="hook" className="inp mono" type="password" autoComplete="new-password" value={url} placeholder={hooked ? 'Set. Paste a new one to replace it' : 'https://…'} autoFocus onChange={(e) => setUrl(e.target.value.trim())} />
        <span className="hint">Your host shows it in the project’s settings. Kept encrypted, as anyone who has it can start a build. Publishing calls it, and your host builds what is on GitHub.</span>
      </div>
      {save.error && (
        <span role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
          {save.error.message}
        </span>
      )}
    </Dialog>
  )
}

/** A whole .env at once, as test or as live values. */
function EnvDialog({ p, onClose, onDone }: { p: Project; onClose: () => void; onDone: (msg: string) => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const canLive = p.canLive ?? p.canSecrets
  const [env, setEnv] = useState<'test' | 'live'>(!p.canSecrets || (canLive && p.values?.some((v) => v.left)) ? 'live' : 'test')
  const found = useMemo(() => parseEnv(text), [text])
  const over = found.filter((f) => p.secrets.some((s) => s.name === f.name && s[env]))
  const save = useMutation({
    mutationFn: async () => {
      // One by one, so a refused name says which one it was; saving again is harmless.
      for (const { name, value } of found) {
        try {
          await projectsApi.setSecret(p.id, name, { [env]: value })
        } catch (e) {
          throw new Error(`${name}: ${e instanceof Error ? e.message : 'could not be saved'}`)
        }
      }
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['project', p.id] }),
    onSuccess: () => onDone(`${found.length} ${found.length === 1 ? 'secret' : 'secrets'} saved`),
  })
  return (
    <Dialog
      open
      title="Paste a .env"
      sub="Each line becomes one secret, encrypted when you save it. Nobody can read it here again, you included."
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'save' && !save.isPending) save.mutate()
        return v === 'cancel' ? undefined : false
      }}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="save" disabled={save.isPending || !found.length}>
            {save.isPending ? 'Saving…' : found.length ? `Save ${found.length}` : 'Save'}
          </button>
        </>
      }
    >
      <div className="fld">
        <span className="lbl">These are</span>
        <div className="seg" role="group" aria-label="Which values">
          <button type="button" aria-pressed={env === 'test'} disabled={!p.canSecrets} onClick={() => setEnv('test')}>
            Test values
          </button>
          <button type="button" aria-pressed={env === 'live'} disabled={!canLive} onClick={() => setEnv('live')}>
            Live values
          </button>
        </div>
        <span className="hint">{!canLive ? 'Your role changes test values only. ' : ''}{env === 'test' ? 'The agent’s commands use these while it builds and tests.' : 'Never given to the agent. Sent to your host when the app is published from here.'}</span>
      </div>
      <div className="fld">
        <label htmlFor="senv">The file’s text</label>
        <textarea id="senv" className="inp mono" rows={7} value={text} placeholder={'STRIPE_KEY=…\nDATABASE_URL=…'} autoComplete="off" spellCheck={false} autoFocus onChange={(e) => setText(e.target.value)} />
        {found.length > 0 && (
          <span className="hint">
            Found {found.map((f) => f.name).join(', ')}.{over.length > 0 && ` Replaces ${over.map((f) => f.name).join(', ')}.`}
          </span>
        )}
      </div>
      {save.error && (
        <span className="err" role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
          {save.error.message}
        </span>
      )}
    </Dialog>
  )
}

function SecretDialog({ p, secret, onClose, onDone }: { p: Project; secret: Value | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [name, setName] = useState(secret?.name ?? '')
  const [test, setTest] = useState('')
  const [live, setLive] = useState('')
  const [sure, setSure] = useState(false)
  const save = useMutation({
    mutationFn: () => projectsApi.setSecret(p.id, name, { test: test || undefined, live: live || undefined }),
    onSuccess: () => onDone(`${name} saved`),
  })
  const remove = useMutation({ mutationFn: () => projectsApi.deleteSecret(p.id, name), onSuccess: () => onDone(`${name} deleted`) })
  const canLive = p.canLive ?? p.canSecrets
  // Deleting takes the permission for every value it has.
  const canDelete = !!secret?.own && (p.canSecrets || secret.test !== 'own') && (canLive || secret.live !== 'own')
  const taken = !secret && p.secrets.some((s) => s.name === name)
  const error = taken ? `${name} is already here. Close this and press Change next to it.` : (save.error ?? remove.error)?.message
  const busy = save.isPending || remove.isPending
  return (
    <Dialog
      open
      title={secret ? `Change ${secret.name}` : 'Add a secret'}
      sub="Encrypted when you save it. Nobody can read it here again, you included."
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'save' && !busy && !taken) save.mutate()
        if (v === 'delete' && !busy) sure ? remove.mutate() : setSure(true)
        return v === 'cancel' ? undefined : false
      }}
      left={
        canDelete && (
          <button className="btn red sm" value="delete" formNoValidate disabled={busy}>
            {sure ? 'Delete both values?' : 'Delete'}
          </button>
        )
      }
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="save" disabled={busy || !name || !(test || live)}>
            Save
          </button>
        </>
      }
    >
      {!secret && (
        <div className="fld">
          <label htmlFor="sname">Name</label>
          <input id="sname" className="inp mono" value={name} placeholder="STRIPE_KEY" autoComplete="off" spellCheck={false} maxLength={80} autoFocus onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '_'))} />
        </div>
      )}
      <div className="fld">
        <label htmlFor="stest">Test value</label>
        <input id="stest" className="inp mono" type="password" autoComplete="new-password" disabled={!p.canSecrets} value={test} placeholder={!p.canSecrets ? 'Your role changes live values only' : secret?.test === 'own' ? 'Set. Paste a new one to replace it' : ''} onChange={(e) => setTest(e.target.value)} />
        <span className="hint">The agent’s commands use this one while it builds and tests.</span>
      </div>
      <div className="fld">
        <label htmlFor="slive">Live value</label>
        <input id="slive" className="inp mono" type="password" autoComplete="new-password" disabled={!canLive} value={live} placeholder={!canLive ? 'Your role changes test values only' : secret?.live === 'own' ? 'Set. Paste a new one to replace it' : ''} onChange={(e) => setLive(e.target.value)} />
        <span className="hint">Never given to the agent. Sent to your host when the app is published from here.</span>
      </div>
      {error && (
        <span className="err" role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
          {error}
        </span>
      )}
    </Dialog>
  )
}
