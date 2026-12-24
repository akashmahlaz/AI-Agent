import { useEffect, useState } from 'react'
import { Ck, Delta, WhoTag, Xx } from './bits'
import { SENTENCE } from './product.data'

/** How a scene is shown: in the sticky window on wide screens, or inside its chapter on narrow ones. */
export type SceneMode = { mini?: boolean; reduce?: boolean }

const muted = { fontWeight: 500 } as const

/** A line of a diff: number, sign, then the code, kept exactly as written. */
export function DiffLine({ n, sign, code, kind }: { n: number; sign: '+' | '−' | ' '; code: string; kind?: 'add' | 'del' }) {
  return (
    <div className={kind ? `ln ${kind}` : 'ln'}>
      <i>{n}</i>
      <b>{sign}</b>
      {code}
    </div>
  )
}

function TypedSentence({ mini, reduce }: SceneMode) {
  const animate = !mini && !reduce
  const [shown, setShown] = useState(animate ? 0 : SENTENCE.length)
  useEffect(() => {
    if (!animate) return
    const id = window.setInterval(() => {
      setShown((n) => {
        const next = n + 2
        if (next >= SENTENCE.length) clearInterval(id)
        return next
      })
    }, 28)
    return () => clearInterval(id)
  }, [animate])
  return (
    <div className="typing-line">
      {SENTENCE.slice(0, shown)}
      {!mini && <span className="caret" />}
    </div>
  )
}

function Ask(mode: SceneMode) {
  return (
    <div className="scene">
      <div className="composer">
        <TypedSentence {...mode} />
        <div className="crow">
          <span className="chip">
            <b>kirana-app</b>
          </span>
          <span className="chip new">
            + lc/upi-checkout <span style={{ opacity: 0.7 }}>from main</span>
          </span>
          <span className="chip">Team · 4</span>
          <span className="chip">Auto</span>
          <span className="send" aria-hidden="true">
            ↑
          </span>
        </div>
      </div>
      <p style={{ color: 'var(--faint)', fontSize: 12.5, textAlign: 'center' }}>A new branch is created in the workspace. Your repository is not touched.</p>
    </div>
  )
}

function PlanRow({ text, who }: { text: React.ReactNode; who: string }) {
  return (
    <div className="row">
      <WhoTag k={who === 'Tester' ? 'test' : 'code'} l={who === 'Tester' ? 'T' : 'C'} />
      <span className="tx">{text}</span>
      <span className="r">{who}</span>
    </div>
  )
}

function Plan() {
  return (
    <div className="scene">
      <div className="u">{SENTENCE}</div>
      <div className="who">
        <WhoTag k="plan" l="P" />
        Planner · thought for 6s
      </div>
      <div className="card">
        <div className="row">
          <Ck />
          <span className="tx">
            Read <b style={muted}>23 files</b> in src/checkout
          </span>
          <span className="r">2s</span>
        </div>
      </div>
      <div className="card">
        <div className="card-h">
          <b>Plan</b>
          <span className="r">4 parts</span>
        </div>
        <PlanRow text="Order methods by shipping country" who="Coder 1" />
        <PlanRow text="UPI field with VPA validation" who="Coder 1" />
        <PlanRow
          text={
            <>
              Accept <span className="mono-s">method: "upi"</span> in the order API
            </>
          }
          who="Coder 2"
        />
        <PlanRow text="Cases for India, the US, returning customers" who="Tester" />
      </div>
    </div>
  )
}

function FileRow({ name, add, del }: { name: string; add: number; del?: number }) {
  return (
    <div className="row mono-s">
      <span className="tx">{name}</span>
      <span className="r">
        <Delta add={add} del={del} />
      </span>
    </div>
  )
}

function Code() {
  return (
    <div className="scene">
      <div className="who">
        <WhoTag k="code" l="C" />
        Two Coders working in parallel
      </div>
      <div className="lanes">
        <div className="card lane">
          <div className="card-h">
            <WhoTag k="code" l="C1" />
            <b>Checkout UI</b>
          </div>
          <FileRow name="PaymentMethods.tsx" add={118} del={22} />
          <FileRow name="upi.ts" add={96} />
          <FileRow name="Summary.tsx" add={24} del={11} />
          <div className="bar2">
            <i style={{ width: '82%' }} />
          </div>
        </div>
        <div className="card lane">
          <div className="card-h">
            <WhoTag k="code" l="C2" />
            <b>Order API</b>
          </div>
          <FileRow name="orders/create.ts" add={41} del={17} />
          <FileRow name="orders/schema.ts" add={19} del={4} />
          <div className="row mono-s" style={{ color: 'var(--faint)' }}>
            <span className="spin" />
            <span className="tx">writing validation…</span>
          </div>
          <div className="bar2">
            <i style={{ width: '64%' }} />
          </div>
        </div>
      </div>
      <p style={{ fontSize: 14, lineHeight: 1.6, color: '#3a3b44' }}>
        Following the existing pattern in <span className="mono-s">card.ts</span> for method objects, so UPI plugs into the same list.
      </p>
    </div>
  )
}

