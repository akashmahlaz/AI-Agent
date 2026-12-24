import { useEffect, useRef, useState } from 'react'

/**
 * Copies text to the clipboard and shows "Copied" for a moment, as the design does.
 * Where the clipboard is not available, the text is selected instead so it can be copied by hand.
 */
export function useCopy(label = 'Copy') {
  const [text, setText] = useState(label)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = (value: string, fallback?: HTMLElement | null) => {
    const done = () => {
      setText('Copied')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setText(label), 1400)
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(value).then(done, done)
    else {
      if (fallback) {
        const r = document.createRange()
        r.selectNodeContents(fallback)
        const s = getSelection()
        s?.removeAllRanges()
        s?.addRange(r)
      }
      done()
    }
  }
  return { text, copy }
}
