import { APP_URL, Body, Btn, Card, Foot, Gap, H2, In, Logo, MONO, P, T, theme, type EmailOptions, type Theme } from './parts'

export const deletedMeta = {
  subject: 'Your account is deleted',
  preview: 'Your personal tasks and keys are gone. You can still restore everything until 24 January.',
}

export interface DeletedProps extends EmailOptions {
  /** Time left to restore. A sent email says "30 days"; the gallery counts down. */
  countdown?: string
}

function KeepBox({ t, tone, title, children }: { t: Theme; tone: 'gone' | 'stay'; title: string; children: string }) {
  return (
    <td style={{ background: tone === 'gone' ? t.c.gone : t.c.stay, borderRadius: 12, padding: '12px 14px', fontSize: 13.5, lineHeight: 1.5, color: t.c.soft, verticalAlign: 'top' }}>
      <b style={{ display: 'block', color: t.c.ink, fontWeight: 500, marginBottom: 4 }}>{title}</b>
      {children}
    </td>
  )
}

const GONE = 'Your personal tasks, their workspaces, your saved provider keys and your sign-in.'
const STAY = 'Pull requests you merged stay on GitHub. Tasks you shared with a workspace stay with that team.'

/** "Your account is deleted": the last email to an address. */
export function DeletedEmail({ countdown = '30 days', ...o }: DeletedProps) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} ws="" />
      <Card t={t}>
        <In t={t} top={30}>
          <H2 t={t} style={{ marginBottom: 10 }}>
            Your account is deleted. Thank you for building with us.
          </H2>
          <P t={t}>Here is exactly what happened, so nothing is a surprise.</P>
          {t.wide ? (
            <T style={{ margin: '4px 0 18px', tableLayout: 'fixed' }}>
              <tr>
                <KeepBox t={t} tone="gone" title="Deleted now">
                  {GONE}
                </KeepBox>
                <Gap w={12} />
                <KeepBox t={t} tone="stay" title="Still yours">
                  {STAY}
                </KeepBox>
              </tr>
            </T>
          ) : (
            <T style={{ margin: '4px 0 18px' }}>
              <tr>
                <KeepBox t={t} tone="gone" title="Deleted now">
                  {GONE}
                </KeepBox>
              </tr>
              <tr>
                <td style={{ height: 12, fontSize: 0, lineHeight: 0 }} />
              </tr>
              <tr>
                <KeepBox t={t} tone="stay" title="Still yours">
                  {STAY}
                </KeepBox>
              </tr>
            </T>
          )}
          <P t={t}>We keep a sealed backup for 30 days in case you change your mind. After that it's erased for good.</P>
          <P t={t} style={{ marginBottom: 6 }}>
            <span style={{ font: `500 13px ${MONO}`, color: t.c.ink }}>{countdown}</span>{' '}
            <span style={{ fontSize: 13, color: t.c.faint }}>left to restore</span>
          </P>
          <Btn t={t} to="/login">
            Restore my account
          </Btn>
          <P t={t} small style={{ marginTop: 14 }}>
            We'd love to know why you left. Just reply. A person reads every answer.
          </P>
        </In>
      </Card>
      <Foot t={t} why="This is the last email we'll send to this address." />
    </Body>
  )
}

export const deletedText = () => `Your account is deleted. Thank you for building with us.

Deleted now: your personal tasks, their workspaces, your saved provider keys and your sign-in.

Still yours: pull requests you merged stay on GitHub. Tasks you shared with a workspace stay with that team.

We keep a sealed backup for 30 days in case you change your mind. You can restore everything until 24 January. After that it's erased for good.

Restore my account:
${APP_URL}/restore

We'd love to know why you left. Just reply. A person reads every answer.`
