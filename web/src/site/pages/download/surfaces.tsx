import { useState } from 'react'
import { NAME } from '@/lib/brand'
import { MAC_POINTS, PHONE_POINTS } from './download.data'
import { Check } from './icons'

function Points({ items }: { items: readonly React.ReactNode[] }) {
  return (
    <ul>
      {items.map((it, i) => (
        <li key={i}>
          <Check />
          <span>{it}</span>
        </li>
      ))}
    </ul>
  )
}

const INSTALL = 'curl -fsSL https://ai-agent.fireclaw.in/install.sh | sh'

/** love, the terminal agent: out today, installed with one line. */
export function TerminalSection() {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard.writeText(INSTALL).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  return (
    <section className="sec wrap" id="terminal">
      <div className="surf">
        <div className="paint p3 term-stage reveal" aria-hidden="true">
          <div className="term">
            <p>
              <i>$</i> love "the cart total is wrong with a coupon"
            </p>
            <p className="d">Read cart.py, tests/test_cart.py</p>
            <p>
              Edited cart.py <em>+3</em> <del>−1</del>
            </p>
            <p className="d">Ran python -m pytest · 24 passed</p>
            <p>The coupon was taken off after tax. It comes off before it now, and a test holds it there.</p>
          </div>
        </div>
        <div className="copy reveal">
          <span className="eyebrow">Available today</span>
          <h3 className="h2" style={{ fontSize: 'clamp(30px,3.4vw,44px)' }}>
            love, in your terminal
          </h3>
          <p>One small program for macOS and Linux. It works in the folder you open it in, shows every step, and keeps itself up to date.</p>
          <div className="cmd">
            <code>{INSTALL}</code>
            <button type="button" className="btn" onClick={copy}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <Points items={['Bring a model key, or run a model on your own computer', 'Then type love in any project', 'love login brings your cloud tasks along']} />
        </div>
      </div>
    </section>
  )
}

export function MacSection() {
  return (
    <section className="sec wrap" id="mac">
      <div className="surf">
        <div className="paint p1 menubar-stage reveal" aria-hidden="true">
          <div className="menubar">
            <span className="hide-s">Finder</span>
            <span className="hide-s">File</span>
            <span className="hide-s">Edit</span>
            <span className="sp" />
            <span className="icon">
              <i />2 running
            </span>
            <span className="hide-s">Tue 10:42</span>
          </div>
          <div className="drop">
            <div className="lab">Running</div>
            <div className="row">
              <span className="spin" />
              Add UPI payments<small>Working · 12m</small>
            </div>
            <div className="row">
              <span className="spin" style={{ animationDelay: '-.4s' }} />
              Upgrade to React 19<small>Working · 21m</small>
            </div>
            <hr />
            <div className="lab">Ready for review</div>
            <div className="row">
              <span className="dot" />
              Hindi language menu<small>+186 −12</small>
            </div>
            <hr />
            <div className="new">
              ＋ New task from anywhere<kbd>⌥ Space</kbd>
            </div>
          </div>
        </div>
        <div className="copy reveal">
          <span className="soon">Mac app · coming soon</span>
          <h3 className="h2" style={{ fontSize: 'clamp(30px,3.4vw,44px)' }}>
            Your team, one keystroke away
          </h3>
          <p>
            A native Mac app that lives in the menu bar. It shows what's running, tells you when something needs you, and starts a task from wherever you are.
          </p>
          <Points
            items={MAC_POINTS.map(([a, key, b]) =>
              key ? (
                <>
                  {a}
                  <kbd>{key}</kbd>
                  {b}
                </>
              ) : (
                a
              ),
            )}
          />
        </div>
      </div>
    </section>
  )
}

export function PhoneSection() {
  return (
    <section className="sec wrap" id="phone">
      <div className="surf flip">
        <div className="paint p-lock lock-stage reveal" aria-hidden="true">
          <div className="lock">
            <div className="time">7:58</div>
            <div className="date">Wednesday, on the train</div>
            <div className="ln">
              <div className="h">
                <i />
                <span>{NAME}</span>
                <small>now</small>
              </div>
              <b>One question for you</b>Customers with no shipping country yet: show UPI last, or hide it?
              <div className="acts">
                <span>Show it last</span>
                <span>Hide it</span>
              </div>
            </div>
            <div className="ln">
              <div className="h">
                <i />
                <span>{NAME}</span>
                <small>6:12</small>
              </div>
              <b>Upgrade to React 19 is ready</b>31 files · 418 tests passed · reviewed
            </div>
          </div>
        </div>
        <div className="copy reveal">
          <span className="soon">iPhone and Android · coming soon</span>
          <h3 className="h2" style={{ fontSize: 'clamp(30px,3.4vw,44px)' }}>
            Answer the team from your lock screen
          </h3>
          <p>When an agent is genuinely unsure, it asks. You answer from the notification and the work carries on before your train reaches the next stop.</p>
          <Points items={PHONE_POINTS} />
        </div>
      </div>
    </section>
  )
}
