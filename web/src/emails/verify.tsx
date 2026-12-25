import { NAME } from '@/lib/brand'
import { APP_URL, Body, Card, Check, Foot, H2, Hr, In, Logo, MONO, P, theme, type EmailOptions } from './parts'

export const verifyMeta = {
  subject: 'Your code is 482 913',
  preview: 'Enter it on the sign-up page to verify your email. It works for 10 minutes.',
}

export interface VerifyProps extends EmailOptions {
  code?: string
  /** The gallery's Copy code button: shows "Copied" for a moment. */
  copied?: boolean
  onCopy?: () => void
}

const CopyIcon = () => (
  <svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle' }}>
    <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
    <path d="M3 10.5V3.5A1 1 0 014 2.5h6.5" />
  </svg>
)

/** "Your code is 482 913": the sign-up code. */
export function VerifyEmail({ code = '482913', copied, onCopy, ...o }: VerifyProps) {
  const t = theme(o)
  const box = t.wide ? { w: 46, h: 56, f: 26 } : t.layout === 'phone' ? { w: 38, h: 48, f: 22 } : { w: 36, h: 46, f: 21 }
  const gap = t.layout === 'narrow' ? 6 : 8
  const mid = t.layout === 'narrow' ? 6 : 10
  return (
    <Body t={t}>
      <Logo t={t} ws="" />
      <Card t={t}>
        <In t={t} top={32}>
          <H2 t={t} style={{ marginBottom: 10 }}>
            Verify your email
          </H2>
          <P t={t}>Enter this code on the sign-up page. It works for the next 10 minutes.</P>
          <div aria-label={`Code ${code}`} style={{ margin: '6px 0 16px', fontSize: 0, lineHeight: 0, whiteSpace: 'nowrap' }}>
            {code.split('').map((d, i) => (
              <span
                key={i}
                style={{
                  display: 'inline-block', width: box.w, height: box.h, borderRadius: 10, background: t.c.chip, border: `1px solid ${t.c.line}`,
                  textAlign: 'center', font: `500 ${box.f}px/${box.h - 2}px ${MONO}`, color: t.c.ink, verticalAlign: 'top',
                  marginRight: i === 5 ? 0 : i === 2 ? gap + mid : gap,
                }}
              >
                {d}
              </span>
            ))}
          </div>
          <a
            href={onCopy ? undefined : t.href('/verify')}
            onClick={onCopy}
            role={onCopy ? 'button' : undefined}
            style={{
              fontSize: 13, color: t.c.soft, display: 'inline-block', padding: '6px 10px', borderRadius: 8, border: `1px solid ${t.c.line}`,
              background: t.c.card, textDecoration: 'none', cursor: 'pointer', lineHeight: 1.6,
            }}
          >
            <span style={{ display: 'inline-block', marginRight: 6, lineHeight: 0, verticalAlign: '-1px' }}>{copied ? <Check /> : <CopyIcon />}</span>
            {copied ? 'Copied' : 'Copy code'}
          </a>
          <Hr t={t} />
          <P t={t} small style={{ margin: 0 }}>
            Or{' '}
            <a href={t.href('/verify')} style={{ color: 'inherit', textDecoration: 'underline' }}>
              verify with one click
            </a>{' '}
            on this device. If you didn't try to sign up, you can ignore this. Nobody can use your email without this code.
          </P>
        </In>
      </Card>
      <Foot t={t} why={`You asked for this code at ${NAME}.`} />
    </Body>
  )
}

export const verifyText = () => `Verify your email

Enter this code on the sign-up page. It works for the next 10 minutes.

    482 913

Or verify with one click on this device:
${APP_URL}/verify/one-click

If you didn't try to sign up, you can ignore this. Nobody can use your email without this code.`
