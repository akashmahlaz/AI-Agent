import { Logo } from '@/components/logo'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { CodeBlock, CodeTabs } from './code-block'
import { DocsNav } from './docs-nav'
import {
  AUTH_SH,
  CREATE_CURL,
  CREATE_PY,
  CREATE_RESPONSE,
  CREATE_TS,
  ENDPOINTS,
  ERRORS,
  EVENTS_SSE,
  LIFECYCLE,
  LIMITS,
  NAV,
  KINDS,
  STEPS,
  ROUTING,
  SECTIONS,
} from './docs.data'
import { Quickstart } from './quickstart'
import './docs.css'

const B = ({ children }: { children: string }) => <b style={{ fontWeight: 500 }}>{children}</b>

/** Which top-level section is under the header: the last one whose top is above 160px. */
function useSectionInView() {
  const [id, setId] = useState<string>(SECTIONS[0].id)
  useEffect(() => {
    const spy = () => {
      let cur: string = SECTIONS[0].id
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id)
        if (el && el.getBoundingClientRect().top < 160) cur = s.id
      }
      setId(cur)
    }
    spy()
    addEventListener('scroll', spy, { passive: true })
    return () => removeEventListener('scroll', spy)
  }, [])
  return id
}

function Feedback({ page }: { page: string }) {
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null)
  // The vote is recorded with the section it was given on; the thanks shows either way.
  const vote = (a: 'yes' | 'no') => {
    setAnswer(a)
    void api('/docs/feedback', { method: 'POST', body: JSON.stringify({ page, helpful: a === 'yes' }) }).catch(() => {})
  }
  return (
    <div className="helpful">
      <b>Was this page helpful?</b>
      {!answer && (
        <>
          <button className="btn ghost sm" type="button" onClick={() => vote('yes')}>
            Yes
          </button>
          <button className="btn ghost sm" type="button" onClick={() => vote('no')}>
            Not yet
          </button>
        </>
      )}
      <span className="thanks" role="status">
        {answer === 'yes' && 'Thanks. Glad it helped.'}
        {answer === 'no' && 'Thanks. Tell us what was missing on the contact page and we will fix it.'}
      </span>
    </div>
  )
}

/** The documentation page: search and links on the left, the guide in the middle, contents on the right. */
export function DocsPage() {
  const active = useSectionInView()
  const [navOpen, setNavOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const current = NAV.flatMap((g) => g.items).find((i) => 'hash' in i && i.hash === active)

  return (
    <main className="pg-docs">
      <div className="docs">
        <button
          ref={toggle}
          className="navtoggle"
          aria-expanded={navOpen}
          aria-controls="dnav"
          onClick={() => setNavOpen((o) => !o)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
          </svg>
          Browse docs<span className="cur">{current?.label ?? 'Overview'}</span>
        </button>

        <DocsNav active={active} open={navOpen} setOpen={setNavOpen} toggle={toggle} />

        <article className="dmain">
          <div className="crumbs">
            <Link to="/docs">Docs</Link>
            <span aria-hidden="true">/</span>
            <span>Get started</span>
          </div>

          <Overview />
          <QuickstartSection />
          <AgentsSection />
          <WorkspacesSection />
          <ProvidersSection />
          <ApiSection />

          <Feedback page="get-started" />
          <div className="next">
            <Link to="/changelog">
              <small>See what changed</small>
              <b>Changelog</b>
            </Link>
            <Link to="/blog/$slug" params={{ slug: 'why-we-gave-our-agents-a-reviewer' }}>
              <small>Read next</small>
              <b>What a second reader catches</b>
            </Link>
          </div>
        </article>

        <nav className="toc" aria-label="On this page">
          <h4>On this page</h4>
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={s.id === active ? 'on' : undefined}>
              {s.label}
            </a>
          ))}
          <div className="side-help">
            Stuck on something?
            <Link className="link" to="/contact">
              Talk to a person
            </Link>
          </div>
        </nav>
      </div>
    </main>
  )
}

