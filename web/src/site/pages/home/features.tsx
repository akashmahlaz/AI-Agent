import { Check } from './icons'
import { CODE_AFTER, CODE_BEFORE, type CodeLine, PHONE_TASKS, TEAM_CARDS } from './home.data'

/** The four feature rows, each with its own product mock-up on a painted card. */
export function Features() {
  return (
    <section className="feat" id="features">
      <div className="wrap">
        <h2>The best way to build with agents</h2>
        <div className="rows">
          <Row
            title="Built for real engineering work"
            text="Hand over the stubborn bug, the refactor nobody wants, or the whole feature. Agents read your code, make a plan, and run your tests before they hand anything back."
          >
            <div className="paint p1">
              <TaskCard />
            </div>
          </Row>
          <Row
            flip
            title="A team of agents, not a single bot"
            text="A planner splits the work, coders take a part each, a tester breaks it on purpose, and a reviewer reads every line. You follow along and step in whenever you like."
          >
            <div className="paint p2">
              <TeamCards />
            </div>
          </Row>
          <Row
            title="Keeps going when you close the laptop"
            text="Every task runs in its own cloud workspace. Start something on your desk, check on it from your phone, and come back to finished work."
          >
            <div className="paint p3">
              <Phone />
            </div>
          </Row>
          <Row
            flip
            title="Review with confidence"
            text="Every change arrives with a plain summary, the test results and comments from the reviewer agent. You read it like a teammate's work and merge when you're happy."
          >
            <div className="paint p4">
              <CodeReview />
            </div>
          </Row>
        </div>
      </div>
    </section>
  )
}

function Row({ title, text, flip, children }: { title: string; text: string; flip?: boolean; children: React.ReactNode }) {
  return (
    <div className={flip ? 'row flip' : 'row'}>
      <div className="copy">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      {children}
    </div>
  )
}

function TaskCard() {
  return (
    <div className="card">
      <div className="t">
        Fix the flaky login test <span style={{ color: 'var(--faint)' }}>···</span>
      </div>
      <div className="me2">The login test fails about one run in ten on CI. Find out why and fix it properly.</div>
      <div className="wk">Worked for 8m ›</div>
      <p className="tx">
        The test raced the session refresh. I made the refresh awaitable and added a test that reproduces the race. 200 runs in a row now pass.
      </p>
      <div className="float">
        <div className="h">
          <b>Edited 4 files</b>
          <span className="n">
            <span style={{ color: '#16a34a' }}>+96</span> <span style={{ color: '#dc2626' }}>−31</span>
          </span>
          <span className="rv">Review</span>
        </div>
        <div className="f">
          <span>auth/session.ts</span>
          <span>
            <span className="a">+42</span> <span className="d">−18</span>
          </span>
        </div>
        <div className="f">
          <span>tests/login.test.ts</span>
          <span>
            <span className="a">+38</span> <span className="d">−9</span>
          </span>
        </div>
      </div>
    </div>
  )
}

function TeamCards() {
  return (
    <div className="agents">
      {TEAM_CARDS.map((a) => (
        <div key={a.name} className="ag">
          <span className="av" style={{ background: a.color }}>
            {a.letter}
          </span>
          <div>
            <b>{a.name}</b>
            <p>{a.doing}</p>
          </div>
          <span className="st">
            <i className={a.state === 'working' ? 'w' : undefined} style={a.state === 'queued' ? { background: '#b1b2ba' } : undefined} />
            {a.state}
          </span>
        </div>
      ))}
    </div>
  )
}

function Phone() {
  return (
    <div className="phone" aria-hidden="true">
      <div className="screen">
        <div className="note">
          <i />
          <div>
            <b>Add UPI payments</b>
            <br />
            Ready for your review
          </div>
        </div>
        <h4>Tasks</h4>
        {PHONE_TASKS.map((t) => (
          <div key={t.title} className="mt">
            {t.done ? <Check size={12} /> : <span className="spin" style={t.spin ? { borderTopColor: t.spin } : undefined} />}
            {t.title}
            <small>{t.small}</small>
          </div>
        ))}
      </div>
    </div>
  )
}

function Line({ line }: { line: CodeLine }) {
  return (
    <div className={line.kind ? `ln ${line.kind}` : 'ln'}>
      <span>{line.n}</span>
      <span>{line.text}</span>
    </div>
  )
}

function CodeReview() {
  return (
    <div className="code">
      <div className="ch">
        <b>PaymentMethods.tsx</b>
        <span style={{ color: 'var(--faint)' }}>+118 −22</span>
      </div>
      {CODE_BEFORE.map((l, i) => (
        <Line key={i} line={l} />
      ))}
      <div className="cm">
        <span className="av" style={{ background: '#d2f0e4' }}>
          R
        </span>
        <div>
          <b style={{ fontWeight: 500 }}>Reviewer</b> · Looks right. I checked that saved cards still show first for returning users outside India.
        </div>
      </div>
      {CODE_AFTER.map((l, i) => (
        <Line key={i} line={l} />
      ))}
    </div>
  )
}
