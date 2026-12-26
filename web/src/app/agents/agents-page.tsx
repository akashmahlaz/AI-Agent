import '@/app/ui-kit/kit.css'
import { SetupFrame, SetupTop } from '@/app/setup-nav/setup-nav'
import './agents.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { WORKSPACE } from '@/app/org/data'
import { useWorkspaces } from '@/app/org/workspace'
import { groupsQuery } from '@/app/org/api'
import { githubReposQuery } from '@/lib/queries'
import { getUser } from '@/lib/api'
import { agentsApi, agentsQuery, proposeRules, readRules, toCustoms, toTeam, skillsApi, skillsQuery, toSkill } from './live'
import { useToast } from '@/app/ui-kit/toast'
import { reducedMotion } from '@/app/ui-kit/cx'
import { CUSTOMS, MD, SKILLS, TEAM, handle, setWorkspaceFacts, type BuiltIn, type Custom, type Skill } from './agents.data'
import { Config, Relay, type CfgSave } from './team'
import { Rules } from './rules'
import { Customs, Skills } from './extras'
import { NewAgentDialog, NewSkillDialog, RemoveDialog } from './dialogs'
import type { Mark } from './marks'

// /agents: who is on the team, how hard each one thinks, the rules they read
// in each repository (AGENTS.md), custom agents and skills. Signed in to a
// workspace, the team, custom agents and AGENTS.md rules are the server's
// and every change is saved there, skills included.

const PLUS = (s: number, w: number) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} aria-hidden>
    <path d="M8 3v10M3 8h10" />
  </svg>
)

