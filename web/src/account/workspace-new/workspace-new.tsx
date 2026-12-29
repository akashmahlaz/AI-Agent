import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { errText, wsApi } from '@/app/org/api'
import { DESIGN_TOOLS, usePreview } from '@/app/ui-kit/preview'
import { route } from '@/app/org/routes'
import { getUser } from '@/lib/api'
import { AccountPage, AuBar } from '../au-bar'
import { useToast } from '../toast'
import { reducedMotion } from '../util'
import { Art, MobileBar, type SettleTarget } from './art'
import { StepCompany, StepGitHub, StepPeople, StepPlan, StepRules } from './steps'
import { allGroups, groupCount, initial, people, PREVIEW, seatsOf, type Pay, type PreviewState, type WsState } from './state'
import {
  CAPS,
  EXTRA_C,
  FIRST_PICK,
  ghRepos,
  setGh,
  GROUP_COLOR,
  HOST,
  PRICE,
  STEPS,
  TAKEN,
  emails,
  ghOrg,
  budgetOf,
  n0,
  slugify,
  validE,
  type Rules,
} from './workspace-new.data'
import { Check } from './icons'
import './workspace-new.css'

/**
 * Create a company workspace (workspace-new.html): name and address,
 * the first groups, GitHub and repositories, who pays, the first rules, and
 * the ready workspace, with a picture of it assembling on the right. Opened
 * plainly (the Start state) it is live: the address is checked with the
 * server, repositories come from the person's GitHub, Create workspace makes
 * it, and Open sends the held invitations. The other states are samples.
 */
