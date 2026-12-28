import { APP_URL, Add, B, Body, Box, Btn, Btn2, Card, Del, Foot, Hero, In, Logo, MONO, P, theme, type EmailOptions } from './parts'

export const reviewMeta = {
  subject: 'Ready for review: Add refund webhooks',
  preview: 'The work in billing-api is done. 14 files, 46 tests passing. You decide if it becomes a pull request.',
}

const FILES: [string, string, string][] = [
  ['src/webhooks/refunds.ts', '+148', '−0'],
  ['src/orders/status.ts', '+36', '−22'],
  ['tests/webhooks/refunds.test.ts', '+94', '−0'],
  ['+11 more files', '+312', '−48'],
]

/** "Ready for review: Add refund webhooks": a task is done. */
export function ReviewEmail(o: EmailOptions) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <Hero t={t} k="BILLING-API · LC/REFUND-WEBHOOKS">Add refund webhooks is ready for you</Hero>
        <In t={t}>
          <P t={t}>
            The payment provider now tells billing-api when a refund settles, and each order moves to <B t={t}>Refunded</B> on its own. Failed
            deliveries retry three times with backoff.
          </P>
          <Box t={t}>
            <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse', tableLayout: 'fixed', font: `12.5px/1.9 ${MONO}`, color: t.c.soft }}>
              <tbody>
                {FILES.map(([f, a, d], i) => (
                  <tr key={f} style={i === 3 ? { color: t.c.faint } : undefined}>
                    <td style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingRight: 10 }}>{f}</td>
                    <td align="right" style={{ textAlign: 'right', whiteSpace: 'nowrap', width: 90 }}>
                      <Add t={t}>{a}</Add> <Del t={t}>{d}</Del>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Box>
          <P t={t}>
            <B t={t}>46 tests pass.</B> One note: the retry limit is a constant, and you may want it in settings.
          </P>
          <Btn t={t} to="/review/sample">
            Review the changes
          </Btn>
          <Btn2 t={t} to="/chat">
            Open the task
          </Btn2>
          <P t={t} small style={{ marginTop: 14 }}>
            Nothing has reached billing-api on GitHub. The pull request opens only when you say so.
          </P>
        </In>
      </Card>
      <Foot t={t} why="You started this task. We email you when a task needs you or is ready." />
    </Body>
  )
}

export const reviewText = () => `Add refund webhooks is ready for you
billing-api · lc/refund-webhooks

The payment provider now tells billing-api when a refund settles, and each order moves to Refunded on its own. Failed deliveries retry three times with backoff.

  src/webhooks/refunds.ts           +148  -0
  src/orders/status.ts               +36  -22
  tests/webhooks/refunds.test.ts     +94  -0
  +11 more files                    +312  -48

46 tests pass. One note: the retry limit is a constant, and you may want it in settings.

Review the changes:
${APP_URL}/review/t-8812

Nothing has reached billing-api on GitHub. The pull request opens only when you say so.`

