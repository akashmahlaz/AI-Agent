import '@/app/ui-kit/kit.css'
import { SetupFrame, SetupTop } from '@/app/setup-nav/setup-nav'
import './integrations.css'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaces } from '@/app/org/workspace'
import { groupsQuery } from '@/app/org/api'
import { githubReposQuery, providersQuery } from '@/lib/queries'
import { EmbeddedSection } from '@/app/settings/embed'
import { GitHubSection } from '@/app/settings/sections/github'
import { Providers } from '@/app/settings/sections/providers'
import { HOST_NAME, cameBackHost, hostsQuery, type CustomHost, type HostId } from '@/app/hosts/data'
import { ConnectHost } from '@/app/hosts/connect-host'
import { listen } from '@/lib/live'
import { getUser } from '@/lib/api'
import { connectGitHub } from '@/lib/github'
import { blankList, gateQuery, intApi, intsQuery, toGate, toList, type GateRow } from './live'
import { NAME } from '@/lib/brand'
import { WORKSPACE } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { useToast } from '@/app/ui-kit/toast'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { CATS, FILTS, INT, matches, perm, type Cat, type FilterId, type Integration } from './integrations.data'
import { Gl } from './glyphs'
import { Gate } from './gate'
import { Sheet } from './sheet'
import { ConnectDialog, DisconnectDialog, RequestDialog } from './dialogs'

// /integrations, called Connections: everything a workspace is connected to in
// one place: AI models, code, hosts and tools. ?open=models and ?open=github open
// those two here in full; the tools go through one gate.
// The live gate, the directory, the manage sheet and the connect flows.
// Live from the server (live.ts) once it answers; the design's sample until then.

const VIEW_NAME = { models: 'Model providers', github: 'GitHub' } as const
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))

function Card({ x, flash, onAct }: { x: Integration; flash: boolean; onAct: (k: 'manage' | 'connect' | 'soon') => void }) {
  const line =
    x.st === 'on' ? (
        <>
            <i />
            {x.idp ? 'Single sign-on and SCIM' : 'Connected'}
        </>
    ) : x.st === 'attn' ? (
      <>
        <i />
        Needs attention
      </>
    ) : x.st === 'soon' ? (
      'Coming soon'
    ) : (
      <>
        <i />
        Not connected
      </>
    )
  const btn =
    x.st === 'soon' ? (
      <button type="button" className="btn sm" disabled={x.notify} onClick={() => onAct('soon')}>
        {x.notify ? "We'll email you" : 'Tell me when'}
      </button>
    ) : x.idp ? (
      <Link className="btn sm" to={route('/admin/sso')}>
        {x.st === 'on' ? 'Manage in single sign-on' : 'Set up'}
      </Link>
    ) : x.st === 'on' ? (
      <button type="button" className="btn sm" onClick={() => onAct('manage')}>
        Manage
      </button>
    ) : x.st === 'attn' ? (
      <button type="button" className="btn sm pri" onClick={() => onAct('manage')}>
        Fix it
      </button>
    ) : (
      <button type="button" className="btn sm" onClick={() => onAct('connect')}>
        Connect
      </button>
    )
  const tag =
    x.st === 'on' && x.scope?.list.length ? (
      <span className="tag">
        {x.scope.list.length} {x.scope.lab.toLowerCase()}
      </span>
    ) : x.idp && x.st === 'on' ? (
      <span className="tag">48 members synced</span>
    ) : null
  return (
    <article className={cx('it', x.st, flash && 'flash')}>
      <div className="ih">
        <Gl id={x.gl} />
        <div>
          <b>{x.n}</b>
          <small>{line}</small>
        </div>
      </div>
      <p>{x.what}</p>
      <div className="if">
        {tag}
        <span className="sp" />
        {btn}
      </div>
    </article>
  )
}

