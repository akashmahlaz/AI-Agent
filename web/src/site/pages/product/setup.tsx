const STEPS = [
  {
    title: 'Install the GitHub App',
    text: 'Choose exactly which repositories the team may read. You can change it any time on GitHub.',
    ui: (
      <>
        <span className="chip">
          <b>GitHub</b>
        </span>
        <span className="chip">Only select repositories</span>
        <span className="chip new">3 selected</span>
      </>
    ),
  },
  {
    title: 'Pick a repository and a branch',
    text: 'Work on an existing branch, or let the task create a new one from main.',
    ui: (
      <>
        <span className="chip">
          <b>kirana-app</b>
        </span>
        <span className="chip mono-s">main</span>
        <span className="chip new">+ lc/upi-checkout</span>
      </>
    ),
  },
  {
    title: 'Bring your model keys',
    text: 'Add keys from the providers you already use, or point to your own compatible endpoint. Usage is billed by your provider, never marked up.',
    ui: (
      <>
        <span className="chip">
          Provider key <b>••••a91c</b>
        </span>
        <span className="chip">Auto</span>
        <span className="chip">Fast</span>
        <span className="chip">Deep</span>
      </>
    ),
  },
]

export function Setup() {
  return (
    <section className="sec wrap" id="setup">
      <div className="setup">
        <div className="reveal">
          <span className="eyebrow">Getting started</span>
          <h2 className="h2" style={{ marginTop: 14 }}>
            Five minutes to your first task
          </h2>
          <p className="lead" style={{ marginTop: 18 }}>
            No new tooling on your machine. Everything happens in the browser or the app.
          </p>
        </div>
        <ol className="reveal">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="n">{i + 1}</span>
              <div>
                <b>{s.title}</b>
                <p>{s.text}</p>
              </div>
              <div className="ui">{s.ui}</div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
