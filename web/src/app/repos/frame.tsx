import { chooseRepos } from '@/lib/github'
import '@/app/ui-kit/kit.css'
import './repos.css'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { useWorkspaces } from '@/app/org/workspace'
import { useSidebar } from '@/lib/sidebar'
import { G, GROUPS, WORKSPACE, type GroupId } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Dialog } from '@/app/ui-kit/dialog'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { reducedMotion } from '@/app/ui-kit/cx'
import { REPOS_STATES, VIEW, langColor } from './repos.data'
import { repoStore, useRepos } from './store'
import { fromList, reposApi, reposQuery } from './live'

// What the repositories list and a repository's home share: the top bar, the
// preview states (the first visit loads for a moment; "No repositories"
// shows the GitHub App steps), the connect, disconnect and request-access
// dialogs, and the toast.

export type PageState = (typeof REPOS_STATES)[number][0]

export interface ReposApi {
  state: PageState
  setState: (s: PageState) => void
  openConnect: (pre?: string) => void
  openDisc: (n: string) => void
  openReq: (n: string) => void
  toast: (msg: string, undo?: () => void) => void
  /** Rereads the server's lists (no-op on the sample). */
  refetch: () => void
}

/** Owner or admin: may connect, disconnect and see access requests. */
export const canManage = (S: ReturnType<typeof useRepos>) => (S.live ? S.live.canConnect : VIEW[S.viewer].owner)
/** May start tasks in this repository. */
export const canStartIn = (S: ReturnType<typeof useRepos>, n: string, groups: GroupId[]) =>
  S.live ? !!S.live.extra[n]?.can : VIEW[S.viewer].owner || groups.some((g) => VIEW[S.viewer].groups.includes(g))
/** Asked for access here and still waiting. */
export const askedFor = (S: ReturnType<typeof useRepos>, n: string) => (S.live ? !!S.live.extra[n]?.asked : !!S.requested[S.viewer][n])
const errText = (e: unknown) => (e instanceof Error ? e.message : 'That didn’t go through. Try again.')

export const RICO = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M4 2.5h7.5v11H4a1.5 1.5 0 01-1.5-1.5V4A1.5 1.5 0 014 2.5z" />
    <path d="M2.5 11.5A1.5 1.5 0 014 10h7.5" />
  </svg>
)
export const RepoIcon = ({ lang }: { lang: string }) => (
  <span className="rico">
    {RICO}
    <i style={{ background: langColor(lang) }} />
  </span>
)
export const WARN16 = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)
const GH = (
  <svg width="26" height="26" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
)

