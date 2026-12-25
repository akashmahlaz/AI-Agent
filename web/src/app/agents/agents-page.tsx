import '@/app/ui-kit/kit.css'
import { SetupFrame, SetupTop } from '@/app/setup-nav/setup-nav'
import './agents.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WORKSPACE } from '@/app/org/data'
import { useToast } from '@/app/ui-kit/toast'
import { reducedMotion } from '@/app/ui-kit/cx'
import { CUSTOMS, MD, SKILLS, TEAM, handle, type BuiltIn, type Custom, type Skill } from './agents.data'
import { Config, Relay, type CfgSave } from './team'
import { Rules } from './rules'
import { Customs, Skills } from './extras'
import { NewAgentDialog, NewSkillDialog, RemoveDialog } from './dialogs'
import type { Mark } from './marks'

// /agents: who is on the team, how hard each one thinks, the rules they read
// in each repository (AGENTS.md), custom agents and skills. Sample data;
// nothing is sent anywhere.

const PLUS = (s: number, w: number) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} aria-hidden>
    <path d="M8 3v10M3 8h10" />
  </svg>
)

export function AgentsPage() {
  const [team, setTeam] = useState<BuiltIn[]>(() => structuredClone(TEAM))
  const [customs, setCustoms] = useState<Custom[]>(() => structuredClone(CUSTOMS))
  const [md, setMd] = useState(() => structuredClone(MD))
  const [skills, setSkills] = useState<Skill[]>(() => structuredClone(SKILLS))
  const [skFlash, setSkFlash] = useState<{ i: number; n: number } | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [cfgKey, setCfgKey] = useState(0)
  const [lit, setLit] = useState<string[] | null>(null)
  const [litAgent, setLitAgent] = useState<string | null>(null)
  const [agOpen, setAgOpen] = useState(false)
  const [skOpen, setSkOpen] = useState(false)
  const [rm, setRm] = useState<Custom | null>(null)
  const [scrollCfg, setScrollCfg] = useState(0)
  const [toastNode, toast] = useToast()
  const body = useRef<HTMLDivElement>(null)
  const cfgRef = useRef<HTMLDivElement>(null)

  const agents: Mark[] = useMemo(() => [...team, ...customs], [team, customs])
  const of = useCallback((k: string) => agents.find((a) => a.k === k), [agents])
  const selected = sel ? (team.find((a) => a.k === sel) ?? customs.find((a) => a.k === sel) ?? null) : null
  const isCustom = !!selected && customs.some((c) => c.k === selected.k)

  // Bring the panel into view when it opens out of sight.
  useEffect(() => {
    if (!scrollCfg) return
    const sb = body.current
    const el = cfgRef.current
    if (!sb || !el) return
    const r = el.getBoundingClientRect()
    const s = sb.getBoundingClientRect()
    if (r.bottom > s.bottom - 20 || r.top < s.top)
      sb.scrollTo({ top: sb.scrollTop + r.top - s.top - 120, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [scrollCfg])

  const select = (k: string | null, scroll = true) => {
    setSel(k)
    setCfgKey((n) => n + 1)
    if (k && scroll) setScrollCfg((n) => n + 1)
  }

  const saveCfg = (v: CfgSave) => {
    if (!selected) return
    if (isCustom) setCustoms((l) => l.map((c) => (c.k === selected.k ? { ...c, route: v.route, eff: v.eff, extra: v.extra } : c)))
    else
      setTeam((l) =>
        l.map((a) =>
          a.k === selected.k
            ? { ...a, route: v.route, eff: v.eff, extra: v.extra, opt: { ...a.opt, ...(v.num != null ? { num: v.num } : {}), ...(v.on != null ? { on: v.on } : {}) } }
            : a,
        ),
      )
    setCfgKey((n) => n + 1)
    toast(`${selected.n} saved. New tasks use it from now on.`)
  }

  return (
    <SetupFrame
      page="agents"
      bodyRef={body}
      top={
        <SetupTop title="Agents" sub={`${WORKSPACE.name} · Setup · ${agents.length} agents`}>
          <button type="button" className="btn pri" onClick={() => setAgOpen(true)}>
            {PLUS(14, 1.8)}
            <span className="lbl">New agent</span>
          </button>
        </SetupTop>
      }
    >
      <div className="shead">
        <h1>Agents</h1>
        <p>
          Every task is worked by a small team that hands the work along. Here you choose who is on it, how hard each one thinks, and the rules they
          follow in each repository.
        </p>
      </div>

      <section className="blk" aria-labelledby="ag-h-team">
        <h2 id="ag-h-team">
          The team<small>In the order they work. Select one to change it.</small>
        </h2>
        <Relay
          team={team}
          customs={customs}
          sel={sel}
          lit={lit}
          onSelect={(k) => select(sel === k ? null : k)}
          hover={{ onEnter: setLitAgent, onLeave: () => setLitAgent(null) }}
        />
        <div ref={cfgRef}>
          {selected && (
            <Config
              key={`${selected.k}${cfgKey}`}
              a={selected}
              custom={isCustom}
              onSave={saveCfg}
              onDiscard={() => setCfgKey((n) => n + 1)}
              onClose={() => select(null)}
              onToggle={(on) => {
                setCustoms((l) => l.map((c) => (c.k === selected.k ? { ...c, on } : c)))
                setCfgKey((n) => n + 1)
                toast(on ? `${selected.n} is on.` : `${selected.n} is paused. It won't join new tasks.`)
              }}
              onRemove={() => setRm(selected as Custom)}
            />
          )}
        </div>
      </section>

      <section className="blk" aria-labelledby="ag-h-rules">
        <h2 id="ag-h-rules">
          Rules for each repository<small>From the repository's AGENTS.md file</small>
        </h2>
        <Rules
          md={md}
          customs={customs}
          agents={agents}
          of={of}
          litAgent={litAgent}
          lit={lit}
          onRuleHover={setLit}
          onReaderHover={(k) => {
            setLitAgent(k)
            setLit(k ? [k] : null)
          }}
          onSaved={(repo, t) => setMd((m) => ({ ...m, [repo]: { st: 'draft', t } }))}
          onToast={toast}
        />
      </section>

      <section className="blk" aria-labelledby="ag-h-custom">
        <h2 id="ag-h-custom">
          Custom agents<small>Extra specialists that join the team when you say</small>
          <span className="sp" />
          <button type="button" className="btn sm" onClick={() => setAgOpen(true)}>
            {PLUS(12, 1.8)}New agent
          </button>
        </h2>
        <Customs customs={customs} onNew={() => setAgOpen(true)} onEdit={(k) => select(k)} />
      </section>

      <section className="blk" aria-labelledby="ag-h-skills">
        <h2 id="ag-h-skills">
          Skills<small>Step-by-step know-how agents load when a task needs it</small>
          <span className="sp" />
          <button type="button" className="btn sm" onClick={() => setSkOpen(true)}>
            {PLUS(12, 1.8)}Add a skill
          </button>
        </h2>
        <Skills
          skills={skills}
          flash={skFlash}
          of={of}
          onToggle={(i, on) => {
            const s = skills[i]!
            setSkills((l) => l.map((x, k) => (k === i ? { ...x, on } : x)))
            toast(on ? `Agents can use “${s.n}” again.` : `Agents won't load “${s.n}”.`)
          }}
        />
      </section>

      <NewAgentDialog
        open={agOpen}
        agents={agents}
        onClose={() => setAgOpen(false)}
        onAdd={(a) => {
          const used = new Set(agents.map((x) => x.k))
          const k = [...a.n.toUpperCase().replace(/[^A-Z]/g, '')].find((c) => !used.has(c)) || 'X'
          setCustoms((l) => [...l, { ...a, k, on: true, by: 'Akashdeep', tasks: 0 }])
          select(k)
          toast(`${a.n} joined the team. ${a.when === 'mention' ? `Mention ${handle(a.n)} in a task to bring it in.` : 'It joins the next matching task.'}`)
        }}
      />
      <NewSkillDialog
        open={skOpen}
        agents={agents}
        onClose={() => setSkOpen(false)}
        onAdd={(s) => {
          setSkills((l) => [{ ...s, src: 'Workspace', uses: 0, on: true }, ...l])
          setSkFlash((f) => ({ i: 0, n: (f?.n ?? 0) + 1 }))
          toast(`“${s.n}” is ready. Agents load it when a task fits its description.`)
        }}
      />
      <RemoveDialog
        a={rm}
        onClose={() => setRm(null)}
        onGo={() => {
          if (!rm) return
          setCustoms((l) => l.filter((c) => c.k !== rm.k))
          select(null)
          toast(`${rm.n} was removed.`)
        }}
      />
      {toastNode}
    </SetupFrame>
  )
}
