import type { CSSProperties } from 'react'
import { APP_URL, B, Body, Btn, Card, Foot, Hero, In, Logo, P, SANS, theme, type EmailOptions, type Theme } from './parts'

export const inviteMeta = {
  subject: 'Meera Iyer invited you to Kirana Labs',
  preview: 'Join the Payments group. 48 people and a team of agents are already working in billing-api and kirana-app.',
}

const AVATARS: [string, string][] = [['MI', '#d9668f'], ['NR', '#6b7fe0'], ['AB', '#4f9e6e'], ['TH', '#c79a3c'], ['LW', '#8a6fd1']]

function Stack({ t }: { t: Theme }) {
  const av = (first: boolean): CSSProperties => ({
    display: 'inline-block', width: 34, height: 34, borderRadius: '50%', textAlign: 'center', verticalAlign: 'top',
    font: `600 12.5px/30px ${SANS}`, color: '#fff', border: `2px solid ${t.c.card}`, marginLeft: first ? 0 : -8,
  })
  return (
    <div style={{ margin: '2px 0 14px', fontSize: 0, lineHeight: 0 }}>
      {AVATARS.map(([n, bg], i) => (
        <span key={n} style={{ ...av(i === 0), background: bg }}>
          {n}
        </span>
      ))}
      <span style={{ ...av(false), background: t.c.chip, color: t.c.soft, fontWeight: 500 }}>+43</span>
    </div>
  )
}

/** "Meera Iyer invited you to Kirana Labs": a workspace invitation. */
export function InviteEmail(o: EmailOptions) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <Hero t={t} k="INVITATION">Meera invited you to work with Kirana Labs</Hero>
        <In t={t}>
          <Stack t={t} />
          <P t={t}>
            You'll join the <B t={t}>Payments</B> group as a <B t={t}>Member</B>. You can start tasks in <B t={t}>billing-api</B> and{' '}
            <B t={t}>kirana-app</B>, review what the agents write and open pull requests.
          </P>
          <P t={t}>Every task runs in its own private workspace. Nothing reaches GitHub until a person opens the pull request.</P>
          <Btn t={t} to="/invite/kl-7Q2M">
            Join Kirana Labs
          </Btn>
          <P t={t} small style={{ marginTop: 14 }}>
            This invitation is for rohan@kirana.example and expires on 1 January. Kirana Labs signs in with Okta, so you'll use your work account.
          </P>
        </In>
      </Card>
      <Foot
        t={t}
        why="Meera Iyer (meera@kirana.example) sent this invitation."
        extra={
          <>
            {' · '}
            <a href={t.href('/invite/kl-7Q2M')} style={{ color: t.c.faint, textDecoration: 'underline' }}>
              Not you? Ignore it
            </a>
          </>
        }
      />
    </Body>
  )
}

export const inviteText = () => `Meera invited you to work with Kirana Labs

You'll join the Payments group as a Member. You can start tasks in billing-api and kirana-app, review what the agents write and open pull requests.

Every task runs in its own private workspace. Nothing reaches GitHub until a person opens the pull request.

Join Kirana Labs:
${APP_URL}/invite/kl-7Q2M

This invitation is for rohan@kirana.example and expires on 1 January. Kirana Labs signs in with Okta, so you'll use your work account.

Meera Iyer (meera@kirana.example) sent this invitation.`
