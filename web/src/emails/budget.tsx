import { APP_URL, Body, Box, Btn, Btn2, Card, Foot, H2, In, Logo, MONO, P, Rows, T, theme, type EmailOptions } from './parts'

export const budgetMeta = {
  subject: 'Payments has used 80% of its December credits',
  preview: '24,960 of 31,200 credits. At this pace the group runs out around 27 December. Nothing stops yet.',
}

export interface BudgetProps extends EmailOptions {
  /** The gallery fills the meter after a moment; a sent email shows it full. */
  filled?: boolean
}

/** "Payments has used 80% of its December credits": a budget alert. */
export function BudgetEmail({ filled = true, ...o }: BudgetProps) {
  const t = theme(o)
  const pct = 80
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <In t={t} top={30}>
          <H2 t={t} style={{ marginBottom: 10 }}>
            Payments has used 80% of its credits for December
          </H2>
          <P t={t}>24,960 of the 31,200 credits set aside for the group. Nothing stops yet, and running tasks carry on.</P>
          {/* The meter: today's share filled, the dotted part is the pace to the end of the month. */}
          <div style={{ margin: '-10px 0 0', height: 26, font: `500 11.5px ${MONO}`, color: t.c.ink, whiteSpace: 'nowrap' }}>
            <span style={{ display: 'inline-block', marginLeft: pct + '%', transform: 'translateX(-50%)' }}>Today · 80%</span>
          </div>
          <table
            role="presentation"
            width="100%"
            cellPadding={0}
            cellSpacing={0}
            style={{ borderCollapse: 'separate', height: 12, borderRadius: 999, background: t.c.chip, border: `1px solid ${t.c.line}`, margin: '0 0 8px', tableLayout: 'fixed' }}
          >
            <tbody>
              <tr>
                <td width={pct + '%'} style={{ width: pct + '%', padding: 0, height: 10, lineHeight: 0, fontSize: 0 }}>
                  <div
                    data-email-fill=""
                    style={{
                      width: filled ? '100%' : 0, height: 10, borderRadius: 999,
                      backgroundColor: '#ff9a6e', backgroundImage: 'linear-gradient(90deg,#ffb38a,#ff7aa2)',
                    }}
                  />
                </td>
                <td style={{ padding: 0, height: 10, lineHeight: 0, fontSize: 0 }}>
                  <div
                    data-email-proj=""
                    style={{
                      height: 12, margin: '-1px 0', borderRadius: '0 999px 999px 0', opacity: filled ? 1 : 0,
                      backgroundImage: 'repeating-linear-gradient(90deg,#ff7aa2aa 0 4px,transparent 4px 8px)',
                    }}
                  />
                </td>
              </tr>
            </tbody>
          </table>
          <T style={{ marginBottom: 18, fontSize: 12, color: t.c.faint }}>
            <tr>
              <td style={{ lineHeight: 1.6 }}>1 Dec</td>
              <td align="right" style={{ textAlign: 'right', lineHeight: 1.6 }}>
                Dotted: at this pace, 100% on 27 Dec
              </td>
            </tr>
          </T>
          <Box t={t} style={{ fontSize: 14 }}>
            <Rows
              t={t}
              rows={[
                ['Top repository', 'billing-api · 12,100'],
                ['Most credits', 'Nightly test runs · 4,100'],
                ['If it reaches 100%', 'New tasks wait for an admin'],
              ]}
            />
          </Box>
          <P t={t}>You can raise the group's share, move credits from a quieter group, or let it use what the others haven’t.</P>
          <Btn t={t} to="/admin/billing">
            Adjust the budget
          </Btn>
          <Btn2 t={t} to="/admin/billing">
            See usage
          </Btn2>
        </In>
      </Card>
      <Foot t={t} why="You get budget alerts as an Owner of Kirana Labs. We send one at 80% and one at 100%." />
    </Body>
  )
}

export const budgetText = () => `Payments has used 80% of its credits for December

24,960 of the 31,200 credits set aside for the group. Nothing stops yet, and running tasks carry on. At this pace the group runs out around 27 December.

  Top repository ....... billing-api · 12,100
  Most credits ......... Nightly test runs · 4,100
  If it reaches 100% ... New tasks wait for an admin

You can raise the group's share, move credits from a quieter group, or let it use what the others haven’t.

Adjust the budget:
${APP_URL}/admin/billing`
