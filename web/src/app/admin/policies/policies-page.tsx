import '@/app/ui-kit/kit.css'
import './policies.css'
// The admin console's policies (design: policies.html): every rule as a
// sentence with its changeable words, scoped to the workspace or one group,
// time-limited exceptions, "what can one person do" and a request checker
// that traces an answer through every layer. Four preview states: Filled,
// Loading, New workspace and Error. "Filled" is the live workspace's
// policies from the server (saved, checked and enforced there); the other
// states keep the design's sample.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { reducedMotion } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { useWorkspaceId } from '@/app/org/workspace'
import { applyLive, applySample, changesFor, clashVersion, policiesApi, useLivePolicies } from './policies.api'
import { AdminTop } from '../shell'
import { ACTS, AKASH, DEFAULT, EMPTY, EXCEPTIONS, GN, GSIZE, ME, MEERA, P, type Act, type Exception, type Policy, type RuleId, type Val } from './policies.data'
import { evaluate, fmtDate, resolve, same, type Verdict } from './policies.logic'
import { ICON, Skel, useRichToast } from './bits'
import { RuleList, RulesSkeleton, ScopeNote, type EdTarget } from './rules'
import { Editor } from './editor'
import { Effects, PersonHead, PersonPick } from './person'
import { Check } from './check'
import { ExceptionDialog, ExceptionsBlock } from './exceptions'
import { SaveBar, SaveDialog, diffs } from './save'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace'],
  ['error', 'Error'],
] as const
type State = (typeof STATES)[number][0]

const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o))
const getv = (snap: Policy, sc: string, id: RuleId) => (sc === 'Workspace' ? (id === 'review' ? snap.RV : snap.WS[id]) : snap.GP[sc]?.[id])

