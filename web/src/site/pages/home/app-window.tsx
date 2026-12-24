import { Check } from './icons'
import { AGENT_COLOR, type Agent, READY, RUNNING } from './home.data'
import { Ticks } from './ticks'
import { type FeedItem, useTeamFeed } from './use-team-feed'

/** The large live app window in the hero: tasks, a conversation and the team feed. */
export function AppWindow() {
  const { items, progress, minutes } = useTeamFeed()
  return (
    <div
      className="win"
      role="img"
      aria-label="The app: four tasks running, an agent conversation with a summary of 9 edited files, and a team of agents planning, coding, testing and reviewing together"
    >
      <div className="bar">
        <div className="dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <span className="crumb">
          kirana-app / <b>Add UPI payments at checkout</b>
        </span>
        <div className="r">
          <span className="chip">⑂ main</span>
          <span className="chip live">
            <i />4 agents working
          </span>
        </div>
      </div>
      <div className="prog" aria-hidden="true">
        <i style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="body">
        <Sidebar minutes={minutes} />
        <Conversation />
        <aside className="team">
          <div className="th">
            <b>Team</b>
            <span className="chip live">
              <i />
              Live
            </span>
          </div>
          <div className="feed">
            {items.map((item) => (
              <FeedPost key={item.key} item={item} />
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}

function Sidebar({ minutes }: { minutes: number }) {
  return (
    <aside className="side">
      <div className="newt">＋ New task</div>
      <div className="grp">Running</div>
      {RUNNING.map((t) => (
        <div key={t.title} className={t.live ? 'task on' : 'task'}>
          <span className="spin" style={t.spin ? { borderTopColor: t.spin } : undefined} />
          {t.title}
          <small>{t.live ? `${minutes}m` : t.time}</small>
        </div>
      ))}
      <div className="grp">Ready for review</div>
      {READY.map((title) => (
        <div key={title} className="task">
          <Check />
          {title}
        </div>
      ))}
    </aside>
  )
}

function Conversation() {
  return (
    <div className="main">
      <div className="thread">
        <div className="me">Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.</div>
        <ul className="plan">
          <li>
            <Check />
            Read 23 files in <code style={{ font: '12.5px var(--mono)' }}>src/checkout</code>
          </li>
          <li>
            <Check />
            Split the work across 4 agents
          </li>
          <li>
            <span className="spin" />
            Running the full test suite
          </li>
        </ul>
        <div className="worked">Worked for 12m 40s ›</div>
        <p className="msg">
          UPI is added as a payment method with VPA validation. Checkout now orders methods by the shipping country, so India sees <code>UPI</code> first. I
          added 14 tests and updated the order summary.
        </p>
        <div className="diff">
          <div className="dh">
            <span className="ic">±</span>
            <div>
              <b>Edited 9 files</b>
              <div className="n">
                <span className="add">+412</span> <span className="del">−88</span>
              </div>
            </div>
            <span className="rv">Review</span>
          </div>
          <div className="fr">
            <span>
              src/checkout/<b style={{ color: '#fff', fontWeight: 500 }}>PaymentMethods.tsx</b>
            </span>
            <span>
              <span className="add">+118</span> <span className="del">−22</span>
            </span>
          </div>
          <div className="fr">
            <span>
              src/checkout/<b style={{ color: '#fff', fontWeight: 500 }}>upi.ts</b>
            </span>
            <span>
              <span className="add">+96</span>
            </span>
          </div>
          <div className="fr dim">
            <span>+7 more</span>
            <span />
          </div>
        </div>
      </div>
      <div className="composer">
        <p>Ask for a change, @mention an agent…</p>
        <div className="row">
          <span className="chip">kirana-app</span>
          <span className="chip">⑂ main</span>
          <span className="chip">Team · 4 agents</span>
          <span className="send" aria-hidden="true">
            ↑
          </span>
        </div>
      </div>
    </div>
  )
}

function Avatar({ who }: { who: Agent }) {
  return (
    <span className="av" style={{ background: AGENT_COLOR[who] }}>
      {who.charAt(0).toUpperCase()}
    </span>
  )
}

function FeedPost({ item }: { item: FeedItem }) {
  return (
    <div className="post">
      <Avatar who={item.who} />
      <div>
        <div className="who">
          <b>@{item.who}</b>
          {item.time && <small>{item.time}</small>}
        </div>
        {item.text === undefined ? (
          <div className="typing">
            <i />
            <i />
            <i />
          </div>
        ) : (
          <p>
            <Ticks text={item.text} />
          </p>
        )}
      </div>
    </div>
  )
}
