// The special moment (design: tokens.html): a new token is shown once, with
// a 60-second clock, then sealed. Sealing turns its middle characters into
// dots one by one, closes the lock and leaves only a fingerprint. In the
// live workspace the token and its fingerprint come from the server, which
// keeps only its hash; the sample states make one in the page.
import { useCallback, useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { Check, Lock } from './icons'

const ALPH = 'abcdefghjkmnpqrstuvwxyz23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const mkTok = () => 'lcsa_' + Array.from({ length: 36 }, () => ALPH[Math.floor(Math.random() * ALPH.length)]).join('')
const mkFp = () =>
  Array.from({ length: 8 }, () =>
    Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0'),
  ).join(':')
/** The first 5 and last 4 characters stay readable once sealed. */
const keep = (i: number, len: number) => i < 5 || i >= len - 4

export interface Seal {
  tok: string | null
  fp: string
  /** How many of the middle characters have turned into dots. */
  masked: number
  /** The box has closed (lock shut, fingerprint shown). */
  sealed: boolean
  /** Seconds left on the clock. */
  left: number
  copied: boolean
  /** The seal has started (it can't be stopped). */
  sealing: boolean
}

/**
 * One shown-once token at a time. `start(onSeal, real?)` shows the server's
 * token (or makes a sample one) and starts the 60-second clock; `seal()` seals it now (Done, closing the dialog, or
 * the clock running out) and then calls onSeal with its last four
 * characters. The seal runs to the end even after the dialog closes, as in
 * the design, so the page always gets the new token.
 */
export function useSeal(onCopy: () => void) {
  const [s, setS] = useState<Seal>({ tok: null, fp: '', masked: 0, sealed: false, left: 60, copied: false, sealing: false })
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const tick = useRef<ReturnType<typeof setInterval>>(undefined)
  const cur = useRef<{ tok: string; onSeal: (tail: string) => void; sealing: boolean } | null>(null)

  useEffect(
    () => () => {
      clearInterval(tick.current)
      timers.current.forEach(clearTimeout)
    },
    [],
  )

  const seal = useCallback(() => {
    const c = cur.current
    if (!c || c.sealing) return
    c.sealing = true
    clearInterval(tick.current)
    setS((x) => ({ ...x, sealing: true }))
    const reduce = reducedMotion()
    const n = [...c.tok].filter((_, i) => !keep(i, c.tok.length)).length
    for (let k = 0; k < n; k++) timers.current.push(setTimeout(() => setS((x) => ({ ...x, masked: k + 1 })), reduce ? 0 : k * 18))
    timers.current.push(
      setTimeout(
        () => {
          // Only the dotted form stays in the page once sealed.
          const shown = [...c.tok].map((ch, i) => (keep(i, c.tok.length) ? ch : '•')).join('')
          setS((x) => ({ ...x, sealed: true, tok: shown }))
          c.onSeal(c.tok.slice(-4))
          c.tok = shown
        },
        reduce ? 50 : n * 18 + 200,
      ),
    )
  }, [])

  const start = useCallback(
    (onSeal: (tail: string) => void, real?: { token: string; fp: string }) => {
      const tok = real?.token ?? mkTok()
      cur.current = { tok, onSeal, sealing: false }
      setS({ tok, fp: real?.fp ?? mkFp(), masked: 0, sealed: false, left: 60, copied: false, sealing: false })
      clearInterval(tick.current)
      let left = 60
      tick.current = setInterval(() => {
        left--
        setS((x) => ({ ...x, left }))
        if (left <= 0) seal()
      }, 1000)
    },
    [seal],
  )

  const copy = useCallback(() => {
    const tok = cur.current?.tok
    if (!tok) return
    try {
      navigator.clipboard.writeText(tok).catch(() => {})
    } catch {
      /* no clipboard: the token is still selectable */
    }
    setS((x) => ({ ...x, copied: true }))
    onCopy()
  }, [onCopy])

  /** Forget the token (a new dialog opens fresh); a running seal still finishes. */
  const clear = useCallback(() => {
    if (cur.current && !cur.current.sealing) cur.current = null
    clearInterval(tick.current)
    setS((x) => ({ ...x, tok: null }))
  }, [])

  return { s, start, seal, copy, clear, isSealing: () => !!cur.current?.sealing }
}

/** The shown-once box. */
export function Once({ s, name, onCopy }: { s: Seal; name: string; onCopy: () => void }) {
  if (!s.tok) return null
  const tok = s.tok
  const len = tok.length
  // The order the dots appear in: the middle characters, left to right.
  let k = 0
  const chars = [...tok].map((c, i) => {
    if (keep(i, len)) return { c, dot: false }
    const dot = k++ < s.masked
    return { c: dot ? '•' : c, dot }
  })
  return (
    <div className={cx('once', s.sealed && 'closed')}>
      <div className="ttl">
        <span className="lock">
          <svg className="lk-open" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="2" />
            <path d="M5.5 7V5a2.5 2.5 0 015-.5" />
          </svg>
          <svg className="lk-shut" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="2" />
            <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
          </svg>
        </span>
        <span>
          {s.sealed ? (
            'Sealed. Not even an admin can read it back.'
          ) : (
            <>
              New token for <b className="mono">{name}</b>. This is the only time anyone will see it.
            </>
          )}
        </span>
      </div>
      <div className="secret" aria-label="New token" style={s.sealed ? { userSelect: 'none' } : undefined}>
        {chars.map((x, i) => (
          <span key={i} className={x.dot ? 'sealing' : undefined}>
            {x.c}
          </span>
        ))}
      </div>
      <div className="row2">
        <button type="button" className="btn sm" disabled={s.sealed} onClick={onCopy}>
          {s.sealed ? (
            <>
              <Lock />
              Sealed
            </>
          ) : s.copied ? (
            <>
              <Check />
              Copied
            </>
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <rect x="5" y="5" width="8.5" height="8.5" rx="2" />
                <path d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5" />
              </svg>
              Copy
            </>
          )}
        </button>
        <small>
          {s.sealed ? (
            'If it gets lost, rotate it. Nothing else needs to change.'
          ) : (
            <>
              Paste it into your CI secrets now, as <code className="repo">{NAME.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_TOKEN</code>.
            </>
          )}
        </small>
        <span className="clock">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line2)" strokeWidth="2" />
            <circle className="r" cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="37.7" style={{ strokeDashoffset: 37.7 * (1 - s.left / 60) }} transform="rotate(-90 8 8)" />
          </svg>
          <span>Seals in {s.left}s</span>
        </span>
      </div>
      <div className="fp">Sealed · we kept only its fingerprint: SHA-256 {s.fp}…</div>
    </div>
  )
}
