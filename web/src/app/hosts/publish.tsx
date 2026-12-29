// The task's Publish button: puts the app live on a host, with the project's
// live secrets, and says how it went. Hidden while there is no app, and where
// a push to GitHub already updates the live site.
import { Suspense, lazy, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { Gl } from '@/app/integrations/glyphs'
import { bare, projectsApi, said } from '@/app/projects/data'
import { MiniLine } from '@/app/projects/launch-line'
import { Need } from '@/app/projects/needs'
import { useMenu } from '@/app/use-menu'
import { ago } from '@/lib/time'
import { ConnectHost } from './connect-host'
import { HOST_NAME, askedToOpen, backToPublish, fixPrompt, hostsApi, publishAfter, publishQuery, targetName, type HostId, type Publishing, type Target } from './data'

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
  // Every host is listed; one that isn't connected yet is connected from here.
  const more = d.canConnect ? d.hosts.filter((h) => !h.connected && !d.choices.includes(h.id) && (!d.needsServer || h.id === 'vercel')).map((h) => h.id) : []
  const all: Target[] = [...d.choices, ...more]
  const host = all.find((h) => h === picked) ?? all[0]
  const connected = !!host && d.choices.includes(host)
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
  const about = (h: Target) => {
    if (h === 'lovecode') return 'Free address, nothing to connect'
    if (h === 'hook') return 'Builds what is on GitHub'
    const it = d.hosts.find((x) => x.id === h)
    if (it?.attention) return 'Needs to be connected again'
    return it ? (it.connected ? (it.account ?? 'Connected') : 'Not connected yet') : 'Your own host'
  }
  return (
    <div className="pop" role="dialog" aria-label="Publish">
      <MiniLine project={d.project!.id} left={left.length} live={!!d.site || l?.state === 'live'} />
      {l && (
        <div className="shipline">
          {building ? <span className="spin" /> : <span className={l.state === 'failed' ? 'shipdot no' : 'shipdot ok'} />}
          <span>{building ? l.step || 'Publishing' : l.state === 'failed' ? `${l.host} deploy failed` : l.state === 'sent' ? `Your host was told to build it, ${said(ago(l.at))}` : `Live on ${l.host}, ${said(ago(l.at))}`}</span>
          {l.log && (building || l.state === 'failed') && (
            <a href={l.log} target="_blank" rel="noreferrer">
              Log
            </a>
          )}
        </div>
      )}
      {l?.state === 'failed' && l.error && <p className="say bad">{l.error}</p>}
      {d.site?.url && (
        <div className="shipline">
          <Ic.Globe />
          <span>{bare(d.site.url)}</span>
          <CopyUrl url={d.site.url} />
          <a href={d.site.url} target="_blank" rel="noreferrer">
            Visit
          </a>
        </div>
      )}
      {l?.state === 'live' && (l.hostId === 'lovecode' || l.hostId === 'vercel') && d.canPublish && (
        <button type="button" className="opt" onClick={() => onOpen('domain')}>
          <Ic.Link />
          <span>{l.url && d.site?.url && bare(l.url) !== bare(d.site.url) ? 'Domains' : l.hostId === 'lovecode' ? 'Address and own domain' : 'Use your own domain'}</span>
        </button>
      )}
      {l && !building && d.canPublish && <hr />}
      {!d.canPublish ? (
        !l && <p className="say">Only the person who started this task can publish it.</p>
      ) : building ? null : !host ? (
        <p className="say">{d.needsServer ? 'This app has its own server, so it needs a host that runs one, like Vercel.' : 'No host is connected yet.'} A workspace admin connects it under Integrations.</p>
      ) : (
        <>
          {l?.state === 'failed' && (
            <div className="gh">
              <button type="button" className="btn ink wide" disabled={busy} onClick={() => onAsk(fixPrompt(l.host, d.agentPublishes))}>
                {d.agentPublishes ? 'Let the agent fix and publish it' : 'Let the agent fix it'}
              </button>
            </div>
          )}
          {first && (
            <div className="gh">
              <label className="nm">
                <span>Name</span>
                <input value={name} maxLength={60} aria-label="The site’s name" onChange={(e) => setTyped(e.target.value)} />
              </label>
              <p className="say">Its web address is made from this.</p>
            </div>
          )}
          <div className="lab" id={`to-${id}`}>
            {l ? 'Publish the latest to' : 'Publish to'}
          </div>
          <div role="radiogroup" aria-labelledby={`to-${id}`}>
            {all.map((h) => (
              <button type="button" key={h} role="radio" aria-checked={h === host} className={h === host ? 'opt to on' : 'opt to'} onClick={() => onPick(h)}>
                {GLYPH[h] ? <Gl id={GLYPH[h]} /> : h === 'lovecode' ? <span className="gl"><Ic.Globe /></span> : <Gl id="wh" />}
                <span>
                  {h === 'hook' ? 'Your host’s deploy hook' : targetName(h, d.customHosts)}
                  <small>{about(h)}</small>
                </span>
                {h === host && <Ic.Check className="ck" />}
              </button>
            ))}
          </div>
          <div className="gh end">
            {connected && left.length > 0 && (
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
            {connected ? (
              <button type="button" className={l?.state === 'failed' || filled.length < left.length ? 'btn wide' : 'btn ink wide'} disabled={busy || publish.isPending || (first && !name.trim())} onClick={() => publish.mutate()}>
                {publish.isPending ? 'Starting…' : filled.length < left.length ? `Publish without ${left.length - filled.length === 1 ? left.find((v) => !values[v.name])!.name : `${left.length - filled.length} of them`}` : filled.length ? 'Save and publish' : l?.state === 'failed' ? 'Publish again' : 'Publish'}
              </button>
            ) : (
              <button type="button" className="btn ink wide" onClick={() => onOpen(host as HostId)}>
                Connect {HOST_NAME[host as HostId]}
              </button>
            )}
            {publish.error && <p className="say bad">{publish.error.message}</p>}
            <p className="say">{busy ? 'Ready as soon as the agent finishes.' : !connected ? 'Once, for all your projects. Then you publish from here, or ask the agent to.' : l ? 'You can also just ask the agent to publish it.' : 'Anyone with the link can open it.'}</p>
          </div>
          {d.canConnect && (
            <div className="foot">
              <button type="button" onClick={() => onOpen('custom')}>
                Add another host
              </button>
              <Link to="/integrations" search={{ open: 'hosting' }}>Manage hosts</Link>
            </div>
          )}
        </>
      )}
    </div>
  )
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