export function AgentsPage() {
  const [team, setTeam] = useState<BuiltIn[]>(() => structuredClone(TEAM))
  const [customs, setCustoms] = useState<Custom[]>(() => (import.meta.env.DEV ? structuredClone(CUSTOMS) : []))
  const [md, setMd] = useState(() => (import.meta.env.DEV ? structuredClone(MD) : ({} as typeof MD)))
  // Outside development nothing here starts from the design's sample.
  const [skills, setSkills] = useState<(Skill & { id?: string })[]>(() => (import.meta.env.DEV ? structuredClone(SKILLS) : []))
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

  // The workspace's own agents and rules.
  const qc = useQueryClient()
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const aq = useQuery({ ...agentsQuery(ws), enabled: !!ws })
  const live = !!ws && !!aq.data
  const sq = useQuery({ ...skillsQuery(ws), enabled: !!ws })
  useEffect(() => {
    if (sq.data) setSkills(sq.data.map(toSkill))
  }, [sq.data])
  const gq = useQuery({ ...groupsQuery(ws), enabled: !!ws && wsNow?.kind === 'team' })
  const rq = useQuery({ ...githubReposQuery, enabled: !!ws && wsNow?.kind === 'personal' })
  const fullRepos = useMemo(
    () => (wsNow?.kind === 'team' ? (gq.data?.repos ?? []) : (rq.data?.repos ?? []).slice(0, 6).map((r) => r.full_name)),
    [wsNow?.kind, gq.data, rq.data],
  )
  const repoOf = useMemo(() => Object.fromEntries(fullRepos.map((f) => [f.split('/')[1] ?? f, f])), [fullRepos])
  const mdQ = useQuery({ queryKey: ['agents-md', ws, fullRepos], queryFn: () => readRules(fullRepos), enabled: live && fullRepos.length > 0, staleTime: 5 * 60_000 })
  useEffect(() => {
    if (!aq.data) return
    setTeam(toTeam(aq.data))
    setCustoms(toCustoms(aq.data))
    setWorkspaceFacts(Object.keys(repoOf), aq.data.policy)
    setCfgKey((n) => n + 1)
  }, [aq.data, repoOf])
  useEffect(() => {
    if (live) setMd(mdQ.data ?? {})
  }, [live, mdQ.data])
  useEffect(() => (live ? () => setWorkspaceFacts() : undefined), [live])
  /** Saves on the server; a refusal reloads the server's version and says why. */
  const save = useCallback(
    (p: Promise<unknown>, ok: string) =>
      p.then(
        () => {
          toast(ok)
          void qc.invalidateQueries({ queryKey: ['agents', ws] })
        },
        (e: unknown) => {
          void qc.invalidateQueries({ queryKey: ['agents', ws] })
          toast(e instanceof Error ? e.message : 'Couldn’t save that')
        },
      ),
    [qc, ws, toast],
  )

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
    const said = `${selected.n} saved. New tasks use it from now on.`
    if (live) return void save(isCustom ? agentsApi.saveCustom(selected.k, v) : agentsApi.saveBuiltIn(selected.k, v), said)
    toast(said)
  }

  return (
    <SetupFrame
      page="agents"
      bodyRef={body}
      top={
        <SetupTop title="Agents" sub={`${live || !import.meta.env.DEV ? (wsNow?.name ?? '') : WORKSPACE.name} · Setup · ${agents.length} agents`}>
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
                const said = on ? `${selected.n} is on.` : `${selected.n} is paused. It won't join new tasks.`
                if (live) return void save(agentsApi.saveCustom(selected.k, { on }), said)
                toast(said)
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
        {live && Object.keys(md).length === 0 ? (
          <div className="card">
            <div className="emptybox">
              <b>No repositories yet</b>
              <p>Connect GitHub and add a repository to this workspace to write the rules agents follow in it.</p>
            </div>
          </div>
        ) : (
        <Rules
          key={live ? 'live:' + Object.keys(md).join() : 'sample'}
          propose={live ? (short, text) => proposeRules(repoOf[short] ?? short, text) : undefined}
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
        )}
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
            const said = on ? `Agents can use “${s.n}” again.` : `Agents won't load “${s.n}”.`
            if (live && s.id) return void save(skillsApi.enable(s.id, on), said)
            toast(said)
          }}
        />
      </section>

      <NewAgentDialog
        open={agOpen}
        agents={agents}
        onClose={() => setAgOpen(false)}
        onAdd={(a) => {
          if (live) {
            return void agentsApi.add(a, repoOf).then(
              (r) => {
                setCustoms((l) => [...l, { ...a, k: r.key, on: true, by: getUser()?.display_name ?? getUser()?.name ?? '', tasks: 0 }])
                select(r.key)
                toast(`${a.n} joined the team. ${a.when === 'mention' ? `Mention ${r.handle} in a task to bring it in.` : 'It joins the next matching task.'}`)
                void qc.invalidateQueries({ queryKey: ['agents', ws] })
              },
              (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t add the agent'),
            )
          }
          const used = new Set(agents.map((x) => x.k))
          const k = [...a.n.toUpperCase().replace(/[^A-Z]/g, '')].find((c) => !used.has(c)) || 'X'
          setCustoms((l) => [...l, { ...a, k, on: true, by: getUser()?.display_name ?? getUser()?.name ?? '', tasks: 0 }])
          select(k)
          toast(`${a.n} joined the team. ${a.when === 'mention' ? `Mention ${handle(a.n)} in a task to bring it in.` : 'It joins the next matching task.'}`)
        }}
      />
      <NewSkillDialog
        open={skOpen}
        agents={agents}
        onClose={() => setSkOpen(false)}
        onAdd={(s) => {
          if (live)
            return void skillsApi.add(s).then(
              (r) => {
                setSkills((l) => [toSkill(r), ...l])
                setSkFlash((f) => ({ i: 0, n: (f?.n ?? 0) + 1 }))
                toast(`“${s.n}” is ready. Agents load it when a task fits its description.`)
                void qc.invalidateQueries({ queryKey: ['skills', ws] })
              },
              (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t add the skill'),
            )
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
          if (live) return void save(agentsApi.remove(rm.k), `${rm.n} was removed.`)
          toast(`${rm.n} was removed.`)
        }}
      />
      {toastNode}
    </SetupFrame>
  )
}
