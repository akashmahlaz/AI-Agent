// 10. No tasks yet: the team introduces itself. Picking an idea shows how the
// four agents would split it and fills the composer.
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AgentTag, Composer, cx, s, Section, TopBar, useTimers, type Agent, type StateProps } from './parts'
import { CREW_BASE, CREW_SPLIT, IDEAS } from './states.data'

const MATES: [Agent, string][] = [
  ['p', 'Planner'],
  ['c', 'Coder'],
  ['t', 'Tester'],
  ['r', 'Reviewer'],
]

export function NoTasksState({ onMenu, toast }: StateProps) {
  const { later } = useTimers()
  const navigate = useNavigate()
  const [idea, setIdea] = useState<number | null>(null)
  // What each card shows, and whether it is fading or lit, changes one card
  // after another, as in the design.
  const [text, setText] = useState<string[]>(CREW_BASE)
  const [fade, setFade] = useState<boolean[]>([false, false, false, false])
  const [lit, setLit] = useState<boolean[]>([false, false, false, false])
  const [draft, setDraft] = useState('')

  const pick = (n: number) => {
    const off = idea === n
    setIdea(off ? null : n)
    setFade([true, true, true, true])
    setLit([false, false, false, false])
    MATES.forEach((_, i) =>
      later(() => {
        setText((t) => t.map((x, j) => (j === i ? (off ? CREW_BASE[i]! : CREW_SPLIT[n]![i]!) : x)))
        setFade((f) => f.map((x, j) => (j === i ? false : x)))
        if (!off) setLit((l) => l.map((x, j) => (j === i ? true : x)))
      }, 120 + i * 110),
    )
    setDraft(off ? '' : IDEAS[n]!)
  }

  const send = () => {
    if (!draft.trim()) {
      document.querySelector<HTMLTextAreaElement>(`.${s.wide} textarea`)?.focus()
      toast('Describe the task first, or pick an idea')
      return
    }
    void navigate({ to: '/chat' })
  }

  return (
    <Section>
      <TopBar onMenu={onMenu} title="New task" repo="Kirana Labs · 6 repositories connected" />
      <div className={s.center}>
        <div className={s.cin} style={{ paddingTop: '7vh' }}>
          <h1 style={{ marginTop: 0 }}>Your team is ready for its first task</h1>
          <p className={s.lead}>Four agents share every task. Pick an idea to see how they'd split it, or describe your own.</p>
          <div className={s.crew}>
            {MATES.map(([a, name], i) => (
              <div key={a} className={cx(s.mate, lit[i] && s.lit)}>
                <div className={s.hd}>
                  <AgentTag a={a} />
                  {name}
                </div>
                <p style={{ opacity: fade[i] ? 0 : undefined }}>{text[i]}</p>
              </div>
            ))}
          </div>
          <div className={s.ideas}>
            {IDEAS.map((t, n) => (
              <button key={t} type="button" aria-pressed={idea === n} onClick={() => pick(n)}>
                {t}
              </button>
            ))}
          </div>
          <div className={s.wide}>
            <Composer repo="kirana-app" branch="main" mode="empty" value={draft} onChange={setDraft} onSend={send} />
          </div>
        </div>
      </div>
    </Section>
  )
}
