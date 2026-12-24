import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'

// The full review page (/review/$id) is its own route, built separately.
// Until it is in this route tree the link goes through the router's history,
// so it still opens in place without a page load.
export function ReviewLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const router = useRouter()
  const href = `/review/${encodeURIComponent(id)}`
  return (
    <a
      className={className}
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        router.history.push(href)
      }}
    >
      {children}
    </a>
  )
}
