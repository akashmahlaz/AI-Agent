import { APP_URL, Body, Box, Btn, Btn2, Card, Foot, H2, In, Logo, P, Rows, theme, type EmailOptions } from './parts'

export const receiptMeta = {
  subject: 'Receipt for November · $1,973.00',
  preview: 'Team plan for 48 members and 212 extra hours. Paid with Visa ending 4242. Invoice LC-2026-1107.',
}

/** The monthly receipt. */
export function ReceiptEmail(o: EmailOptions) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <In t={t} top={30}>
          <div style={{ fontSize: 13, color: t.c.faint, marginBottom: 6 }}>Invoice LC-2026-1107 · paid 1 December 2026</div>
          <H2 t={t} style={{ marginBottom: 20 }}>
            $1,973.00 <span style={{ color: t.c.faint, fontWeight: 400 }}>paid. Thank you.</span>
          </H2>
          <Rows
            t={t}
            total
            rows={[
              ['Team plan · 48 members × $40', '$1,920.00'],
              ['Extra hours · 212 × $0.25', '$53.00'],
              ['Tax', '$0.00'],
              ['Total', '$1,973.00'],
            ]}
          />
          <Box t={t} style={{ marginTop: 18, fontSize: 14 }}>
            <Rows
              t={t}
              rows={[
                ['Paid with', 'Visa ending 4242'],
                ['Billed to', 'Kirana Labs · billing@kirana.example'],
                ['Period', '1 to 30 November 2026'],
              ]}
            />
          </Box>
          <Btn t={t} to="/admin/billing">
            Download the PDF
          </Btn>
          <Btn2 t={t} to="/admin/billing">
            All invoices
          </Btn2>
          <P t={t} small style={{ marginTop: 14 }}>
            Switching to yearly billing would make each seat $32 a month.
          </P>
        </In>
      </Card>
      <Foot t={t} why="Sent to the billing contacts of Kirana Labs." />
    </Body>
  )
}

export const receiptText = () => `Receipt for November
Invoice LC-2026-1107 · paid 1 December 2026

  Team plan · 48 members x $40 ..... $1,920.00
  Extra hours · 212 x $0.25 ........    $53.00
  Tax ..............................     $0.00
  Total ............................ $1,973.00

  Paid with ... Visa ending 4242
  Billed to ... Kirana Labs · billing@kirana.example
  Period ...... 1 to 30 November 2026

Download the PDF:
${APP_URL}/admin/billing/invoices/LC-2026-1107

Switching to yearly billing would make each seat $32 a month.`