/** Text where `x` marks a monospaced name. */
export function Mono({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((p, i) =>
        i % 2 ? (
          <span key={i} className="mono">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  )
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 100 : ms))

/**
 * The page: <div class="kit kpage pg-repos">, the top bar and the scrolling
 * body. `home` names the repository whose home this is; loading and "No
 * repositories" always show the list's frame, as in the design.
 */
export function ReposFrame({ home, children }: { home?: string; children: (api: ReposApi) => ReactNode }) {
  const S = useRepos()
  const sidebar = useSidebar()
  const [state, setState] = usePreview(REPOS_STATES)
  const [toastNode, toast] = useToast()
  const [conn, setConn] = useState<{ open: boolean; pre?: string }>({ open: false })
  const [disc, setDisc] = useState<string | null>(null)
  const [req, setReq] = useState<string | null>(null)
  const owner = canManage(S)
  // The GitHub organization the workspace's repositories live in.
  const org = Object.values(S.live?.extra ?? {})[0]?.full.split('/')[0] ?? Object.values(S.live?.ncFull ?? {})[0]?.split('/')[0] ?? ''
  const qc = useQueryClient()
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const q = useQuery({ ...reposQuery(ws), enabled: !!ws })
  useEffect(() => {
    if (!q.data) return
    const l = fromList(q.data)
    repoStore.fromServer(l.repos, l.nc, {
      extra: l.extra, ncFull: l.ncFull, canConnect: q.data.canConnect, myGroups: q.data.myGroups, ghError: q.data.githubError, manageUrl: q.data.github.manageUrl,
    })
  }, [q.data])
  const refetch = () => {
    if (ws) void qc.invalidateQueries({ queryKey: ['repos', ws] })
    if (ws && home) void qc.invalidateQueries({ queryKey: ['repo-home', ws] })
  }
  // Outside development the page waits for the server (and says so when it fails).
  const waiting = (!!ws || !DESIGN_TOOLS) && !S.live && !q.isError
  const failed = !S.live && q.isError && !DESIGN_TOOLS
  const loading = state === 'loading' || (state === 'filled' && (!S.loaded || waiting))

  // The first visit loads for a moment, then fills in.
  useEffect(() => {
    if (state !== 'filled' || S.loaded || ws || !DESIGN_TOOLS) return
    const t = setTimeout(repoStore.setLoaded, reducedMotion() ? 0 : 600)
    return () => clearTimeout(t)
  }, [state, S.loaded, ws])

  // The workspace's own lists decide "No repositories" and "Error" once they're in.
  const shown: PageState =
    state !== 'filled' || !S.live ? state : !Object.keys(S.repos).length && !S.nc.length ? 'empty' : S.live.ghError ? 'error' : 'filled'
  const showHome = !!home && !loading && shown !== 'empty'
  const api: ReposApi = {
    state: loading ? 'loading' : shown,
    refetch,
    setState,
    openConnect: (pre) => {
      if (!S.nc.some((x) => !x[3])) return toast('Every repository the GitHub App can see is connected')
      setConn({ open: true, pre })
    },
    openDisc: setDisc,
    openReq: setReq,
    toast,
  }

  return (
    <div className="kit kpage pg-repos">
      <div className="top">
        <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
          </svg>
        </button>
        <div className="title">
          <b>Repositories</b>
          <small>
            {S.live || !DESIGN_TOOLS ? (wsNow?.name ?? '') : WORKSPACE.name} · {showHome ? home : S.live || !DESIGN_TOOLS ? (org ? `from the GitHub organization ${org}` : 'from GitHub') : `from the GitHub organization ${WORKSPACE.githubOrg}`}
          </small>
        </div>
        {!showHome && owner && (
          <button className="btn connectbtn" type="button" onClick={() => api.openConnect()}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M8 3v10M3 8h10" />
            </svg>
            <span className="ct2">Connect a repository</span>
          </button>
        )}
      </div>
      <div className="sbody">
        {failed ? (
          <div className="errbox" role="alert" style={{ margin: 20 }}>
            <span className="sp">Repositories didn{'\u2019'}t load. Nothing has changed; try again in a moment.</span>
            <button type="button" className="btn sm" onClick={() => void q.refetch()}>
              Try again
            </button>
          </div>
        ) : api.state === 'empty' ? (
          <NoRepos
            onInstall={() => {
              const url = S.live?.manageUrl
              if (url) chooseRepos(url)
              else toast(S.live ? 'The GitHub App isn’t set up on this server yet' : 'Opens GitHub to install the app')
            }}
          />
        ) : (
          children(api)
        )}
      </div>
      <PreviewBar states={REPOS_STATES} value={state} onChange={setState} />
      <ConnectDialog
        open={conn.open}
        pre={conn.pre}
        onClose={() => setConn({ open: false })}
        onConnect={async (n, groups, env) => {
          if (S.live) {
            const full = S.live.ncFull[n]!
            try {
              await reposApi.connect(full, groups)
            } catch (e) {
              toast(errText(e))
              return
            }
            refetch()
            toast(`${n} is connected` + (env ? '. Setting up its environment next' : ''), () =>
              void reposApi.disconnect(full).then(refetch, (e: unknown) => toast(errText(e))),
            )
            return
          }
          await wait(900)
          const undo = repoStore.connect(n, groups)
          toast(`${n} is connected` + (env ? '. Setting up its environment next' : ''), undo)
        }}
      />
      <DisconnectDialog
        name={disc}
        onClose={() => setDisc(null)}
        onDone={(n, undo) => toast(n + ' is disconnected', undo)}
        onServer={(n) => {
          const full = S.live!.extra[n]!.full
          const groups = S.repos[n]?.groups ?? []
          reposApi.disconnect(full).then(
            () => {
              refetch()
              toast(n + ' is disconnected', () => void reposApi.connect(full, groups).then(refetch, (e: unknown) => toast(errText(e))))
            },
            (e: unknown) => toast(errText(e)),
          )
        }}
      />
      <RequestDialog
        name={req}
        onClose={() => setReq(null)}
        onSent={(n, lead, why, days) => {
          if (S.live) {
            const full = S.live.extra[n]!.full
            reposApi.ask(full, why, days).then(
              (r) => {
                repoStore.asked(n, true)
                toast(`Request sent to ${lead}. You'll hear back in your inbox.`, () =>
                  void reposApi.withdraw(r.id).then(() => repoStore.asked(n, false), (e: unknown) => toast(errText(e))),
                )
              },
              (e: unknown) => toast(errText(e)),
            )
            return
          }
          const viewer = S.viewer
          repoStore.request(n)
          toast(`Request sent to ${lead}. You'll hear back in your inbox.`, () => repoStore.unrequest(n, viewer))
        }}
      />
      {toastNode}
    </div>
  )
}

function NoRepos({ onInstall }: { onInstall: () => void }) {
  return (
    <div className="wrap">
      <div className="phead">
        <div className="tx">
          <h1>Repositories</h1>
          <p>Every repository the agents can work in, who can start tasks there, and how a change reaches its main branch. Click one to open its home.</p>
        </div>
      </div>
      <div className="strip" />
      <div className="card">
        <div className="nogo">
          <span className="gh">{GH}</span>
          <b>No repositories yet</b>
          <small>
            Install the GitHub App on your organization and choose which repositories the agents may see. You can change the list on GitHub at any time.
          </small>
          <ol>
            <li>
              Install the app on your GitHub organization or account
            </li>
            <li>Pick the repositories, or start with one or two</li>
            <li>Choose which groups can start tasks in each</li>
          </ol>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn pri" type="button" onClick={onInstall}>
              Install the GitHub App
            </button>
            <Link className="btn" to={route('/docs')}>
              How access works
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

function ConnectDialog({
  open,
  pre,
  onClose,
  onConnect,
}: {
  open: boolean
  pre?: string
  onClose: () => void
  onConnect: (n: string, groups: GroupId[], env: boolean) => Promise<void>
}) {
  const S = useRepos()
  const [pick, setPick] = useState<string | null>(null)
  const realGroups = S.live ? [...new Map(Object.values(S.repos).flatMap((r) => r.groups).map((g) => [g, G[g]])).values()] : GROUPS
  const [groups, setGroups] = useState<GroupId[]>(['platform'])
  const [env, setEnv] = useState(true)
  const [err, setErr] = useState(false)
  const [busy, setBusy] = useState(false)
  const [find, setFind] = useState('')
  const [wasOpen, setWasOpen] = useState(false)
  if (open && !wasOpen) {
    setWasOpen(true)
    setPick(pre ?? null)
    setGroups(S.live ? [] : ['platform'])
    setErr(false)
    setFind('')
  }
  if (!open && wasOpen) setWasOpen(false)
  const words = find.trim().toLowerCase()
  const avail = S.nc.filter((x) => !x[3] && (!words || x[0].toLowerCase().includes(words) || x[1].toLowerCase().includes(words)))
  return (
    <Dialog
      open={open}
      title="Connect a repository"
      sub="Agents start working in it as soon as a group can use it. Nothing changes on GitHub."
      left="Review rule: one teammate, from workspace policy"
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'go') return
        if (!pick) {
          setErr(true)
          return false
        }
        setBusy(true)
        void onConnect(pick, groups, env).then(() => {
          setBusy(false)
          onClose()
        })
        return false
      }}
      actions={
        <>
          <button className="btn" value="cancel" type="submit">
            Cancel
          </button>
          <button className="btn pri" value="go" disabled={busy}>
            {busy ? (
              <>
                <span className="spin" />
                Connecting
              </>
            ) : (
              'Connect'
            )}
          </button>
        </>
      }
    >
      <div className="fld">
        <span className="lb">Repository</span>
        <input
          className="inp"
          type="search"
          placeholder={S.nc.length ? `Search ${S.nc.length} repositories…` : 'No repository to connect'}
          value={find}
          onChange={(e) => setFind(e.target.value)}
          aria-label="Search repositories to connect"
        />
        <div className="radios">
          {avail.slice(0, 40).map(([n, d, l]) => (
            <label key={n} className="radio">
              <input
                type="radio"
                name="repos-cr"
                value={n}
                checked={pick === n}
                onChange={() => {
                  setPick(n)
                  setErr(false)
                }}
              />
              <span>
                <b className="mono" style={{ fontSize: 13.5 }}>
                  {n}
                </b>
                <small>
                  {l} · {d}
                </small>
              </span>
            </label>
          ))}
          {avail.length > 40 && <span className="hint">{avail.length - 40} more. Type a few letters to find yours.</span>}
          {words && !avail.length && <span className="hint">No repository matches “{find.trim()}”.</span>}
        </div>
        {err && <span className="err">Pick a repository to connect.</span>}
      </div>
      <div className="fld">
        <span className="lb">Groups that can start tasks in it</span>
        <div className="chk">
          {realGroups.map((g) => (
            <label key={g.id}>
              <input
                type="checkbox"
                value={g.id}
                checked={groups.includes(g.id)}
                onChange={(e) => setGroups((l) => (e.target.checked ? [...l, g.id] : l.filter((x) => x !== g.id)))}
              />
              <i style={{ width: 7, height: 7, borderRadius: 2, background: g.c }} />
              {g.n}
            </label>
          ))}
        </div>
        <span className="hint">You can change this later, here or in Policies.</span>
      </div>
      <label className="radio" style={{ alignItems: 'center' }}>
        <input type="checkbox" checked={env} onChange={(e) => setEnv(e.target.checked)} />
        <span>
          <b>Set up its environment next</b>
          <small>We read the repository and suggest setup commands. You check them before any task runs.</small>
        </span>
      </label>
    </Dialog>
  )
}

