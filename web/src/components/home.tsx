import { Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { GitHubMark, Logo } from '@/components/logo'
import { githubSignInUrl } from '@/lib/api'
import './home.css'

const IDEAS = ['Fix the flaky login test', 'Add Hindi to the language menu', 'Upgrade to React 19']

const STEPS: [React.ReactNode, string][] = [
  ['Cloned the repo into a fresh sandbox', '0:04'],
  [<>Read 23 files in <code>src/checkout</code></>, '0:31'],
  ['Added a UPI method and a VPA field', '2:48'],
  ['Sorted payment options by country', '3:55'],
  ['Ran 48 tests, all passed', '5:40'],
  ['Opened a pull request', '6:12'],
]

const FILES: [string, string, string?][] = [
  ['src/checkout/PaymentMethods.tsx', '+58', '−9'],
  ['src/checkout/upi.ts', '+41'],
  ['src/checkout/order.ts', '+12', '−6'],
  ['src/i18n/en.json', '+4'],
  ['tests/checkout.test.ts', '+25', '−3'],
  ['README.md', '+2'],
]

const Tick = ({ size = 11, stroke = 'currentColor' }: { size?: number; stroke?: string }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const Branch = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="6" cy="5" r="2.2" />
    <circle cx="6" cy="19" r="2.2" />
    <circle cx="18" cy="7" r="2.2" />
    <path d="M6 7.2v9.6M18 9.2c0 5-6 3.5-11 7.6" />
  </svg>
)

export function Home() {
  const navigate = useNavigate()
  const [task, setTask] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)

  const start = (e: React.FormEvent) => {
    e.preventDefault()
    // The task waits in this tab and fills the first chat after sign-up.
    if (task.trim()) sessionStorage.setItem('operon:draft', task.trim())
    void navigate({ to: '/signup' })
  }

  return (
    <div className="hz">
      <div className="wrap">
        <nav aria-label="Main">
          <Link className="logo" to="/" aria-label="Operon home">
            <Logo />
            Operon
          </Link>
          <div className="links">
            <a href="#how">How it works</a>
            <a href="#trust">Security</a>
          </div>
          <div className="acts">
            <Link className="btn ghost" to="/login">
              Log in
            </Link>
            <Link className="btn solid" to="/signup">
              Sign up
            </Link>
          </div>
        </nav>
      </div>

      <main>
        <header className="hero">
          <div className="wrap">
            <h1>
              <span>Describe the change.</span> <span>Review the pull request.</span>
            </h1>
            <p className="lead">
              Operon reads your repo, makes the change in a private cloud sandbox, runs your tests, and opens a pull request
              for you to review.
            </p>

            <div className="stage">
              <form className="prompt" onSubmit={start}>
                <label className="sr" htmlFor="task">
                  Describe the change
                </label>
                <textarea
                  ref={box}
                  id="task"
                  rows={3}
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) start(e)
                  }}
                  placeholder="Add UPI as a payment option at checkout and show it first for customers in India"
                />
                <div className="bar">
                  <Link to="/signup" className="chip" aria-label="Connect GitHub to pick a repository">
                    <GitHubMark size={15} />
                    <span>
                      <span className="c">meera/</span>kirana-app
                    </span>
                  </Link>
                  <Link to="/signup" className="chip" aria-label="Pick a branch after connecting GitHub">
                    <Branch />
                    main
                  </Link>
                  <button className="send" type="submit" aria-label="Start task">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 19V5M5 12l7-7 7 7" />
                    </svg>
                  </button>
                </div>
              </form>
            </div>

            <div className="ideas" aria-label="Example tasks">
              {IDEAS.map((idea) => (
                <button
                  key={idea}
                  className="idea"
                  type="button"
                  onClick={() => {
                    setTask(idea)
                    box.current?.focus()
                  }}
                >
                  {idea}
                </button>
              ))}
            </div>
            <p className="note">You connect GitHub once and choose which repos Operon can see.</p>
          </div>
        </header>

        <section aria-labelledby="h-run">
          <div className="wrap">
            <h2 id="h-run">
              <span>It works in the cloud.</span> <span>You stay the reviewer.</span>
            </h2>
            <p className="sub">
              Every step is written down as it happens. When the work is done you get a pull request with the diff, the
              test results and a short summary.
            </p>

            <div className="show">
              <div
                className="win"
                role="img"
                aria-label="Example: Operon added UPI at checkout, edited 6 files with 142 lines added and 18 removed, and opened pull request 128 for review."
              >
                <div className="wtop">
                  <span className="dot" aria-hidden="true" />
                  <b>Add UPI at checkout</b>
                  <span className="meta">
                    <span>meera/kirana-app</span>
                    <span>main</span>
                  </span>
                </div>
                <div className="grid">
                  <div className="run">
                    <p className="who">You</p>
                    <p className="ask">Add UPI as a payment option at checkout and show it first for customers in India.</p>
                    <ol className="steps">
                      {STEPS.map(([text, time]) => (
                        <li key={time}>
                          <span className="tick">
                            <Tick />
                          </span>
                          <span>{text}</span>
                          <span className="t">{time}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="done">
                      Worked for 6 minutes. UPI now shows first when the shipping country is India, and cards stay first
                      everywhere else.
                    </p>
                  </div>
                  <div className="side">
                    <div className="box">
                      <div className="bh">
                        Edited 6 files <span className="add">+142</span>
                        <span className="del">−18</span>
                      </div>
                      <ul className="files">
                        {FILES.map(([file, add, del]) => (
                          <li key={file}>
                            <span className="file">{file}</span>
                            <span className="n">
                              <span className="add">{add}</span>
                              {del && <> <span className="del">{del}</span></>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="box pr">
                      <div className="prt">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                          <circle cx="6" cy="5" r="2.2" />
                          <circle cx="6" cy="19" r="2.2" />
                          <circle cx="18" cy="19" r="2.2" />
                          <path d="M6 7.2v9.6M18 16.8V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7l2.5 2.5" />
                        </svg>
                        <b>Add UPI at checkout #128</b>
                        <span className="ready">Ready for review</span>
                      </div>
                      <p className="prm">operon/add-upi into main</p>
                      <div className="checks">
                        <span>
                          <Tick size={12} stroke="var(--add)" />
                          Tests passed
                        </span>
                        <span>
                          <Tick size={12} stroke="var(--add)" />
                          No conflicts
                        </span>
                      </div>
                      <div className="prb">
                        <span className="btn sm solid">Review on GitHub</span>
                        <span className="btn sm line">Ask for changes</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="how" aria-labelledby="h-how" style={{ paddingTop: 24 }}>
          <div className="wrap">
            <h2 id="h-how">Three steps to your first pull request.</h2>
            <ol className="how">
              <li>
                <h3>Connect GitHub</h3>
                <p>Install the Operon GitHub App and pick the repos it may open. You can change this any time.</p>
              </li>
              <li>
                <h3>Pick a repo and describe the change</h3>
                <p>Write it the way you'd tell a teammate. Choose the branch to start from, or a new one.</p>
              </li>
              <li>
                <h3>Review the pull request</h3>
                <p>Read the diff, ask for changes in plain words, and merge when you're happy.</p>
              </li>
            </ol>
          </div>
        </section>

        <section id="trust" aria-labelledby="h-trust" style={{ paddingTop: 24 }}>
          <div className="wrap tg">
            <div>
              <h2 id="h-trust">Careful with your code by default.</h2>
              <p className="sub">Operon only does what you asked, in a place you can see, and leaves the last word to you.</p>
            </div>
            <ul className="trust">
              <li>
                <span className="ic">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3.5" y="4" width="17" height="16" rx="3" />
                    <path d="M7.5 9.5 10 12l-2.5 2.5M12.5 15h4" />
                  </svg>
                </span>
                <div>
                  <h3>A sealed sandbox for every task</h3>
                  <p>Each task runs in its own sandbox in the cloud, with no access to the internet or your other work.</p>
                </div>
              </li>
              <li>
                <span className="ic">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 7h16M4 12h10M4 17h7" />
                    <path d="m15.5 17 2 2 3.5-4" />
                  </svg>
                </span>
                <div>
                  <h3>Only the repos you choose</h3>
                  <p>Operon can't see anything you didn't select when you installed the GitHub App.</p>
                </div>
              </li>
              <li>
                <span className="ic">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3.5 5 6.5v5c0 4.4 3 7.9 7 9 4-1.1 7-4.6 7-9v-5l-7-3Z" />
                    <path d="m9 12 2.2 2.2L15.5 10" />
                  </svg>
                </span>
                <div>
                  <h3>Nothing merges without you</h3>
                  <p>Operon works on its own branch and opens a pull request. You decide what reaches main.</p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <div className="end">
          <div className="wrap">
            <h2>Your next change can be a sentence.</h2>
            <a className="btn solid" href={githubSignInUrl()}>
              <GitHubMark />
              Continue with GitHub
            </a>
          </div>
        </div>
      </main>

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
