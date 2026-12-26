import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { API_URL, ApiError, api } from '@/lib/api'

/** The overall state the status checker last saw (GET /status/summary). */
export type Level = 'ok' | 'deg' | 'part' | 'maj' | 'mnt'
export type Summary = {
  state: Level
  text: string
  checkedAt: number | null
  every: number
  running: number
  uptime: string | null
  components: { key: string; state: Level }[]
}

export const statusSummary = () => api<Summary>('/status/summary')

/** The summary, read once a minute while the page is open. `enabled` lets a footer wait until it is on screen. */
export function useStatusSummary(enabled = true) {
  return useQuery({ queryKey: ['status', 'summary'], queryFn: statusSummary, enabled, staleTime: 30_000, refetchInterval: enabled ? 60_000 : false, retry: 0 })
}

/** True once `ref` has scrolled into view (and stays true). */
export function useSeen<T extends Element>() {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') return setSeen(true)
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return [ref, seen] as const
}

/** The live pill's words and level, or the design's text until the first answer. */
export function usePill(enabled: boolean) {
  const q = useStatusSummary(enabled)
  return { level: q.data?.state ?? 'ok', text: q.data?.text ?? 'All systems working' }
}

// ---------------------------------------------------------------------------
// Public forms
// ---------------------------------------------------------------------------

/**
 * A form ticket from the server, asked for as soon as the form shows. The
 * server refuses forms sent within a moment of their ticket (bots) and
 * tickets older than a few hours (stale tabs), so it's fetched fresh.
 */
export function useFormTicket() {
  const ticket = useRef<{ value: string; at: number } | null>(null)
  const pending = useRef<Promise<string> | null>(null)
  const fetchTicket = () =>
    (pending.current ??= api<{ ticket: string }>('/forms/ticket')
      .then((r) => {
        ticket.current = { value: r.ticket, at: Date.now() }
        return r.ticket
      })
      .finally(() => {
        pending.current = null
      }))
  useEffect(() => {
    void fetchTicket().catch(() => {})
  }, [])
  /** The ticket to send: the one in hand if fresh, else a new one. */
  return async () => {
    const t = ticket.current
    if (t && Date.now() - t.at < 5 * 3600_000) return t.value
    return fetchTicket()
  }
}

/** POST to a public form. `website` is the hidden field; people never fill it. */
export async function sendForm<T>(path: string, body: Record<string, unknown>, ticket: string, website = ''): Promise<T> {
  return api<T>(path, { method: 'POST', body: JSON.stringify({ ...body, ticket, website }) })
}

/** The server's words for a failed form, and which field they belong to. */
export function formError(e: unknown): { field?: string; message: string } {
  if (e instanceof ApiError) {
    const field = typeof e.detail?.field === 'string' ? e.detail.field : undefined
    if (e.status === 429) return { message: e.message }
    return { field, message: e.message }
  }
  return { message: 'We could not send this just now. Check your connection and try again.' }
}

/** The address of the API, for links that leave the app (unsubscribe pages). */
export const apiUrl = (path: string) => API_URL + path

/** ?subscribed=1 in the address, from a confirmation link in an email. */
export function confirmedFromEmail() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('subscribed') === '1'
}
