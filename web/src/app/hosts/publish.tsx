// The task's Publish button: puts the app live on a host, with the project's
// live secrets, and says how it went. Hidden while there is no app, and where
// a push to GitHub already updates the live site.
import { Suspense, lazy, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { Gl } from '@/app/integrations/glyphs'
import { bare, projectsApi } from '@/app/projects/data'
import { MiniLine } from '@/app/projects/launch-line'
import { Need } from '@/app/projects/needs'
import { useMenu } from '@/app/use-menu'
import { ago } from '@/lib/time'
import { ConnectHost } from './connect-host'
import { FILES_ONLY, HOST_NAME, askedToOpen, backToPublish, filesPrompt, fixPrompt, hostsApi, kindOf, publishAfter, publishQuery, targetName, type HostId, type Publishing, type Target } from './data'

const DomainDialog = lazy(() => import('./domain-dialog'))

const GLYPH: Partial<Record<Target, 've' | 'ne' | 'aw'>> = { vercel: 've', netlify: 'ne', aws: 'aw' }

export function Publish({ id, busy, onAsk }: { id: string; busy: boolean; onAsk: (prompt: string) => void }) {
  const menu = useMenu()
  const [open, setOpen] = useState<HostId | 'custom' | 'domain' | null>(null)
  const [picked, setPicked] = useState<Target | null>(null)
  const { data: d, refetch } = useQuery({ ...publishQuery(id), refetchInterval: (q) => (q.state.data?.last?.state === 'building' ? 2500 : busy ? 10_000 : false) })
  // A run that ended may have made the app, or published it.
  useEffect(() => {
    if (!busy) void refetch()
  }, [busy, refetch])
  // Back from a host's page: go on where they left.
  const { setOpen: setMenu } = menu
  useEffect(() => {
    if (askedToOpen(id)) setMenu(true)
    const host = backToPublish(id)
    if (!host) return
    setPicked(host)
    setMenu(true)
  }, [id, setMenu])
  if (!d?.project || !d.app) return null
  if (d.repo && d.site && !d.used.length) return null
  const s = d.last?.state
  return (
    <div className="save" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className={s || d.repo ? 'pr calm' : 'pr'} aria-label={s === 'building' ? 'Publishing' : 'Publish'} aria-haspopup="dialog" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
        {s === 'building' ? <span className="spin" /> : s === 'failed' ? <span className="shipdot no" /> : s === 'live' ? <span className="shipdot ok" /> : <Ic.Publish />}
        <span className="lbl">{s === 'building' ? 'Publishing' : s === 'failed' ? 'Publish failed' : s === 'live' ? 'Live' : 'Publish'}</span>
      </button>
      {menu.open && (
        <Panel
          id={id}
          d={d}
          busy={busy}
          picked={picked}
          onPick={setPicked}
          onAsk={(t) => {
            menu.setOpen(false)
            onAsk(t)
          }}
          onOpen={(what) => {
            menu.setOpen(false)
            if (what !== 'domain') publishAfter(id)
            setOpen(what)
          }}
        />
      )}
      {open === 'domain' && (
        <Suspense fallback={null}>
          <DomainDialog project={d.project.id} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      {open && open !== 'domain' && (
        <ConnectHost
          host={open === 'custom' ? undefined : open}
          custom={open === 'custom'}
          hosts={d.hosts}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null)
            menu.setOpen(true)
          }}
        />
      )}
    </div>
  )
}

