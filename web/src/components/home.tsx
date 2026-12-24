import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { GitHubMark, Logo } from '@/components/logo'
import { githubSignInUrl } from '@/lib/api'
import './home.css'

type Step = { chip?: React.ReactNode; text: string; skill?: string; now?: boolean }
type Example = { label: string; ask: string; branch: string; steps: Step[]; result: string; add: number; del: number }

const Code = ({ children }: { children: string }) => (
  <span className="chip">
    <code>{children}</code>
  </span>
)

const EXAMPLES: Example[] = [
  {
    label: 'Build a feature',
    ask: 'Add UPI as a payment option at checkout and show it first for customers in India.',
    branch: 'main',
    steps: [
      { chip: <Code>src/checkout</Code>, text: 'Reading 23 files to learn how payments work' },
      { chip: <Code>upi.ts</Code>, text: 'Adding a UPI method and a VPA field' },
      { text: 'Running 48 tests in its sandbox', skill: 'All passed', now: true },
    ],
    result: 'Add UPI at checkout',
    add: 142,
    del: 18,
  },
  {
    label: 'Fix a bug',
    ask: 'People get logged out when they refresh the dashboard. Find out why and fix it.',
    branch: 'main',
    steps: [
      { chip: <Code>auth/session.ts</Code>, text: 'Tracing how the session is restored' },
      { text: 'Found it: the token is read before storage is ready' },
      { text: 'Writing a test that fails first, then the fix', now: true },
    ],
    result: 'Keep users signed in on refresh',
    add: 31,
    del: 9,
  },
  {
    label: 'Write tests',
    ask: 'Add tests for the invoice totals, including GST and discounts.',
    branch: 'billing',
    steps: [
      { chip: <Code>lib/invoice.ts</Code>, text: 'Reading how totals are worked out' },
      { text: 'Writing 14 cases, including rounding at 18% GST' },
      { text: 'Running the new tests in its sandbox', now: true },
    ],
    result: 'Tests for invoice totals',
    add: 208,
    del: 0,
  },
  {
    label: 'Upgrade',
    ask: 'Upgrade the app to React 19 and fix anything that breaks.',
    branch: 'main',
    steps: [
      { chip: <Code>package.json</Code>, text: 'Updating React and its friends' },
      { text: 'Replacing three APIs that React 19 removed' },
      { text: 'Building and running every test', now: true },
    ],
    result: 'Upgrade to React 19',
    add: 96,
    del: 74,
  },
]

const STACK = ['TypeScript', 'Rust', 'Python', 'Go', 'React', 'Next.js', 'Django', 'Kotlin', 'Swift', 'Node.js', 'Rails', 'Flutter']

const Check = () => (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const Branch = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="6" cy="5" r="2.2" />
    <circle cx="6" cy="19" r="2.2" />
    <circle cx="18" cy="7" r="2.2" />
    <path d="M6 7.2v9.6M18 9.2c0 5-6 3.5-11 7.6" />
  </svg>
)
const PrIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <circle cx="6" cy="5" r="2.2" />
    <circle cx="6" cy="19" r="2.2" />
    <circle cx="18" cy="19" r="2.2" />
    <path d="M6 7.2v9.6M18 16.8V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7l2.5 2.5" />
  </svg>
)

const TABS = ['Cloud agent', 'Code', 'Pull requests', 'Activity'] as const

const CARDS = [
  {
    title: 'Plans and writes the code',
    text: 'Reads your repo the way a new teammate would, makes a plan, and edits only what the change needs.',
    viz: (
      <>
        <p className="vt">Edited 6 files</p>
        {[
          ['src/checkout/PaymentMethods.tsx', '+58 −9'],
          ['src/checkout/upi.ts', '+41'],
          ['src/checkout/order.ts', '+12 −6'],
          ['tests/checkout.test.ts', '+25 −3'],
        ].map(([f, n]) => (
          <div className="vfile" key={f}>
            <span>{f}</span>
            <span>{n}</span>
          </div>
        ))}
      </>
    ),
  },
  {
    title: 'Tests it in a sandbox',
    text: 'Runs your build and tests in a sealed space in the cloud, and fixes what fails before you see it.',
    viz: (
      <div className="term">
        <div>$ npm test</div>
        <div>checkout › shows UPI first in India</div>
        <div>checkout › keeps cards first elsewhere</div>
        <div className="g">✓ 48 passed, 0 failed (6.2s)</div>
      </div>
    ),
  },
  {
    title: 'Opens a pull request',
    text: 'Works on its own branch and opens a pull request with a short summary. Nothing reaches main until you merge.',
    viz: (
      <>
        <p className="vt">operon/add-upi → main</p>
        <div className="vfile" style={{ fontFamily: 'inherit', fontSize: 15 }}>
          <span>Add UPI at checkout #128</span>
          <span style={{ color: 'var(--ok)' }}>Ready for review</span>
        </div>
        <div className="vfile" style={{ fontFamily: 'inherit' }}>
          <span>Tests passed · No conflicts</span>
          <span>+142 −18</span>
        </div>
      </>
    ),
  },
  {
    title: 'Takes your feedback',
    text: 'Ask for changes in plain words on the same chat. It updates the same pull request.',
    viz: (
      <div className="term">
        <div>You: Put UPI under cards on desktop.</div>
        <div>Operon: Done. Desktop keeps cards first; phones show UPI first.</div>
        <div className="g">✓ Pushed 1 commit to operon/add-upi</div>
      </div>
    ),
  },
]

