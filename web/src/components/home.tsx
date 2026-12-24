import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { InkFace } from '@/components/ink-face'

const STEPS = [
  { time: '11:43 pm', text: 'Read 38 files' },
  { time: '11:51 pm', text: 'Wrote the change and 6 tests' },
  { time: '11:58 pm', text: 'Tests pass in its sandbox' },
]

const FACTS = [
  { title: 'Its own space', text: 'It works in a sealed cloud space, never on your laptop.' },
  { title: 'Only what you pick', text: 'It sees just the repos you choose on GitHub.' },
  { title: 'You have the last word', text: 'Nothing reaches main until you merge it.' },
]

export function Home() {
  const navigate = useNavigate()
  const [note, setNote] = useState('')
  // Focusing the note plays the trail again, once it has finished.
  const [play, setPlay] = useState(0)

  const handOver = (e: React.FormEvent) => {
    e.preventDefault()
    if (note.trim()) sessionStorage.setItem('operon:draft', note.trim())
    void navigate({ to: '/signup' })
  }

  return (
    <div className="paper min-h-dvh text-foreground">
      <header className="mx-auto flex max-w-[1120px] items-center justify-between px-5 py-5 md:px-8">
        <Link to="/" className="flex items-center gap-2.5 rounded-lg">
          <InkFace size={28} />
          <span className="font-display text-[26px] leading-none">Operon</span>
        </Link>
        <nav className="flex items-center gap-1 text-sm font-medium">
          <Link to="/login" className="press rounded-full px-3.5 py-2 text-muted-foreground hover:text-foreground">
            Log in
          </Link>
          <Link to="/signup" className="press rounded-full bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Sign up
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-[1120px] px-5 pb-24 pt-[72px] md:px-8 md:pl-[120px] md:pt-32">
          <h1 className="font-display max-w-[12ch] text-[clamp(44px,7.2vw,88px)] leading-none tracking-[-0.015em]">
            Leave it here. Go{' '}
            <span className="relative whitespace-nowrap text-neel">
              home.
              <svg className="absolute -bottom-2 left-0 w-[92%]" viewBox="0 0 120 10" fill="none" aria-hidden="true">
                <path d="M2 7c22-4 52-6 78-4.5 12 .7 24 2 38 3.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </span>
          </h1>
          <p className="mt-8 max-w-[60ch] text-[17px] leading-[1.6] text-muted-foreground">
            Write one line about the change you want. Operon reads your repo, does the work in its own cloud space, and
            leaves a pull request for you to check over morning chai.
          </p>

          <form onSubmit={handOver} className="note-shadow mt-10 max-w-[720px] rounded-[20px] border bg-card p-3 sm:p-4">
            <div className="flex items-center gap-2 px-1 pb-2">
              <span className="rounded-lg bg-muted px-2 py-1 font-mono text-[13px] text-muted-foreground">shop-app · main</span>
            </div>
            <label htmlFor="note" className="sr-only">
              What should change?
            </label>
            <textarea
              id="note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onFocus={() => setPlay((p) => p + 1)}
              placeholder="Add UPI to checkout and keep the old cards working"
              className="block w-full resize-none bg-transparent px-1 text-[17px] leading-[1.6] outline-none placeholder:text-[#8a857b]"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 px-1">
              <p className="text-[13px] text-muted-foreground">You don't need to stay. It leaves a note when it's done.</p>
              <button type="submit" className="press ml-auto h-11 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,.08)] hover:bg-primary/85">
                Hand it over
              </button>
            </div>
          </form>

          <Trail key={play} />
        </section>

        <section className="mx-auto max-w-[1120px] px-5 pb-24 md:px-8 md:pl-[120px]">
          <h2 className="font-display text-[clamp(30px,4vw,44px)] leading-[1.08]">While you're away, it stays in its lane.</h2>
          <ul className="mt-10 grid max-w-[920px] gap-8 sm:grid-cols-3">
            {FACTS.map((f) => (
              <li key={f.title} className="border-t pt-4">
                <p className="text-sm font-medium">{f.title}</p>
                <p className="mt-1.5 text-[15px] leading-[1.6] text-muted-foreground">{f.text}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3 border-t px-5 py-8 text-[13px] text-muted-foreground md:px-8">
        <span>Made in India, for people who'd rather be home.</span>
        <span className="flex gap-4">
          <Link to="/login" className="hover:text-foreground">Log in</Link>
          <Link to="/signup" className="hover:text-foreground">Create an account</Link>
        </span>
      </footer>
    </div>
  )
}

/** One night, written down: the drop leaves the note and draws the work. */
function Trail() {
  return (
    <div className="mt-8 max-w-[720px]" aria-label="An example night of work">
      <div className="trail relative grid gap-5 sm:grid-cols-[40px_1fr_1fr_1fr_auto] sm:items-start sm:gap-3">
        <span className="trail-line" aria-hidden="true" />
        <span className="trail-drop relative z-10 grid size-10 place-items-center rounded-full bg-background">
          <InkFace size={34} />
        </span>
        <ol className="contents">
          {STEPS.map((s) => (
            <li key={s.time} className="trail-step relative z-10 flex items-start gap-3 sm:flex-col sm:gap-2">
              <span className="mt-[13px] ml-[13px] size-[14px] shrink-0 rounded-full border-2 border-neel bg-background sm:ml-0" aria-hidden="true" />
              <span className="text-sm leading-snug">
                <span className="block font-mono text-[12px] tabular-nums text-muted-foreground">{s.time}</span>
                {s.text}
              </span>
            </li>
          ))}
        </ol>
        <div className="trail-pr relative z-10 ml-12 rounded-xl border bg-card px-3.5 py-2.5 sm:ml-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            <span className="size-1.5 rounded-full bg-kesar" aria-hidden="true" />
            Pull request #128
          </p>
          <p className="mt-0.5 font-mono text-[12px] tabular-nums text-muted-foreground">7:30 am · ready for you</p>
        </div>
      </div>
    </div>
  )
}
