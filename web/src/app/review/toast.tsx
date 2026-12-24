import { useCallback, useEffect, useRef, useState } from 'react'

/** The design's toast: one line at the bottom that fades after a moment. */
export function useToast(className: string, onClass: string, ms = 2200) {
  const [text, setText] = useState('')
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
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
    <div className={className + (on ? ' ' + onClass : '')} role="status">
      {text}
    </div>
  )
  return [node, show] as const
}

export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