const TEST_RUN: readonly [boolean, string][] = [
  [true, 'methods.test.ts › India sees UPI first'],
  [true, 'methods.test.ts › US sees cards first'],
  [true, 'methods.test.ts › returning customer keeps saved card'],
  [false, 'methods.test.ts › no country yet'],
]

function Test() {
  return (
    <div className="scene">
      <div className="who">
        <WhoTag k="test" l="T" />
        Tester · ran pnpm test checkout
      </div>
      <div className="term">
        {TEST_RUN.map(([pass, name]) => (
          <span key={name}>
            <span className={pass ? 'pass' : 'fail'}>{pass ? '✓' : '✗'}</span> {name}
            {'\n'}
          </span>
        ))}
        {'  expected UPI in list, received [card, netbanking]'}
      </div>
      <div className="card">
        <div className="row">
          <Xx />
          <span className="tx">Sent back to Coder 1 with the failing case</span>
          <span className="r">9:30</span>
        </div>
        <div className="row">
          <WhoTag k="code" l="C" />
          <span className="tx">Empty country now shows UPI last</span>
          <span className="r">10:58</span>
        </div>
        <div className="row">
          <Ck />
          <span className="tx">
            <b style={muted}>212 passed</b>, 0 failed · 14 new tests
          </span>
          <span className="r">36.2s</span>
        </div>
      </div>
    </div>
  )
}

function Review() {
  return (
    <div className="scene">
      <div className="who">
        <WhoTag k="rev" l="R" />
        Reviewer · read all 9 files
      </div>
      <div className="card">
        <div className="card-h">
          <b className="mono-s">PaymentMethods.tsx</b>
          <span className="r">
            <Delta add={118} del={22} />
          </span>
        </div>
        <DiffLine n={41} sign="−" kind="del" code="  const methods = [card, netbanking]" />
        <DiffLine n={41} sign="+" kind="add" code="  const isIN = country === 'IN'" />
        <div className="note">
          <WhoTag k="rev" l="R" />
          <div>
            The rest of this file says <span className="mono-s">inIndia</span>. Rename for consistency.
          </div>
        </div>
        <DiffLine n={42} sign="+" kind="add" code="  const methods = isIN" />
      </div>
      <div className="card">
        <div className="row">
          <Ck />
          <span className="tx">Coder renamed it, tests rerun, 212 passed</span>
          <span className="r">13:40</span>
        </div>
        <div className="row">
          <Ck />
          <span className="tx">No other notes. Ready for you.</span>
          <span className="r">13:52</span>
        </div>
      </div>
    </div>
  )
}

function Ready() {
  const [opened, setOpened] = useState(false)
  return (
    <div className="scene">
      <div className="card">
        <div className="card-h">
          <b>Ready for your review</b>
          <span className="r">13m 52s</span>
        </div>
        {['UPI at checkout, ordered by shipping country', '212 tests passed, 14 new', 'Reviewed, 1 note resolved'].map((t) => (
          <div key={t} className="row">
            <Ck />
            <span className="tx">{t}</span>
          </div>
        ))}
        <div className="row mono-s">
          <span>lc/upi-checkout → main</span>
          <span className="r">
            <Delta add={412} del={88} /> · 9 files
          </span>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <button className="pr-btn" disabled={opened} onClick={() => setOpened(true)}>
          {opened ? 'Opened' : 'Open pull request'}
        </button>
        <span className={opened ? 'pr-done show' : 'pr-done'}>
          <Ck />
          Pull request #128 opened on GitHub, under your name.
        </span>
      </div>
      <p style={{ fontSize: 13, color: 'var(--faint)' }}>Until you press it, the work lives only in the workspace.</p>
    </div>
  )
}

/** One scene per chapter, in order. */
export const SCENES = [Ask, Plan, Code, Test, Review, Ready] as const
