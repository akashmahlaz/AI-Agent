import { useCallback, useEffect, useRef, useState } from 'react'
import { KitLayer } from './layer'

/**
 * The design's toast: one dark line at the bottom centre. It stays 2.6
 * seconds, or 5 seconds with an Undo button.
 *
 *   const [toastNode, toast] = useToast()
 *   toast('Snoozed for a week.')
 *   toast('Removed Meera from Payments', () => restore())   // with Undo
 *   return <>…{toastNode}</>
 */
export function useToast() {
  const [msg, setMsg] = useState<{ text: string; undo?: () => void } | null>(null)
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const toast = useCallback((text: string, undo?: () => void) => {
    setMsg({ text, undo })
    // Two frames later, so the very first toast also slides in.
    requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOn(false), undo ? 5000 : 2600)
  }, [])
  // Nothing is drawn until the first toast.
  const node = msg && (
    <KitLayer>
      <div className={'toast' + (on ? ' on' : '')} role="status" aria-live="polite">
        <span>{msg.text}</span>
        {msg.undo && (
          <button
            type="button"
            onClick={() => {
              msg.undo?.()
              setOn(false)
            }}
          >
            Undo
          </button>
        )}
      </div>
    </KitLayer>
  )
  return [node, toast] as const
}