function Overview() {
  return (
    <>
      <section id="overview" className="hero" aria-labelledby="t-over">
        <span className="pill">
          <b />
          Docs, updated 18 Dec 2026
        </span>
        <h1 id="t-over" style={{ marginTop: 22 }}>
          Hand over your first task
        </h1>
        <p className="lead">
          Connect a repository, describe what you want, and it is planned, written, tested and checked in a private cloud workspace. You read the result and decide whether it becomes a pull request.
        </p>
        <div className="row">
          <a className="btn" href="#quickstart">
            Start the quickstart
          </a>
          <a className="link" href="#api">
            Go to the API
          </a>
        </div>
      </section>

      <div className="paths">
        <a className="big" href="#quickstart">
          <span className="ic" aria-hidden="true">
            ①
          </span>
          <b>Quickstart</b>
          <span>From an empty account to a reviewed pull request in about five minutes. Start here if this is your first day.</span>
          <ol className="mini" aria-hidden="true">
            {['Connect GitHub', 'Pick repo and branch', 'Write the task', 'Review, open a PR'].map((t, i) => (
              <li key={t}>
                <i>{i + 1}</i>
                {t}
              </li>
            ))}
          </ol>
        </a>
        <a href="#agents">
          <span className="ic">
            <Logo size={16} />
          </span>
          <b>How a task goes</b>
          <span>What happens, and why</span>
        </a>
        <a href="#workspaces">
          <span className="ic" aria-hidden="true">
            ▢
          </span>
          <b>Workspaces</b>
          <span>Where the work runs</span>
        </a>
        <a href="#create-task">
          <span className="ic" aria-hidden="true" style={{ font: '12px var(--mono)' }}>
            {'{ }'}
          </span>
          <b>API</b>
          <span>Start tasks from your own tools</span>
        </a>
      </div>
    </>
  )
}

function QuickstartSection() {
  return (
    <section id="quickstart" className="doc" aria-labelledby="t-qs">
      <h2 id="t-qs">Quickstart</h2>
      <p className="intro">
        Four steps, one real change. Click through them below to see each screen, then do the same in your account. Nothing reaches your repository until the last step, and only when you press the button.
      </p>
      <Quickstart />

      <h3 id="connect">1. Connect GitHub</h3>
      <p>
        Open{' '}
        <Link className="il" to="/onboarding">
          onboarding
        </Link>{' '}
        and choose <B>Connect GitHub</B>. You are sent to GitHub to install the App. Pick <em>Only select repositories</em> unless you really want every repository included. When GitHub sends you back, your repositories appear in the picker within a few seconds.
      </p>
      <div className="note">
        <span aria-hidden="true">ⓘ</span>
        <p>We never ask for a personal access token. The App gets short-lived tokens from GitHub for each task, scoped to the one repository the task works on.</p>
      </div>

      <h3 id="pick">2. Pick a repository and branch</h3>
      <p>
        In the composer, choose a repository, then a branch. That branch is cloned into a fresh workspace. To keep the commits apart, type a new name in the branch picker and choose <B>Create branch</B>. The branch exists only inside the workspace until you open the pull request.
      </p>

      <h3 id="first-task">3. Write your first task</h3>
      <p>Write the task the way you would write it to a colleague. Good tasks name the problem, the finish line, and the edges.</p>
      <ul className="plain">
        <li>
          <B>The problem:</B> “The login test fails about one run in ten on CI.”
        </li>
        <li>
          <B>The finish line:</B> “Fix it properly and prove it with repeated runs.”
        </li>
        <li>
          <B>The edges:</B> “Don't change the public session API.”
        </li>
      </ul>
      <p>
        Press <kbd style={{ font: '12px var(--mono)', border: '1px solid var(--line)', borderRadius: 6, padding: '1px 6px' }}>⌘ Enter</kbd> to send. The work starts at once, and you see every thought, command and edit as it happens. Pick plan mode if you want to read the plan first.
      </p>

      <h3 id="review">4. Review and open a pull request</h3>
      <p>
        When the work is done, the task moves to <B>Ready for review</B> and you get a notification on your phone. Open the{' '}
        <Link className="il" to="/chat">
          review view
        </Link>{' '}
        to read the summary, the full diff, the test output and the notes on lines worth a look. Ask for changes in the same thread, or press <B>Open pull request</B>. That is the moment anything is pushed to GitHub.
      </p>
    </section>
  )
}

