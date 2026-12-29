import '@/app/ui-kit/kit.css'
import './providers.css'
// The admin console's "Model providers" page (design: org-providers.html):
// company keys groups use without seeing them, the relay that moves running
// tasks to the next provider when one fails (with a drill to watch it), key
// budgets, 30 days of health and the rules. Four preview states: Filled,
// Loading, No keys yet and Provider out of credit. "Filled" is the live
// workspace's keys from the server (sealed there; the relay runs in the
// run engine and the drill is the server's dry run); the other states
// keep the design's sample and send nothing.
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { Dialog } from '@/app/ui-kit/dialog'
import { Switch } from '@/app/ui-kit/controls'
import { GROUPS, REPOS, fmt, money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { NAME } from '@/lib/brand'
import { useWorkspaceId } from '@/app/org/workspace'
import { membersQuery } from '@/app/org/api'
import { intsQuery } from '@/app/integrations/live'
import { ALL_FAIL, AT_ID, applyLive, applySample, providersApi, useLiveProviders } from './providers.api'
import { AdminTop, useAdminScroller } from '../shell'
import { AddKeyDialog, type NewKey } from './add-key-dialog'
import { HealthList, KeyList } from './key-list'
import { FAIL_WHY, PROVS, SEED_PINS, TASKS, keyName, logName, seedKeys, type CompanyKey, type FailHow } from './providers.data'
import { Relay } from './relay'
import { RotateDialog } from './rotate-dialog'
import { logLine, placeAll, useRelay, type LogLine } from './use-relay'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'No keys yet'],
  ['error', 'Provider out of credit'],
] as const
export type Mode = (typeof STATES)[number][0]

const calm = () => [logLine('Now', '23 tasks running on company keys. All four providers are answering.')]
const LOGS: Record<Exclude<Mode, 'loading'>, () => LogLine[]> = {
  filled: calm,
  empty: () => [logLine('Now', 'No company keys yet. Tasks run on the hours included in your Team plan.')],
  error: () => [
    logLine('13:48:02.114', 'Anthropic · production returned 429: credit balance too low.', 'r'),
    logLine('13:48:03.920', 'Handed over 15 to OpenAI · shared, 3 to Google · data team, 1 to your company endpoint.'),
    logLine('13:48:03.921', '19 of 19 handed over. None restarted. Alerted #platform-alerts and 5 admins.', 'g'),
  ],
}

