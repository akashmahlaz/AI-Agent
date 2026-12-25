// The building blocks every email shares, written the way email has to be:
// tables for layout, inline styles only, a solid colour behind every
// gradient, nothing that needs a stylesheet or a script. The values are the
// approved design's (site/emails.html), so the gallery at /emails and a real
// sent email look the same.
//
// Every email takes the same options:
//   dark        the dark palette (the design's "Dark client")
//   layout      'wide' (600 px), 'phone' (375 px) or 'narrow' (a small
//               window). A sending pipeline renders 'wide' and the phone
//               rules become a media query; the gallery picks one.
//   base        put in front of every link, e.g. https://app.lovecode.example
//   interactive the gallery's extras (hover hints, motion). Off when sending.
import type { CSSProperties, ReactNode } from 'react'
import { NAME } from '@/lib/brand'

export const SANS = '"Geist",ui-sans-serif,system-ui,-apple-system,sans-serif'
export const MONO = '"Geist Mono",ui-monospace,Menlo,monospace'
export const DOMAIN = NAME.toLowerCase() + '.example'
export const APP_URL = `https://app.${DOMAIN}`

export type Layout = 'wide' | 'phone' | 'narrow'

export interface EmailOptions {
  dark?: boolean
  layout?: Layout
  base?: string
  interactive?: boolean
}

const LIGHT = {
  bg: '#f4f2ef', card: '#ffffff', ink: '#14141a', soft: '#55565f', faint: '#8c8d96', line: '#ebe9e6', chip: '#f5f3f0',
  btn: '#14141a', btnInk: '#ffffff', add: '#178a4c', del: '#c63d3d',
  heroBg: '#fff1ea', heroImg: 'linear-gradient(120deg,#ffe6da 0%,#ffe3ee 48%,#e3eaff 100%)', heroK: '#8a4b33',
  quote: '#c6d2ff', sentBg: '#e9f8ef', sentInk: '#14532d', gone: '#fdeeee', stay: '#e9f8ef', map: '#eef1f6',
  bar: '#ffcbb5', barOdd: '#c9d5ff',
}
const DARK: typeof LIGHT = {
  bg: '#0f0f12', card: '#1a1a1f', ink: '#ececf1', soft: '#a8a8b3', faint: '#777782', line: '#2a2a31', chip: '#222228',
  btn: '#ececf1', btnInk: '#111114', add: '#4ad189', del: '#ff7b7b',
  heroBg: '#2a1d1a', heroImg: 'linear-gradient(120deg,#3a2219 0%,#3a1a27 48%,#1d2340 100%)', heroK: '#f0b49c',
  quote: '#3a4a8a', sentBg: '#173323', sentInk: '#bdf0d2', gone: '#3a1c1e', stay: '#173323', map: '#1d2028',
  bar: '#5a3527', barOdd: '#2c376a',
}
export type Palette = typeof LIGHT

// The four agents. In the dark palette only the background changes, as in
// the design.
const AGENT_COLOR = { p1: '#c2552e', p2: '#3a54c9', p3: '#c23b6c', p4: '#2d8a52' }
const AGENT_BG = { p1: '#ffe3d6', p2: '#dfe6ff', p3: '#ffdeea', p4: '#e2f3e8' }
const AGENT_BG_DARK = { p1: '#3a2219', p2: '#1d2340', p3: '#3a1a27', p4: '#16301f' }
export type AgentKey = keyof typeof AGENT_COLOR

/** Everything an email part needs: colours, layout and how to make a link. */
export interface Theme {
  c: Palette
  dark: boolean
  layout: Layout
  wide: boolean
  interactive: boolean
  href: (path: string) => string
}

export function theme(o: EmailOptions): Theme {
  const layout = o.layout ?? 'wide'
  return {
    c: o.dark ? DARK : LIGHT,
    dark: !!o.dark,
    layout,
    wide: layout === 'wide',
    interactive: !!o.interactive,
    href: (path) => (o.base ?? '') + path,
  }
}

/** A layout table: no spacing, no borders, full width unless told. */
export function T({ children, style, width = '100%' }: { children: ReactNode; style?: CSSProperties; width?: string }) {
  return (
    <table role="presentation" width={width} cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse', ...style }}>
      <tbody>{children}</tbody>
    </table>
  )
}

/** The page behind the email: its background, padding and type. */
export function Body({ t, children }: { t: Theme; children: ReactNode }) {
  const pad = t.layout === 'wide' ? '28px 24px 26px' : t.layout === 'phone' ? '18px 12px 20px' : '16px 10px 18px'
  return (
    <T style={{ background: t.c.bg }}>
      <tr>
        <td data-email-body="" style={{ padding: pad, font: `15px/1.6 ${SANS}`, color: t.c.ink, textAlign: 'left' }}>
          {children}
        </td>
      </tr>
    </T>
  )
}

