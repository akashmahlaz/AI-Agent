import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useScrollSpy } from '../use-scroll-spy'
import { EscapeLab } from './escape-lab'
import { PolicyRequest } from './policy-request'
import {
  COMPLIANCE,
  DISCLOSURE_STEPS,
  ENCRYPTION,
  FACTS,
  GITHUB,
  ISOLATION,
  MODELS,
  NETWORK,
  NEVER,
  PEOPLE,
  PLEASE_DO,
  PLEASE_DONT,
  RETENTION,
  SECRETS,
  TOC,
  type Spec,
} from './security.data'
import './security.css'

const check = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

/** The security and trust center. */
export function SecurityPage() {
  const active = useScrollSpy(
    TOC.map((t) => t.id),
    '-30% 0px -60% 0px',
  )
  return (
    <main className="pg-sec">
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="pill">
            <b />
            Trust center
          </span>
          <h1 className="h1" style={{ marginTop: 24 }}>
            Your code works in a room of its own.
          </h1>
          <p className="lead">
            Every task runs in its own sandbox. It can reach the public internet to install packages and read docs, and nothing of ours: not our servers, not our keys, not another task. Your repository changes only through a branch our server pushes.
          </p>
          <div className="facts">
            {FACTS.map((f) => (
              <span key={f}>
                {check}
                {f}
              </span>
            ))}
          </div>
        </div>
        <div className="fade" />
      </section>

      <section className="model wrap" aria-labelledby="model-h">
        <div className="intro">
          <p className="eyebrow">The isolation model</p>
          <h2 className="h2" id="model-h" style={{ marginTop: 12 }}>
            Go on, try to get out
          </h2>
          <p>
            One side shows everything a task could try to reach. The other is a terminal inside the sandbox. Pick something an agent should never be able to do,
            and watch what happens.
          </p>
        </div>
        <EscapeLab />
      </section>

      <div className="body wrap">
        <nav className="toc" aria-label="On this page">
          <p>On this page</p>
          {TOC.map((t) => (
            <a key={t.id} href={`#${t.id}`} className={active === t.id ? 'on' : undefined}>
              {t.label}
            </a>
          ))}
        </nav>

        <div>
          <Sec id="isolation" n="01" title="Task isolation">
            <p className="lede">
              Each task works in its own folder on our Linux server. Every command an agent runs there starts in a fresh bubblewrap sandbox: only that folder is writable, and nothing else on the server is visible.
            </p>
            <SpecGrid items={ISOLATION} />
          </Sec>

          <Sec id="network" n="02" title="One way out, to the public internet">
            <p className="lede">
              A sandboxed command has no network of its own. What it asks for goes through a proxy on our server, which connects to public addresses only. Our own services, private networks and other tasks can't be reached. Agents need the internet to build real software; it also means code they run could send out what is in the workspace, so keep production secrets out of it.
            </p>
            <SpecGrid items={NETWORK} />
          </Sec>

          <Sec id="secrets" n="03" title="Tokens and keys never enter the sandbox">
            <p className="lede">
              Agents don't need credentials to write code, so they never get them. Anything that can act on your behalf stays on our server.
            </p>
            <SpecGrid items={SECRETS} />
          </Sec>

          <Sec id="encryption" n="04" title="Encryption">
            <p className="lede">Your data is encrypted on its way to us, and your model keys are encrypted where they're stored.</p>
            <SpecGrid items={ENCRYPTION} />
          </Sec>

          <Sec id="retention" n="05" title="Data retention">
            <p className="lede">Here is what we keep today, and how you can remove it. A fixed deletion schedule is still to come.</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">Data</th>
                  <th scope="col">How long we keep it</th>
                  <th scope="col">You can delete it</th>
                </tr>
              </thead>
              <tbody>
                {RETENTION.map((r) => (
                  <tr key={r[0]}>
                    {r.map((c) => (
                      <td key={c}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Sec>

          <Sec id="github" n="06" title="GitHub App permissions">
            <p className="lede">
              You install our GitHub App on the repositories you choose, not your whole account, and it sees only those. These are the permissions it has today,
              and why.
            </p>
            <table className="gh">
              <thead>
                <tr>
                  <th scope="col">Permission</th>
                  <th scope="col">Access</th>
                  <th scope="col">Why we need it</th>
                </tr>
              </thead>
              <tbody>
                {GITHUB.map((g) => (
                  <tr key={g.name}>
                    <td>{g.name}</td>
                    <td>{g.access === 'rw' ? <span className="tag rw">Read and write</span> : <span className="tag r">Read</span>}</td>
                    <td>{g.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted" style={{ marginTop: 22, fontSize: 14.5 }}>
              Never requested:
            </p>
            <div className="never">
              {NEVER.map((x) => (
                <span key={x}>{x}</span>
              ))}
            </div>
            <div className="callout paint p4">
              The app never merges. Work arrives as a pull request from the task's branch, and branch protection rules and required reviews on your repository
              apply to it exactly as they do to anyone else's.
            </div>
          </Sec>

          <Sec id="models" n="07" title="Your code and models">
            <p className="lede">
              You choose the model: one included in your plan, or one from a provider whose key you add. Your code is sent only to that model's provider, and
              only as needed to do the task.
            </p>
            <SpecGrid items={MODELS} />
          </Sec>

          <Sec id="people" n="08" title="Access by our team">
            <p className="lede">We don't look at your code or task chats unless you ask us to.</p>
            <SpecGrid items={PEOPLE} />
          </Sec>

          <Sec id="compliance" n="09" title="Compliance">
            <p className="lede">Independent checks matter more than our own claims. We haven't had one yet, so here's plainly where we stand.</p>
            <div className="status">
              {COMPLIANCE.map((c) => (
                <div key={c.item}>
                  <span>{c.item}</span>
                  <em>
                    <i style={{ background: c.tone === 'ok' ? '#16a34a' : '#f59e0b' }} />
                    {c.state}
                  </em>
                </div>
              ))}
            </div>
            <p style={{ marginTop: 20 }}>
              <Link className="link" to="/dpa">
                Read the data processing agreement
              </Link>
            </p>
          </Sec>

          <Sec id="disclosure" n="10" title="Responsible disclosure">
            <p className="lede">
              If you think you've found a vulnerability, we want to hear from you, and we'll work with you to fix it quickly. We won't take legal action against
              research done in good faith under these rules.
            </p>
            <div className="steps3">
              {DISCLOSURE_STEPS.map((s) => (
                <div key={s.b}>
                  <small>{s.when}</small>
                  <b>{s.b}</b>
                  <span>{s.t}</span>
                </div>
              ))}
            </div>
            <div className="cols2">
              <div>
                <h3>Please do</h3>
                <ul>
                  {PLEASE_DO.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>Please don't</h3>
                <ul>
                  {PLEASE_DONT.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            </div>
            <p style={{ marginTop: 24 }}>
              <Link className="btn" to="/contact" hash="support">
                Report a vulnerability
              </Link>{' '}
              <span className="muted" style={{ fontSize: 14, marginLeft: 10 }}>
                Choose Support, then "Security report".
              </span>
            </p>
          </Sec>

          <Sec id="policies" n="11" title="Policies">
            <p className="lede">
              Our security policies are being written for launch. Choose the documents you need and we'll send each one as soon as it's ready.
            </p>
            <PolicyRequest />
          </Sec>
        </div>
      </div>
    </main>
  )
}

function Sec({ id, n, title, children }: { id: string; n: string; title: string; children: ReactNode }) {
  return (
    <section className="sec" id={id}>
      <span className="k">{n}</span>
      <h2 className="h3">{title}</h2>
      {children}
    </section>
  )
}

function SpecGrid({ items }: { items: Spec[] }) {
  return (
    <div className="spec">
      {items.map((s) => (
        <div key={s.b}>
          <b>{s.b}</b>
          <span>{s.t}</span>
        </div>
      ))}
    </div>
  )
}
