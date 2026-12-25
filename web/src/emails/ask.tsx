import { MONO, Agent, Body, Card, Foot, H2, In, Logo, P, Sent, theme, type EmailOptions } from './parts'

export const askMeta = {
  subject: 'The Coder has a question about Upgrade to React 19',
  preview: 'The test library in dukaan-web is too old for React 19. Pick an answer below, or just reply to this email.',
}

export const ASK_ANSWERS = ['Move to version 16', 'Keep 13 and patch the three tests'] as const

export interface AskProps extends EmailOptions {
  /** The answer chosen from the email, if any: the answers become a note. */
  answered?: string
  onAnswer?: (answer: string) => void
}

/** "The Coder has a question": an agent needs a decision. */
export function AskEmail({ answered, onAnswer, ...o }: AskProps) {
  const t = theme(o)
  const answers: { n: number; label: string; value?: string; small?: string; to?: string }[] = [
    { n: 1, label: 'Yes, move to version 16', value: ASK_ANSWERS[0], small: 'recommended', to: '/chat' },
    { n: 2, label: 'Keep 13 and patch the three tests', value: ASK_ANSWERS[1], to: '/chat' },
    { n: 3, label: 'Let me look at the task first', to: '/chat' },
  ]
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <In t={t} top={28}>
          <div style={{ fontSize: 13, lineHeight: '24px', color: t.c.faint, marginBottom: 12 }}>
            <Agent t={t} k="p2" />
            <span style={{ marginLeft: 8, verticalAlign: 'middle' }}>Coder · Upgrade to React 19 · dukaan-web</span>
          </div>
          <H2 t={t} style={{ marginBottom: 14 }}>
            One decision and I can keep going
          </H2>
          <div style={{ borderLeft: `3px solid ${t.c.quote}`, padding: '4px 0 4px 14px', margin: '4px 0 18px', color: t.c.ink, fontSize: 15 }}>
            Three tests in CartDrawer fail because @testing-library/react 13 calls an API that React 19 removed. Should I move to version 16, which
            supports it?
          </div>
          {answered ? (
            <Sent t={t}>
              <b style={{ fontWeight: 500 }}>Sent: “{answered}”.</b>
              <br />
              The Coder picked it up 2 seconds later and resumed from checkpoint 3. You'll get one more email when it's ready for review.
            </Sent>
          ) : (
            <div style={{ margin: '0 0 16px' }}>
              {answers.map((a, i) => {
                const act = onAnswer && a.value ? () => onAnswer(a.value!) : undefined
                return (
                  <a
                    key={a.n}
                    data-email-answer=""
                    href={act ? undefined : t.href(a.to ?? '/chat')}
                    onClick={act}
                    style={{
                      display: 'block', textDecoration: 'none', color: t.c.ink, border: `1px solid ${t.c.line}`, borderRadius: 11, padding: '11px 14px',
                      fontSize: 14.5, lineHeight: 1.6, background: t.c.card, cursor: 'pointer', marginBottom: i < answers.length - 1 ? 8 : 0,
                    }}
                  >
                    {a.small && <small style={{ float: 'right', color: t.c.faint, fontSize: 12.5, lineHeight: '23.2px' }}>{a.small}</small>}
                    <span
                      style={{
                        display: 'inline-block', width: 20, height: 20, borderRadius: 6, background: t.c.chip, textAlign: 'center',
                        font: `500 11px/20px ${MONO}`, color: t.c.soft, marginRight: 10, verticalAlign: '1px',
                      }}
                    >
                      {a.n}
                    </span>
                    {a.label}
                  </a>
                )
              })}
            </div>
          )}
          <P t={t} small style={{ margin: 0 }}>
            Or reply to this email in your own words. Your reply goes straight into the task thread. The work is paused and saved at checkpoint 3, so
            nothing is lost while you decide.
          </P>
        </In>
      </Card>
      <Foot t={t} why="You started this task. Replies to this address are posted to the task as you." />
    </Body>
  )
}

export const askText = () => `One decision and I can keep going
Coder · Upgrade to React 19 · dukaan-web

> Three tests in CartDrawer fail because @testing-library/react 13
> calls an API that React 19 removed. Should I move to version 16,
> which supports it?

Answer by replying with a number:
  1  Yes, move to version 16 (recommended)
  2  Keep 13 and patch the three tests
  3  Let me look at the task first

Or reply in your own words. Your reply goes straight into the task thread. The work is paused and saved at checkpoint 3, so nothing is lost while you decide.`
