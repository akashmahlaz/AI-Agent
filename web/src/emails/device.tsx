import { APP_URL, Body, Btn, Btn2, Card, Foot, Gap, H2, In, Logo, P, Rows, Sent, T, theme, type EmailOptions, type Theme } from './parts'

export const deviceMeta = {
  subject: 'New sign-in from Chrome on Windows',
  preview: 'Near Pune, India, today at 07:58. If this was you, there is nothing to do.',
}

export interface DeviceProps extends EmailOptions {
  /** "Yes, it was me" was pressed: the buttons become a thank-you note. */
  confirmed?: boolean
  onConfirm?: () => void
}

/** A small map tile with a dot where the sign-in came from. */
function Map({ t }: { t: Theme }) {
  const h = t.wide ? 84 : 70
  // The dot sits at 52% across and 46% down, as in the design.
  const top = Math.round((h * 0.46 - 6) * 100) / 100
  return (
    <div
      aria-hidden="true"
      style={{
        width: t.wide ? 108 : '100%', height: h, borderRadius: 12, overflow: 'hidden', boxSizing: 'border-box',
        backgroundColor: t.c.map,
        backgroundImage: `linear-gradient(${t.c.line} 1px,transparent 1px),linear-gradient(90deg,${t.c.line} 1px,transparent 1px)`,
        backgroundSize: '14px 14px', paddingTop: top, paddingLeft: '52%', lineHeight: 0, fontSize: 0,
      }}
    >
      <span
        data-email-ping={t.interactive ? '' : undefined}
        style={{ display: 'inline-block', width: 12, height: 12, marginLeft: -6, borderRadius: '50%', background: '#3b6cff', boxShadow: '0 0 0 4px #3b6cff33' }}
      />
    </div>
  )
}

const DETAILS: [string, string][] = [
  ['Device', 'Chrome on Windows'],
  ['Where', 'Near Pune, India'],
  ['When', 'Today at 07:58'],
  ['Signed in with', 'Okta · Kirana Labs'],
]

/** "A new device signed in to your account". */
export function DeviceEmail({ confirmed, onConfirm, ...o }: DeviceProps) {
  const t = theme(o)
  return (
    <Body t={t}>
      <Logo t={t} ws="" />
      <Card t={t}>
        <In t={t} top={30}>
          <H2 t={t} style={{ marginBottom: 10 }}>
            A new device signed in to your account
          </H2>
          <P t={t}>If this was you, there's nothing to do. If not, sign it out now. Your tasks and repositories stay safe either way.</P>
          {t.wide ? (
            <T style={{ margin: '4px 0 18px' }}>
              <tr>
                <td width={108} style={{ width: 108, verticalAlign: 'middle' }}>
                  <Map t={t} />
                </td>
                <Gap w={16} />
                <td style={{ verticalAlign: 'middle' }}>
                  <Rows t={t} rows={DETAILS} />
                </td>
              </tr>
            </T>
          ) : (
            <div style={{ margin: '4px 0 18px' }}>
              <Map t={t} />
              <div style={{ height: 16 }} />
              <Rows t={t} rows={DETAILS} />
            </div>
          )}
          {confirmed ? (
            <Sent t={t}>Thanks for checking. Nothing else to do, and we won't ask about this device again.</Sent>
          ) : (
            <div>
              <Btn t={t} to="/settings">
                This wasn't me
              </Btn>
              <Btn2 t={t} onClick={onConfirm} to={onConfirm ? undefined : '/settings'}>
                Yes, it was me
              </Btn2>
            </div>
          )}
          <P t={t} small style={{ marginTop: 14 }}>
            The location comes from the network and is approximate.
          </P>
        </In>
      </Card>
      <Foot t={t} why="We send this for every new device, for your safety. It can't be turned off." />
    </Body>
  )
}

export const deviceText = () => `A new device signed in to your account

If this was you, there's nothing to do. If not, sign it out now. Your tasks and repositories stay safe either way.

  Device ........... Chrome on Windows
  Where ............ Near Pune, India (approximate)
  When ............. Today at 07:58
  Signed in with ... Okta · Kirana Labs

This wasn't me, sign it out:
${APP_URL}/settings/security`