export function PoliciesPage() {
  const [state, setState] = usePreview(STATES)
  const rootRef = useRef<HTMLDivElement>(null)
  const [toastNode, toast] = useRichToast()

  const [pol, setPol] = useState<Policy>(() => clone(DEFAULT))
  const [saved, setSaved] = useState<Policy | null>(null)
  const [dirty, setDirty] = useState<Record<string, true>>({})
  const [X, setX] = useState<Exception[]>(() => clone(EXCEPTIONS))
  const [solo, setSolo] = useState(false)
  const [loading, setLoading] = useState(state === 'loading' || !DESIGN_TOOLS)
  const [loadErr, setLoadErr] = useState<'' | 'shown' | 'retrying'>('')
  const [scope, setScopeState] = useState('Workspace')
  const [scopeLoading, setScopeLoading] = useState(false)
  const [person, setPerson] = useState(MEERA)
  const [ed, setEd] = useState<EdTarget | null>(null)
  const [hl, setHl] = useState(false)
  const [openTrace, setOpenTrace] = useState<Set<string>>(new Set())
  const [flash, setFlash] = useState<{ id?: string; n: number }>({ n: 0 })
  const [act, setAct] = useState<Act>('pr')
  const [obj, setObj] = useState<string>(ACTS.pr.objs[0])
  const [run, setRun] = useState<{ v: Verdict; id: number } | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [xOpen, setXOpen] = useState(false)

  const groupsOf = useCallback((id: string) => (solo && id === ME.id ? [] : (P[id]?.groups ?? [])), [solo])
  const wsId = useWorkspaceId()
  const isLive = state === 'filled' && !!wsId
  const q = useLivePolicies(wsId, isLive)
  const live = isLive ? q.data : undefined
  const version = useRef(0)

  // The checker reads the latest state when it runs from a timer. With
  // nothing unsaved, the live workspace asks the server's evaluator.
  const latest = useRef({ pol, X, person, act, obj, groupsOf, live, ws: wsId ?? '', clean: true })
  latest.current = { pol, X, person, act, obj, groupsOf, live, ws: wsId ?? '', clean: !Object.keys(dirty).length }
  const runCheck = useCallback(() => {
    const l = latest.current
    const local = () => setRun({ v: evaluate(l.pol, l.X, l.person, l.groupsOf(l.person), l.act, l.obj), id: Date.now() + Math.random() })
    if (l.live && l.clean) policiesApi.check(l.ws, l.person, l.act, l.obj).then((v) => setRun({ v, id: Date.now() + Math.random() }), local)
    else local()
  }, [])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // Draw a preview state, as the design's preview switch does.
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    // The live workspace: its own rules, people, groups and exceptions.
    if (isLive) {
      setEd(null)
      setRun(null)
      setSaved(null)
      setDirty({})
      setScopeState('Workspace')
      setScopeLoading(false)
      setOpenTrace(new Set())
      setLoadErr(q.isError ? 'shown' : '')
      if (!live) {
        setLoading(!q.isError)
        return
      }
      const d = applyLive(live)
      version.current = live.version
      const alone = GN.length === 0
      setPol(d.pol)
      setX(d.X)
      setSolo(alone)
      setPerson(ME.id)
      setAct(alone ? 'repo' : 'pr')
      setObj(alone ? (ACTS.repo.objs[0] ?? '') : ACTS.pr.objs[0])
      setLoading(false)
      later(() => runCheck(), reducedMotion() ? 0 : 500)
      return
    }
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (!DESIGN_TOOLS) return setLoading(true)
    applySample()
    const empty = state === 'empty'
    setEd(null)
    setRun(null)
    setSaved(null)
    setDirty({})
    setScopeState('Workspace')
    setScopeLoading(false)
    setOpenTrace(new Set())
    setLoadErr(state === 'error' ? 'shown' : '')
    setPol(clone(empty ? EMPTY : DEFAULT))
    setX(empty ? [] : clone(EXCEPTIONS))
    setSolo(empty)
    setPerson(empty ? AKASH : MEERA)
    setAct(empty ? 'repo' : 'pr')
    setObj(empty ? ACTS.repo.objs[0]! : ACTS.pr.objs[0])
    setLoading(state === 'loading')
    if (state === 'loading')
      later(() => {
        setLoading(false)
        later(() => runCheck(), 0)
      }, 1600)
    else later(() => runCheck(), empty ? 300 : reducedMotion() ? 0 : 500)
  }, [state, later, runCheck, isLive, live, q.isError])

  const setScope = (s: string) => {
    if (s === scope) return
    setScopeState(s)
    setEd(null)
    setScopeLoading(true)
    later(() => setScopeLoading(false), reducedMotion() ? 0 : 380)
  }

  // Change one rule in one scope, keeping the unsaved-changes list honest.
  const change = (sc: string, id: RuleId, next: Policy) => {
    const base = saved ?? pol
    if (!saved) setSaved(pol)
    const d: Record<string, true> = { ...dirty, [sc + '.' + id]: true }
    for (const k of Object.keys(d)) {
      const [ks = '', kid] = k.split('.') as [string, RuleId]
      if (same(getv(base, ks, kid), getv(next, ks, kid))) delete d[k]
    }
    setPol(next)
    setDirty(d)
    setFlash((f) => ({ id, n: f.n + 1 }))
  }
  const setVal = (id: RuleId, v: Val, repo?: string) => {
    const next = clone(pol)
    if (id === 'review') {
      if (scope === 'Workspace') next.RV[repo!] = v as string
      else next.GP[scope]!.review = v
    } else if (scope === 'Workspace') next.WS[id] = v
    else next.GP[scope]![id] = id === 'protected' ? (v as string[]).filter((x) => !(pol.WS.protected as string[]).includes(x)) : v
    change(scope, id, next)
  }
  const resetRule = (id: RuleId) => {
    const next = clone(pol)
    delete next.GP[scope]![id]
    change(scope, id, next)
  }

  const openWarn = (pol.WS.repos as string[]).filter((r) => pol.RV[r] === 'none')
  const showMe = () => {
    const go = () => {
      const el = rootRef.current?.querySelector('.rule[data-rule=review]')
      if (!el) return
      el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })
      setHl(true)
      later(() => setHl(false), 1600)
    }
    if (scope !== 'Workspace') {
      setScope('Workspace')
      later(go, reducedMotion() ? 0 : 420)
    } else go()
  }
  const fixWarn = () => {
    const next = clone(pol)
    openWarn.forEach((r) => (next.RV[r] = 'one'))
    change('Workspace', 'review', next)
    toast(`${openWarn.length > 1 ? 'Both repositories now need' : 'It now needs'} a teammate's approval. Save to apply it.`)
  }

  const discard = () => {
    if (!saved) return
    setPol(saved)
    setSaved(null)
    setDirty({})
    setEd(null)
    setFlash((f) => ({ n: f.n + 1 }))
    toast('Changes discarded')
  }
  const onSaved = () => {
    const n = Object.keys(dirty).length
    setSaveOpen(false)
    setSaved(null)
    setDirty({})
    toast(
      <>
        Saved {n} change{n > 1 ? 's' : ''} for new tasks.{' '}
        <Link to={route('/admin/audit')} search={{ type: 'policy' } as never}>
          See it in the audit log
        </Link>
      </>,
      4200,
    )
  }

  const pickPerson = (id: string) => {
    setPerson(id)
    setOpenTrace(new Set())
    setFlash((f) => ({ n: f.n + 1 }))
    latest.current.person = id
    later(runCheck, 60)
  }

  const endX = (x: Exception) => {
    if (live && wsId) policiesApi.endException(wsId, String(x.id)).catch((e: unknown) => toast(e instanceof Error ? e.message : 'That exception could not be ended.'))
    setX((xs) => xs.filter((y) => y.id !== x.id))
    setFlash((f) => ({ id: x.rule === 'personTasks' ? 'start' : x.rule, n: f.n + 1 }))
    toast(`${P[x.person]!.first}'s exception ended. Their group's rule applies again.`)
  }
  const addX = (x: Exception) => {
    if (live && wsId)
      policiesApi.addException(wsId, x).then(
        (r) => r.exception && setX((xs) => xs.map((y) => (y.id === x.id ? { ...y, id: r.exception.id } : y))),
        (e: unknown) => {
          setX((xs) => xs.filter((y) => y.id !== x.id))
          toast(e instanceof Error ? e.message : 'That exception could not be added.')
        },
      )
    setX((xs) => [...xs.filter((y) => !(y.person === x.person && y.rule === x.rule)), x])
    setXOpen(false)
    setPerson(x.person)
    setFlash((f) => ({ id: x.rule === 'personTasks' ? 'start' : x.rule, n: f.n + 1 }))
    setRun(null)
    toast(`${P[x.person]!.first} has ${x.value} ${x.rule === 'personTasks' ? 'tasks' : 'minutes'} until ${fmtDate(x.until)}. Logged in the audit log.`)
  }

  const groups = groupsOf(person)
  const E = loading ? null : resolve(pol, X, person, groups)
  const dirtyKeys = Object.keys(dirty)

  return (
    <div className="wrap pg-policies" ref={rootRef}>
      <AdminTop>
        <Link className="btn" to={route('/admin/audit')} search={{ type: 'policy' } as never}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 5v3.2l2 1.3" />
          </svg>
          Policy history
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Policies</h1>
          <p>What agents may do, who may ask them, and where their work may land. Every rule reads as a sentence. Click a highlighted word to change it.</p>
        </div>
      </div>

      {loadErr && (
        <div style={{ marginBottom: 18 }}>
          <div className="errbox">
            {ICON.warn}
            <span className="sp">We couldn't reach the policy service. You're seeing the copy saved 4 minutes ago. Agents keep following the saved rules.</span>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setLoadErr('retrying')
                if (isLive) {
                  q.refetch().then((r) => {
                    if (r.isError) return setLoadErr('shown')
                    setLoadErr('')
                    toast('Connected. Rules are up to date.')
                  })
                  return
                }
                later(() => {
                  setLoadErr('')
                  toast('Connected. Rules are up to date.')
                }, 900)
              }}
            >
              {loadErr === 'retrying' ? (
                <>
                  <span className="spin" />
                  Connecting
                </>
              ) : (
                'Try again'
              )}
            </button>
          </div>
        </div>
      )}
      {!loading && openWarn.length > 0 && (
        <div className="warns">
          <div className="warn">
            {ICON.warn}
            <span className="tx">
              <b style={{ fontWeight: 500 }}>{openWarn.length === 1 ? '1 repository skips' : openWarn.length + ' repositories skip'} the human approval step</b>
              <small>
                {openWarn.map((r, i) => (
                  <span key={r}>
                    {i > 0 && ' and '}
                    <span className="mono">{r}</span>
                  </span>
                ))}{' '}
                let a pull request open with no person signing off after the Reviewer agent.
              </small>
            </span>
            <button type="button" className="btn sm" onClick={fixWarn}>
              Require a teammate's approval
            </button>
            <button type="button" className="btn sm ghost" onClick={showMe}>
              Show me
            </button>
          </div>
        </div>
      )}

      <div className="card flow" aria-label="How rules combine">
        <div className="fstep">
          <span className="k">
            <i>1</i>The workspace sets the ceiling
          </span>
          <small>Nothing in a group or an exception can go past it.</small>
        </div>
        <div className="farrow">{ICON.arrow}</div>
        <div className="fstep">
          <span className="k">
            <i>2</i>Groups can only narrow it
          </span>
          <small>In two groups? Repositories add up. Every other rule takes the stricter one.</small>
        </div>
        <div className="farrow">{ICON.arrow}</div>
        <div className="fstep">
          <span className="k">
            <i>3</i>Exceptions loosen one rule
          </span>
          <small>For one person, up to the ceiling, and always with an end date.</small>
        </div>
      </div>

      <div className="pcols">
        <div className="rules">
          <div className="scopebar">
            <div className="seg" role="group" aria-label="Show rules for">
              {(solo ? ['Workspace'] : ['Workspace', ...GN]).map((s) => (
                <button type="button" key={s} aria-pressed={s === scope} onClick={() => setScope(s)}>
                  {s}
                  {s !== 'Workspace' && (
                    <>
                      {' '}
                      <span className="n">{GSIZE[s]}</span>
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>
          {loading || scopeLoading ? (
            <>
              <div className="scopenote">
                <Skel h={12} w={260} />
              </div>
              <div className="rules">
                <RulesSkeleton />
              </div>
            </>
          ) : (
            <>
              <ScopeNote pol={pol} scope={scope} solo={solo} />
              <RuleList pol={pol} scope={scope} dirty={dirty} ed={ed} hl={hl} onToken={(t) => setEd((e) => (e && e.rule === t.rule && e.repo === t.repo ? null : t))} onReset={resetRule} />
            </>
          )}
          <ExceptionsBlock X={X} loading={loading} onAdd={() => setXOpen(true)} onEnd={endX} />
        </div>

        <aside className="rail" aria-label="What one person can do">
          <div className="wcard">
            <div className="whead">
              <div className="q">
                What can <PersonPick person={person} solo={solo} loading={loading} onChange={pickPerson} /> do?
              </div>
              <PersonHead person={person} groups={groups} X={X} loading={loading} />
            </div>
            <Effects
              pol={pol}
              X={X}
              person={person}
              groups={groups}
              E={E}
              changed={flash.id}
              flash={flash.n}
              open={openTrace}
              onToggle={(id) =>
                setOpenTrace((s) => {
                  const n = new Set(s)
                  if (n.has(id)) n.delete(id)
                  else n.add(id)
                  return n
                })
              }
            />
          </div>
          <Check
            who={P[person]!.first}
            act={act}
            obj={obj}
            onAct={(a) => {
              setAct(a)
              setObj(ACTS[a].objs[0]!)
              setRun(null)
            }}
            onObj={(o) => {
              setObj(o)
              setRun(null)
            }}
            onRun={runCheck}
            run={run}
          />
        </aside>
      </div>

      <SaveBar count={dirtyKeys.length} onDiscard={discard} onReview={() => setSaveOpen(true)} />
      {ed && (
        <Editor
          target={ed}
          scope={scope}
          pol={pol}
          root={rootRef.current}
          onSet={(v) => setVal(ed.rule, v, ed.repo)}
          onReset={() => {
            resetRule(ed.rule)
            setEd(null)
          }}
          onClose={(refocus) => {
            const t = ed
            setEd(null)
            if (refocus) rootRef.current?.querySelector<HTMLElement>(`.tk[data-r="${t.rule}"]${t.repo ? `[data-repo="${t.repo}"]` : ':not([data-repo])'}`)?.focus({ preventScroll: true })
          }}
        />
      )}
      <OutsideClose active={!!ed} onClose={() => setEd(null)} />
      <SaveDialog
        key={state}
        open={saveOpen}
        items={saveOpen && saved ? diffs(saved, pol, dirtyKeys) : []}
        conflict={state === 'error'}
        onClose={() => setSaveOpen(false)}
        onSaved={onSaved}
        save={
          live && wsId && saved
            ? async (reason) => {
                try {
                  const r = await policiesApi.save(wsId, version.current, reason, changesFor(live, saved, pol, dirtyKeys))
                  version.current = r.version
                } catch (e) {
                  const v = clashVersion(e)
                  if (v !== undefined) version.current = v
                  throw e
                }
              }
            : undefined
        }
      />
      <ExceptionDialog open={xOpen} pol={pol} groupsOf={groupsOf} onClose={() => setXOpen(false)} onAdd={addX} />
      <PreviewBar states={STATES} value={state as State} onChange={setState} />
      {toastNode}
    </div>
  )
}

/** Closes the rule editor on a click anywhere but the editor or a word. */
function OutsideClose({ active, onClose }: { active: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!active) return
    const on = (e: MouseEvent) => {
      const t = e.target as Element
      if (!t.closest?.('.pol-ed') && !t.closest?.('.tk')) onClose()
    }
    document.addEventListener('click', on)
    return () => document.removeEventListener('click', on)
  }, [active, onClose])
  return null
}
