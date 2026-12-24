import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Check } from './icons'

const LEN = 6
/** How far each box slides to the middle when the code is accepted, in box widths. */
const SLIDE = [2.5, 1.5, 0.5, -0.5, -1.5, -2.5]

interface Props {
  /** 'bad' shakes the boxes, 'ok' folds them into the "Email verified" pill. */
  state?: 'bad' | 'ok'
  /** Change it to empty the boxes and focus the first one. */
  reset: number
  onComplete: (code: string) => void
  /** A short line for the message under the boxes; `bad` shows it in red. */
  onMessage: (text: string, bad?: boolean) => void
}

/**
 * Six one-digit boxes for an emailed code: typing moves along, Backspace
 * moves back, arrows move between boxes, and a pasted or autofilled code
 * fills every box at once.
 */
export function CodeBoxes({ state, reset, onComplete, onMessage }: Props) {
  const [digits, setDigits] = useState<string[]>(() => Array<string>(LEN).fill(''))
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const focus = (i: number) => boxes.current[i]?.focus()

  useEffect(() => {
    setDigits(Array<string>(LEN).fill(''))
    focus(0)
  }, [reset])
  useEffect(() => {
    if (state === 'ok') boxes.current.forEach((b) => b?.blur())
  }, [state])

  const update = (next: string[]) => {
    setDigits(next)
    const code = next.join('')
    if (code.length === LEN) onComplete(code)
  }

  const fill = (from: number, d: string) => {
    const next = [...digits]
    let i = from
    for (const c of d) {
      if (i >= LEN) break
      next[i++] = c
    }
    const empty = next.findIndex((x) => !x)
    focus(empty === -1 ? LEN - 1 : empty)
    update(next)
  }

  const onChange = (i: number, raw: string) => {
    const d = raw.replace(/\D/g, '')
    if (!d) {
      if (raw) return onMessage('Numbers only.', true)
      const next = [...digits]
      next[i] = ''
      return setDigits(next)
    }
    if (d.length > 1) return fill(i, d) // autofill or fast typing
    onMessage('')
    const next = [...digits]
    next[i] = d
    if (i < LEN - 1) focus(i + 1)
    update(next)
  }

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) {
      e.preventDefault()
      const next = [...digits]
      next[i - 1] = ''
      setDigits(next)
      focus(i - 1)
    } else if (e.key === 'ArrowLeft' && i > 0) {
      e.preventDefault()
      focus(i - 1)
    } else if (e.key === 'ArrowRight' && i < LEN - 1) {
      e.preventDefault()
      focus(i + 1)
    }
  }

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    const d = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, LEN)
    if (!d) return onMessage('That paste had no numbers in it.', true)
    onMessage('')
    fill(d.length === LEN ? 0 : i, d)
  }

  const box = (i: number) => (
    <input
      key={i}
      ref={(el) => {
        boxes.current[i] = el
      }}
      inputMode="numeric"
      autoComplete={i === 0 ? 'one-time-code' : undefined}
      aria-label={`Digit ${i + 1}`}
      className={digits[i] ? 'has' : undefined}
      style={{ ['--k' as string]: SLIDE[i] }}
      value={digits[i]}
      onChange={(e) => onChange(i, e.target.value)}
      onKeyDown={(e) => onKeyDown(i, e)}
      onFocus={(e) => e.target.select()}
      onPaste={(e) => onPaste(i, e)}
    />
  )

  return (
    <div className={state ? `code ${state}` : 'code'} role="group" aria-label="6-digit code">
      {[0, 1, 2].map(box)}
      <span className="sep" aria-hidden="true" />
      {[3, 4, 5].map(box)}
      <span className="pass" aria-hidden="true">
        <i>
          <Check size={14} stroke={2.4} />
        </i>
        Email verified
      </span>
    </div>
  )
}