export function WorkspaceNewPage() {
  const [preview, setPreview] = usePreview(PREVIEW)
  const [toastNode, toast] = useToast()
  const [email] = useState(() => getUser()?.email ?? '')
  return (
    <AccountPage
      bar={
        <AuBar>
          <span className="alt wn-alt">
            Signed in as <b>{email}</b>
          </span>
        </AuBar>
      }
    >
      <Setup key={preview} preview={preview} toast={toast} />
      {toastNode}
      {DESIGN_TOOLS && (
        <div className="wn-pv" role="group" aria-label="Preview a state of this page">
          <span>Preview</span>
          <div className="seg">
            {PREVIEW.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={k === preview} onClick={() => setPreview(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}
    </AccountPage>
  )
}

/** The part of the picture that settles after each step's Continue. */
const SETTLE: SettleTarget[] = ['wt', 'groups', 'repos', 'foot', 'frame']

function Setup({ preview, toast }: { preview: PreviewState; toast: (t: string) => void }) {
  const search: { plan?: string } = useSearch({ strict: false })
  const [s, setS] = useState<WsState>(() => {
    const first = initial(preview)
    return preview === 'start' && search.plan === 'trial' ? { ...first, pay: 'trial' } : first
  })
  // The Start state is the real thing.
  const live = preview === 'start'
  const [createdId, setCreatedId] = useState<string | null>(null)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const up = useCallback((p: Partial<WsState> | ((s: WsState) => Partial<WsState>)) => setS((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) })), [])
  const [nameErr, setNameErr] = useState(false)
  const [forceBad, setForceBad] = useState(false)
  const [emailErr, setEmailErr] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [estKey, setEstKey] = useState(0)
  const [pop, setPop] = useState<string | null>(null)
  const [settled, setSettled] = useState<SettleTarget | null>(null)
  const stepRef = useRef<HTMLDivElement>(null)
  const focusGroup = useRef<string | null>(null)

  // timers: cleared when the page or the preview state changes
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const later = useCallback((f: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t)
      f()
    }, ms)
    timers.current.add(t)
    return t
  }, [])
  useEffect(() => {
    const all = timers.current
    return () => all.forEach(clearTimeout)
  }, [])

  const settle = (t: SettleTarget) => {
    setSettled(null)
    requestAnimationFrame(() => requestAnimationFrame(() => setSettled(t)))
  }

  const created = s.phase === 'ready'
  const seats = seatsOf(s)
  const pay: Pay = s.pay === 'invoice' && seats < 20 ? 'card' : s.pay
  const r = s.rules
  const bud = budgetOf(r.bud)

  // move between steps
  const show = (i: number) => {
    up((s) => ({ step: i, max: Math.max(s.max, i) }))
    scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  useEffect(() => {
    if (s.step >= 5) return
    const t = setTimeout(() => {
      if (innerWidth <= 980) return
      const f = stepRef.current?.querySelector<HTMLElement>('input:not([type=radio]):not([type=checkbox]), textarea')
      f?.focus({ preventScroll: true })
    }, 60)
    return () => clearTimeout(t)
  }, [s.step])

  // 1. company: the address follows the name until you edit it, and is checked as you type
  const slugTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(slugTimer.current), [])
  const checkSlug = (slug: string) => {
    clearTimeout(slugTimer.current)
    setForceBad(false)
    if (!slug) return up({ slugSt: 'idle' })
    up({ slugSt: 'checking' })
    slugTimer.current = setTimeout(
      () => {
        if (slug.length < 3) return up({ slugSt: 'short' })
        if (!live) return up({ slugSt: TAKEN.includes(slug) ? 'taken' : 'ok' })
        // The server says whether the address is free (unique, not reserved).
        wsApi.slugAvailable(slug).then(
          (r) => setS((cur) => (cur.slug === slug ? { ...cur, slugSt: r.available ? 'ok' : 'taken' } : cur)),
          () => setS((cur) => (cur.slug === slug ? { ...cur, slugSt: 'idle' } : cur)),
        )
      },
      reducedMotion() ? 0 : 420,
    )
  }
  const onName = (v: string) => {
    setNameErr(false)
    if (s.slugEdited) return up({ name: v })
    const slug = slugify(v)
    up({ name: v, slug, slugText: slug })
    checkSlug(slug)
  }
  const onSlug = (raw: string) => {
    const text = slugify(raw.replace(/\s/g, '-')) + (/-$/.test(raw) ? '-' : '')
    const slug = text.replace(/-$/, '')
    up({ slugEdited: true, slugText: text, slug })
    checkSlug(slug)
  }
  const onPick = (slug: string) => {
    up({ slug, slugText: slug, slugEdited: true })
    checkSlug(slug)
  }

  // 2. people
  const shownAll = (groups: WsState['groups']) => Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, { ...g, shown: g.e }]))
  const onToggle = (id: string) => {
    const on = !s.groups[id]
    const groups = { ...s.groups }
    if (on) groups[id] = { e: '', shown: '' }
    else delete groups[id]
    up({ groups: shownAll(groups) })
    if (on) {
      setPop(id)
      focusGroup.current = id
    }
  }
  useEffect(() => {
    const id = focusGroup.current
    if (!id) return
    focusGroup.current = null
    stepRef.current?.querySelector<HTMLTextAreaElement>(`.grw[data-g="${id}"] textarea`)?.focus()
  }, [s.groups])
  const onAdd = () => {
    const v = newName.trim()
    if (!v) return document.getElementById('newgIn')?.focus()
    if (allGroups(s).some((g) => g.n.toLowerCase() === v.toLowerCase())) return toast(`There's already a group called ${v}`)
    const id = 'x' + s.extra.length
    up({ extra: [...s.extra, { id, n: v, c: EXTRA_C[s.extra.length % EXTRA_C.length]! }], groups: shownAll({ ...s.groups, [id]: { e: '', shown: '' } }) })
    setNewName('')
    setNewOpen(false)
    setPop(id)
  }
  const onEmails = (id: string, e: string) => {
    setPop(null)
    up((s) => ({ groups: { ...s.groups, [id]: { ...s.groups[id]!, e } } }))
  }
  const onBlurEmails = (id: string) => up((s) => ({ groups: shownAll(s.groups) }))

  // 3. GitHub
  /** Live: the person's repositories, once their GitHub is connected. */
  const loadRepos = async () => {
    const st = await api<{ connected: boolean; login?: string | null }>('/integrations/github/status')
    if (!st.connected) return false
    const r = await api<{ repos: { full_name: string; private: boolean; default_branch: string }[] }>('/integrations/github/repos?all=1')
    const org = r.repos[0]?.full_name.split('/')[0] ?? st.login ?? 'GitHub'
    setGh(
      r.repos.map((x) => ({ name: x.full_name, d: `${x.private ? 'Private' : 'Public'} · ${x.default_branch}` })),
      org,
    )
    up((s) => ({ gh: 'ok', repos: s.repos.length ? s.repos : r.repos.slice(0, 4).map((x) => x.full_name) }))
    toast(`Connected to ${org} on GitHub`)
    return true
  }
  const ghPoll = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  useEffect(() => () => clearInterval(ghPoll.current), [])
  const connectGh = (fail: boolean) => {
    up({ gh: 'wait' })
    if (live && !fail) {
      // Already connected: straight to the list. Otherwise GitHub opens in a
      // new tab to install the app, and this page waits for it.
      void loadRepos()
        .then(async (ok) => {
          if (ok) return
          const { url } = await api<{ url: string }>('/integrations/github/connect')
          window.open(url, '_blank', 'noopener')
          clearInterval(ghPoll.current)
          let tries = 0
          ghPoll.current = setInterval(() => {
            if (++tries > 100) {
              clearInterval(ghPoll.current)
              return up({ gh: 'pending' })
            }
            void loadRepos().then((done) => done && clearInterval(ghPoll.current), () => {})
          }, 3000)
        })
        .catch((e: unknown) => {
          up({ gh: 'pending' })
          toast(errText(e))
        })
      return
    }
    later(
      () => {
        if (fail) return up({ gh: 'pending' })
        up((s) => ({ gh: 'ok', repos: s.repos.length ? s.repos : FIRST_PICK }))
        toast('Connected to kirana-labs on GitHub')
      },
      reducedMotion() ? 100 : 1400,
    )
  }
  useEffect(() => {
    // The GitHub error preview: the first install needs an owner's approval.
    if (preview === 'error') connectGh(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const onRepo = (n: string, on: boolean) => {
    up((s) => ({ repos: on ? ghRepos(allGroups(s)).map((r) => r[0]).filter((x) => x === n || s.repos.includes(x)) : s.repos.filter((x) => x !== n) }))
    setPop(on ? n : null)
  }
  const onLater = () => {
    up((s) => ({ gh: 'later', built: s.built.map((b, j) => b || j === 2) }))
    show(3)
    setEstKey((k) => k + 1)
  }

  // Continue
  const advanceRef = useRef<() => void>(() => {})
  const valid = (i: number) => {
    if (i === 0) {
      if (!s.name.trim()) {
        setNameErr(true)
        document.getElementById('cName')?.focus()
        return false
      }
      if (s.slugSt !== 'ok') {
        setForceBad(true)
        document.getElementById('cSlug')?.focus()
        if (s.slug && !TAKEN.includes(s.slug) && s.slug.length >= 3) later(() => advanceRef.current(), 480)
        return false
      }
    }
    if (i === 1) {
      if (!groupCount(s)) {
        toast('Pick at least one group, or skip this step')
        return false
      }
      if (Object.values(s.groups).some((g) => g.e.split(/[\s,;]+/).some((x) => x.trim() && !validE(x.trim())))) {
        up({ groups: shownAll(s.groups) })
        toast('Fix the address marked in red first')
        return false
      }
    }
    if (i === 3 && pay !== 'trial' && !validE(s.email.trim())) {
      setEmailErr(true)
      document.getElementById('bEmail')?.focus()
      return false
    }
    return true
  }
  const advance = () => {
    const i = s.step
    if (!valid(i)) return
    up((s) => ({ built: s.built.map((b, j) => b || j === i), pay }))
    setPop(null)
    settle(SETTLE[i]!)
    show(i + 1)
    if (i + 1 === 3) setEstKey((k) => k + 1)
  }
  advanceRef.current = advance
  const skip = () => {
    up((s) => ({ built: s.built.map((b, j) => b || j === 1) }))
    settle('groups')
    show(2)
  }

  // Create workspace
  const create = () => {
    up((s) => ({ built: s.built.map(() => true), phase: 'creating', build: ['', '', '', '', ''], pay }))
    settle('frame')
    show(5)
    const step = reducedMotion() ? 80 : 520
    for (let j = 0; j < 5; j++) {
      later(() => up((s) => ({ build: s.build.map((b, k) => (k === j ? 'on' : b)) })), j * step)
      later(() => up((s) => ({ build: s.build.map((b, k) => (k === j ? 'ok' : b)) })), j * step + step * 0.85)
    }
    const shownAt = Date.now()
    const done = () => later(() => up({ phase: 'ready' }), Math.max(0, 5 * step + 150 - (Date.now() - shownAt)))
    if (!live) return done()
    // Live: everything in one call; invitations wait until Open.
    const picked = ghRepos(allGroups(s)).filter(([n]) => s.repos.includes(n))
    const body = {
      name: s.name.trim(),
      slug: s.slug,
      emailDomain: s.dom.trim() || null,
      groups: allGroups(s)
        .filter((g) => s.groups[g.id])
        .map((g) => ({ name: g.n, colour: g.c, emails: emails(s.groups[g.id]!.e).filter(validE), repos: picked.filter(([, , gs]) => gs.includes(g.id)).map(([n]) => n) })),
      repos: s.gh === 'ok' ? s.repos : [],
      plan: pay === 'trial' ? 'trial' : 'team',
      period: s.period === 'y' ? 'yearly' : 'monthly',
      billingEmail: pay === 'trial' ? null : s.email.trim(),
      rules: { review: r.review, parallel: r.par, network: r.net, route: r.route, budget: bud },
    }
    const call = createdId
      ? wsApi.update(createdId, { name: body.name, emailDomain: body.emailDomain ?? '', billingEmail: body.billingEmail ?? '' }).then(() => ({ id: createdId }))
      : wsApi.create(body)
    call.then(
      (w) => {
        setCreatedId(w.id)
        void qc.invalidateQueries({ queryKey: ['workspaces'] })
        done()
      },
      (e: unknown) => {
        up({ phase: 'form', step: 4 })
        toast(errText(e))
      },
    )
  }
  /** Live: open it. The held invitations go out and it becomes the current workspace. */
  const openIt = () => {
    if (!createdId) return void navigate({ to: '/chat' })
    wsApi.open(createdId).then(
      async (r) => {
        await qc.invalidateQueries({ queryKey: ['workspaces'] })
        await qc.invalidateQueries({ queryKey: ['conversations'] })
        if (r.invitesSent) toast(`Sent ${r.invitesSent} ${r.invitesSent === 1 ? 'invitation' : 'invitations'}`)
        void navigate({ to: '/chat' })
      },
      (e: unknown) => toast(errText(e)),
    )
  }
  const change = (i: number) => {
    up({ phase: 'form' })
    show(i)
  }

  // the picture
  const groupsOn = allGroups(s)
    .filter((g) => s.groups[g.id])
    .map((g) => ({ g, e: s.groups[g.id]!.e }))
  const reposOn = ghRepos(allGroups(s))
    .filter((x) => s.repos.includes(x[0]))
    .map(([name, , g]) => ({ name: name.split('/').pop() ?? name, colors: g.filter((x) => s.groups[x]).map((x) => GROUP_COLOR[x] ?? allGroups(s).find((y) => y.id === x)?.c ?? '#9aa0ad') }))
  const chips = ['main protected', r.review ? 'human review' : 'no human review', r.net ? 'network closed' : 'network open', `${r.par} tasks each`, r.route, `$${n0(bud)} budget`]
  const capText = s.step === 5 && !created ? 'Switching on the lights' : CAPS[s.step]!

  return (
    <main className="pg-new">
      <section className="left" aria-labelledby="wn-h1">
        <div className="inner">
          <MobileBar name={s.name} slug={s.slug} built={s.built} />
          <ol className="steps" aria-label="Steps">
            {STEPS.map((l, j) => (
              <li key={l} className={j === s.step ? 'now' : j <= s.max ? 'done' : undefined}>
                <button
                  type="button"
                  onClick={() => {
                    if (j <= s.max && j !== s.step && j < 5 && s.phase === 'form') show(j)
                  }}
                >
                  {l}
                </button>
              </li>
            ))}
          </ol>
          <div key={s.step} ref={stepRef} className="step on">
            {s.step === 0 && (
              <StepCompany
                s={s}
                nameErr={nameErr}
                addrBad={forceBad || s.slugSt === 'short' || s.slugSt === 'taken'}
                onName={onName}
                onSlug={onSlug}
                onDom={(v) => up({ dom: v.trim().toLowerCase() })}
                onPick={onPick}
                next={advance}
              />
            )}
            {s.step === 1 && (
              <StepPeople
                s={s}
                newOpen={newOpen}
                newName={newName}
                onToggle={onToggle}
                onOpenNew={() => setNewOpen(true)}
                onNewName={setNewName}
                onAdd={onAdd}
                onCloseNew={() => setNewOpen(false)}
                onEmails={onEmails}
                onBlur={onBlurEmails}
                back={() => show(0)}
                skip={skip}
                next={advance}
              />
            )}
            {s.step === 2 && <StepGitHub s={s} onConnect={() => connectGh(false)} onRepo={onRepo} onLater={onLater} back={() => show(1)} next={advance} />}
            {s.step === 3 && (
              <StepPlan
                s={s}
                pay={pay}
                estKey={estKey}
                emailErr={emailErr}
                onPeriod={(period) => {
                  up({ period })
                  setEstKey((k) => k + 1)
                }}
                onPay={(p) => {
                  up({ pay: p })
                  setEstKey((k) => k + 1)
                }}
                onEmail={(v) => {
                  up({ email: v })
                  setEmailErr(false)
                }}
                back={() => show(2)}
                next={advance}
              />
            )}
            {s.step === 4 && (
              <StepRules
                s={s}
                onRules={(p: Partial<Rules>) => up((s) => ({ rules: { ...s.rules, ...p } }))}
                onBudgetBlur={() => up((s) => ({ rules: { ...s.rules, bud: budgetOf(s.rules.bud) ? n0(budgetOf(s.rules.bud)) : '' } }))}
                back={() => show(3)}
                create={create}
              />
            )}
            {s.step === 5 && <StepReady s={s} pay={pay} onChange={change} onOpen={live ? openIt : undefined} />}
          </div>
        </div>
      </section>
      <Art
        name={s.name}
        slug={s.slug}
        groups={groupsOn}
        repos={reposOn}
        seats={seats}
        planOn={s.built[3]!}
        trial={pay === 'trial'}
        price={PRICE[s.period]}
        chips={chips}
        rulesOn={s.built[4]!}
        lights={created}
        pop={pop}
        settled={settled}
        capText={capText}
        capDone={s.step === 5 && created}
        built={s.built}
      />
    </main>
  )
}

/** 6. Creating, then ready: what was set up, each part with a way back to change it. */
function StepReady({ s, pay, onChange, onOpen }: { s: WsState; pay: Pay; onChange: (i: number) => void; onOpen?: () => void }) {
  const nm = s.name.trim() || 'Kirana Labs'
  const gs = allGroups(s).filter((g) => s.groups[g.id])
  const seats = seatsOf(s)
  const r = s.rules
  const bud = n0(budgetOf(r.bud))
  const slug = s.slug || 'kirana-labs'
  const items: [k: string, b: string, sub: string][] = [
    ['Workspace', nm, `${HOST}${slug}${s.dom ? ` · ${s.dom} can ask to join` : ''}`],
    ['People', `${gs.length} ${gs.length === 1 ? 'group' : 'groups'}, ${seats - 1} ${seats - 1 === 1 ? 'invitation' : 'invitations'} ready`, gs.map((g) => g.n).join(', ') || 'Just you for now'],
    [
      'Code',
      s.gh === 'ok' ? `${s.repos.length} repositories from ${ghOrg()}` : 'GitHub waiting for approval',
      s.gh === 'ok'
        ? s.repos.slice(0, 3).map((x) => x.split('/').pop()).join(', ') + (s.repos.length > 3 ? ` and ${s.repos.length - 3} more` : '')
        : 'Wei Chen approves on GitHub; then pick repositories',
    ],
    [
      'Plan',
      pay === 'trial' ? '14-day trial' : `Team · ${seats} seats · $${n0(seats * PRICE[s.period])} a month`,
      pay === 'trial' ? 'No payment details yet' : pay === 'invoice' ? `Invoice to ${s.email}` : `Company card, set up next · invoices to ${s.email}`,
    ],
    [
      'Rules',
      `${6 - (r.review ? 0 : 1) - (r.net ? 0 : 1)} safe defaults on`,
      `main protected · ${r.review ? 'human review' : 'no human review'} · ${r.par} tasks each · ${r.route} · $${bud} budget`,
    ],
  ]
  const build = [
    `Reserving ${HOST}${slug}`,
    `Making ${groupCount(s) || 'your'} groups and ${people(s)} invitations`,
    s.gh === 'ok' ? `Linking ${s.repos.length} repositories` : 'Saving the GitHub request',
    'Setting up billing',
    'Applying the rules',
  ]
  const creating = s.phase === 'creating'
  return (
    <>
      <span className="kicker">{creating ? 'CREATING' : 'READY'}</span>
      <h1 className="st-h" id="wn-h1">
        {creating ? `Building ${nm}…` : `${nm} is ready.`}
      </h1>
      <p className="st-sub">
        {creating
          ? 'This takes a few seconds. Nothing is sent to anyone yet.'
          : 'Everything below is in place. Invitations go out the moment you open the workspace; nothing has been sent yet.'}
      </p>
      {creating ? (
        <ul className="build">
          {build.map((t, j) => (
            <li key={t} className={s.build[j] || undefined}>
              <span className="bi">{s.build[j] === 'ok' ? <Check /> : <span className="spin" style={{ opacity: s.build[j] === 'on' ? 1 : 0 }} />}</span>
              {t}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <div className="wn-block">
            <ul className="done-list">
              {items.map(([k, b, sub], i) => (
                <li key={k}>
                  <span className="ci">
                    <Check />
                  </span>
                  <span>
                    <b style={{ fontWeight: 500 }}>{b}</b>
                    <small>{sub}</small>
                  </span>
                  <button type="button" aria-label={`Change ${k}`} onClick={() => onChange(i)}>
                    Change
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="foot">
            <Link className="btn ghost" to={route('/admin')}>
              Workspace settings
            </Link>
            {onOpen ? (
              <button type="button" className="btn next" onClick={onOpen}>
                Open {nm}
              </button>
            ) : (
              <Link className="btn next" to={route('/chat')}>
                Open {nm}
              </Link>
            )}
          </div>
        </>
      )}
    </>
  )
}