function DisconnectDialog({
  name,
  onClose,
  onDone,
  onServer,
}: {
  name: string | null
  onClose: () => void
  onDone: (n: string, undo: () => void) => void
  onServer: (n: string) => void
}) {
  const S = useRepos()
  const [typed, setTyped] = useState('')
  const [shown, setShown] = useState<string | null>(null)
  if (name && shown !== name) {
    setShown(name)
    setTyped('')
  }
  if (!name && shown) setShown(null)
  const r = name ? S.repos[name] : null
  const run = r?.running.length ?? 0
  return (
    <Dialog
      open={!!name && !!r}
      title={`Disconnect ${name}?`}
      sub="Agents stop working in it. The repository and its branches on GitHub stay exactly as they are."
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'go' || !name || typed.trim() !== name) return
        if (S.live) return onServer(name)
        const undo = repoStore.disconnect(name)
        onDone(name, undo)
      }}
      actions={
        <>
          <button className="btn" value="cancel" type="submit">
            Keep it
          </button>
          <button className="btn redfill" value="go" disabled={typed.trim() !== name}>
            Disconnect
          </button>
        </>
      }
    >
      <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, color: 'var(--soft)', fontSize: 13.5 }}>
        <li>
          {run
            ? `${run} running ${run > 1 ? 'tasks stop' : 'task stops'}; ${run > 1 ? 'their branches stay' : 'its branch stays'} on GitHub.`
            : 'No tasks are running in it.'}
        </li>
        <li>Its environment and sealed secrets are deleted after 30 days. Reconnect before then to keep them.</li>
        <li>Task history and pull requests stay in the audit log.</li>
      </ul>
      <div className="fld">
        <label htmlFor="repos-dIn">
          Type{' '}
          <b className="mono" style={{ fontWeight: 500 }}>
            {name}
          </b>{' '}
          to confirm
        </label>
        <input
          className="inp mono"
          id="repos-dIn"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </div>
    </Dialog>
  )
}

