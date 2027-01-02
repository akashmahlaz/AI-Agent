import type { CSSProperties, ReactNode } from 'react'
import { APP_URL, B, Body, Btn, Btn2, Card, Foot, Gap, Hero, Hr, In, Logo, MONO, P, Rows, SANS, T, theme, type EmailOptions, type Theme } from './parts'

export const weeklyMeta = {
  subject: 'Kirana Labs this week: 64 pull requests merged',
  preview: 'Payments led with 21. Median time from task to pull request was 38 minutes. 3 tasks are waiting on a reviewer.',
}

const STATS: [string, string][] = [['64', 'merged'], ['38 min', 'median to pull request'], ['2,310 h', 'of 12,000 used']]
const DAYS: [string, number][] = [['Mon', 11], ['Tue', 14], ['Wed', 9], ['Thu', 16], ['Fri', 12], ['Sat', 1], ['Sun', 1]]

function Stat({ t, v, l, span }: { t: Theme; v: string; l: string; span?: number }) {
  return (
    <td colSpan={span} style={{ background: t.c.chip, borderRadius: 12, padding: '12px 14px', verticalAlign: 'top' }}>
      <b style={{ display: 'block', font: `500 22px/1.2 ${SANS}`, letterSpacing: '-.02em', color: t.c.ink }}>{v}</b>
      <small style={{ display: 'block', fontSize: 12, lineHeight: 1.35, color: t.c.faint }}>{l}</small>
    </td>
  )
}

/** Three figures side by side; two and one on a phone. */
function Stats({ t }: { t: Theme }) {
  if (t.wide)
    return (
      <T style={{ margin: '4px 0 20px', tableLayout: 'fixed' }}>
        <tr>
          <Stat t={t} v={STATS[0]![0]} l={STATS[0]![1]} />
          <Gap w={10} />
          <Stat t={t} v={STATS[1]![0]} l={STATS[1]![1]} />
          <Gap w={10} />
          <Stat t={t} v={STATS[2]![0]} l={STATS[2]![1]} />
        </tr>
      </T>
    )
  return (
    <T style={{ margin: '4px 0 20px', tableLayout: 'fixed' }}>
      <tr>
        <Stat t={t} v={STATS[0]![0]} l={STATS[0]![1]} />
        <Gap w={10} />
        <Stat t={t} v={STATS[1]![0]} l={STATS[1]![1]} />
      </tr>
      <tr>
        <td colSpan={3} style={{ height: 10, fontSize: 0, lineHeight: 0 }} />
      </tr>
      <tr>
        <Stat t={t} v={STATS[2]![0]} l={STATS[2]![1]} span={3} />
      </tr>
    </T>
  )
}

/** Merged pull requests per day, as bars. */
function Bars({ t }: { t: Theme }) {
  const cols = (cell: (d: string, n: number, i: number) => ReactNode, style?: CSSProperties) => (
    <tr>
      {DAYS.flatMap(([d, n], i) => [
        i > 0 ? <Gap key={'g' + i} w={8} /> : null,
        <td key={d} style={{ verticalAlign: 'bottom', ...style }}>
          {cell(d, n, i)}
        </td>,
      ])}
    </tr>
  )
  return (
    <>
      <div style={{ padding: '0 2px', margin: '2px 0 6px' }}>
        <T style={{ tableLayout: 'fixed', height: 96 }}>
          {cols(
            (d, n, i) => {
              const h = Math.round((Math.max(6, (n / 16) * 100) / 100) * 96 * 100) / 100
              return (
                <div
                  data-email-bar={i % 2 === 0 ? 'odd' : 'even'}
                  title={`${d} · ${n} merged`}
                  style={{ height: h, borderRadius: '6px 6px 2px 2px', background: i % 2 === 0 ? t.c.barOdd : t.c.bar, position: t.interactive ? 'relative' : undefined }}
                >
                  {t.interactive && <span data-email-tip="">{`${d} · ${n} merged`}</span>}
                </div>
              )
            },
            { height: 96 },
          )}
        </T>
      </div>
      <div style={{ padding: '0 0', marginBottom: 18 }}>
        <T style={{ tableLayout: 'fixed', font: `11px ${MONO}`, color: t.c.faint }}>
          {cols((d) => d.slice(0, 1), { textAlign: 'center', verticalAlign: 'top' })}
        </T>
      </div>
    </>
  )
}

/** The Monday summary for owners. */
export function WeeklyEmail(o: EmailOptions) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} />
      <Card t={t}>
        <Hero t={t} k="WEEK OF 14 DECEMBER">A good week. 64 pull requests merged.</Hero>
        <In t={t}>
          <Stats t={t} />
          <Bars t={t} />
          <Rows
            t={t}
            rows={[
              ['Payments', '21 merged'],
              ['Storefront', '17 merged'],
              ['Platform', '12 merged'],
              ['Mobile, Data and Security', '14 merged'],
            ]}
          />
          <Hr t={t} />
          <P t={t}>
            <B t={t}>Thank you, Meera Iyer.</B> She reviewed 18 pull requests this week, more than anyone.
          </P>
          <P t={t}>
            <B t={t}>3 tasks are waiting on a reviewer</B>, the oldest for 2 days.
          </P>
          <Btn t={t} to="/analytics">
            See the full week
          </Btn>
          <Btn2 t={t} to="/inbox">
            Review waiting tasks
          </Btn2>
        </In>
      </Card>
      <Foot t={t} why="You get this every Monday as an Owner of Kirana Labs." />
    </Body>
  )
}

export const weeklyText = () => `A good week. 64 pull requests merged.
Kirana Labs · week of 14 December

  Merged ............... 64
  Median to PR ......... 38 min
  Credits used ......... 23,100 of 120,000

  Mon 11  Tue 14  Wed 9  Thu 16  Fri 12  Sat 1  Sun 1

  Payments ............. 21
  Storefront ........... 17
  Platform ............. 12
  Mobile, Data, Security 14

Thank you, Meera Iyer. She reviewed 18 pull requests this week, more than anyone.

3 tasks are waiting on a reviewer, the oldest for 2 days.

See the full week:
${APP_URL}/analytics`
