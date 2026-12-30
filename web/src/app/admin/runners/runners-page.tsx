import '@/app/ui-kit/kit.css'
import './runners.css'
// The admin console's "Runners and data region" page (design: runners.html):
// what crosses the company's wall for one traced task (the special moment),
// the data region, the company's runner pools, where each repository runs,
// and what stays inside. Four preview states: Filled, Loading, No runners
// yet and Runner offline. Sample data for now; nothing is sent anywhere.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { Dialog } from '@/app/ui-kit/dialog'
import { reducedMotion } from '@/app/ui-kit/cx'
import { WORKSPACE, type Repo } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { NAME } from '@/lib/brand'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { POOL_ID, applyLive, applySample, runnersApi, useLiveRunners } from './runners.api'
import { AdminTop, useAdminScroller } from '../shell'
import { ConnectDialog, type Connected } from './connect-dialog'
import { PlacementList } from './placement'
import { Pools } from './pools'
import { Regions } from './regions'
import { CLOUD, SEED_PLACE, offlinePools, regionOf, seedPools, type Placement, type Pool, type RegionId } from './runners.data'
import { Stays } from './stays'
import { Wall } from './wall'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'No runners yet'],
  ['error', 'Runner offline'],
] as const
type Mode = (typeof STATES)[number][0]

const poolsFor = (m: Mode) => (m === 'empty' ? [] : m === 'error' ? offlinePools() : seedPools())

