import { PLANS, TRIAL_CREDITS } from '@/lib/plans'
import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { GROUP_COLOR, GROUP_NAME, HOST, ghOrg, ghRepos, PARALLEL, PRICE, ROUTES, emails, n0, validE, type GroupOpt, type Rules } from './workspace-new.data'
import { allGroups, groupCount, people, seatsOf, type Pay, type Period, type WsState } from './state'
import { Check, GitHub, Lock, Plus, Warn } from './icons'

const ADDR_HINT = 'Letters, numbers and dashes. People open the workspace here.'

/** A step's kicker, heading and line under it. */
function Head({ k, h, sub, id }: { k: string; h: string; sub: ReactNode; id?: string }) {
  return (
    <>
      <span className="kicker">{k}</span>
      <h1 className="st-h" id={id}>
        {h}
      </h1>
      <p className="st-sub">{sub}</p>
    </>
  )
}

/** Enter in a text box moves on, as Continue does. */
export const enterNext = (next: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    next()
  }
}

// 1. company

export function StepCompany(p: {
  s: WsState
  nameErr: boolean
  addrBad: boolean
  onName: (v: string) => void
  onSlug: (v: string) => void
  onDom: (v: string) => void
  onPick: (slug: string) => void
  next: () => void
}) {
  const { s } = p
  const msg =
    s.slugSt === 'short' ? ['err', 'Use at least 3 characters.'] : s.slugSt === 'taken' ? ['err', `${HOST}${s.slug} belongs to another workspace.`] : ['hint', ADDR_HINT]
  const onEnter = enterNext(p.next)
  return (
    <>
      <Head k="STEP 1 OF 5" id="wn-h1" h="Name your company." sub="This is the workspace your teams will share. Watch it take shape on the right as you answer." />
      <div className="wn-block">
        <div className="field">
          <label htmlFor="cName">Company name</label>
          <input
            className="input"
            id="cName"
            autoComplete="organization"
            placeholder="Kirana Labs"
            maxLength={40}
            value={s.name}
            aria-invalid={p.nameErr || undefined}
            onChange={(e) => p.onName(e.target.value)}
            onKeyDown={onEnter}
          />
          {p.nameErr && <span className="err">Give your workspace a name.</span>}
        </div>
        <div className="field">
          <label htmlFor="cSlug">Workspace address</label>
          <div className={cx('addr', p.addrBad && 'bad')}>
            <span>{HOST}</span>
            <input
              id="cSlug"
              autoComplete="off"
              spellCheck={false}
              placeholder="kirana-labs"
              maxLength={32}
              aria-describedby="slugMsg"
              value={s.slugText}
              onChange={(e) => p.onSlug(e.target.value)}
              onKeyDown={onEnter}
            />
            <span className="st">
              {s.slugSt === 'checking' && <span className="spin" />}
              {s.slugSt === 'taken' && <span style={{ color: '#c63d3d' }}>Taken</span>}
              {s.slugSt === 'ok' && (
                <span style={{ color: '#178a4c', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  <Check />
                  Available
                </span>
              )}
            </span>
          </div>
          <span className={msg[0]} id="slugMsg">
            {msg[1]}
          </span>
          {s.slugSt === 'taken' && (
            <div className="suggest">
              Try{' '}
              {['-labs', '-team', '-hq'].map((x) => (
                <button key={x} type="button" onClick={() => p.onPick(s.slug + x)}>
                  {s.slug + x}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="field">
          <label htmlFor="cDom">
            Company email domain <span style={{ fontWeight: 400, color: 'var(--faint)' }}>Optional</span>
          </label>
          <input
            className="input mono"
            id="cDom"
            placeholder="kirana.example"
            autoComplete="off"
            spellCheck={false}
            style={{ fontSize: 14 }}
            value={s.dom}
            onChange={(e) => p.onDom(e.target.value)}
            onKeyDown={onEnter}
          />
          <span className="hint">Anyone with this email can ask to join. You approve each one. You can switch on single sign-on later.</span>
        </div>
      </div>
      <div className="foot">
        <button className="btn next" type="button" onClick={p.next}>
          Continue
        </button>
      </div>
    </>
  )
}

// 2. people

export function StepPeople(p: {
  s: WsState
  newOpen: boolean
  newName: string
  onToggle: (id: string) => void
  onOpenNew: () => void
  onNewName: (v: string) => void
  onAdd: () => void
  onCloseNew: () => void
  onEmails: (id: string, v: string) => void
  onBlur: (id: string) => void
  back: () => void
  skip: () => void
  next: () => void
}) {
  const { s } = p
  const n = groupCount(s)
  const on = allGroups(s).filter((g) => s.groups[g.id])
  const dom = s.dom.trim().toLowerCase()
  return (
    <>
      <Head
        k="STEP 2 OF 5"
        h="Invite your first groups."
        sub="Groups decide who works where. Start with the teams you have; invitations go out when you open the workspace."
      />
      <div className="wn-block">
        <div>
          <div className="lab" style={{ marginBottom: 10 }}>
            Groups{' '}
            <small>
              {n} {n === 1 ? 'group' : 'groups'} · {people(s)} invited
            </small>
          </div>
          <div className="gchips">
            {allGroups(s).map((g) => (
              <button key={g.id} type="button" className="gchip" aria-pressed={!!s.groups[g.id]} onClick={() => p.onToggle(g.id)}>
                <i style={{ background: g.c }} />
                {g.n}
                <span className="x" aria-hidden="true">
                  ×
                </span>
              </button>
            ))}
            <button type="button" className="gchip add" onClick={p.onOpenNew}>
              <Plus />
              Another group
            </button>
          </div>
        </div>
        {p.newOpen && (
          <div className="newg">
            <input
              className="input"
              id="newgIn"
              autoFocus
              placeholder="Group name, for example QA"
              maxLength={24}
              style={{ height: 38 }}
              value={p.newName}
              onChange={(e) => p.onNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  p.onAdd()
                }
                if (e.key === 'Escape') p.onCloseNew()
              }}
            />
            <button className="btn sm ghost" type="button" onClick={p.onAdd}>
              Add
            </button>
          </div>
        )}
        <div className="gl">
          {on.map((g) => (
            <GroupRow key={g.id} g={g} e={s.groups[g.id]!.e} shown={s.groups[g.id]!.shown} dom={dom} onEmails={p.onEmails} onBlur={p.onBlur} />
          ))}
        </div>
        <p className="hint">
          Use your company email addresses. Leads can invite the rest of their group later, or sync everyone from Okta, Google Workspace or Microsoft Entra ID.
        </p>
      </div>
      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.back}>
          Back
        </button>
        <button className="btn ghost plainbtn" type="button" onClick={p.skip}>
          Skip for now
        </button>
        <button className="btn next" type="button" onClick={p.next}>
          Continue
        </button>
      </div>
    </>
  )
}

function GroupRow({
  g,
  e,
  shown,
  dom,
  onEmails,
  onBlur,
}: {
  g: GroupOpt
  e: string
  shown: string
  dom: string
  onEmails: (id: string, v: string) => void
  onBlur: (id: string) => void
}) {
  const list = emails(shown)
  const bad = list.filter((x) => !validE(x))
  const out = dom ? list.filter((x) => validE(x) && !x.endsWith('@' + dom)) : []
  return (
    <div className="grw" data-g={g.id}>
      <div className="gh">
        <i style={{ background: g.c }} />
        <b>{g.n}</b>
        <small>{emails(e).filter(validE).length} invited</small>
      </div>
      <textarea
        rows={2}
        placeholder="Email addresses, separated by commas"
        aria-label={`Emails to invite to ${g.n}`}
        value={e}
        onChange={(ev) => onEmails(g.id, ev.target.value)}
        onBlur={() => onBlur(g.id)}
      />
      {bad.length ? (
        <span className="gw" style={{ color: '#c63d3d' }}>
          {bad[0]} doesn't look like an email address.
        </span>
      ) : out.length ? (
        <span className="gw">
          {out.length} {out.length > 1 ? 'addresses aren’t' : 'address isn’t'} at {dom}. They join as guests with view-only access until an admin changes that.
        </span>
      ) : null}
    </div>
  )
}

// 3. GitHub

export function StepGitHub(p: { s: WsState; onConnect: () => void; onRepo: (name: string, on: boolean) => void; onLater: () => void; back: () => void; next: () => void }) {
  const { s } = p
  const row = s.gh === 'wait' ? 'wait' : s.gh === 'ok' ? 'ok' : s.gh === 'pending' ? 'bad' : ''
  const canGo = (s.gh === 'ok' && s.repos.length > 0) || s.gh === 'later'
  return (
    <>
      <Head
        k="STEP 3 OF 5"
        h="Bring in your code."
        sub="Install the GitHub App on your organization and pick the repositories agents may work in. Nothing reaches a repository until a person opens the pull request."
      />
      <div className="wn-block">
        <div className={cx('link-row', row)}>
          <span className="lr-ic">
            <span className="mark" />
          </span>
          <span className="wire">
            <i />
          </span>
          <span className="lr-ic gh">
            <GitHub />
          </span>
        </div>
        {s.gh !== 'ok' && (
          <button className={cx('btn', s.gh === 'pending' && 'ghost')} type="button" style={{ width: '100%', height: 48 }} disabled={s.gh === 'wait'} onClick={p.onConnect}>
            {s.gh === 'wait' ? (
              <>
                <span className="spin" style={{ borderColor: '#fff4', borderTopColor: '#fff' }} />
                Waiting for GitHub
              </>
            ) : s.gh === 'pending' ? (
              'Check again'
            ) : (
              <>
                <GitHub size={18} />
                Install on a GitHub organization
              </>
            )}
          </button>
        )}
        {s.gh === 'pending' && (
          <div className="errcard">
            <Warn style={{ flex: 'none', marginTop: 1 }} />
            <span>
              <b>GitHub needs an organization owner to approve</b>You asked to install the app on <span className="mono">kirana-labs</span>. Wei Chen, an owner there, has
              to approve it on GitHub. You can finish setting up and add repositories once it's approved.
            </span>
          </div>
        )}
        {s.gh === 'ok' && (
          <div>
            <div className="lab" style={{ marginBottom: 10 }}>
              <span>
                Repositories in{' '}
                <span className="mono" style={{ fontSize: 13.5 }}>
                  {ghOrg()}
                </span>
              </span>
              <small>
                {s.repos.length} of {ghRepos(allGroups(s)).length} picked
              </small>
            </div>
            <div className="repos">
              {ghRepos(allGroups(s)).map(([n, d, g]) => (
                <label key={n} className="repo">
                  <input type="checkbox" value={n} checked={s.repos.includes(n)} onChange={(e) => p.onRepo(n, e.target.checked)} />
                  <span>
                    <b>{n}</b>
                    <small>{d}</small>
                  </span>
                  <span className="gd">
                    {g
                      .filter((x) => s.groups[x])
                      .map((x) => (
                        <i key={x} style={{ background: GROUP_COLOR[x] ?? allGroups(s).find((y) => y.id === x)?.c }} title={GROUP_NAME[x] ?? allGroups(s).find((y) => y.id === x)?.n} />
                      ))}
                  </span>
                </label>
              ))}
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              The coloured marks are the groups that will be able to use each one, matched by name. Change them later in Repositories.
            </p>
          </div>
        )}
      </div>
      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.back}>
          Back
        </button>
        {s.gh === 'pending' && (
          <button className="btn ghost plainbtn" type="button" onClick={p.onLater}>
            Add repositories later
          </button>
        )}
        <button className="btn next" type="button" disabled={!canGo} onClick={p.next}>
          Continue
        </button>
      </div>
    </>
  )
}

// 4. plan

export function StepPlan(p: {
  s: WsState
  pay: Pay
  estKey: number
  emailErr: boolean
  onPeriod: (v: Period) => void
  onPay: (v: Pay) => void
  onEmail: (v: string) => void
  back: () => void
  next: () => void
}) {
  const { s, pay } = p
  const seats = seatsOf(s)
  const price = PRICE[s.period]
  const pool = seats * PLANS.team.credits
  const fewSeats = seats < 20
  return (
    <>
      <Head k="STEP 4 OF 5" h="Choose who pays." sub={`Every member brings ${n0(PLANS.team.credits)} credits a month for everyone to share. You pay for seats, and nothing is added later.`} />
      <div className="wn-block">
        <div className="seg" role="group" aria-label="Billing period">
          <button type="button" aria-pressed={s.period === 'm'} onClick={() => p.onPeriod('m')}>
            Monthly · $40
          </button>
          <button type="button" aria-pressed={s.period === 'y'} onClick={() => p.onPeriod('y')}>
            Yearly · $32 <small>save 20%</small>
          </button>
        </div>
        <div className="opts">
          <label className="opt">
            <input type="radio" name="pay" value="card" checked={pay === 'card'} onChange={() => p.onPay('card')} />
            <span className="dot" />
            <span>
              <b>Company card</b>
              <small>Charged each period. Card details go into the payment form on the next screen.</small>
            </span>
          </label>
          <label className="opt" style={{ opacity: fewSeats ? 0.55 : 1 }}>
            <input type="radio" name="pay" value="invoice" checked={pay === 'invoice'} disabled={fewSeats} onChange={() => p.onPay('invoice')} />
            <span className="dot" />
            <span>
              <b>Invoice</b>
              <small>
                {fewSeats ? `Yearly only, from 20 seats. You have ${seats} so far.` : 'Yearly only, from 20 seats. Pay by bank transfer within 30 days.'}
              </small>
            </span>
          </label>
          <label className="opt">
            <input type="radio" name="pay" value="trial" checked={pay === 'trial'} onChange={() => p.onPay('trial')} />
            <span className="dot" />
            <span>
              <b>Try it for 14 days first</b>
              <small>Up to 10 people and {TRIAL_CREDITS} credits. No payment details until you decide.</small>
            </span>
            <span className="tag ok">Free</span>
          </label>
        </div>
        <div key={p.estKey} className="est built">
          {pay === 'trial' ? (
            <>
              <span className="big">
                $0 <small>for 14 days</small>
              </span>
              <p>
                Up to 10 people and {TRIAL_CREDITS} credits. On day 12 we ask whether to keep going on Team at ${price} a member a month{s.period === 'y' ? ', billed yearly' : ''}.
              </p>
            </>
          ) : (
            <>
              <span className="big">
                ${n0(seats * price)} <small>a month{s.period === 'y' ? `, $${n0(seats * price * 12)} billed yearly` : ''}</small>
              </span>
              <p>
                {seats} {seats > 1 ? 'seats' : 'seat'} (you and {seats - 1} invited) at ${price}, with {n0(pool)} credits a month to share. An owner can add more at any time.
              </p>
            </>
          )}
        </div>
        <div className="field">
          <label htmlFor="bEmail">Send invoices to</label>
          <input
            className="input"
            id="bEmail"
            type="email"
            placeholder="finance@kirana.example"
            autoComplete="email"
            value={s.email}
            aria-invalid={p.emailErr || undefined}
            onChange={(e) => p.onEmail(e.target.value)}
            onKeyDown={enterNext(p.next)}
          />
          {p.emailErr && <span className="err">Enter an email address, like finance@kirana.example.</span>}
        </div>
      </div>
      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.back}>
          Back
        </button>
        <button className="btn next" type="button" onClick={p.next}>
          Continue
        </button>
      </div>
    </>
  )
}

// 5. rules

export function StepRules(p: { s: WsState; onRules: (r: Partial<Rules>) => void; onBudgetBlur: () => void; back: () => void; create: () => void }) {
  const r = p.s.rules
  const warn = [
    !r.review && 'Without a teammate’s approval, pull requests open with no person reading them first.',
    !r.net && 'With the network open, agents can reach any site from the sandbox.',
  ].filter(Boolean)
  return (
    <>
      <Head k="STEP 5 OF 5" h="Set the first rules." sub="Safe defaults are already on. Each rule reads as a sentence; change any of them now or later in Policies." />
      <div className="wn-block">
        <div className="rules">
          <div className="rule">
            <p>
              Agents never push to <em>main</em> or <em>release/*</em>.<small>They work on their own branches. A person merges.</small>
            </p>
            <span className="lk">
              <Lock />
              Always on
            </span>
          </div>
          <div className="rule">
            <p>
              A teammate approves before a pull request opens.<small>A person reads the change first.</small>
            </p>
            <input
              type="checkbox"
              className="sw"
              checked={r.review}
              aria-label="A teammate approves before a pull request opens"
              onChange={(e) => p.onRules({ review: e.target.checked })}
            />
          </div>
          <div className="rule">
            <p>
              Each person may run up to{' '}
              <select aria-label="Tasks at once" value={r.par} onChange={(e) => p.onRules({ par: +e.target.value })}>
                {PARALLEL.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>{' '}
              tasks at once.<small>Extra tasks wait in line and start on their own.</small>
            </p>
          </div>
          <div className="rule">
            <p>
              The sandbox network stays closed, except package registries.<small>npm, PyPI, crates.io, the Go proxy and Maven Central.</small>
            </p>
            <input type="checkbox" className="sw" checked={r.net} aria-label="Keep the sandbox network closed" onChange={(e) => p.onRules({ net: e.target.checked })} />
          </div>
          <div className="rule">
            <p>
              Agents think with{' '}
              <select aria-label="Model route" value={r.route} onChange={(e) => p.onRules({ route: e.target.value })}>
                {ROUTES.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>{' '}
              unless a person picks another route.<small>Auto picks the depth each step needs.</small>
            </p>
          </div>
          <div className="rule">
            <p>
              Warn admins at 80% of a monthly budget of{' '}
              <span className="budget">
                $<input value={r.bud} inputMode="numeric" aria-label="Monthly budget in dollars" onChange={(e) => p.onRules({ bud: e.target.value })} onBlur={p.onBudgetBlur} />
              </span>
              .<small>Tasks keep running; you decide what happens next.</small>
            </p>
          </div>
        </div>
        {warn.length > 0 && (
          <div className="warnline">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ flex: 'none', marginTop: 3 }} aria-hidden="true">
              <path d="M8 2l6.5 11.5h-13z" />
              <path d="M8 6.5v3" />
            </svg>
            <span>{warn.join(' ')}</span>
          </div>
        )}
      </div>
      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.back}>
          Back
        </button>
        <button className="btn next" type="button" onClick={p.create}>
          Create workspace
        </button>
      </div>
    </>
  )
}