/** A host of their own, started by its deploy address. */
function OwnHost({ h, canEdit, onEdit }: { h: CustomHost; canEdit: boolean; onEdit: () => void }) {
  return (
    <article className="it on">
      <div className="ih">
        <Gl id="wh" />
        <div>
          <b>{h.name}</b>
          <small>
            <i />
            Connected
          </small>
        </div>
      </div>
      <p>{h.liveUrl ? `Starts a deploy there. Live at ${h.liveUrl.replace(/^https?:\/\//, '')}.` : 'Starts a deploy there with the address you gave.'}</p>
      <div className="if">
        <span className="sp" />
        {canEdit && (
          <button type="button" className="btn sm" onClick={onEdit}>
            Manage
          </button>
        )}
      </div>
    </article>
  )
}

/** The person's own model keys, or the way to the company's. */
function ModelsCard({ title, line, on, text, link }: { title: string; line: string; on: boolean; text: string; link: ReactNode }) {
  return (
    <article className={cx('it', on ? 'on' : 'off')}>
      <div className="ih">
        <span className="gl ai">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden>
            <path d="M8 1.8l1.6 4.6 4.6 1.6-4.6 1.6L8 14.2l-1.6-4.6L1.8 8l4.6-1.6z" />
          </svg>
        </span>
        <div>
          <b>{title}</b>
          <small>
            <i />
            {line}
          </small>
        </div>
      </div>
      <p>{text}</p>
      <div className="if">
        <span className="sp" />
        {link}
      </div>
    </article>
  )
}

export type ConnectionsView = 'models' | 'github'

