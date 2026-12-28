// The task's Publish button: puts the app live on a connected host, with the
// project's live secrets, and says how it went. Hidden while there is no app,
// and where a push to GitHub already updates the live site.
import { Suspense, lazy, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { bare, said } from '@/app/projects/data'
import { useMenu } from '@/app/use-menu'
import { ago } from '@/lib/time'
import { HOST_NAME, cameBack, fixPrompt, hostsApi, publishQuery, type Publishing } from './data'

const HostDialog = lazy(() => import('./host-dialog'))
const DomainDialog = lazy(() => import('./domain-dialog'))

export function Publish({ id, busy, onAsk }: { id: string; busy: boolean; onAsk: (prompt: string) => void }) {
  const menu = useMenu()
  const [open, setOpen] = useState<'host' | 'domain' | null>(null)
  const { data: d, refetch } = useQuery({ ...publishQuery(id), refetchInterval: (q) => (q.state.data?.last?.state === 'building' ? 2500 : busy ? 10_000 : false) })
  // A run that ended may have made the app, or published it.
  useEffect(() => {
    if (!busy) void refetch()
  }, [busy, refetch])
  // Back from Vercel's page: go on where they left.
  const { setOpen: setMenu } = menu
  useEffect(() => {
    if (cameBack()) setMenu(true)
  }, [setMenu])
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
          onAsk={(t) => {
            menu.setOpen(false)
            onAsk(t)
          }}
          onConnect={() => {
            menu.setOpen(false)
            setOpen('host')
          }}
          onDomain={() => {
            menu.setOpen(false)
            setOpen('domain')
          }}
        />
      )}
      {open === 'domain' && (
        <Suspense fallback={null}>
          <DomainDialog project={d.project.id} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      {open === 'host' && (
        <Suspense fallback={null}>
          <HostDialog
            hosts={d.hosts}
            onClose={() => setOpen(null)}
            onDone={() => {
              setOpen(null)
              menu.setOpen(true)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

function Panel({ id, d, busy, onAsk, onConnect, onDomain }: { id: string; d: Publishing; busy: boolean; onAsk: (t: string) => void; onConnect: () => void; onDomain: () => void }) {
  const qc = useQueryClient()
  const [picked, setPicked] = useState<string | null>(null)
  const host = d.choices.find((h) => h === picked) ?? d.choices[0]
  const publish = useMutation({
    mutationFn: () => hostsApi.publish(id, host!),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['publish', id] })
      for (const key of ['project', 'project-deploys', 'projects']) void qc.invalidateQueries({ queryKey: [key] })
    },
  })
  const l = d.last
  const building = l?.state === 'building'
  const missing = d.secrets.missing
  return (
    <div className="pop" role="dialog" aria-label="Publish">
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
          <a href={d.site.url} target="_blank" rel="noreferrer">
            Visit
          </a>
        </div>
      )}
      {l?.state === 'live' && (l.hostId === 'lovecode' || l.hostId === 'vercel') && d.canPublish && (
        <div className="gh">
          <button type="button" className="btn wide" onClick={onDomain}>
            {l.url && d.site?.url && bare(l.url) !== bare(d.site.url) ? 'Domains' : 'Connect your own domain'}
          </button>
        </div>
      )}
      {!d.canPublish ? (
        !l && <p className="say">Only the person who started this task can publish it.</p>
      ) : building ? null : !host ? (
        <div className="gh">
          <p className="say">{d.needsServer ? `This app has its own server, so it needs a host that runs one, like Vercel.${d.canConnect ? '' : ' A workspace admin connects it under Integrations.'}` : d.canConnect ? 'Put this app on the web, in your own Vercel, Netlify or AWS account. You connect it once.' : 'No host is connected yet. A workspace admin connects one under Integrations.'}</p>
          {d.canConnect && (
            <button type="button" className="btn ink wide" onClick={onConnect}>
              Connect a host
            </button>
          )}
        </div>
      ) : (
        <div className="gh">
          {l?.state === 'failed' && (
            <button type="button" className="btn ink wide" disabled={busy} onClick={() => onAsk(fixPrompt(l.host, d.agentPublishes))}>
              {d.agentPublishes ? 'Let the agent fix and publish it' : 'Let the agent fix it'}
            </button>
          )}
          {d.choices.length > 1 && (
            <label>
              <span>To</span>
              <select value={host} onChange={(e) => setPicked(e.target.value)}>
                {d.choices.map((h) => (
                  <option key={h} value={h}>
                    {h === 'hook' ? 'Your host (deploy hook)' : HOST_NAME[h]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {missing.length > 0 && (
            <p className="say">
              {missing.join(', ')} {missing.length === 1 ? 'has' : 'have'} no live value yet, so that part won’t work on the site.{' '}
              <Link to="/projects/$id" params={{ id: d.project!.id }}>
                Add {missing.length === 1 ? 'it' : 'them'}
              </Link>
            </p>
          )}
          <button type="button" className={l?.state === 'failed' ? 'btn wide' : 'btn ink wide'} disabled={busy || publish.isPending} onClick={() => publish.mutate()}>
            {l?.state === 'live' ? `Publish the latest to ${HOST_NAME[host]}` : l?.state === 'failed' ? 'Publish again' : `Publish to ${HOST_NAME[host]}`}
          </button>
          {publish.error && <p className="say bad">{publish.error.message}</p>}
          <p className="say">{busy ? 'Ready as soon as the agent finishes.' : host === 'lovecode' && !l ? 'Free, on an address of its own. Anyone with the link can open it.' : host === 'hook' ? 'Your host builds what is on GitHub, so push first.' : l ? 'You can also just ask the agent to publish it.' : 'Anyone with the link can open it.'}</p>
          {d.canConnect && (
            <button type="button" className="btn wide" onClick={onConnect}>
              {d.hosts.some((h) => h.connected) ? 'Another host' : 'Use Vercel, Netlify or AWS'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