function AgentsSection() {
  return (
    <section id="agents" className="doc" aria-labelledby="t-ag">
      <h2 id="t-ag">How a task goes</h2>
      <p className="intro">One agent does the whole task in one thread, from the first read to the last check. It doesn’t stop until the work is done or it needs an answer from you.</p>
      <div className="roles">
        {STEPS.map((r, i) => (
          <div className="role" key={r.name}>
            <span className="agent" style={{ background: 'var(--panel)' }}>
              {i + 1}
            </span>
            <div>
              <b>{r.name}</b>
            </div>
            <div>
              <p>{r.does}</p>
              <p>{r.note}</p>
            </div>
          </div>
        ))}
      </div>
      <h3 id="own-agents">Agents of your own</h3>
      <p>
        A workspace can add specialists, such as a security reader for payments code. Each works in a run of its own with a clear brief, and joins when someone writes its <code>@name</code>, when a path you
        chose changes, or when the main agent hands it a part. There are four kinds:
      </p>
      <ul>
        {KINDS.map(([name, does]) => (
          <li key={name}>
            <B>{name}</B>: {does}
          </li>
        ))}
      </ul>
      <p>
        When a second reader is worth it:{' '}
        <Link className="il" to="/blog/$slug" params={{ slug: 'why-we-gave-our-agents-a-reviewer' }}>
          What a second reader catches
        </Link>
        .
      </p>
      <h3 id="steer">Steer a running task</h3>
      <p>
        Write in the thread at any time. Your message is picked up at the next safe point, and <code>@name</code> brings in one of your own agents. To stop everything, press <B>Pause</B>; the workspace keeps its state and you can resume later from any device, including your phone.
      </p>
    </section>
  )
}

function WorkspacesSection() {
  return (
    <section id="workspaces" className="doc" aria-labelledby="t-ws">
      <h2 id="t-ws">Workspaces</h2>
      <p className="intro">
        Each task runs in its own private cloud workspace: a fresh machine with your branch checked out, and your toolchain installed. It can reach the public internet, and not your other repositories, any other task, or our own network.
      </p>
      <div className="note warm">
        <span aria-hidden="true">⚑</span>
        <p>Agents install packages and read documentation as they work. Commands can also send data out, so give a workspace test keys, never production ones. On a team, an admin can limit the hosts with the network rule.</p>
      </div>
      <h3 id="lifecycle">Lifecycle and restarts</h3>
      <p>Work is saved continuously. If a machine restarts, the workspace comes back where it was and the agents carry on. Closing your laptop changes nothing.</p>
      <div className="life" role="img" aria-label="Workspace lifecycle: prepared, running, paused, ready for review, then cleaned up after 14 days">
        {LIFECYCLE.map((s, i) => (
          <LifeStep key={s.name} step={s} last={i === LIFECYCLE.length - 1} />
        ))}
      </div>
      <h3 id="limits">Limits</h3>
      <p>
        Default limits per workspace. Teams on the Enterprise plan can raise them; see{' '}
        <Link className="il" to="/pricing">
          pricing
        </Link>
        .
      </p>
      <Table head={['Resource', 'Default', 'Notes']} rows={LIMITS} />
    </section>
  )
}