export function ProvidersPage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn: the preview state, except that "Check again" in the
  // error state brings the page back to normal without changing the preview.
  const [mode, setMode] = useState<Mode>('loading')
  const [keys, setKeys] = useState<CompanyKey[]>(DESIGN_TOOLS ? seedKeys : [])
  const [pins, setPins] = useState<string[]>(DESIGN_TOOLS ? SEED_PINS : [])
  const [failed, setFailed] = useState<string[]>([])
  const [how, setHow] = useState<FailHow>('credit')
  const [drilling, setDrilling] = useState(false)
  const [who, setWho] = useState('k1')
  const [drillHow, setDrillHow] = useState<FailHow>('credit')
  const [note, setNote] = useState(true)
  const [newId, setNewId] = useState<string | null>(null)
  const [rechecking, setRechecking] = useState(false)
  const [ownKey, setOwnKey] = useState(true)
  const [allFail, setAllFail] = useState('Pause tasks and tell whoever started them')
  const [warnAt, setWarnAt] = useState('80% of its budget')
  // dialogs
  const [addOpen, setAddOpen] = useState(0)
  const [rotId, setRotId] = useState<string | null>(null)
  const [rmId, setRmId] = useState<string | null>(null)
  const [pinOpen, setPinOpen] = useState(false)
  const [pinPick, setPinPick] = useState<string[]>([])

  const wsId = useWorkspaceId()
  const isLive = state === 'filled' && !!wsId
  const q = useLiveProviders(wsId, isLive)
  const live = isLive ? q.data : undefined
  const ws = wsId ?? ''
  // Who a real outage reaches: the workspace's owners and admins by email,
  // and its connected Slack. The sample states keep the design's words.
  const mq = useQuery({ ...membersQuery(ws), enabled: isLive })
  const iq = useQuery({ ...intsQuery(ws), enabled: isLive })
  const admins = isLive && mq.data ? mq.data.filter((m) => m.status === 'active' && (m.role === 'owner' || m.role === 'admin')).length : 5
  const slack = isLive ? iq.data?.integrations.find((i) => i.id === 'slack' && i.status === 'on') : undefined
  const slackName = !isLive ? '#platform-alerts' : slack ? (slack.account ?? 'your Slack') : null
  const people = `${admins} ${admins === 1 ? 'admin' : 'admins'}`
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t go through. Try again.')

  const relay = useRelay()
  const { at, place, reroute, later, clear, setLog } = relay
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const S = useRef({ keys, failed, pins })
  S.current = { keys, failed, pins }
  const seeded = useRef(false)
  const loaded = useRef(false)
  const focusAfter = useRef<string | null>(null)
  const added = useRef<string | null>(null)
  const rotatedTo = useRef<string | null>(null)

  // Draw a state, as the design's setState does.
  const apply = useCallback(
    (s: Mode) => {
      clear()
      setDrilling(false)
      setHow('credit')
      setMode(s)
      setNewId(null)
      const cur = S.current.keys
      const ks = s === 'empty' ? [] : s === 'filled' && cur.length && seeded.current ? cur : seedKeys()
      seeded.current = true
      const f = s === 'error' ? ['k1'] : []
      setKeys(ks)
      setFailed(f)
      setWho(ks[0]?.id ?? '')
      if (s === 'loading') return setLog([logLine('\u00a0', <span className="sk" style={{ height: 12, width: 260, display: 'block' }} />)])
      place(placeAll(ks, f))
      setLog(LOGS[s]())
      setNote(s === 'filled')
    },
    [clear, place, setLog],
  )

  // The live workspace: its own keys, tasks and rules.
  useEffect(() => {
    if (!isLive) return
    if (!live) return apply('loading')
    const d = applyLive(live)
    clear()
    setDrilling(false)
    setHow('credit')
    setMode('filled')
    setNewId(null)
    setKeys(d.keys)
    setFailed(d.failed)
    setPins(d.pins)
    setOwnKey(live.rules.personalKeys)
    setAllFail(ALL_FAIL[live.rules.allFail])
    setWarnAt(`${live.rules.warnAt}% of its budget`)
    setWho(d.keys[0]?.id ?? '')
    place(placeAll(d.keys, d.failed))
    const n = live.tasks.filter((t) => t.key).length
    setLog([logLine('Now', d.keys.length ? `${n} tasks running on company keys. ${d.failed.length ? `${d.failed.length} of ${d.keys.length} providers aren’t answering.` : `All ${d.keys.length === 1 ? 'of them' : d.keys.length + ' providers'} are answering.`}` : 'No company keys yet. Tasks run on the hours included in your Team plan.')])
    setNote(true)
    loaded.current = true
    return () => applySample()
  }, [isLive, live, apply, clear, place, setLog])

  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) return
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      apply('loading')
      const t = setTimeout(() => apply('filled'), 600)
      return () => clearTimeout(t)
    }
    loaded.current = true
    apply(state)
  }, [state, apply, isLive])

  // Keep a moved key's arrow focused after a reorder.
  useLayoutEffect(() => {
    if (!focusAfter.current) return
    document.querySelector<HTMLElement>(focusAfter.current)?.focus()
    focusAfter.current = null
  })

  // ---------- the drill
  const stampAt = (clock: number) => (ms: number) => {
    const d = new Date(clock + ms)
    return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0')
  }

  const runDrill = () => {
    const k = keys.find((x) => x.id === who)
    if (!k || failed.includes(who)) return
    const h = drillHow
    // The server works out the same moves as a dry run, and logs the drill.
    if (live) providersApi.drill(ws, k.id, h).catch(fail)
    const stamp = stampAt(Date.now())
    const add = (ms: number, text: ReactNode, cls?: 'r' | 'g') => setLog((l) => [...l, logLine(stamp(ms), text, cls)])
    setHow(h)
    setDrilling(true)
    const f = [...failed, who]
    setFailed(f)
    setLog([
      logLine(
        stamp(0),
        <>
          <b style={{ fontWeight: 500 }}>Drill.</b> {keyName(k)} {FAIL_WHY[h]}.
        </>,
        'r',
      ),
    ])
    const on = TASKS.filter((t) => at[t.i] === who)
    const end = () => add(4200, `In a real outage we would now ${slackName ? `alert ${slackName} in Slack and email ` : 'email '}${people}. This drill sent nothing.`)
    later(500, () => {
      if (!on.length) {
        add(420, `Nothing was running on ${keyName(k)}. The relay skips it until it answers again.`)
        later(500, end)
        return
      }
      add(420, `Stopped sending new requests to ${PROVS[k.p].n}. ${on.length} running tasks keep their sandboxes, files and progress.`)
      later(700, () => {
        const { keys: ks } = S.current
        const moved = reroute(ks, f, true)
        const by: Record<string, number> = {}
        moved.forEach(([, , to]) => (by[to] = (by[to] || 0) + 1))
        const parts = Object.entries(by)
          .filter(([to]) => to !== 'wait')
          .map(([to, n]) => `${n} to ${logName(ks.find((x) => x.id === to)!)}`)
        if (parts.length) add(1100, 'Handing over at each task’s next step: ' + parts.join(', ') + '.')
        const dataNote = moved.some(([t, , to]) => t.g === 'data' && to !== 'wait') && ks.find((x) => x.p === 'oa' && !x.groups.includes('data'))
        if (dataNote) later(400, () => add(1300, 'Data tasks skipped OpenAI · shared because that key isn’t open to Data.'))
        later(moved.length * 55 + 900, () => {
          const w = by.wait || 0
          add(moved.length * 55 + 2100, `${moved.length - w} of ${on.length} handed over. None restarted. Longest pause 1.4 s.`, 'g')
          if (w) {
            const pinned = moved.find(([, , to]) => to === 'wait')?.[0].pin
            add(
              moved.length * 55 + 2150,
              `${w} task${w > 1 ? 's' : ''} waiting: ${pinned ? 'pinned to your endpoint, so they never go to an outside provider' : 'no healthy provider is open to their group'}.`,
            )
          }
          later(400, end)
        })
      })
    })
  }

  const endDrill = (ks = keys) => {
    clear()
    setFailed([])
    setDrilling(false)
    reroute(ks, [], true)
    setLog([logLine('Now', 'Drill over. Every provider is answering again and tasks went back to where they started.')])
  }

  // ---------- keys
  const move = (id: string, dir: -1 | 1) => {
    if (drilling) endDrill()
    const i = keys.findIndex((k) => k.id === id)
    const j = i + dir
    const next = keys.slice()
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    setKeys(next)
    setWho(next[0]!.id)
    if (live) providersApi.order(ws, next.map((k) => k.id)).catch(fail)
    focusAfter.current = `[data-mv="${dir}"][data-id="${id}"]`
    toast('New tasks now start on ' + keyName(next[0]!) + '. Running tasks finish where they are.')
  }

  const addKey = (nk: NewKey) => {
    const k: CompanyKey = { ...nk, id: added.current ?? 'k' + Date.now() }
    added.current = null
    const next = [...keys, k]
    setAddOpen(0)
    setKeys(next)
    if (state === 'empty') return setState('filled')
    setWho(next[0]!.id)
    place(placeAll(next, failed))
    setNewId(k.id)
    toast('Sealed. Nobody, admins included, can read this key again.')
    requestAnimationFrame(() => scroller?.querySelector(`[data-row="${k.id}"]`)?.scrollIntoView({ block: 'center' }))
  }

  const removeKey = () => {
    const i = keys.findIndex((k) => k.id === rmId)
    const k = keys[i]
    if (!k) return
    if (live) providersApi.remove(ws, k.id).catch(fail)
    const next = keys.filter((x) => x.id !== k.id)
    if (drilling) endDrill(next)
    setKeys(next)
    setWho(next[0]?.id ?? '')
    const f = drilling ? [] : failed.filter((x) => x !== k.id)
    place(placeAll(next, f))
    toast('Removed ' + keyName(k), () => {
      if (live) providersApi.restore(ws, k.id).catch(fail)
      const back = S.current.keys.slice()
      back.splice(i, 0, k)
      setKeys(back)
      setWho(back[0]!.id)
      place(placeAll(back, S.current.failed))
    })
  }

  const rotated = (id: string, tail: string) => {
    setKeys((ks) => ks.map((k) => (k.id === id ? { ...k, id: rotatedTo.current ?? k.id, tail, by: live ? 'You' : 'Akashdeep', on: 'Today' } : k)))
    rotatedTo.current = null
    toast('Rotated. The old key is retired here.')
  }

  const recheck = () => {
    setRechecking(true)
    if (live) {
      Promise.all(failed.map((id) => providersApi.checkSaved(ws, id)))
        .then((rs) => {
          setRechecking(false)
          const back = failed.filter((_, i) => !rs[i]!.ok)
          setFailed(back)
          reroute(S.current.keys, back, true)
          const msg = rs.find((r) => r.ok)?.message ?? rs[0]?.message ?? ''
          setLog([logLine('Now', msg, back.length ? 'r' : 'g')])
          if (!back.length) toast('Every key is answering. Tasks are moving home.')
        })
        .catch((e) => {
          setRechecking(false)
          fail(e)
        })
      return
    }
    later(1200, () => {
      setRechecking(false)
      setMode('filled')
      setFailed([])
      reroute(S.current.keys, [], true)
      setLog([logLine('Now', 'Anthropic · production is answering again. New tasks start there; running tasks move back at their next step.', 'g')])
      toast('Anthropic is back. Tasks are moving home.')
    })
  }

  const savePins = () => {
    const next = REPOS.filter((r) => pinPick.includes(r))
    if (live) providersApi.rules(ws, { pins: next }).catch(fail)
    setPins(next)
    place(placeAll(keys, failed))
    toast(next.length ? 'Saved. ' + next.join(' and ') + ' stay on your endpoint.' : 'No repositories pinned')
  }

  // ---------- tiles
  const sp = keys.reduce((a, k) => a + k.spend, 0)
  const bud = keys.reduce((a, k) => a + k.bud, 0)
  const req = keys.reduce((a, k) => a + k.req, 0)
  const running = live ? live.tasks.filter((t) => t.key).length : 23
  const pinnedN = live ? live.tasks.filter((t) => t.key && t.pinned).length : 4
  const tiles: [string, string, string][] = live
    ? [
        ['Spent this month', keys.length ? money(sp) : '$0', keys.length ? (bud ? `of ${money(bud)} in budgets · ${Math.round((sp / bud) * 100)}%` : 'No budgets set') : 'No company keys yet'],
        ['Requests this month', fmt(live.tiles.requests), keys.length ? `${new Date().toLocaleDateString('en-US', { month: 'short' })} 1 to today` : 'Tasks use included hours'],
        ['Hand-overs this month', String(live.tiles.handovers), keys.length ? (live.tiles.longestPauseMs ? `Longest pause ${(live.tiles.longestPauseMs / 1000).toFixed(1)} s · none restarted` : 'None restarted') : 'Nothing to hand over yet'],
        ['Running on company keys', String(running), keys.length ? `${pinnedN} pinned to your endpoint` : ''],
      ]
    : [
    ['Spent this month', keys.length ? money(sp) : '$0', keys.length ? `of ${money(bud)} in budgets · ${Math.round((sp / bud) * 100)}%` : 'No company keys yet'],
    ['Requests this month', fmt(req), keys.length ? 'Dec 1 to today' : 'Tasks use included hours'],
    ['Hand-overs this month', keys.length ? (mode === 'error' ? '4' : '3') : '0', keys.length ? 'Longest pause 2.1 s · none restarted' : 'Nothing to hand over yet'],
    ['Running on company keys', keys.length ? '23' : '0', keys.length ? '4 pinned to your endpoint' : ''],
      ]

  const rmKey = keys.find((k) => k.id === rmId)
  const rmIdx = rmKey ? keys.indexOf(rmKey) : -1
  const rmN = rmKey ? TASKS.filter((t) => at[t.i] === rmKey.id).length : 0
  const rotKey = keys.find((k) => k.id === rotId) ?? null
  const loading = mode === 'loading'

  return (
    <div className="wrap pg-providers">
      <AdminTop>
        <Link className="btn" to={route('/admin/audit')}>
          Key history
        </Link>
      </AdminTop>

      <div className="phead">
        <div className="tx">
          <h1>Company model keys</h1>
          <p>
            Keys the company adds once. Groups use them without ever seeing them, each key has its own budget, and when a provider fails, running tasks move on instead of stopping.
          </p>
        </div>
        <div className="acts">
          <button type="button" className="btn pri" onClick={() => setAddOpen(Date.now())}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M8 3v10M3 8h10" />
            </svg>
            Add a key
          </button>
        </div>
      </div>

      {state === 'error' && mode === 'error' && (
        <div className="errbox" style={{ marginBottom: 18, alignItems: 'flex-start' }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 2 }} aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </svg>
          <span className="sp">
            <b style={{ fontWeight: 500 }}>Anthropic · production ran out of credit at 13:48.</b>
            <br />
            <span style={{ color: 'var(--ink)', opacity: 0.8 }}>
              The relay handed 19 running tasks to the next providers in 1.8 s. None restarted. Add credit in your Anthropic account, then check again.
            </span>
          </span>
          <button type="button" className="btn sm" disabled={rechecking} onClick={recheck}>
            {rechecking ? (
              <>
                <span className="spin" />
                Checking
              </>
            ) : (
              'Check again'
            )}
          </button>
        </div>
      )}

      <Relay
        mode={mode}
        keys={keys}
        pins={pins}
        failed={failed}
        how={how}
        at={relay.at}
        inPool={relay.inPool}
        log={relay.log}
        drilling={drilling}
        who={who}
        onWho={setWho}
        drillHow={drillHow}
        onDrillHow={setDrillHow}
        onRun={runDrill}
        onEnd={() => endDrill()}
        onMove={move}
        onAdd={() => setAddOpen(Date.now())}
        showNote={note}
        dotRef={relay.dotRef}
      />

      <div className="card tiles">
        {loading
          ? [0, 1, 2, 3].map((i) => (
              <div className="tile" key={i}>
                <span className="sk" style={{ height: 12, width: 110 }} />
                <span className="sk" style={{ height: 24, width: 80, marginTop: 4 }} />
                <span className="sk" style={{ height: 10, width: 140, marginTop: 4 }} />
              </div>
            ))
          : tiles.map(([l, v, s]) => (
              <div className="tile" key={l}>
                <small>{l}</small>
                <b>{v}</b>
                <span>{s}</span>
              </div>
            ))}
      </div>

      <section className="sec mt" id="keys" aria-labelledby="hKeys" style={{ marginTop: 40 }}>
        <div className="shead">
          <div className="tx">
            <h2 id="hKeys">Company keys</h2>
            <p>Write-only. Once a key is saved it is sealed: nobody, admins included, can read it again. Spend is billed to your company by each provider, not by {NAME}.</p>
          </div>
        </div>
        <KeyList mode={mode} keys={keys} failed={failed} newId={newId} onAdd={() => setAddOpen(Date.now())} onRotate={setRotId} onRemove={setRmId} />
      </section>

      <section className={keys.length || loading ? 'sec' : 'sec hidden'} id="health" aria-labelledby="hHealth">
        <div className="shead">
          <div className="tx">
            <h2 id="hHealth">Health, last 30 days</h2>
            <p>Measured from your own tasks' requests, not from each provider's status page.</p>
          </div>
        </div>
        <HealthList mode={mode} keys={keys} failed={failed} health={live?.health} />
      </section>

      <section className="sec" id="rules" aria-labelledby="hRules">
        <div className="shead">
          <div className="tx">
            <h2 id="hRules">Rules</h2>
          </div>
        </div>
        <div className="card">
          <div className="row">
            <div className="rl">
              <b>Pinned repositories</b>
              <small>These only ever use your company endpoint. If it stops answering, their tasks wait instead of falling back to a provider outside the company.</small>
              <div className="chips" style={{ marginTop: 6 }}>
                {loading ? null : pins.length ? (
                  pins.map((r) => (
                    <span className="tag mono" key={r}>
                      {r}
                    </span>
                  ))
                ) : (
                  <span className="muted" style={{ fontSize: 13 }}>
                    None. Every repository may use any provider its group may use.
                  </span>
                )}
              </div>
            </div>
            <div className="rc">
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setPinPick(pins)
                  setPinOpen(true)
                }}
              >
                Edit
              </button>
            </div>
          </div>
          <div className="row">
            <div className="rl">
              <b>People may use their own provider key</b>
              <small>The “Your provider key” route. Their spend stays on their own account and never touches company budgets.</small>
            </div>
            <div className="rc">
              <Switch
                checked={ownKey}
                label="People may use their own provider key"
                onChange={(on) => {
                  setOwnKey(on)
                  if (live) providersApi.rules(ws, { personalKeys: on }).catch(fail)
                  toast(on ? 'People may add their own provider key again' : 'Only company keys from now on. Personal keys stop at each task’s next step.')
                }}
              />
            </div>
          </div>
          <div className="row">
            <div className="rl">
              <b>When every provider in the relay fails</b>
              <small>Rare, but decide now rather than at 2 a.m.</small>
            </div>
            <div className="rc">
              <select className="sel" style={{ width: 'auto' }} aria-label="When every provider fails" value={allFail}
                onChange={(e) => {
                  setAllFail(e.target.value)
                  if (live) providersApi.rules(ws, { allFail: e.target.value === ALL_FAIL.hours ? 'hours' : 'pause' }).catch(fail)
                }}
              >
                <option>Pause tasks and tell whoever started them</option>
                <option>Use the hours included in the Team plan</option>
              </select>
            </div>
          </div>
          <div className="row">
            <div className="rl">
              <b>Warn admins when a key reaches</b>
              <small>Sent to the {admins} {admins === 1 ? 'owner or admin' : 'owners and admins'}{slackName ? <>, and to {slackName} in Slack</> : null}.</small>
            </div>
            <div className="rc">
              <select className="sel" style={{ width: 'auto' }} aria-label="Warn at" value={warnAt}
                onChange={(e) => {
                  setWarnAt(e.target.value)
                  if (live) providersApi.rules(ws, { warnAt: parseInt(e.target.value, 10) }).catch(fail)
                }}
              >
                <option>70% of its budget</option>
                <option>80% of its budget</option>
                <option>90% of its budget</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <AddKeyDialog
        key={addOpen}
        open={addOpen > 0}
        onClose={() => setAddOpen(0)}
        onAdd={addKey}
        check={live ? (p, k, u) => providersApi.check(ws, p, k, u) : undefined}
        save={
          live
            ? async (nk) => {
                const all = nk.groups.length === GROUPS.length
                const r = await providersApi.add(ws, { provider: nk.p, label: nk.label, key: nk.secret ?? '', baseUrl: nk.url, groups: all ? [] : nk.groups, budget: nk.bud || null, atBudget: AT_ID(nk.at) })
                added.current = r.id
                // Its prices, so spend counts against the budget.
                if (nk.priceIn !== undefined || nk.priceOut !== undefined) await providersApi.price(ws, r.id, nk.priceIn, nk.priceOut)
              }
            : undefined
        }
      />

      <RotateDialog
        target={rotKey}
        running={rotKey ? TASKS.filter((t) => at[t.i] === rotKey.id).length : 0}
        onClose={() => setRotId(null)}
        onRotated={rotated}
        rotate={
          live
            ? async (id, k) => {
                const r = await providersApi.rotate(ws, id, k)
                rotatedTo.current = r.id
              }
            : undefined
        }
      />

      <Dialog
        open={rmKey != null}
        onClose={() => setRmId(null)}
        title={rmKey ? `Remove ${keyName(rmKey)}?` : ''}
        sub={
          rmKey &&
          (rmN
            ? `${rmN} running tasks hand over to ${keys[rmIdx + 1] ? keyName(keys[rmIdx + 1]!) : 'the next provider their group may use'} at their next step. `
            : 'Nothing is running on it. ') + 'The key is deleted for good; to use it again, paste it again.'
        }
        onSubmit={(v) => {
          if (v === 'ok') removeKey()
        }}
        actions={
          <>
            <button className="btn" value="cancel">
              Keep it
            </button>
            <button className="btn redfill" value="ok">
              Remove key
            </button>
          </>
        }
      />

      <Dialog
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        title="Pinned repositories"
        sub={
          <>
            Pinned repositories only use your company endpoint, <span className="mono">inference.kirana.example</span>. Their code never goes to an outside provider.
          </>
        }
        onSubmit={(v) => {
          if (v === 'ok') savePins()
        }}
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className="btn pri" value="ok">
              Save
            </button>
          </>
        }
      >
        <div className="gchk">
          {REPOS.map((r) => (
            <label key={r}>
              <input type="checkbox" checked={pinPick.includes(r)} onChange={(e) => setPinPick((p) => (e.target.checked ? [...p, r] : p.filter((x) => x !== r)))} />
              <span className="mono">{r}</span>
            </label>
          ))}
        </div>
      </Dialog>

      {toastNode}
      <PreviewBar states={STATES} value={state} onChange={setState} />
    </div>
  )
}