function Panel({ id, d, busy, picked, onPick, onAsk, onOpen }: {
  id: string
  d: Publishing
  busy: boolean
  picked: Target | null
  onPick: (t: Target) => void
  onAsk: (t: string) => void
  onOpen: (what: HostId | 'custom' | 'domain') => void
}) {
  const qc = useQueryClient()
  const [typed, setTyped] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const canLive = d.canLive ?? d.canSecrets
  const left = (d.values ?? []).filter((v) => v.left)
  const filled = left.filter((v) => values[v.name])
  const name = typed ?? d.project!.name
  // Every connected host is listed, also one that can't run this app: it says
  // so, rather than look as if it was never connected.
  const cannot = d.cannot ?? []
  const all: Target[] = [...d.choices, ...cannot]
  const more = d.hosts.filter((h) => !h.connected)
  // Back from a host's page with one more account there: the newest is theirs.
  const fresh = d.hosts.find((h) => h.id === picked)?.accounts?.at(-1)?.target
  const host = all.find((h) => h === picked) ?? all.find((h) => h === fresh) ?? all[0]
  const fits = !!host && d.choices.includes(host)
  const named = host ? (host === 'hook' ? 'your host' : targetName(host, d.customHosts)) : ''
  const first = !d.used.length && !d.repo
  const publish = useMutation({
    mutationFn: async () => {
      for (const v of filled) await projectsApi.setSecret(d.project!.id, v.name, { live: values[v.name] })
      return hostsApi.publish(id, host!, first ? name.trim() || undefined : undefined)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['publish', id] })
      for (const key of ['project', 'project-deploys', 'projects']) void qc.invalidateQueries({ queryKey: [key] })
    },
  })
  const l = d.last
  const building = l?.state === 'building'
  const account = (h: Target) => d.hosts.find((x) => x.id === kindOf(h))?.accounts?.find((a) => a.target === h)
  const about = (h: Target) => {
    if (h === 'lovecode') return 'A free address, nothing to connect'
    if (h === 'hook') return 'Builds what is on GitHub'
    return account(h)?.name ?? (h.startsWith('custom:') ? 'Your own host' : (d.hosts.find((x) => x.id === kindOf(h))?.account ?? 'Connected'))
  }
  const live = d.site?.url
  return (
    <div className="pop ship" role="dialog" aria-label="Publish">
      <MiniLine project={d.project!.id} left={left.length} live={!!d.site || l?.state === 'live'} />
      {(l || live) && (
        <div className={`shipnow ${l?.state ?? 'live'}`} role="status">
          <div className="shipline">
            {building ? <span className="spin" /> : <span className={l?.state === 'failed' ? 'shipdot no' : 'shipdot ok'} />}
            <b>{!l ? 'Live' : building ? (l.step || 'Publishing') : l.state === 'failed' ? `Not published to ${l.host}` : l.state === 'sent' ? 'Your host is building it' : `Live on ${l.host}`}</b>
            <small>{l && ago(l.at)}</small>
            {l?.log && (building || l.state === 'failed') && (
              <a href={l.log} target="_blank" rel="noreferrer">
                Log
              </a>
            )}
          </div>
          {building && <i className="shipbar" aria-hidden />}
          {l?.state === 'failed' && l.error && <p className="say bad">{l.error}</p>}
          {l?.state === 'failed' && d.canPublish && (
            <button type="button" className="btn ink wide" disabled={busy} onClick={() => onAsk(fixPrompt(l.host, d.agentPublishes))}>
              {d.agentPublishes ? 'Let the agent fix and publish it' : 'Let the agent fix it'}
            </button>
          )}
          {live && (
            <div className="shipline at">
              <a href={live} target="_blank" rel="noreferrer">
                {bare(live)}
              </a>
              {l?.state === 'failed' && <small>still up</small>}
              <CopyUrl url={live} />
              <a href={live} target="_blank" rel="noreferrer">
                Visit
              </a>
            </div>
          )}
          {l?.state === 'live' && (l.hostId === 'lovecode' || kindOf(l.hostId) === 'vercel') && d.canPublish && (
            <button type="button" className="shiplink" onClick={() => onOpen('domain')}>
              {l.url && live && bare(l.url) !== bare(live) ? 'Domains' : l.hostId === 'lovecode' ? 'Change the address or use your own domain' : 'Use your own domain'}
            </button>
          )}
        </div>
      )}
      {!d.canPublish ? (
        !l && <p className="say">Only the person who started this task can publish it.</p>
      ) : building ? (
        <p className="say">You can close this and go on. The button shows when it is live.</p>
      ) : (
        <>
          {first && (
            <label className="nm">
              <span>Name</span>
              <input value={name} maxLength={60} aria-label="The site’s name. Its web address is made from it." onChange={(e) => setTyped(e.target.value)} />
            </label>
          )}
          {all.length > 0 && (
            <>
              <div className="lab" id={`to-${id}`}>
                {l ? 'Publish the latest to' : 'Publish to'}
              </div>
              <div className="hosts" role="radiogroup" aria-labelledby={`to-${id}`}>
                {all.map((h) => {
                  const bad = !!account(h)?.attention
                  return (
                    <button type="button" key={h} role="radio" aria-checked={h === host} className="opt to" onClick={() => onPick(h)}>
                      <HostMark of={h} />
                      <span>
                        {h === 'hook' ? 'Your host’s deploy hook' : targetName(h, d.customHosts)}
                        <small>{about(h)}</small>
                      </span>
                      <em className={bad ? 'warn' : cannot.includes(h) ? '' : 'ok'}>{bad ? 'Connect again' : cannot.includes(h) ? 'Files only' : h === 'lovecode' ? 'Ready' : 'Connected'}</em>
                      <s aria-hidden />
                    </button>
                  )
                })}
              </div>
            </>
          )}
          {d.canConnect && (
            <>
              <div className="lab">{all.length ? 'Or connect another' : 'Connect a host to publish'}</div>
              <div className="tiles">
                {more.map((h) => (
                  <button type="button" key={h.id} className="tile" onClick={() => onOpen(h.id)}>
                    <HostMark of={h.id} />
                    {h.name}
                    <small>{d.needsServer && FILES_ONLY.includes(h.id) ? 'Files only' : 'Connect'}</small>
                  </button>
                ))}
                <button type="button" className="tile" title="Any host or server with a deploy address: Railway, Render, Coolify, your own" onClick={() => onOpen('custom')}>
                  <HostMark of="hook" />
                  Your own
                  <small>Any host</small>
                </button>
              </div>
            </>
          )}
          {!all.length && !d.canConnect && <p className="say">No host is connected yet. A workspace admin connects one under Integrations.</p>}
          {host && !fits && (
            <div className="gh end">
              <p className="say">
                {named} is connected, but it only serves files and this app has its own server. {d.choices.length || d.hosts.some((h) => h.id === 'vercel' && !h.connected) ? 'Vercel or a host of your own can run it. Or the agent can see whether the app works without its server.' : 'The agent can see whether the app works without its server.'}
              </p>
              <button type="button" className="btn ink wide" disabled={busy} onClick={() => onAsk(filesPrompt(named, d.agentPublishes))}>
                Ask the agent to fit it to {named}
              </button>
            </div>
          )}
          {host && fits && (
            <div className="gh end">
              {left.length > 0 && (
                <>
                  <p className="say">{canLive ? `The app reads ${left.length === 1 ? 'this' : 'these'}. Without ${left.length === 1 ? 'it' : 'them'}, that part won’t work on the site.` : `${left.map((v) => v.name).join(', ')} ${left.length === 1 ? 'has' : 'have'} no live value yet. A workspace admin can add ${left.length === 1 ? 'it' : 'them'}.`}</p>
                  {canLive && (
                    <div className="lneeds">
                      {left.map((v) => (
                        <Need key={v.name} project={d.project!.id} v={v} canShare={!!d.canShare} typed={values[v.name] ?? ''} onType={(x) => setValues((o) => ({ ...o, [v.name]: x }))} onChanged={() => void qc.invalidateQueries({ queryKey: ['publish', id] })} />
                      ))}
                    </div>
                  )}
                </>
              )}
              {account(host)?.attention ? (
                <>
                  <p className="say bad">{account(host)!.attention}</p>
                  {d.canConnect ? (
                    <button type="button" className="btn ink wide" onClick={() => onOpen(kindOf(host) as HostId)}>
                      Connect {HOST_NAME[kindOf(host) as HostId]} again
                    </button>
                  ) : (
                    <p className="say">A workspace admin can connect it again.</p>
                  )}
                </>
              ) : (
                <button type="button" className={l?.state === 'failed' || filled.length < left.length ? 'btn wide' : 'btn ink wide'} disabled={busy || publish.isPending || (first && !name.trim())} onClick={() => publish.mutate()}>
                  {publish.isPending ? 'Starting…' : filled.length < left.length ? `Publish without ${left.length - filled.length === 1 ? left.find((v) => !values[v.name])!.name : `${left.length - filled.length} of them`}` : `${filled.length ? 'Save and publish' : l?.state === 'failed' ? 'Try again' : l ? 'Publish the latest' : 'Publish'} ${l?.state === 'failed' ? 'on' : 'to'} ${named}`}
                </button>
              )}
              {publish.error && <p className="say bad">{publish.error.message}</p>}
              <p className="say">{busy ? 'Ready as soon as the agent finishes.' : l ? 'You can also just ask the agent to publish it.' : 'Anyone with the link can open it.'}</p>
            </div>
          )}
          {d.canConnect && (
            <div className="foot">
              <Link to="/integrations" search={{ open: 'hosting' }}>Manage hosts and accounts</Link>
            </div>
          )}
        </>
      )}
    </div>
  )
}

const HostMark = ({ of }: { of: Target }) => {
  const g = GLYPH[kindOf(of) as Target]
  return g ? <Gl id={g} /> : of === 'lovecode' ? <span className="gl"><Ic.Globe /></span> : <Gl id="wh" />
}

function CopyUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="iconbtn"
      aria-label={copied ? 'Copied' : 'Copy the address'}
      title={copied ? 'Copied' : 'Copy the address'}
      onClick={() =>
        void navigator.clipboard.writeText(url).then(
          () => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          },
          () => setCopied(false),
        )
      }
    >
      {copied ? <Ic.Check /> : <Ic.Copy />}
    </button>
  )
}