export function RunnersPage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn: the preview state, except that "Check again" on the
  // offline pool and connecting a first pool bring the page back to normal
  // without changing the preview.
  const [mode, setMode] = useState<Mode>('loading')
  const [wallKey, setWallKey] = useState(0)
  const [region, setRegion] = useState<RegionId>('in')
  const [moving, setMoving] = useState<RegionId | null>(null)
  const [pools, setPools] = useState<Pool[]>(DESIGN_TOOLS ? seedPools : [])
  const [open, setOpen] = useState(() => new Set(['mumbai-prod']))
  const [place, setPlace] = useState<Record<Repo, Placement>>(DESIGN_TOOLS ? SEED_PLACE : ({} as Record<Repo, Placement>))
  const [names, setNames] = useState(false)
  const [conn, setConn] = useState<{ n: number; pool?: Pool }>({ n: 0 })
  const [ask, setAsk] = useState<{ p: Pool; a: 'drain' | 'rm' } | null>(null)
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const loaded = useRef(false)
  const pingT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const focusPool = useRef<string | null>(null)
  const wsId = useWorkspaceId()
  const wsName = useWorkspaces().current?.name ?? ''
  const isLive = state === 'filled' && !!wsId
  const q = useLiveRunners(wsId, isLive)
  const live = isLive ? q.data : undefined
  const fail = useCallback((e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t save. Try again.'), [toast])
  const [offline, setOffline] = useState<{ name: string; queued: number; wait: string } | null>(null)

  // The live workspace's pools fill the page; they refresh every heartbeat or so.
  useEffect(() => {
    if (!isLive) return
    if (q.isError) return setMode('error')
    if (!live) return setMode('loading')
    const d = applyLive(live)
    setPools(d.pools)
    setPlace(d.place)
    setNames(d.names)
    setRegion(d.region)
    setOffline(d.offline ? { name: d.offline.name, queued: live.queued, wait: live.oldestWait ? Math.max(1, Math.round((Date.now() - new Date(live.oldestWait).getTime()) / 6e4)) + ' minutes' : '' } : null)
    setMode(d.offline ? 'error' : d.pools.length ? 'filled' : 'empty')
  }, [isLive, live, q.isError])

  // Draw a state, as the design's setState does. The first Filled view
  // shows the loading skeleton for a moment, as the design does.
  useEffect(() => {
    if (isLive) {
      setWallKey((k) => k + 1)
      return
    }
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (!DESIGN_TOOLS) return
    applySample()
    setOffline(null)
    const draw = (m: Mode) => {
      clearTimeout(pingT.current)
      setMode(m)
      setWallKey((k) => k + 1)
      setMoving(null)
      setPools(poolsFor(m))
      if (m === 'error') setOpen((o) => new Set(o).add('mumbai-prod'))
    }
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      draw('loading')
      const t = setTimeout(() => draw('filled'), 600)
      return () => clearTimeout(t)
    }
    loaded.current = true
    draw(state)
  }, [state, isLive])
  useEffect(() => () => clearTimeout(pingT.current), [])

  // After connecting a pool, bring its card into view.
  useEffect(() => {
    const id = focusPool.current
    if (!id) return
    focusPool.current = null
    scroller?.querySelector(`[data-p="${id}"]`)?.scrollIntoView({ block: 'center' })
  }, [pools, scroller])

  const loading = mode === 'loading'
  const reg = regionOf(region)

  const connected = (c: Connected) => {
    if (live) {
      void q.refetch()
      focusPool.current = c.name
      setOpen((o) => new Set(o).add(c.name))
      return toast(c.existing ? `New runners will join ${c.name}` : `${c.name} is connected. Pick which repositories run there.`)
    }
    if (c.existing) return toast(`New runners will join ${c.name}`)
    setPools((ps) =>
      ps.some((p) => p.id === c.name)
        ? ps
        : [
            ...ps,
            {
              id: c.name, c: c.cloud, where: c.region, scale: c.cloud === 'own' ? 'Fixed at 1' : 'Autoscales 1 to 8', slots: 4, run: 0, queue: 0, wait: '—', added: 'Akashdeep, today',
              runners: [[c.name + '-01', 'ok', 4, 11, 0, '2.14.0', 'just now']],
            },
          ],
    )
    setOpen((o) => new Set(o).add(c.name))
    if (mode === 'empty') setMode('filled')
    focusPool.current = c.name
    toast(`${c.name} is connected. Pick which repositories run there.`)
  }

  const ping = () => {
    if (live && wsId && offline) {
      runnersApi.ping(wsId, offline.name).then(async () => {
        const d = await q.refetch()
        const still = d.data?.pools.find((x) => x.name === offline.name)
        toast(still && still.health !== 'silent' ? `${offline.name} is reporting again. The queue is clearing.` : `${offline.name} still isn’t reporting. Its tasks keep waiting.`)
      }, fail)
      return
    }
    pingT.current = setTimeout(
      () => {
        setMode('filled')
        setPools(seedPools())
        toast('All 8 runners in mumbai-prod are reporting again. The queue is clearing.')
      },
      reducedMotion() ? 10 : 1400,
    )
  }

  const drain = (p: Pool) => {
    if (!p.draining) return setAsk({ p, a: 'drain' })
    if (live && wsId)
      return void runnersApi.resume(wsId, p.id).then(() => {
        setPools((ps) => ps.map((x) => (x.id === p.id ? { ...x, draining: false } : x)))
        toast(p.id + ' takes new tasks again')
      }, fail)
    setPools((ps) => ps.map((x) => (x.id === p.id ? { ...x, draining: false } : x)))
    toast(p.id + ' takes new tasks again')
  }

  const pick = (repo: Repo, v: Placement) => {
    const before = place[repo]
    setPlace((pl) => ({ ...pl, [repo]: v }))
    if (live && wsId)
      runnersApi.place(wsId, repo, v).catch((e: unknown) => {
        setPlace((pl) => ({ ...pl, [repo]: before }))
        fail(e)
      })
    toast(
      {
        only: `${repo} now runs only on company runners. If they’re busy, its tasks wait.`,
        first: `${repo} uses company runners when one is free, otherwise ${NAME}’s cloud.`,
        cloud: `${repo} runs on ${NAME}’s cloud in ${reg.c}.`,
      }[v],
    )
  }

  const p = ask?.p
  return (
    <div className="wrap pg-runners">
      <AdminTop sub={`${live ? wsName : DESIGN_TOOLS ? WORKSPACE.name : wsName} · Runners and data region`}>
        <Link className="btn" to={route('/docs')}>
          Runner guide
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Runners and data region</h1>
          <p>
            Run the agents' sandboxes inside your company's own cloud. While a task runs on a company runner, your code never leaves it: the runner clones from GitHub, works, and
            pushes back to GitHub itself.
          </p>
        </div>
        <div className="acts">
          {isLive ? (
            <a className="btn pri" href="/contact">
              Ask for early access
            </a>
          ) : (
            <button type="button" className="btn pri" onClick={() => setConn((c) => ({ n: c.n + 1 }))}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M8 3v10M3 8h10" />
              </svg>
              Connect a runner pool
            </button>
          )}
        </div>
      </div>
      {isLive && (
        // The runner program isn't out, so nobody is led through an install that can't end well.
        <div className="card" style={{ marginBottom: 18, padding: '14px 18px' }}>
          <b style={{ fontWeight: 500 }}>Company runners aren’t available yet.</b> Every task runs on lovecode’s cloud today, each in a sandbox of its own. Tell us what you need and we’ll write to you when they are.
        </div>
      )}
      {mode === 'error' && live && offline && (
        <div className="errbox" style={{ marginBottom: 18, alignItems: 'flex-start' }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 2 }} aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </svg>
          <span className="sp">
            <b style={{ fontWeight: 500 }}>{offline.name} stopped reporting.</b>
            <br />
            <span style={{ color: 'var(--ink)', opacity: 0.8 }}>
              {offline.queued ? `${offline.queued} task${offline.queued > 1 ? 's' : ''} for company-only repositories ${offline.queued > 1 ? 'are' : 'is'} waiting in the queue${offline.wait ? `, the oldest for ${offline.wait}` : ''}. ` : ''}Nothing has run anywhere else.
            </span>
          </span>
        </div>
      )}
      {mode === 'error' && !live && (
        <div className="errbox" style={{ marginBottom: 18, alignItems: 'flex-start' }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 2 }} aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </svg>
          <span className="sp">
            <b style={{ fontWeight: 500 }}>mumbai-prod stopped reporting at 14:10.</b>
            <br />
            <span style={{ color: 'var(--ink)', opacity: 0.8 }}>
              9 tasks for company-only repositories are waiting in the queue, the oldest for 22 minutes. Nothing has run anywhere else. blr-datacenter is taking what it can.
            </span>
          </span>
          <a
            className="btn sm"
            href="#pools"
            onClick={(e) => {
              e.preventDefault()
              scroller?.querySelector('#pools')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' })
            }}
          >
            See the pool
          </a>
        </div>
      )}

      <Wall key={wallKey} empty={mode === 'empty'} loading={loading} />

      <Regions
        loading={loading}
        region={region}
        moving={moving}
        toast={toast}
        onMove={(r) => {
          if (live) return toast(`Moving your data to another region isn’t offered yet. It stays in ${live.region.name}.`)
          setMoving(r)
          toast('Move started. We’ll email the 5 admins when it’s done.')
        }}
        onCancel={() => {
          setMoving(null)
          toast('Move cancelled. Nothing changed.')
        }}
      />
      <Pools
        pools={pools}
        loading={loading}
        regionLabel={`${reg.n} · ${reg.c}`}
        open={open}
        onToggle={(id) =>
          setOpen((o) => {
            const n = new Set(o)
            if (n.has(id)) n.delete(id)
            else n.add(id)
            return n
          })
        }
        soon={isLive}
        onConnect={() => (isLive ? location.assign('/contact') : setConn((c) => ({ n: c.n + 1 })))}
        onInstall={(pool) => (isLive ? toast('Company runners aren’t available yet.') : setConn((c) => ({ n: c.n + 1, pool })))}
        onDrain={drain}
        onRemove={(pool) => setAsk({ p: pool, a: 'rm' })}
        onPing={ping}
      />
      <PlacementList loading={loading} none={!pools.length} error={mode === 'error'} place={place} onPick={pick} />
      <Stays
        names={names}
        onNames={(on) => {
          setNames(on)
          if (live && wsId)
            runnersApi.names(wsId, on).catch((e: unknown) => {
              setNames(!on)
              fail(e)
            })
          toast(on ? 'File paths now show in the app. Contents never leave the runner.' : 'File names stay on your runners')
        }}
      />

      <ConnectDialog
        request={conn}
        taken={pools.map((x) => x.id)}
        onConnected={connected}
        toast={toast}
        live={
          live && wsId
            ? {
                create: async (name, cloud, region) => {
                  const r = await runnersApi.create(wsId, { name, cloud, region })
                  POOL_ID[name] = r.id
                  void q.refetch()
                  return r.token
                },
                token: async (pool) => (await runnersApi.token(wsId, pool)).token,
                checkedIn: async (pool) => {
                  const d = await q.refetch()
                  return !!d.data?.pools.find((x) => x.name === pool && x.runners.length)
                },
              }
            : undefined
        }
      />
      <Dialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={p ? (ask!.a === 'drain' ? `Drain ${p.id}?` : `Remove ${p.id}?`) : ''}
        sub={
          p &&
          (ask!.a === 'drain'
            ? `It stops taking new tasks. The ${p.run} running now finish first, so you can patch or resize the machines safely.`
            : `Its runners are disconnected and their join token stops working. ${p.run ? p.run + ' running tasks finish first. ' : ''}The machines themselves stay in your ${
                p.c === 'own' ? 'data centre' : CLOUD[p.c] + ' account'
              }; remove them there.`)
        }
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className={ask?.a === 'drain' ? 'btn pri' : 'btn redfill'} value="ok">
              {ask?.a === 'drain' ? 'Drain' : 'Remove pool'}
            </button>
          </>
        }
        onSubmit={(v) => {
          if (v !== 'ok' || !ask) return
          const { p: pool, a } = ask
          if (a === 'drain') {
            const go = () => {
              setPools((ps) => ps.map((x) => (x.id === pool.id ? { ...x, draining: true } : x)))
              toast(`${pool.id} is draining. ${pool.run} tasks left to finish.`)
            }
            if (live && wsId) return void runnersApi.drain(wsId, pool.id).then(go, fail)
            go()
            return
          }
          if (live && wsId) {
            const sid = POOL_ID[pool.id]!
            runnersApi.remove(wsId, pool.id).then(() => {
              setPools((ps) => ps.filter((x) => x.id !== pool.id))
              toast('Removed ' + pool.id, () => void runnersApi.restore(wsId, sid).then(() => q.refetch(), fail))
            }, fail)
            return
          }
          const i = pools.findIndex((x) => x.id === pool.id)
          setPools((ps) => ps.filter((x) => x.id !== pool.id))
          toast('Removed ' + pool.id, () =>
            setPools((ps) => {
              const n = [...ps]
              n.splice(i, 0, pool)
              return n
            }),
          )
        }}
      />
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
