import { type MiniRow, STORIES, type Story } from './customers.data'

function Mini({ row }: { row: MiniRow }) {
  return (
    <div className="row">
      {row.state === 'spin' ? (
        <span className="spin" style={row.spin ? { borderTopColor: row.spin } : undefined} />
      ) : (
        <span className="dotg" style={row.state === 'idle' ? { background: '#c9c9d1' } : undefined} />
      )}
      <span className="tx">{row.text}</span>
      <small>{row.small}</small>
    </div>
  )
}

function StoryBlock({ s }: { s: Story }) {
  return (
    <article className={s.flip ? 'story flip reveal' : 'story reveal'} id={s.id}>
      <div className="copy">
        <span className="label">
          <i style={{ background: s.dot }} />
          {s.label}
        </span>
        <h3 className="h2" style={{ fontSize: 'clamp(28px,3vw,40px)' }}>
          {s.title}
        </h3>
        <p className="kick">{s.kick}</p>
        <h4>Before</h4>
        <p>{s.before}</p>
        <h4>How they work now</h4>
        <ul>
          {s.now.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <h4>What changed</h4>
        <div className="changed">
          {s.changed.map(([b, t]) => (
            <div key={t}>
              <b>{b}</b>
              <span>{t}</span>
            </div>
          ))}
        </div>
      </div>
      <aside className="side">
        <div className="panel setup">
          <dl>
            {s.setup.map(([dt, dd]) => (
              <div key={dt}>
                <dt>{dt}</dt>
                <dd>{dd}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className={`paint ${s.paint} mini`}>
          <div className="glass">
            {s.mini.map((r) => (
              <Mini key={r.text} row={r} />
            ))}
          </div>
        </div>
      </aside>
    </article>
  )
}

export function Stories() {
  return (
    <section className="sec wrap" id="stories">
      <div className="sec-head reveal">
        <span className="eyebrow">The stories</span>
        <h2 className="h2">How each team set it up</h2>
      </div>
      {STORIES.map((s) => (
        <StoryBlock key={s.id} s={s} />
      ))}
    </section>
  )
}