export function IntegrationsPage({ view }: { view?: ConnectionsView }) {
  const [list, setList] = useState<Integration[]>(() => (import.meta.env.DEV ? structuredClone(INT) : blankList()))
  const [filt, setFilt] = useState<FilterId>('all')
  const [query, setQuery] = useState('')
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null)
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [disId, setDisId] = useState<string | null>(null)
  const [conId, setConId] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [req, setReq] = useState<{ open: boolean; name: string }>({ open: false, name: '' })
  const [toastNode, toast] = useToast()

  // The workspace's real tools, the gate's log, and new requests live.
  const qc = useQueryClient()
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const lead = wsNow?.kind === 'team' && (wsNow.role === 'owner' || wsNow.role === 'admin')
  const keys = useQuery(providersQuery).data?.profiles.length ?? 0
  const navigate = useNavigate()
  const iq = useQuery({ ...intsQuery(ws), enabled: !!ws })
  const lq = useQuery({ ...gateQuery(ws), enabled: !!ws })
  const hq = useQuery({ ...hostsQuery(ws), enabled: !!ws })
  const [hostId, setHostId] = useState<HostId | null>(null)
  const [own, setOwn] = useState<{ existing?: CustomHost } | null>(null)
  // Back from Vercel or Netlify OAuth.
  const [backHost, setBackHost] = useState<'vercel' | 'netlify' | null>(null)
  useEffect(() => {
    const h = cameBackHost()
    if (h) setBackHost(h)
  }, [])
  const backConnected = backHost ? hq.data?.hosts.find((h) => h.id === backHost)?.connected : undefined
  useEffect(() => {
    if (!backHost || backConnected === undefined) return
    const label = HOST_NAME[backHost]
    setBackHost(null)
    toast(backConnected ? `${label} is connected` : `${label} was not connected. Try once more.`)
  }, [backHost, backConnected, toast])
  const gq = useQuery({ ...groupsQuery(ws), enabled: !!ws && wsNow?.kind === 'team' })
  const rq = useQuery({ ...githubReposQuery, enabled: !!ws && wsNow?.kind === 'personal' })
  const live = !!iq.data
  const repos = useMemo(() => (wsNow?.kind === 'team' ? (gq.data?.repos ?? []) : (rq.data?.repos ?? []).map((r) => r.full_name)), [wsNow?.kind, gq.data, rq.data])
  useEffect(() => {
    if (iq.data) setList(toList(iq.data, repos))
  }, [iq.data, repos])
  // The hosts have their own list and their own dialog.
  useEffect(() => {
    if (!hq.data) return
    setList((l) =>
      l.map((x) => {
        const h = hq.data.hosts.find((h) => h.id === x.host)
        return h ? { ...x, st: h.attention ? 'attn' : h.connected ? 'on' : 'off' } : x
      }),
    )
  }, [hq.data, iq.data, repos])
  const gate = useMemo(() => (lq.data?.length ? toGate(lq.data) : undefined), [lq.data])
  useEffect(() => {
    if (!ws) return
    return listen(ws, (e) => {
      if (e.type !== 'gate.request' || !e.data) return
      qc.setQueryData<GateRow[]>(['gate-log', ws], (l) => [e.data as unknown as GateRow, ...(l ?? [])].slice(0, 20))
    })
  }, [ws, qc])
  const me = getUser()
  const myName = me?.display_name || me?.name || 'you'
  const refetch = () => void qc.invalidateQueries({ queryKey: ['integrations', ws] })

  const get = (id: string | null) => (id ? (list.find((x) => x.id === id) ?? null) : null)
  const patch = (id: string, p: Partial<Integration>) => setList((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const doFlash = (id: string) => setFlash((f) => ({ id, n: (f?.n ?? 0) + 1 }))

  const q = query.trim().toLowerCase()
  const shown = list.filter((x) => matches(x, filt) && (!q || `${x.n} ${x.what} ${CATS[x.cat]}`.toLowerCase().includes(q)))
  const customs = (hq.data?.customHosts ?? []).filter((h) => !q || `${h.name} ${h.provider}`.toLowerCase().includes(q))
  const connected = list.filter((x) => x.st === 'on' || x.st === 'attn').length + (hq.data?.customHosts?.length ?? 0)
  const groups: Cat[] = filt === 'all' || filt === 'connected' ? (Object.keys(CATS) as Cat[]).filter((c) => shown.some((x) => x.cat === c) || (c === 'host' && customs.length > 0)) : [filt]

  const act = (x: Integration, k: 'manage' | 'connect' | 'soon') => {
    if (x.host) return hq.data?.canEdit ? setHostId(x.host) : toast('A workspace admin connects the hosts.')
    // GitHub has a page of its own: repositories, branches and pull requests.
    if (k === 'manage' && x.id === 'github') return void navigate({ to: '/integrations', search: { open: 'github' } })
    if (k === 'manage') setSheetId(x.id)
    if (k === 'connect') setConId(x.id)
    if (k === 'soon') {
      patch(x.id, { notify: true })
      if (live) void intApi.notify(x.id)
      toast(`We'll email you when ${x.n} is ready.`)
    }
  }

  const connect = (x: Integration, hookUrl?: string) => {
    if (x.hook && hookUrl) patch(x.id, { st: 'on', idp: false, what: `Sends task events to ${hookUrl.replace(/^https:\/\//, '')}.` })
    else
      patch(x.id, {
        st: 'on',
        by: `Connected by ${myName} just now`,
        perms: x.perms || x.yes!.map((y, i) => perm(i ? 'out' : 'in', y, i ? 'You can turn this off' : 'Needed for this integration', true, i ? null : 'Always on')),
        never: x.never || x.no,
        scope: x.scope || {
          lab: x.site ? 'Services' : 'Channels',
          list: [],
          more: x.site ? ['checkout-api', 'search', 'payments-gateway'] : ['Kirana · Engineering', 'Kirana · Mobile'],
        },
        stats: [0, 0, 0],
        deps: [],
      })
    doFlash(x.id)
  }

  const sheetX = get(sheetId)

  return (
    <SetupFrame
      page="integrations"
      top={
        <SetupTop title="Connections" sub={`${wsNow?.name ?? (import.meta.env.DEV ? WORKSPACE.name : '')} · ${view ? VIEW_NAME[view] : `${connected} connected`}`}>
          <button type="button" className="btn" onClick={() => setReq({ open: true, name: '' })}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
            </svg>
            <span className="lbl">Ask for a tool</span>
          </button>
        </SetupTop>
      }
    >
      {view ? (
        <>
          <div className="cback">
            <Link to="/integrations" className="btn sm ghost">
              ← All connections
            </Link>
            {view === 'github' && get('github')?.perms && (
              <button type="button" className="btn sm" onClick={() => setSheetId('github')}>
                What agents may do there
              </button>
            )}
          </div>
          <EmbeddedSection>{view === 'models' ? <Providers /> : <GitHubSection />}</EmbeddedSection>
        </>
      ) : (
      <>
      <div className="shead">
        <h1>Connections</h1>
        <p>
          Connect an account once and every project can use it. Then press Publish in a task, or just tell the agent “put it live on Vercel”, and it does the rest.
        </p>
      </div>

      <div className="tools">
        <div className="seg" role="group" aria-label="Show">
          {FILTS.map(([k, t]) => (
            <button key={k} type="button" aria-pressed={filt === k} onClick={() => setFilt(k)}>
              {t} <span className="n">{list.filter((x) => matches(x, k)).length}</span>
            </button>
          ))}
        </div>
        <div className="find">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <input className="inp" placeholder="Search connections" aria-label="Search connections" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      <div className="content" style={{ gap: 26 }}>
        {filt === 'all' && (!q || 'ai models model providers keys anthropic openai gemini'.includes(q)) && (
          <section className="cat">
            <h2>AI models</h2>
            <div className="grid">
              <ModelsCard
                title={wsNow?.kind === 'team' ? 'Your model keys' : 'Model providers'}
                on={keys > 0}
                line={keys ? `${keys} connected` : 'Not connected'}
                text="Bring your own key for Anthropic, OpenAI, Google and others, and choose which model does what."
                link={
                  <Link className="btn sm" to="/integrations" search={{ open: 'models' }}>
                    {keys ? 'Manage' : 'Connect'}
                  </Link>
                }
              />
              {lead && (
                <ModelsCard
                  title="Company model keys"
                  on={false}
                  line="For everyone in the workspace"
                  text="Sealed keys the whole team uses without seeing them, with budgets and a fallback when one fails."
                  link={
                    <Link className="btn sm" to="/admin/providers">
                      Open
                    </Link>
                  }
                />
              )}
            </div>
          </section>
        )}
        {!groups.length || (filt !== 'host' && !shown.length && !customs.length) ? (
          <div className="card">
            <div className="emptybox">
              <b>Nothing called “{q}” yet</b>
              <p>Tell us what the agents should do there, and we'll let you know when it's ready.</p>
              <div className="btns">
                <button type="button" className="btn pri" onClick={() => setReq({ open: true, name: q })}>
                  Ask for {q || 'a tool'}
                </button>
                <button type="button" className="btn" onClick={() => setQuery('')}>
                  Clear search
                </button>
              </div>
            </div>
          </div>
        ) : (
          groups.map((c) => (
            <section key={c} className="cat">
              <h2>{CATS[c]}</h2>
              {c === 'host' && <p className="why">Our own free address needs no account. Connect these to publish to your own.</p>}
              <div className="grid">
                {shown
                  .filter((x) => x.cat === c)
                  .map((x) => (
                    <Card
                      key={flash?.id === x.id ? `${x.id}${flash.n}` : x.id}
                      x={x}
                      flash={flash?.id === x.id}
                      onAct={(k) => act(x, k)}
                    />
                  ))}
                {c === 'host' && customs.map((h) => <OwnHost key={h.id} h={h} canEdit={!!hq.data?.canEdit} onEdit={() => setOwn({ existing: h })} />)}
                {c === 'host' && filt !== 'connected' && (
                  <article className="it off">
                    <div className="ih">
                      <Gl id="wh" />
                      <div>
                        <b>Any other host</b>
                        <small>
                          <i />
                          Render, Railway, Coolify, your server
                        </small>
                      </div>
                    </div>
                    <p>Add the address your host gives to start a deploy, and publish there the same way.</p>
                    <div className="if">
                      <span className="sp" />
                      <button type="button" className="btn sm" onClick={() => (hq.data?.canEdit ? setOwn({}) : toast('A workspace admin adds hosts.'))}>
                        Add a host
                      </button>
                    </div>
                  </article>
                )}
              </div>
            </section>
          ))
        )}

        {filt === 'all' && !q && (
          <section className="cat">
            <h2>How the agents reach them</h2>
            <p className="why">
              Agents never hold your keys and their sandbox stays offline. They ask, and {NAME} acts for them, only within the permissions you set here. Every request is in the audit log.
            </p>
            <Gate script={gate?.script} seed={gate?.seed} on={live ? new Set(list.filter((x) => x.st === 'on' || x.st === 'attn').map((x) => x.id)) : undefined} />
          </section>
        )}
      </div>

      </>
      )}

      {(hostId || own) && (
        <ConnectHost
          host={hostId ?? undefined}
          custom={!!own}
          existing={own?.existing}
          hosts={hq.data?.hosts ?? []}
          onClose={() => {
            setHostId(null)
            setOwn(null)
          }}
          onDone={(m) => {
            if (hostId) doFlash(hostId)
            setHostId(null)
            setOwn(null)
            toast(m)
          }}
        />
      )}
      <Sheet
        x={sheetX}
        onClose={() => setSheetId(null)}
        onSave={(perms, scope) => {
          if (!sheetX) return
          patch(sheetX.id, { perms: sheetX.perms!.map((p, i) => ({ ...p, on: perms[i]! })), scope: { ...sheetX.scope!, list: [...scope] } })
          doFlash(sheetX.id)
          if (live && sheetX.id in { github: 1, slack: 1, linear: 1, jira: 1 }) {
            const full = sheetX.id === 'github' ? scope.map((s) => repos.find((r) => r.split('/')[1] === s) ?? s) : [...scope]
            void intApi.save(sheetX.id, perms, full).then(
              () => (toast(`Saved. ${sheetX.n} follows these permissions from the next request.`), refetch()),
              (e: unknown) => (toast(e instanceof Error ? e.message : 'Couldn’t save that'), refetch()),
            )
          } else toast(`Saved. ${sheetX.n} follows these permissions from the next request.`)
        }}
        onDisconnect={() => setDisId(sheetId)}
        onReconnect={async () => {
          if (!sheetX) return
          if (live && sheetX.id in { slack: 1, linear: 1, jira: 1 }) {
            try {
              location.assign((await intApi.oauth(sheetX.id)).url)
            } catch (e) {
              toast(e instanceof Error ? e.message : 'Couldn’t reconnect')
            }
            return
          }
          if (live && sheetX.id === 'github') return void connectGitHub()
          await wait(1400)
          patch(sheetX.id, { st: 'on', by: `Reconnected by ${myName} just now` })
          doFlash(sheetX.id)
          toast('Jira is back. The 2 waiting events are running now.')
        }}
      />
      <DisconnectDialog
        x={get(disId)}
        onClose={() => setDisId(null)}
        onGo={() => {
          const x = get(disId)
          if (!x) return
          patch(x.id, { st: 'off' })
          if (live && x.id in { github: 1, slack: 1, linear: 1, jira: 1, webhooks: 1 }) void intApi.disconnect(x.id).then(refetch, (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t disconnect'))
          setSheetId(null)
          doFlash(x.id)
          toast(`${x.n} is disconnected.`)
        }}
      />
      <ConnectDialog
        x={get(conId)}
        failFirst={!tried}
        onClose={() => setConId(null)}
        onConnected={connect}
        onFailed={() => setTried(true)}
        onChoose={(x) => setSheetId(x.id)}
        onToast={toast}
        doConnect={
          live
            ? async (x, hook) => {
                if (hook) {
                  const r = await intApi.webhook(hook.url, hook.events)
                  refetch()
                  return { status: r.status }
                }
                if (x.id === 'github') return void connectGitHub()
                if (x.id in { slack: 1, linear: 1, jira: 1 }) {
                  location.assign((await intApi.oauth(x.id)).url)
                  return
                }
                throw new Error(`${x.n} isn't available to connect yet.`)
              }
            : undefined
        }
      />
      <RequestDialog open={req.open} name={req.name} onClose={() => setReq((r) => ({ ...r, open: false }))} onSend={live ? intApi.request : undefined} />
      {toastNode}
    </SetupFrame>
  )
}