/** The product's mark: a small rounded square of the sunrise colours. */
export function Mark({ size = 20, radius = 6, ring = 4.5 }: { size?: number; radius?: number; ring?: number }) {
  return (
    <span
      style={{
        display: 'inline-block', width: size, height: size, borderRadius: radius, verticalAlign: 'middle',
        backgroundColor: '#ff8a5c', backgroundImage: 'conic-gradient(from 200deg,#ff8a5c,#ff5c8a,#7a8cff,#ffb35c,#ff8a5c)',
        boxShadow: `inset 0 0 0 ${ring}px #fff6`,
      }}
    />
  )
}

/** The logo line above the card, with the workspace on the right. */
export function Logo({ t, ws = 'Kirana Labs' }: { t: Theme; ws?: string }) {
  return (
    <T>
      <tr>
        <td style={{ padding: '0 8px 18px' }}>
          <T>
            <tr>
              <td width={20} style={{ width: 20, lineHeight: 0, verticalAlign: 'middle' }}>
                <Mark />
              </td>
              <td style={{ paddingLeft: 8, font: `600 15px ${SANS}`, letterSpacing: '-.02em', color: t.c.ink, verticalAlign: 'middle' }}>{NAME}</td>
              {ws && (
                <td align="right" style={{ font: `500 12px ${SANS}`, letterSpacing: '-.02em', color: t.c.faint, verticalAlign: 'middle', textAlign: 'right' }}>
                  {ws}
                </td>
              )}
            </tr>
          </T>
        </td>
      </tr>
    </T>
  )
}

/** The white card that holds the message. */
export function Card({ t, children }: { t: Theme; children: ReactNode }) {
  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ borderCollapse: 'separate', background: t.c.card, borderRadius: 14, overflow: 'hidden', border: `1px solid ${t.c.line}` }}
    >
      <tbody>{children}</tbody>
    </table>
  )
}

/** The coloured band at the top of a card: a small label and the headline. */
export function Hero({ t, k, children }: { t: Theme; k: string; children: ReactNode }) {
  return (
    <tr>
      <td
        style={{
          backgroundColor: t.c.heroBg, backgroundImage: t.c.heroImg,
          padding: t.wide ? '28px 36px 24px' : '22px 20px 18px',
        }}
      >
        <div style={{ font: `500 12px ${MONO}`, color: t.c.heroK, letterSpacing: '.02em', marginBottom: 8 }}>{k}</div>
        <H2 t={t}>{children}</H2>
      </td>
    </tr>
  )
}

/** The card's text area. */
export function In({ t, children, top }: { t: Theme; children: ReactNode; top?: number }) {
  const pad = t.wide ? [26, 36, 30, 36] : [20, 20, 24, 20]
  if (top !== undefined) pad[0] = top
  return (
    <tr>
      <td style={{ padding: pad.map((n) => n + 'px').join(' ') }}>{children}</td>
    </tr>
  )
}

export function H2({ t, children, style }: { t: Theme; children: ReactNode; style?: CSSProperties }) {
  return (
    <h2 style={{ margin: 0, font: `500 ${t.wide ? 25 : 22}px/1.22 ${SANS}`, letterSpacing: '-.025em', color: t.c.ink, ...style }}>
      {children}
    </h2>
  )
}

export function P({ t, children, style, small }: { t: Theme; children: ReactNode; style?: CSSProperties; small?: boolean }) {
  return (
    <p style={{ margin: '0 0 14px', color: small ? t.c.faint : t.c.soft, ...(small ? { fontSize: 13 } : null), ...style }}>{children}</p>
  )
}

/** Bold words inside a paragraph. */
export function B({ t, children }: { t: Theme; children: ReactNode }) {
  return <b style={{ color: t.c.ink, fontWeight: 500 }}>{children}</b>
}

export function Mono({ children }: { children: ReactNode }) {
  return <span style={{ fontFamily: MONO }}>{children}</span>
}

/** The main button. */
export function Btn({ t, to, children }: { t: Theme; to: string; children: ReactNode }) {
  return (
    <a
      href={t.href(to)}
      style={{
        display: 'inline-block', background: t.c.btn, color: t.c.btnInk, textDecoration: 'none', fontWeight: 500, fontSize: 15,
        padding: '12px 20px', borderRadius: 10, margin: '6px 0 4px',
      }}
    >
      {children}
    </a>
  )
}

