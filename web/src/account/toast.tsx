import { useCallback, useEffect, useRef, useState } from 'react'

/** The small dark toast at the bottom of the screen. Returns the element and a function to show a line in it. */
export function useToast(ms = 2600) {
  const [text, setText] = useState('')
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback(
    (t: string) => {
      setText(t)
      setOn(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setOn(false), ms)
    },
    [ms],
  )
  const node = (
    <div className={on ? 'au-toast on' : 'au-toast'} role="status" aria-live="polite">
      {text}
    </div>
  )
  return [node, show] as const
}

/** A resend button's 30 second wait: seconds left, and a function to start again. */
export function useCountdown(from = 30) {
  const [left, setLeft] = useState(from)
  const [run, setRun] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  useEffect(() => {
    setLeft(from)
    timer.current = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(timer.current)
  }, [from, run])
  useEffect(() => {
    if (left === 0) clearInterval(timer.current)
  }, [left])
  const restart = useCallback(() => setRun((r) => r + 1), [])
  return [left, restart] as const
}