function LifeStep({ step, last }: { step: (typeof LIFECYCLE)[number]; last: boolean }) {
  return (
    <>
      <div className="st">
        <i style={'color' in step ? { color: step.color } : undefined}>{step.icon === 'spin' ? <span className="spin" /> : step.icon}</i>
        <b>{step.name}</b>
        <small>{step.note}</small>
      </div>
      {!last && <span className="ar" />}
    </>
  )
}

function Table({ head, rows }: { head: readonly string[]; rows: readonly (readonly string[])[] }) {
  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              {r.map((c, i) => (
                <td key={i}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ProvidersSection() {
  return (
    <section id="providers" className="doc" aria-labelledby="t-pr">
      <h2 id="t-pr">Model providers</h2>
      <p className="intro">
        Bring the keys you already pay for. Add one or more providers in{' '}
        <Link className="il" to="/settings" search={{ section: 'providers' }}>
          Settings → Model providers
        </Link>
        , and every agent on every task can use them. Keys are encrypted at rest and are never visible inside a workspace.
      </p>
      <h3 id="routing">Auto, Fast and Deep</h3>
      <p>Instead of picking a specific model, you pick how the work should feel. We map each choice to the best option your providers offer, and you can override it per role.</p>
      <Table head={['Choice', 'Good for', 'Trade-off']} rows={ROUTING} />
      <h3 id="spend">Usage and spend limits</h3>
      <p>Each task shows what it has used so far. Set a monthly limit per provider and a cap per task; when a task reaches its cap, it pauses and asks you before it spends more.</p>
    </section>
  )
}

function ApiSection() {
  return (
    <section id="api" className="doc" aria-labelledby="t-api">
      <h2 id="t-api">
        API reference{' '}
        <span className="tag" style={{ verticalAlign: 'middle', marginLeft: 6 }}>
          Preview
        </span>
      </h2>
      <p className="intro">
        Start tasks from your own scripts, CI or chat tools. The API uses JSON over HTTPS. Create a token in{' '}
        <Link className="il" to="/settings" search={{ section: 'keys' }}>
          Settings → API keys
        </Link>
        , where you also find your base URL, and send it as a bearer token.
      </p>
      <CodeBlock name="shell" code={AUTH_SH} />

      <h3 id="endpoints">Endpoints</h3>
      <div className="ep">
        {ENDPOINTS.map((e) => (
          <div key={e.verb + e.path}>
            <span className={`vb ${e.cls}`}>{e.verb}</span>
            <code>{e.path}</code>
            <span>{e.what}</span>
          </div>
        ))}
      </div>

      <h3 id="create-task">Create a task</h3>
      <p>Creates a workspace from the branch you name (the default branch if you leave it out) and starts the agent. The call returns right away; follow progress with the events stream.</p>
      <CodeTabs
        label="Language"
        tabs={[
          { id: 'c-curl', label: 'curl', code: CREATE_CURL },
          { id: 'c-ts', label: 'TypeScript', code: CREATE_TS },
          { id: 'c-py', label: 'Python', code: CREATE_PY },
        ]}
      />
      <p>
        Response <code>201 Created</code>
      </p>
      <CodeBlock name="application/json" code={CREATE_RESPONSE} />

      <h3 id="events">Stream events</h3>
      <p>
        <code>{'GET /v1/tasks/{id}/events'}</code> returns server-sent events: the agent’s words, thoughts and tool calls as they happen. Reconnect with the <code>Last-Event-ID</code> header and you get everything you missed.
      </p>
      <CodeBlock name="text/event-stream" code={EVENTS_SSE} />

      <h3 id="errors">Errors</h3>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th>Code</th>
              <th>What to do</th>
            </tr>
          </thead>
          <tbody>
            {ERRORS.map(([status, code, what]) => (
              <tr key={code}>
                <td>{status}</td>
                <td>
                  <code>{code}</code>
                </td>
                <td>{what.map((part, i) => (typeof part === 'string' ? part : <code key={i}>{part.code}</code>))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