/** The quieter button beside it. */
export function Btn2({ t, to, children, onClick }: { t: Theme; to?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <a
      href={to ? t.href(to) : undefined}
      onClick={onClick}
      style={{
        display: 'inline-block', color: t.c.ink, textDecoration: 'none', fontWeight: 500, fontSize: 14.5, padding: '11px 16px',
        borderRadius: 10, border: `1px solid ${t.c.line}`, margin: t.wide ? '6px 0 4px 6px' : '6px 0 4px',
        cursor: onClick ? 'pointer' : undefined,
      }}
    >
      {children}
    </a>
  )
}

export function Hr({ t }: { t: Theme }) {
  return <div style={{ borderTop: `1px solid ${t.c.line}`, margin: '22px 0', height: 0, lineHeight: 0, fontSize: 0 }} />
}

/** A tinted box, for file lists and details. */
export function Box({ t, children, style }: { t: Theme; children: ReactNode; style?: CSSProperties }) {
  return <div style={{ background: t.c.chip, borderRadius: 12, padding: '16px 18px', margin: '4px 0 18px', ...style }}>{children}</div>
}

/** Label and value lines, as in a receipt. */
export function Rows({ t, rows, total, fontSize = 14 }: { t: Theme; rows: [ReactNode, ReactNode][]; total?: boolean; fontSize?: number }) {
  return (
    <T>
      {rows.map(([k, v], i) => {
        const last = i === rows.length - 1
        const tot = total && last
        const cell: CSSProperties = {
          padding: '7px 0', borderBottom: last ? 0 : `1px solid ${t.c.line}`, fontSize: tot ? 15 : fontSize, fontWeight: tot ? 500 : undefined,
          lineHeight: 1.6, verticalAlign: 'top',
        }
        return (
          <tr key={i}>
            <td style={{ ...cell, color: tot ? t.c.ink : t.c.soft, paddingRight: 14 }}>{k}</td>
            <td align="right" style={{ ...cell, color: t.c.ink, textAlign: 'right' }}>
              {v}
            </td>
          </tr>
        )
      })}
    </T>
  )
}

/** An agent's round letter mark. */
export function Agent({ t, k, size = 24, font = 10.5 }: { t: Theme; k: AgentKey; size?: number; font?: number }) {
  return (
    <span
      style={{
        display: 'inline-block', width: size, height: size, lineHeight: size + 'px', borderRadius: '50%', textAlign: 'center',
        font: `600 ${font}px/${size}px ${SANS}`, verticalAlign: 'middle',
        background: (t.dark ? AGENT_BG_DARK : AGENT_BG)[k], color: AGENT_COLOR[k],
      }}
    >
      {{ p1: 'P', p2: 'C', p3: 'T', p4: 'R' }[k]}
    </span>
  )
}

export function Add({ t, children }: { t: Theme; children: ReactNode }) {
  return <span style={{ color: t.c.add, fontFamily: MONO, fontSize: 13 }}>{children}</span>
}
export function Del({ t, children }: { t: Theme; children: ReactNode }) {
  return <span style={{ color: t.c.del, fontFamily: MONO, fontSize: 13 }}>{children}</span>
}

/** A small check mark, as an inline SVG (shown where the client allows). */
export function Check({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle' }}>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

/** A green "done" note, used when an answer was sent from the email. */
export function Sent({ t, children }: { t: Theme; children: ReactNode }) {
  return (
    <div data-email-anim="rise" style={{ background: t.c.sentBg, color: t.c.sentInk, borderRadius: 11, padding: '12px 14px', fontSize: 14, margin: '0 0 16px' }}>
      <T>
        <tr>
          <td width={14} style={{ width: 14, verticalAlign: 'top', paddingTop: 2, lineHeight: 0 }}>
            <Check />
          </td>
          <td style={{ paddingLeft: 10, verticalAlign: 'top', lineHeight: 1.6 }}>{children}</td>
        </tr>
      </T>
    </div>
  )
}

/** The footer under the card: why this was sent and how to stop it. */
export function Foot({ t, why, extra }: { t: Theme; why: ReactNode; extra?: ReactNode }) {
  const link: CSSProperties = { color: t.c.faint, textDecoration: 'underline' }
  return (
    <div style={{ textAlign: 'center', fontSize: 12, lineHeight: 1.6, color: t.c.faint, padding: '20px 16px 0' }}>
      {why}
      <br />
      <a href={t.href('/settings')} style={link}>
        Email settings
      </a>
      {' · '}
      <a href={t.href('/settings')} style={link}>
        Unsubscribe from these
      </a>
      {extra}
      <br />
      {NAME} · Sent from a private cloud for your team's code
    </div>
  )
}

/** Gaps between side-by-side cells. */
export function Gap({ w }: { w: number }) {
  return <td width={w} style={{ width: w, fontSize: 0, lineHeight: 0 }} />
}
