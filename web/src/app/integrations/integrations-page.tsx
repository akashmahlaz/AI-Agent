import '@/app/ui-kit/kit.css'
import { SetupFrame, SetupTop } from '@/app/setup-nav/setup-nav'
import './integrations.css'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaces } from '@/app/org/workspace'
import { groupsQuery } from '@/app/org/api'
import { githubReposQuery } from '@/lib/queries'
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

// /integrations: what the workspace is connected to, each kind on its own
// page of Settings: AI models (?open=models), Code (?open=github), Hosting
// (?open=hosting) and the tools, which go through one gate.
// The live gate, the directory, the manage sheet and the connect flows.
// Live from the server (live.ts) once it answers; the design's sample until then.

const VIEW_NAME = { models: 'AI models', github: 'Code', hosting: 'Hosting', tools: 'Tools' } as const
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

export type ConnectionsView = 'models' | 'github' | 'hosting'

export function IntegrationsPage({ view: asked }: { view?: ConnectionsView }) {
  const view = asked ?? 'tools'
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
    if (!h) return
    setBackHost(h)
    void navigate({ to: '/integrations', search: { open: 'hosting' }, replace: true })
  }, [navigate])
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
  // Hosts and code have their own pages.
  const tools = list.filter((x) => x.cat !== 'host' && x.cat !== 'code')
  const hosts = list.filter((x) => x.cat === 'host')
  const shown = tools.filter((x) => matches(x, filt) && (!q || `${x.n} ${x.what} ${CATS[x.cat]}`.toLowerCase().includes(q)))
  const customs = hq.data?.customHosts ?? []
  const on = (l: Integration[]) => l.filter((x) => x.st === 'on' || x.st === 'attn').length
  const connected = on(view === 'hosting' ? hosts : tools) + (view === 'hosting' ? customs.length : 0)
  const groups: Cat[] = filt === 'all' || filt === 'connected' ? (Object.keys(CATS) as Cat[]).filter((c) => shown.some((x) => x.cat === c)) : [filt]
  const cards = (l: Integration[]) =>
    l.map((x) => <Card key={flash?.id === x.id ? `${x.id}${flash.n}` : x.id} x={x} flash={flash?.id === x.id} onAct={(k) => act(x, k)} />)

  const act = (x: Integration, k: 'manage' | 'connect' | 'soon') => {
    if (x.host) return hq.data?.canEdit ? setHostId(x.host) : toast('A workspace admin connects the hosts.')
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
        <SetupTop title="Settings" sub={`${wsNow?.name ?? (import.meta.env.DEV ? WORKSPACE.name : '')} · ${VIEW_NAME[view]}${view === 'hosting' || view === 'tools' ? ` · ${connected} connected` : ''}`}>
          <button type="button" className="btn" onClick={() => setReq({ open: true, name: '' })}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
            </svg>
            <span className="lbl">Ask for a tool</span>
          </button>
        </SetupTop>
      }
    >
      {view === 'models' && (
        <EmbeddedSection>
          <Providers />
        </EmbeddedSection>
      )}

      {view === 'github' && (
        <>
          <EmbeddedSection>
            <GitHubSection />
          </EmbeddedSection>
          {get('github')?.perms && (
            <div className="card">
              <div className="row">
                <div className="rl">
                  <b>What agents may do on GitHub</b>
                  <small>Turn off anything you would rather do yourself. It holds from the next request.</small>
                </div>
                <div className="rc">
                  <button type="button" className="btn sm" onClick={() => setSheetId('github')}>
                    Change
                  </button>
                </div>
              </div>
            </div>
          )}
          <div className="grid">{cards(list.filter((x) => x.cat === 'code' && x.id !== 'github'))}</div>
        </>
      )}

      {view === 'hosting' && (
        <>
          <div className="shead">
            <h1>Hosting</h1>
            <p>Where your apps go live. Connect an account once and every project can use it. Each project picks its own host on its page, or when you press Publish.</p>
          </div>
          <div className="grid">
            <article className="it on">
              <div className="ih">
                <Gl id="wh" />
                <div>
                  <b>{HOST_NAME.lovecode} hosting</b>
                  <small>
                    <i />
                    Ready, no account needed
                  </small>
                </div>
              </div>
              <p>A free address for any site, with your own domain when you have one.</p>
            </article>
            {cards(hosts)}
            {customs.map((h) => (
              <OwnHost key={h.id} h={h} canEdit={!!hq.data?.canEdit} onEdit={() => setOwn({ existing: h })} />
            ))}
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
          </div>
        </>
      )}

      {view === 'tools' && (
        <>
          <div className="shead">
            <h1>Tools</h1>
            <p>The chat, issue and monitoring tools your agents may use. Connect one here and it works in every task and automation.</p>
          </div>

          <div className="tools">
            <div className="seg" role="group" aria-label="Show">
              {FILTS.map(([k, t]) => (
                <button key={k} type="button" aria-pressed={filt === k} onClick={() => setFilt(k)}>
                  {t} <span className="n">{tools.filter((x) => matches(x, k)).length}</span>
                </button>
              ))}
            </div>
            <div className="find">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.5 10.5L14 14" />
              </svg>
              <input className="inp" placeholder="Search tools" aria-label="Search tools" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>

          <div className="content" style={{ gap: 26 }}>
            {!shown.length ? (
              <div className="card">
                <div className="emptybox">
                  <b>{q ? `Nothing called “${q}” yet` : 'No tool is connected yet'}</b>
                  <p>{q ? "Tell us what the agents should do there, and we'll let you know when it's ready." : 'Pick one from All to connect it.'}</p>
                  <div className="btns">
                    {q && (
                      <button type="button" className="btn pri" onClick={() => setReq({ open: true, name: q })}>
                        Ask for {q}
                      </button>
                    )}
                    <button type="button" className="btn" onClick={() => (setQuery(''), setFilt('all'))}>
                      Show all tools
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              groups.map((c) => (
                <section key={c} className="cat">
                  <h2>{CATS[c]}</h2>
                  <div className="grid">{cards(shown.filter((x) => x.cat === c))}</div>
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