export function Home() {
  const navigate = useNavigate()
  const [tab, setTab] = useState(0)
  const [ex, setEx] = useState(0)
  const [card, setCard] = useState(0)
  const e = EXAMPLES[ex] as Example

  return (
    <div className="sv">
      <div className="bar">
        <span className="spark" aria-hidden="true">✦ ✦</span>
        <span>
          Operon now works on any branch you pick.{' '}
          <Link to="/signup">Try it now</Link>
        </span>
        <span className="spark" aria-hidden="true">✦ ✦</span>
      </div>

      <header className="top">
        <div className="wrap">
          <nav className="main" aria-label="Main">
            <Link to="/" className="logo" aria-label="Operon home">
              <Logo size={26} />
              operon
            </Link>
            <div className="links">
              <a href="#product">Product</a>
              <a href="#how">How it works</a>
              <a href="#trust">Security</a>
            </div>
            <div className="acts">
              <Link to="/login" className="pill navy">
                Log In
              </Link>
              <Link to="/signup" className="pill white">
                Sign up
              </Link>
            </div>
          </nav>
        </div>
      </header>

      <div className="heroWrap">
        <div className="wrap hero">
          <svg className="mark" width="132" height="34" viewBox="0 0 132 34" fill="none" aria-hidden="true">
            <path d="M8 26h46M78 26h46" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M52 8 40 17l12 9M80 8l12 9-12 9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M70 5 62 29" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          <span className="eyebrow">Your cloud coding agent</span>
          <h1>From a sentence to a pull request</h1>
          <p className="lead">
            <span>Operon works on your repo in a private cloud sandbox.</span>{' '}
            <span>You review the pull request it opens.</span>
          </p>
          <div className="ctas">
            <a href={githubSignInUrl()} className="pill navy lg">
              <GitHubMark />
              Start with GitHub
            </a>
            <a href="#product" className="pill white lg">
              See it work
            </a>
          </div>
        </div>

        <div className="stack">
          <p className="kicker">Works with your stack</p>
          <div className="marquee" aria-label={STACK.join(', ')}>
            <div className="track" aria-hidden="true">
              {[...STACK, ...STACK].map((s, i) => (
                <span key={i}>{s}</span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <section id="product" className="glowSides">
        <div className="wrap">
          <h2 className="center">
            The coding agent
            <br />
            that works while you don't
          </h2>
          <div className="device">
            <div className="tabs" role="tablist" aria-label="Operon">
              {TABS.map((t, i) => (
                <button key={t} role="tab" className="tab" aria-selected={tab === i} onClick={() => setTab(i)}>
                  {t}
                </button>
              ))}
            </div>
            <div className="screen" role="tabpanel">
              {tab === 0 && (
                <>
                  <div className="tasks" role="group" aria-label="Try a task">
                    {EXAMPLES.map((x, i) => (
                      <button key={x.label} type="button" className="task" aria-pressed={ex === i} onClick={() => setEx(i)}>
                        {x.label}
                      </button>
                    ))}
                  </div>
                  <div className="run">
                    <div className="ask">
                      <p>{e.ask}</p>
                      <div className="using">
                        Using
                        <span className="chip">
                          <GitHubMark size={13} />
                          meera/kirana-app
                        </span>
                        <span className="chip">
                          <Branch />
                          {e.branch}
                        </span>
                      </div>
                    </div>
                    <ol className="steps">
                      {e.steps.map((s) => (
                        <li key={s.text} className={s.now ? 'now' : undefined}>
                          {s.now ? <span className="spin" aria-hidden="true" /> : <span className="ck"><Check /></span>}
                          {s.chip}
                          <span>{s.text}</span>
                          {s.skill && <span className="skill">✦ {s.skill}</span>}
                        </li>
                      ))}
                    </ol>
                    <div className="result">
                      <span className="doc"><PrIcon /></span>
                      <span>
                        <b>{e.result}</b>
                        <small>Ready for your review</small>
                      </span>
                      <span className="diff">
                        <span className="a">+{e.add}</span> <span className="d">−{e.del}</span>
                      </span>
                    </div>
                  </div>
                </>
              )}
              {tab === 1 && (
                <div className="run term" style={{ padding: 22 }}>
                  <div style={{ color: 'var(--faint)' }}>src/checkout/PaymentMethods.tsx</div>
                  <div>&nbsp;export function PaymentMethods({'{'} country {'}'}: Props) {'{'}</div>
                  <div style={{ background: '#FDECEC' }}>-  const methods = [card, netbanking]</div>
                  <div style={{ background: '#E8F6EE' }}>+  const methods = country === 'IN'</div>
                  <div style={{ background: '#E8F6EE' }}>+    ? [upi, card, netbanking]</div>
                  <div style={{ background: '#E8F6EE' }}>+    : [card, netbanking, upi]</div>
                  <div>&nbsp;  return &lt;MethodList methods={'{'}methods{'}'} /&gt;</div>
                  <div>&nbsp;{'}'}</div>
                </div>
              )}
              {tab === 2 && (
                <div className="run">
                  {[
                    ['Add UPI at checkout #128', 'Ready for review', '+142 −18'],
                    ['Keep users signed in on refresh #127', 'Merged', '+31 −9'],
                    ['Tests for invoice totals #126', 'Merged', '+208'],
                  ].map(([t, s, d]) => (
                    <div className="result" key={t}>
                      <span className="doc"><PrIcon /></span>
                      <span>
                        <b>{t}</b>
                        <small style={s === 'Merged' ? { color: '#6B48C8' } : undefined}>{s}</small>
                      </span>
                      <span className="diff">{d}</span>
                    </div>
                  ))}
                </div>
              )}
              {tab === 3 && (
                <div className="run">
                  <ol className="steps">
                    {[
                      ['Add UPI at checkout', 'Worked for 6 minutes'],
                      ['Keep users signed in on refresh', 'Worked for 4 minutes'],
                      ['Tests for invoice totals', 'Worked for 9 minutes'],
                      ['Upgrade to React 19', 'Working now'],
                    ].map(([t, d]) => (
                      <li key={t} className={d === 'Working now' ? 'now' : undefined}>
                        {d === 'Working now' ? <span className="spin" aria-hidden="true" /> : <span className="ck"><Check /></span>}
                        <span>{t}</span>
                        <span className="skill" style={{ color: 'var(--faint)', marginLeft: 'auto' }}>{d}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </div>
          <div className="explore">
            <Link to="/signup" className="pill white">
              Give Operon a task →
            </Link>
          </div>
        </div>
      </section>

      <section id="how" style={{ paddingTop: 40 }}>
        <div className="wrap">
          <div className="head2">
            <div>
              <p className="kicker">How it works</p>
              <h2 style={{ marginTop: 18 }}>Built around how you ship.</h2>
              <p className="sub">Pick a repo and a branch, describe the change, and come back to a pull request.</p>
            </div>
            <button type="button" className="pill white" onClick={() => void navigate({ to: '/signup' })}>
              Create your account
            </button>
          </div>
          <div className="cards">
            {CARDS.map((c, i) => (
              <div
                key={c.title}
                className="card"
                role="button"
                tabIndex={0}
                aria-expanded={card === i}
                aria-label={c.title}
                onClick={() => setCard(i)}
                onKeyDown={(k) => (k.key === 'Enter' || k.key === ' ') && (k.preventDefault(), setCard(i))}
              >
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <div className="body">
                  <p className="n2">{String(i + 1).padStart(2, '0')}</p>
                  <h3>{c.title}</h3>
                  <p className="t">{c.text}</p>
                </div>
                <div className="viz" style={card === i ? undefined : { opacity: 0 }}>{c.viz}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="trust" style={{ paddingTop: 40 }}>
        <div className="wrap">
          <h2 className="center">Careful with your code by default</h2>
          <div className="trust">
            {[
              ['A sealed sandbox', 'Each task runs in its own sandbox in the cloud, with no access to the internet or your other work.', 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM8 10l2.5 2L8 14M13 15h3'],
              ['Only the repos you choose', "Operon can't see anything you didn't select when you installed the GitHub App.", 'M4 7h16M4 12h10M4 17h7M15.5 17l2 2 3.5-4'],
              ['You merge, not Operon', 'It works on its own branch and opens a pull request. You decide what reaches main.', 'M12 3.5 5 6.5v5c0 4.4 3 7.9 7 9 4-1.1 7-4.6 7-9v-5zM9 12l2.2 2.2L15.5 10'],
            ].map(([t, p, d]) => (
              <div className="tcard" key={t}>
                <span className="ico">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={d} />
                  </svg>
                </span>
                <h3>{t}</h3>
                <p>{p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="close">
        <div className="wrap">
          <h2>Your next change can be a sentence.</h2>
          <div className="ctas">
            <a href={githubSignInUrl()} className="pill navy lg">
              <GitHubMark />
              Start with GitHub
            </a>
            <Link to="/signup" className="pill white lg">
              Sign up with email
            </Link>
          </div>
        </div>
      </section>

      <div className="wrap">
        <footer>
          <span>© 2026 Operon</span>
          <nav aria-label="Footer">
            <Link to="/login">Log in</Link>
            <Link to="/signup">Create an account</Link>
          </nav>
        </footer>
      </div>
    </div>
  )
}