const FOR: [string, string][] = [
  ['7 days', '7 days'],
  ['30 days', '30 days'],
  ['good', 'Until removed'],
]

function RequestDialog({ name, onClose, onSent }: { name: string | null; onClose: () => void; onSent: (n: string, lead: string, why: string, days: number) => void }) {
  const S = useRepos()
  const [why, setWhy] = useState('')
  const [len, setLen] = useState('30 days')
  const [shown, setShown] = useState<string | null>(null)
  if (name && shown !== name) {
    setShown(name)
    setWhy('')
  }
  if (!name && shown) setShown(null)
  const r = name ? S.repos[name] : null
  const g = r ? G[r.groups[0]!] : null
  const mine = S.live ? S.live.myGroups : VIEW[S.viewer].groups.map((x) => G[x].n)
  return (
    <Dialog
      open={!!name && !!r}
      title={`Request access to ${name}`}
      sub={
        r && (
          <>
            {mine.length ? (
              <>
                Your {mine.length > 1 ? 'groups' : 'group'}, {mine.join(' and ')}, can't start tasks in <span className="mono">{name}</span>.{' '}
              </>
            ) : (
              <>
                You can't start tasks in <span className="mono">{name}</span>.{' '}
              </>
            )}
            {r.groups.length ? `${r.groups.map((x) => G[x].n).join(' and ')} can. Their lead decides.` : 'The admins decide.'}
          </>
        )
      }
      left={g ? `Goes to ${g.lead}, ${g.n} lead` : undefined}
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'go' && name) onSent(name, g ? g.lead : 'the admins', why.trim(), len === '7 days' ? 7 : len === '30 days' ? 30 : 0)
      }}
      actions={
        <>
          <button className="btn" value="cancel" type="submit">
            Cancel
          </button>
          <button className="btn pri" value="go">
            Send request
          </button>
        </>
      }
    >
      <div className="fld">
        <label htmlFor="repos-aIn">
          What do you want to work on?{' '}
          <span className="muted" style={{ fontWeight: 400 }}>
            Optional
          </span>
        </label>
        <textarea
          className="inp"
          id="repos-aIn"
          rows={3}
          placeholder="For example: fix the checkout button on small screens"
          value={why}
          onChange={(e) => setWhy(e.target.value)}
        />
      </div>
      <div className="fld">
        <span className="lb">For how long</span>
        <div className="seg" role="group" aria-label="For how long">
          {FOR.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={len === v} onClick={() => setLen(v)}>
              {l}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
