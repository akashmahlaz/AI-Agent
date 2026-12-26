// "Who thinks with what": each agent wired to the provider it thinks with.
// The Coder's route is the server's default model; the other agents'
// routes are kept on this device until the server routes per agent.
// Test every route sends a real model-list request down each route.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ProviderIcon } from '@/components/settings/provider-icon'
import { Pulse } from '../icons'
import { AGENT_ROUTES, type AgentRoute } from '../settings.data'
import s from '../settings.module.css'
import { cx, useActive, useStore } from '../store'
import { providerPost, type Row } from './providers'
import { savePref } from '@/lib/prefs'

const ICONS = new Set(['openai', 'anthropic', 'google', 'openrouter', 'github', 'qwen', 'xai', 'mistral', 'groq', 'deepseek', 'cohere', 'fireworks', 'perplexity', 'together', 'nebius', 'minimax'])

/** The provider's mark in the design's 28px tile; custom endpoints get a monogram. */
export function ProviderMark({ id, name }: { id: string; name: string }) {
  if (ICONS.has(id)) return <ProviderIcon provider={id} className="size-7 shrink-0 rounded-[8px] text-[18px]" />
  return (
    <span className={s['mono-ic']} style={{ background: '#55565f' }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

type Tier = AgentRoute['tier']
interface Route extends AgentRoute {
  prov: string
}
const STORE_KEY = 'lc-agent-routes'
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function loadRoutes(): Partial<Record<string, { prov: string; tier: Tier }>> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Partial<Record<string, { prov: string; tier: Tier }>>
  } catch {
    return {}
  }
}

interface Wire {
  d: string
  x1: number
  y1: number
  x2: number
  y2: number
  col: string
  /** The agent's index, so a test pulse finds its wire. */
  i: number
}

export function RoutingMap({ connected, defaultModel, setDefault }: { connected: Row[]; defaultModel: string; setDefault: (spec: string) => Promise<void> }) {
  const store = useStore()
  const active = useActive()
  const ids = connected.map((r) => r.id)
  const first = ids[0] ?? ''
  const defaultProv = defaultModel.split('/')[0] ?? ''
  const [saved, setSaved] = useState(loadRoutes)
  const routes: Route[] = useMemo(
    () =>
      AGENT_ROUTES.map((a) => {
        const mine = saved[a.k]
        const want = a.k === 'C' ? defaultProv : (mine?.prov ?? defaultProv)
        return { ...a, tier: mine?.tier ?? a.tier, prov: ids.includes(want) ? want : first }
      }),
    [saved, defaultProv, ids.join(), first], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [note, setNote] = useState("Model calls leave through one audited gateway. The task's sandbox itself never reaches the internet.")
  const [lat, setLat] = useState<Record<string, string>>({})
  const [hit, setHit] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const map = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [wires, setWires] = useState<Wire[]>([])
  const [box, setBox] = useState({ w: 0, h: 0 })
  const animate = useRef<'all' | number | null>('all')

  const save = (k: string, v: { prov: string; tier: Tier }) => {
    const next = { ...saved, [k]: v }
    setSaved(next)
    try {
      savePref(STORE_KEY, JSON.stringify(next))
    } catch {
      /* the routes last for this page only */
    }
  }

  // Measure the nodes and draw a curve from each agent to its provider.
  const measure = useCallback(() => {
    const m = map.current
    if (!m || !m.offsetParent) return
    const b = m.getBoundingClientRect()
    setBox({ w: b.width, h: b.height })
    setWires(
      routes.flatMap((a, i) => {
        const sEl = m.querySelector(`[data-a="${i}"]`)
        const tEl = m.querySelector(`[data-p="${CSS.escape(a.prov)}"]`)
        if (!sEl || !tEl) return []
        const sr = sEl.getBoundingClientRect()
        const er = tEl.getBoundingClientRect()
        const x1 = sr.right - b.left
        const y1 = sr.top + sr.height / 2 - b.top
        const x2 = er.left - b.left
        const y2 = er.top + er.height / 2 - b.top + (i - 1.5) * 4
        const mx = (x1 + x2) / 2
        return [{ d: `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, x1, y1, x2, y2, col: a.col, i }]
      }),
    )
  }, [routes])

  useLayoutEffect(() => {
    if (active) {
      animate.current = 'all'
      measure()
    }
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => measure(), [measure])
  useEffect(() => {
    const m = map.current
    if (!m) return
    const ro = new ResizeObserver(() => measure())
    ro.observe(m)
    return () => ro.disconnect()
  }, [measure])

  // A wire that changed draws itself in.
  useLayoutEffect(() => {
    const which = animate.current
    animate.current = null
    if (which === null || reduce() || !svg.current) return
    svg.current.querySelectorAll<SVGPathElement>('path[data-w]').forEach((p) => {
      if (which !== 'all' && Number(p.dataset.w) !== which) return
      const L = p.getTotalLength()
      p.style.setProperty('--len', String(L))
      p.style.strokeDasharray = String(L)
      p.classList.remove(s.draw!)
      void p.getBoundingClientRect()
      p.classList.add(s.draw!)
    })
  }, [wires])

  const pickProvider = async (i: number, prov: string) => {
    const a = routes[i]!
    animate.current = i
    const name = connected.find((r) => r.id === prov)?.name ?? prov
    if (a.k === 'C') {
      const row = connected.find((r) => r.id === prov)
      const model = row?.profile?.defaultModel?.split('/').slice(1).join('/') || row?.profile?.models[0] || row?.meta?.recommendedModel || 'manual'
      try {
        await setDefault(`${prov}/${model}`)
        setNote(`${a.n} now thinks with ${name}. New tasks use ${prov}/${model}.`)
      } catch (e) {
        store.toast(e instanceof Error ? e.message : 'Could not change the route')
      }
      return
    }
    save(a.k, { prov, tier: a.tier })
    setNote(`${a.n} now thinks with ${name}.`)
  }

  const test = async () => {
    setTesting(true)
    setLat({})
    const results = new Map<string, Promise<string>>()
    const narrow = !svg.current?.getBoundingClientRect().width
    let failed = 0
    for (let i = 0; i < routes.length; i++) {
      const a = routes[i]!
      if (!a.prov) continue
      if (!results.has(a.prov)) {
        const t0 = performance.now()
        results.set(
          a.prov,
          providerPost({ action: 'refresh-models', provider: a.prov }).then(
            () => `${Math.round(performance.now() - t0)} ms`,
            () => 'failed',
          ),
        )
      }
      const path = svg.current?.querySelector<SVGPathElement>(`path[data-w="${i}"]`)
      if (path && !narrow && !reduce()) {
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        dot.setAttribute('class', s.pulse!)
        dot.setAttribute('r', '5')
        dot.setAttribute('fill', a.col)
        svg.current!.append(dot)
        const L = path.getTotalLength()
        const t0 = performance.now()
        await new Promise<void>((res) => {
          const step = (t: number) => {
            const k = Math.min(1, (t - t0) / 650)
            const pt = path.getPointAtLength(L * (1 - Math.pow(1 - k, 2)))
            dot.setAttribute('cx', String(pt.x))
            dot.setAttribute('cy', String(pt.y))
            if (k < 1) requestAnimationFrame(step)
            else res()
          }
          requestAnimationFrame(step)
        })
        dot.remove()
      }
      const r = await results.get(a.prov)!
      if (r === 'failed') failed++
      setHit(a.prov)
      setTimeout(() => setHit((h) => (h === a.prov ? null : h)), 700)
      setLat((l) => ({ ...l, [a.prov]: r }))
    }
    setNote(
      failed
        ? `${failed} of ${routes.length} routes did not answer. Check the key in the list below.`
        : `All ${routes.length} routes answered. Keys are valid and the gateway can reach each provider.`,
    )
    setTesting(false)
  }

  const used = new Set(routes.map((r) => r.prov))
  return (
    <div className={cx(s.card, s.mapcard)}>
      <div className={s.chhead} style={{ marginBottom: 16 }}>
        <b>Who thinks with what</b>
        <small>Change a route and the wire follows. Test sends a real request down every route.</small>
      </div>
      <div className={s.map} ref={map}>
        <div className={s.agents}>
          {routes.map((a, i) => (
            <div key={a.k} className={s.agentnode} data-a={i}>
              <span className={cx(s.ag, s[a.cls])}>{a.k}</span>
              <b>{a.n}</b>
              <span className={s.pick}>
                <select aria-label={`Provider for ${a.n}`} value={a.prov} onChange={(e) => void pickProvider(i, e.target.value)}>
                  {connected.length === 0 && <option value="">No provider yet</option>}
                  {connected.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Effort for ${a.n}`}
                  value={a.tier}
                  onChange={(e) => {
                    save(a.k, { prov: a.k === 'C' ? (saved[a.k]?.prov ?? a.prov) : a.prov, tier: e.target.value as Tier })
                    setNote(`${a.n} set to ${e.target.value}.`)
                  }}
                >
                  <option>Auto</option>
                  <option>Fast</option>
                  <option>Deep</option>
                </select>
              </span>
            </div>
          ))}
        </div>
        <div className={s.mapmid} />
        <div className={s.provs}>
          {connected.map((p) => (
            <div key={p.id} className={cx(s.provnode, !used.has(p.id) && s.idle, hit === p.id && s.hit)} data-p={p.id}>
              <ProviderMark id={p.id} name={p.name} />
              <b>{p.name}</b>
              <span className={cx(s.lat, lat[p.id] && s.on)} style={lat[p.id] === 'failed' ? { color: 'var(--del)' } : undefined}>
                {lat[p.id] === 'failed' ? 'No answer' : lat[p.id]}
              </span>
            </div>
          ))}
          {connected.length === 0 && <div className={s.provnode}>Connect a provider below</div>}
        </div>
        <svg className={s.wires} ref={svg} viewBox={`0 0 ${box.w} ${box.h}`} aria-hidden>
          {wires.map((w) => (
            <g key={w.i}>
              <path className={s.wire} data-w={w.i} d={w.d} stroke={w.col} />
              <circle cx={w.x1} cy={w.y1} r="3.5" fill={w.col} />
              <circle cx={w.x2} cy={w.y2} r="3.5" fill={w.col} />
            </g>
          ))}
        </svg>
      </div>
      <div className={s.mapfoot}>
        <small>{note}</small>
        <span className={s.sp} />
        <button type="button" className={s.btn} disabled={testing || connected.length === 0} onClick={() => void test()}>
          <Pulse />
          Test every route
        </button>
      </div>
    </div>
  )
}
